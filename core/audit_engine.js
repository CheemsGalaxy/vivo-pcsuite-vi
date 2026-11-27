const fs = require('fs');
const path = require('path');

const arg = process.argv[2] || 'C:\\Program Files (x86)\\pcsuite';
const asarPath = arg.endsWith('.asar') || arg.endsWith('.tmp') ? arg : path.join(arg, 'resources', 'app.asar');
const outReport = path.join(__dirname, '..', 'missing_new.json');

if (!fs.existsSync(asarPath)) {
  console.error('[ERROR] Khong tim thay:', asarPath);
  process.exit(1);
}

const fd = fs.openSync(asarPath, 'r');
const sb = Buffer.alloc(16);
fs.readSync(fd, sb, 0, 16, 0);
const base = 8 + sb.readUInt32LE(4);
const slen = sb.readUInt32LE(12);
const hb = Buffer.alloc(slen);
fs.readSync(fd, hb, 0, slen, 16);
const hdr = JSON.parse(hb.toString('utf8'));

const hasRuntime = Boolean(hdr.files && hdr.files.dist && hdr.files.dist.files.electron.files['vi_runtime_l10n.js']);
console.log('Trang thai Runtime Hook (vi_runtime_l10n.js):', hasRuntime ? 'DA CAI DAT' : 'CHUA CAI DAT');

const cjk = /[\u4e00-\u9fa5]/;
const uEsc = /\\u(?:4[eEfF][0-9a-fA-F]{2}|[5-8][0-9a-fA-F]{3}|9[0-9a-fA-F]{3})/;
const uniq = new Map();

function decode(raw) {
  try {
    return JSON.parse('"' + raw.replace(/\\'/g, "'").replace(/(?<!\\)"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n') + '"');
  } catch {
    return raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }
}

function walk(n, p = '') {
  if (n.files) {
    for (const [k, v] of Object.entries(n.files)) walk(v, p ? `${p}/${k}` : k);
    return;
  }
  if (n.unpacked || p.startsWith('node_modules/') || /dist\/electron\/locales-(?!zh_CN\.js)/.test(p) || /dist\/electron\/locales\/(?!zh_CN\/)/.test(p) || /tinymce\/[^/]+\/langs\/(?!zh_CN)/.test(p) || p.includes('formatjs') || p.endsWith('verdor3.js') || p.endsWith('vi_runtime_l10n.js') || !p.endsWith('.js')) return;

  const b = Buffer.alloc(Number(n.size));
  fs.readSync(fd, b, 0, b.length, base + Number(n.offset));
  const t = b.toString('utf8');
  for (const m of t.matchAll(/(?:_v\(|title:|label:|placeholder:|defaultHeader:|defaultDesc:|desc:|description:|explain:|linkTitle:|subTitle:|confirmButtonText:|cancelButtonText:|okText:|cancelText:|emptyText:|tooltip:)(['"])((?:\\.|(?!\1).)*?)\1/g)) {
    if (cjk.test(m[2]) || uEsc.test(m[2])) {
      const s = decode(m[2]);
      if (cjk.test(s) && !uniq.has(s)) uniq.set(s, p);
    }
  }
}

walk(hdr);
fs.closeSync(fd);

console.log(`So chuoi UI tieng Trung truc tiep con sot: ${uniq.size}`);
if (uniq.size > 0) {
  const out = {};
  for (const [s] of uniq.entries()) out[s] = '';
  fs.writeFileSync(outReport, JSON.stringify(out, null, 2), 'utf8');
  console.log('Da xuat danh sach chuoi sot ra:', outReport);
  console.log('Ban co the dien ban dich vao file nay hoac copy sang core\\custom_vi.json roi chay lai 1_VietHoa_PCSuite.bat.');
} else {
  if (fs.existsSync(outReport)) fs.unlinkSync(outReport);
  console.log('TUYET VOI! Khong con chuoi UI tieng Trung truc tiep nao bi sot.');
}
