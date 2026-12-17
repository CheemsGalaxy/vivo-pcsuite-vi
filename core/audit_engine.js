const fs = require('fs');
const path = require('path');
const vm = require('vm');

const defaultInstallDir = path.join(process.env['ProgramFiles(x86)'] || process.env.ProgramFiles || process.env['ProgramFiles(Arm)'] || 'C:\\Program Files (x86)', 'pcsuite');
const arg = process.argv[2] || defaultInstallDir;
const outDir = process.argv[3] || process.cwd();
const exeVerHint = process.argv[4] || '';
const installDir = arg.endsWith('.asar') || arg.endsWith('.tmp')
  ? path.resolve(path.dirname(arg), '..')
  : arg;
const liveAsarPath = arg.endsWith('.asar') || arg.endsWith('.tmp')
  ? arg
  : path.join(arg, 'resources', 'app.asar');
const outReport = path.join(outDir, 'missing_new.json');

if (!fs.existsSync(liveAsarPath)) {
  console.error('[ERROR] Khong tim thay file:', liveAsarPath);
  process.exit(1);
}

const cjk = /[\u4e00-\u9fff\u3400-\u4dbf]/;
const uEsc = /\\u(?:[34][0-9a-fA-F]{3}|[5-8][0-9a-fA-F]{3}|9[0-9a-fA-F]{3})/;

function openAsarReader(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const sb = Buffer.alloc(16);
  fs.readSync(fd, sb, 0, 16, 0);
  const base = 8 + sb.readUInt32LE(4);
  const slen = sb.readUInt32LE(12);
  const hb = Buffer.alloc(slen);
  fs.readSync(fd, hb, 0, slen, 16);
  const hdr = JSON.parse(hb.toString('utf8'));
  const getNode = (relPath) => {
    let n = hdr;
    for (const part of relPath.split('/')) {
      if (!n.files || !n.files[part]) return null;
      n = n.files[part];
    }
    return n;
  };
  const readAsarFile = (relPath) => {
    const n = getNode(relPath);
    if (!n || n.unpacked) return null;
    const b = Buffer.alloc(Number(n.size));
    fs.readSync(fd, b, 0, b.length, base + Number(n.offset));
    return b.toString('utf8');
  };
  const listAllPaths = (node = hdr, prefix = '', out = []) => {
    if (node.files) {
      for (const [k, v] of Object.entries(node.files)) {
        listAllPaths(v, prefix ? `${prefix}/${k}` : k, out);
      }
    } else {
      out.push(prefix);
    }
    return out;
  };
  return { hdr, readAsarFile, listAllPaths, close: () => fs.closeSync(fd) };
}

function getRendererHelpers(asar) {
  const allPaths = asar.listAllPaths();
  const indexHtmlPath = allPaths.find(p => p === 'dist/electron/index.html')
    || allPaths.find(p => /(^|\/)index\.html$/.test(p) && !p.includes('node_modules'));
  const rendererDir = indexHtmlPath ? path.posix.dirname(indexHtmlPath) : 'dist/electron';
  return {
    rendererDir,
    relFromRenderer: (name) => (rendererDir && rendererDir !== '.' ? `${rendererDir}/${name}` : name)
  };
}

// 1. Check live bundle hooks, version & runtime dictionary
const liveAsar = openAsarReader(liveAsarPath);
const liveRel = getRendererHelpers(liveAsar).relFromRenderer;
const livePkgStr = liveAsar.readAsarFile('package.json');
const bundleVer = livePkgStr ? (JSON.parse(livePkgStr).version || 'unknown') : 'unknown';
const pcsuiteVer = (() => {
  if (exeVerHint && exeVerHint !== 'unknown') return exeVerHint;
  try {
    const metaPath = path.join(installDir, '_backup', 'backup_meta.json');
    if (fs.existsSync(metaPath)) {
      const mv = JSON.parse(fs.readFileSync(metaPath, 'utf8')).appVersion;
      if (mv && mv !== 'unknown') return mv;
    }
  } catch {}
  return bundleVer;
})();

const runtimeSrc = liveAsar.readAsarFile(liveRel('vi_runtime_l10n.js'));
const mainSrc = liveAsar.readAsarFile(liveRel('main.js')) || '';
const hasRuntime = Boolean(runtimeSrc);
const hasMainHook = mainSrc.includes('__VIVO_VI_WEBCONTENTS_HOOK__');

console.log(`[INFO] Phien ban vivo PC Suite: v${pcsuiteVer}`);
console.log(hasRuntime ? '[OK] Runtime Hook (vi_runtime_l10n.js): DA CAI DAT' : '[WARN] Runtime Hook (vi_runtime_l10n.js): CHUA CAI DAT');
console.log(hasMainHook ? '[OK] Cloud Webview Hook (main.js): DA CAI DAT' : '[WARN] Cloud Webview Hook (main.js): CHUA CAI DAT');

const runtimeCovered = new Set();
if (runtimeSrc) {
  const m = runtimeSrc.match(/var DICT\s*=\s*(\{[\s\S]*?\});/);
  if (m) {
    try {
      const obj = JSON.parse(m[1]);
      for (const k of Object.keys(obj)) {
        const tk = k.trim();
        if (cjk.test(tk)) runtimeCovered.add(tk);
      }
    } catch {}
  }
}

// also load embedded & user CJK dictionaries so auditing from clean backup measures true uncovered strings
for (const dictName of ['dictionary_vi.json', 'custom_vi.json', 'user_custom_vi.json']) {
  const dp = path.join(__dirname, dictName);
  if (!fs.existsSync(dp)) continue;
  try {
    const obj = JSON.parse(fs.readFileSync(dp, 'utf8'));
    for (const k of Object.keys(obj)) {
      const tk = k.trim();
      if (cjk.test(tk)) runtimeCovered.add(tk);
    }
  } catch {}
}

// prefer auditing from unpatched original backup when available and matching current version
let auditAsar = liveAsar;
let auditSourcePath = liveAsarPath;
for (const cand of [path.join(installDir, '_backup', 'app.asar'), `${liveAsarPath}.bak`]) {
  if (!fs.existsSync(cand) || path.resolve(cand) === path.resolve(liveAsarPath)) continue;
  try {
    const candAsar = openAsarReader(cand);
    const candRel = getRendererHelpers(candAsar).relFromRenderer;
    const candPatched = Boolean(candAsar.readAsarFile(candRel('vi_runtime_l10n.js')));
    const candPkgStr = candAsar.readAsarFile('package.json');
    const candVer = candPkgStr ? (JSON.parse(candPkgStr).version || 'unknown') : 'unknown';
    const verOk = bundleVer === 'unknown' || candVer === 'unknown' || candVer === bundleVer;
    if (!candPatched && verOk) {
      liveAsar.close();
      auditAsar = candAsar;
      auditSourcePath = cand;
      console.log(`[INFO] Quet chuoi tu ban sao luu goc: ${cand}`);
      break;
    }
    candAsar.close();
  } catch {}
}

const hdr = auditAsar.hdr;
const readAsarFile = auditAsar.readAsarFile;
const relFromRenderer = getRendererHelpers(auditAsar).relFromRenderer;
const fsCloseAudit = () => auditAsar.close();

function decode(raw) {
  try {
    return JSON.parse('"' + raw.replace(/\\'/g, "'").replace(/(?<!\\)"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n') + '"');
  } catch {
    return raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }
}

// filter out internal debug logs, SQL queries, file paths, and CJK lookup tables
function isNoise(str) {
  const s = str.trim();
  if (!cjk.test(s) || s.length < 2 || s.length > 160) return true;
  if (/Documents[\\/]vivo办公套件/.test(s)) return true;
  if (/^\[[^\]]{1,60}\]/.test(s)) return true;
  if (/^(?:init:|>>>|APPChannel\b|文件恢复-\$\{)/.test(s)) return true;
  if (/(?:guid|usn|localId|sessionId|webContents|isResetSort|todoList|completeList|requestId|hashId|errno|errCode|JSON\.stringify|setContent|getContent|onSubmit|handle[A-Z]|slot[A-Z]|update[A-Z]|query[A-Z]|callback|params|length|isPc|isMac|isWin|dataIndex|colStart|oldIndex)/i.test(s)) return true;
  if (/\b(?:success|failed|error|warn|debug|timeout|null|undefined|true|false)\b/i.test(s)) return true;
  if (/(?:===|-->|->|--|::|\bconsole\.|\bwindow\._log|\bglobal\.__log|SELECT\s+|UPDATE\s+|INSERT\s+|DELETE\s+FROM)/i.test(s)) return true;
  // skip dense CJK character tables without punctuation/spaces
  if (s.length > 50 && !/[，。！？：；、,.!?:;\s]/.test(s)) return true;
  return false;
}

const missingLocale = new Map();
const missingUi = new Map();
const missingTpl = new Map();
let runtimeCoveredCount = 0;

// 2. Audit official locales-zh_CN.js & locales/zh_CN/framework.json (Webpack 4/5 & v7.2+ split bundles)
function parseWebpackModulesFromCode(src) {
  const chunkMatch = src.match(/\b(?:self|window|this)\.(webpackChunk[\w$]*)\s*=/);
  const chunkVar = chunkMatch ? chunkMatch[1] : 'webpackJsonp';
  const sandbox = { [chunkVar]: [] };
  sandbox.this = sandbox;
  sandbox.self = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);
  const [[, rawModules]] = sandbox[chunkVar];
  const modules = {};
  const idMap = {};
  for (const [id, fn] of Object.entries(rawModules || {})) {
    const fnStr = fn.toString();
    if (fn.length <= 1 && fnStr.includes('JSON.parse(')) {
      const mod = { exports: {} };
      fn(mod, mod.exports);
      modules[id] = mod.exports;
    } else {
      const m = fnStr.match(/var\s+[a-zA-Z_$][\w$]*\s*=\s*(\{[^}]+\})/);
      if (m) {
        try { Object.assign(idMap, JSON.parse(m[1])); } catch {}
      }
    }
  }
  return { modules, idMap };
}

function extractSplitJsonModule(code, id) {
  const re = new RegExp(`(?:^|[,{])${id}:function\\(([a-zA-Z_$][\\w$]*)\\)\\{\\1\\.exports=JSON\\.parse\\(`);
  const m = code.match(re);
  if (!m) return null;
  const qStart = m.index + m[0].length;
  const q = code[qStart];
  if (q !== '\'' && q !== '"') return null;
  let j = qStart + 1;
  while (j < code.length) {
    if (code[j] === '\\') { j += 2; continue; }
    if (code[j] === q) break;
    j++;
  }
  if (j >= code.length) return null;
  return JSON.parse(vm.runInNewContext(code.slice(qStart, j + 1)));
}

const viLocaleKeys = new Set();
const viLocSrc = readAsarFile(relFromRenderer('locales-vi_VN.js'));
const zhLocSrc = readAsarFile(relFromRenderer('locales-zh_CN.js'));
if (zhLocSrc) {
  try {
    const zhParsed = parseWebpackModulesFromCode(zhLocSrc);
    const viParsed = viLocSrc ? parseWebpackModulesFromCode(viLocSrc) : { modules: {}, idMap: {} };

    let zhModules = zhParsed.modules;
    let viModules = viParsed.modules;
    if (Object.keys(zhModules).length === 0 && Object.keys(zhParsed.idMap).length > 0) {
      const rendererPrefix = relFromRenderer('');
      const bundleCandidates = auditAsar.listAllPaths()
        .filter(p => p.startsWith(rendererPrefix) && p.endsWith('.js') && !p.includes('locales-') && !p.includes('node_modules/'))
        .sort((a, b) => (b.includes('child-window') ? 1 : 0) - (a.includes('child-window') ? 1 : 0));
      zhModules = {};
      viModules = {};
      for (const p of bundleCandidates) {
        const src = readAsarFile(p);
        if (!src || !src.includes('exports=JSON.parse(')) continue;
        for (const vid of Object.values(viParsed.idMap)) {
          if (viModules[vid]) continue;
          const obj = extractSplitJsonModule(src, vid);
          if (obj) viModules[vid] = obj;
        }
        for (const zid of Object.values(zhParsed.idMap)) {
          if (zhModules[zid]) continue;
          const obj = extractSplitJsonModule(src, zid);
          if (obj) zhModules[zid] = obj;
        }
        if (Object.keys(zhModules).length >= Object.keys(zhParsed.idMap).length) break;
      }
    }

    for (const obj of Object.values(viModules)) {
      for (const [k, v] of Object.entries(obj || {})) {
        if (typeof v === 'string' && v.trim()) viLocaleKeys.add(k);
      }
    }

    for (const [id, obj] of Object.entries(zhModules)) {
      for (const [k, v] of Object.entries(obj || {})) {
        if (typeof v === 'string' && cjk.test(v) && !isNoise(v)) {
          const tr = v.trim();
          if (viLocaleKeys.has(k) || runtimeCovered.has(tr)) runtimeCoveredCount++;
          else if (!missingLocale.has(tr)) missingLocale.set(tr, `locales-zh_CN.js:${id}.${k}`);
        }
      }
    }
  } catch (e) {
    console.log('[WARN] Khong the doc locales-zh_CN.js:', e.message);
  }
}

const viFwSrc = readAsarFile(relFromRenderer('locales/vi_VN/framework.json'));
const viFwKeys = new Set();
if (viFwSrc) {
  try {
    for (const [k, v] of Object.entries(JSON.parse(viFwSrc))) {
      if (typeof v === 'string' && v.trim()) viFwKeys.add(k);
    }
  } catch {}
}

const fwSrc = readAsarFile(relFromRenderer('locales/zh_CN/framework.json'));
if (fwSrc) {
  try {
    const fw = JSON.parse(fwSrc);
    for (const [k, v] of Object.entries(fw)) {
      if (typeof v === 'string' && cjk.test(v) && !isNoise(v)) {
        const tr = v.trim();
        if (viFwKeys.has(k) || runtimeCovered.has(tr)) runtimeCoveredCount++;
        else if (!missingLocale.has(tr)) missingLocale.set(tr, `framework.json:${k}`);
      }
    }
  } catch {}
}

// 3. Audit renderer JS bundles & HTML files
const uiPropRe = /(?:_v\(|title:|label:|placeholder:|defaultHeader:|defaultDesc:|desc:|description:|explain:|linkTitle:|subTitle:|tips?:|content:|message:|msg:|text:|header:|btnText:|confirmButtonText:|cancelButtonText:|okText:|cancelText:|emptyText:|tooltip:)(['"])((?:\\.|(?!\1).)*?)\1/g;
const tplRe = /`([^`\\]*(?:\\.[^`\\]*)*)`/g;
const logBeforeRe = /(?:_log|console|Error|warn|info|debug|error)\s*\(\s*$/;

function walk(n, p = '') {
  if (n.files) {
    for (const [k, v] of Object.entries(n.files)) walk(v, p ? `${p}/${k}` : k);
    return;
  }
  if (n.unpacked || p.startsWith('node_modules/')) return;
  if (p === relFromRenderer('main.js') || p.endsWith('verdor3.js') || p.endsWith('vi_runtime_l10n.js')) return;
  if (/\/locales-[^/]+\.js$/.test(p) || /\/locales\/[^/]+\//.test(p) || /tinymce\/[^/]+\/langs\//.test(p) || p.includes('formatjs')) return;

  if (p.endsWith('.html')) {
    const html = readAsarFile(p);
    if (!html || !cjk.test(html)) return;
    for (const m of html.matchAll(/>([^<>]{2,120})</g)) {
      const s = m[1].trim();
      if (cjk.test(s) && !isNoise(s) && !runtimeCovered.has(s) && !missingUi.has(s)) {
        missingUi.set(s, p);
      }
    }
    return;
  }

  if (!p.endsWith('.js')) return;
  const t = readAsarFile(p);
  if (!t || (!cjk.test(t) && !uEsc.test(t))) return;

  for (const m of t.matchAll(uiPropRe)) {
    if (!cjk.test(m[2]) && !uEsc.test(m[2])) continue;
    const s = decode(m[2]).trim();
    if (isNoise(s) || missingLocale.has(s)) continue;
    if (runtimeCovered.has(s)) { runtimeCoveredCount++; continue; }
    if (!missingUi.has(s)) missingUi.set(s, p);
  }

  // also detect untranslated template literals containing ${...} outside log calls
  const runtimeTplCoveredRe = /来自录音机|正在转文本|正在文本整理|以下内容为.*发言的总结|通过链接进行分享，需要开启.*同步开关|此.*已被加密|已成功保存到原子笔记|含有的?.*的笔记|确定永久删除|确定从所有设备及云端删除|删除.*个项目|从(?:电脑|套件)、云端及其他同步设备中|正在下载.*个项目|正在上传.*个项目|正在备份|正在恢复|已优化.*空间|备份至电脑|备份与恢复|成功备份|已恢复完成|成功恢复|存储空间不足|图片视频备份已暂停|当前处于云连接状态|设备占线|蓝牙和WLAN开关|接入同一网络|暂时无法连接|仅支持连接一部|是否连接|安全策略限制|接入.*并保持解锁|WLAN 网络后重试|信息获取失败|同意隐私政策|关闭.*同步开关|\}\s*(?:小时|分钟|秒)|每\$\{.*?\}[天周月年]|日程将.*重复|钉钉日程|飞书（|CalDAV账号|已于.*过期|将于.*(?:到期|生效)|权限：|同步$|一次最多只可同时上传|若您使用的是vivo手机|若您使用的是非vivo手机|format\("MM月DD日"\)|monthFormat\}月|getFullYear\(\)\}年|getMonth\(\)\+1\}月|getIsLamicDay|伊斯兰历|开始:| - 开始|结束:|结束 -|非标准值|传输异常|加锁笔记|标准\(\$\{|意见反馈|文件：|calculate_dev|该模块最近2天的日志大小|\$\{a\}月\$\{u\}日|\$\{A\}月\$\{r\}日|BYMONTHDAY|calendar\.nStr1|yearCn\}年|\$\{[te]\}年\$\{[ia]\}|^\(周\$\{|^\(\$\{e\.date\(\)\}日\)|^至\$\{|\.year\}年\$\{a\.month\}|Math\.floor\(o%1e4|deleteNum\}个|"无"==u\.label|全量日志超过100M|说话人|已存为“|正在生成文本整理|仅与\$\{|使用 USB 连接或扫码连接|当前已存在此|正在导入|已成功导入|已移动 |已复制 |新建相册\(|接收成功|接收失败|来自\$\{[^}]+\}的|电脑与\$\{[^}]+\}连接异常|年\$\{[^}]+\}月\$\{[^}]+\}日|\$\{r\}月\$\{A\}日|周年-|岁生日|至 \$\{|农历每年\(|包含“<em>|开启以下设备的|个图片\/视频|个备份失败|正在保存已备份信息|已备份完成|自动备份\$\{[^}]+\}照片|”数据(?:备份|恢复)|将在“最近删除”保留/;
  for (const m of t.matchAll(tplRe)) {
    const raw = m[1];
    if (!raw.includes('${') || !cjk.test(raw)) continue;
    const before = t.slice(Math.max(0, m.index - 40), m.index);
    if (logBeforeRe.test(before)) continue;
    const s = raw.trim();
    if (isNoise(s) || missingTpl.has(s)) continue;
    if (runtimeTplCoveredRe.test(s)) { runtimeCoveredCount++; continue; }
    missingTpl.set(s, p);
  }
}

walk(hdr);
fsCloseAudit();

// 4. Check Qt mirror binaries (dynamic discovery) & vivoControl Remote Control PC modules
function discoverQtTranslationBinaries(rootDir) {
  const candidates = [];
  const tNeedle = Buffer.from('translations', 'utf16le').swap16();
  const viNeedle = Buffer.from('vi-VN.qm', 'utf16le').swap16();
  const zhNeedle = Buffer.from('zh-CN.qm', 'utf16le').swap16();
  for (const sub of ['vivoScreen', 'vivoCamera']) {
    const dir = path.join(rootDir, sub);
    if (!fs.existsSync(dir)) continue;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile() || !/\.(?:exe|dll)$/i.test(ent.name)) continue;
      const rel = path.join(sub, ent.name);
      try {
        const b = fs.readFileSync(path.join(rootDir, rel));
        if (b.includes(tNeedle) && b.includes(viNeedle) && b.includes(zhNeedle)) {
          candidates.push(rel);
        }
      } catch {}
    }
  }
  return candidates;
}

for (const rel of discoverQtTranslationBinaries(installDir)) {
  const full = path.join(installDir, rel);
  const bak = path.join(installDir, '_backup_mirror', path.basename(rel));
  if (!fs.existsSync(full)) continue;
  const hasBak = fs.existsSync(bak);
  let patched = false;
  if (hasBak) {
    try {
      const b1 = fs.readFileSync(full);
      const b2 = fs.readFileSync(bak);
      patched = !b1.equals(b2);
    } catch {}
  }
  console.log(patched
    ? `[OK] Qt module ${rel}: DA VIET HOA`
    : `[WARN] Qt module ${rel}: CHUA VIET HOA (hoac chua co _backup_mirror)`);
}

const vcAsar = path.join(installDir, 'vivoControl', 'resources', 'app.asar');
if (fs.existsSync(vcAsar)) {
  let vcPatched = false;
  try {
    const vc = openAsarReader(vcAsar);
    const vzh = vc.readAsarFile('dist/assets/lang/vzh_rCN.json') || '';
    vcPatched = vzh.includes('Thiết bị này đã sẵn sàng') || vzh.includes('Điều khiển PC từ xa');
    vc.close();
  } catch {}
  console.log(vcPatched
    ? '[OK] Remote Control PC (vivoControl\\resources\\app.asar): DA VIET HOA'
    : '[WARN] Remote Control PC (vivoControl\\resources\\app.asar): CHUA VIET HOA');
}

const psJson = path.join(installDir, 'vivoControl', 'depends', 'x64', 'privacy_screen_i18n.json');
if (fs.existsSync(psJson)) {
  let psPatched = false;
  try {
    const raw = fs.readFileSync(psJson, 'utf8');
    psPatched = raw.includes('chế độ riêng tư');
  } catch {}
  console.log(psPatched
    ? '[OK] Privacy Mode (privacy_screen_i18n.json): DA VIET HOA'
    : '[WARN] Privacy Mode (privacy_screen_i18n.json): CHUA VIET HOA');
}

// 5. Summary & JSON export
const out = {};
for (const [s] of missingLocale) if (cjk.test(s)) out[s] = '';
for (const [s] of missingUi) if (cjk.test(s) && !(s in out)) out[s] = '';
for (const [s] of missingTpl) if (cjk.test(s) && !(s in out)) out[s] = '';
const totalMissing = Object.keys(out).length;
console.log(`[INFO] Chuoi duoc phu boi Runtime/Tu dien: ${runtimeCoveredCount}`);
console.log(`[INFO] Ket qua quet chuoi sot: ${totalMissing} muc (Locale: ${missingLocale.size} | UI tinh: ${missingUi.size} | Template: ${missingTpl.size})`);

if (totalMissing > 0) {
  fs.writeFileSync(outReport, JSON.stringify(out, null, 2), 'utf8');
  console.log(`[OK] Da xuat ${totalMissing} chuoi sot ra: ${outReport}`);

  const preview = Object.keys(out).slice(0, 12);
  console.log('[INFO] Mau chuoi sot dau tien:');
  for (const s of preview) console.log(`  - ${s}`);
  if (totalMissing > preview.length) {
    console.log(`  ... va con ${totalMissing - preview.length} chuoi khac trong missing_new.json`);
  }
} else {
  if (fs.existsSync(outReport)) fs.unlinkSync(outReport);
  console.log('[OK] Khong phat hien chuoi UI tieng Trung nao bi sot!');
}
