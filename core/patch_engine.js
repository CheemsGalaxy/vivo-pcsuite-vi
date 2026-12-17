const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const zlib = require('zlib');

const TESTED_MAX_VERSION = '7.2.1';

function isVersionNewer(curVer, testedVer) {
  const parse = (v) => String(v || '').split('.').map(n => parseInt(n, 10)).filter(n => !Number.isNaN(n));
  const a = parse(curVer), b = parse(testedVer);
  if (!a.length || !b.length) return false;
  for (let idx = 0; idx < Math.max(a.length, b.length); idx++) {
    const x = a[idx] || 0, y = b[idx] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

function verifyAllJsonParseLiterals(code, relPath) {
  const len = code.length;
  let i = 0, prevToken = '', checked = 0;
  const regexAllowedBefore = new Set([
    '', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '\n',
    '+', '-', '*', '/', '%', '^', '~', '<', '>',
    'return', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'throw', 'new', 'else', 'do', 'yield', 'await'
  ]);
  while (i < len) {
    const ch = code[i];
    if (ch === '/' && code[i + 1] === '/') { i += 2; while (i < len && code[i] !== '\n') i++; continue; }
    if (ch === '/' && code[i + 1] === '*') { i += 2; while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++; i += 2; continue; }
    if (ch === '/' && regexAllowedBefore.has(prevToken)) {
      i++; let inClass = false;
      while (i < len) {
        const c = code[i];
        if (c === '\\') { i += 2; continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) { i++; break; }
        else if (c === '\n') break;
        i++;
      }
      while (i < len && /[a-zA-Z]/.test(code[i])) i++;
      prevToken = 'R';
      continue;
    }
    if (ch === '`') {
      i++;
      while (i < len) {
        const c = code[i];
        if (c === '\\') { i += 2; continue; }
        if (c === '$' && code[i + 1] === '{') {
          i += 2; let depth = 1;
          while (i < len && depth > 0) {
            const tc = code[i];
            if (tc === '\\') { i += 2; continue; }
            if (tc === '{') depth++;
            else if (tc === '}') depth--;
            else if (tc === '"' || tc === "'") {
              const q = tc; i++;
              while (i < len) { if (code[i] === '\\') { i += 2; continue; } if (code[i] === q) { i++; break; } i++; }
              continue;
            }
            i++;
          }
          continue;
        }
        if (c === '`') { i++; break; }
        i++;
      }
      prevToken = 'S';
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch, start = i; i++;
      while (i < len) {
        const c = code[i];
        if (c === '\\') { i += 2; continue; }
        if (c === q) { i++; break; }
        i++;
      }
      const ctxBefore = code.slice(Math.max(0, start - 20), start);
      const ctxAfter = code.slice(i, Math.min(len, i + 10));
      if (/\bJSON\.parse\(\s*$/.test(ctxBefore) && /^\s*[),]/.test(ctxAfter)) {
        const lit = code.slice(start, i);
        try {
          const decodedJson = vm.runInNewContext(lit);
          JSON.parse(decodedJson);
          checked++;
        } catch (e) {
          throw new Error(`Post-patch JSON.parse validation failed in ${relPath} at offset ${start}: ${e.message}`);
        }
      }
      prevToken = 'S';
      continue;
    }
    if (/[a-zA-Z_$]/.test(ch)) {
      let id = ch; i++;
      while (i < len && /[a-zA-Z0-9_$]/.test(code[i])) { id += code[i]; i++; }
      prevToken = id;
      continue;
    }
    if (!/\s/.test(ch)) prevToken = ch;
    i++;
  }
  return checked;
}

const args = process.argv.slice(2);
const defaultInstallDir = path.join(process.env['ProgramFiles(x86)'] || process.env.ProgramFiles || process.env['ProgramFiles(Arm)'] || 'C:\\Program Files (x86)', 'pcsuite');
const installDir = args[0] || defaultInstallDir;
const coreDir = __dirname;
const origAsarPath = path.join(installDir, 'resources', 'app.asar');
// default temp output inside resources dir so final swap is an atomic rename
const tempOutPath = args[1] || path.join(installDir, 'resources', 'app.asar.tmp');

if (!fs.existsSync(origAsarPath)) {
  console.error('[ERROR] Khong tim thay file:', origAsarPath);
  process.exit(1);
}

// check electron fuse sentinel so future builds enabling ASAR integrity validation warn early
function checkElectronFuse(exePath, exeLabel) {
  try {
    if (!fs.existsSync(exePath)) return;
    const fd = fs.openSync(exePath, 'r');
    try {
      const sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', 'ascii');
      const chunkSize = 4 * 1024 * 1024;
      const buf = Buffer.allocUnsafe(chunkSize + 64);
      const stat = fs.fstatSync(fd);
      let pos = 0;
      while (pos < stat.size) {
        const n = fs.readSync(fd, buf, 0, Math.min(chunkSize + 64, stat.size - pos), pos);
        const idx = buf.subarray(0, n).indexOf(sentinel);
        if (idx !== -1 && idx + sentinel.length + 7 < n) {
          const fuseStart = idx + sentinel.length + 2;
          const asarIntegrity = buf[fuseStart + 4];
          if (asarIntegrity === 0x31) {
            console.warn(`[WARN] Phat hien Electron Fuse EnableEmbeddedAsarIntegrityValidation=1 trong ${exeLabel}! Ban PC Suite nay co the tu choi chay neu sua app.asar.`);
          }
          break;
        }
        if (pos + chunkSize >= stat.size) break;
        pos += chunkSize;
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
}
checkElectronFuse(path.join(installDir, 'pcsuite.exe'), 'pcsuite.exe');

// 1. Load dictionaries (user_custom_vi.json > custom_vi.json > dictionary_vi.json), dropping non-CJK keys
const CJK_KEY_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
function loadCjkDict(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const clean = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && CJK_KEY_RE.test(k)) clean[k] = v;
  }
  return clean;
}
const baseDict = loadCjkDict(path.join(coreDir, 'dictionary_vi.json'));
const customDictPath = path.join(coreDir, 'custom_vi.json');
const userCustomDictPath = path.join(coreDir, 'user_custom_vi.json');
const customDict = Object.assign(
  {},
  loadCjkDict(customDictPath),
  loadCjkDict(userCustomDictPath)
);

const runtimeExtras = {
  'vivo办公套件': 'vivo Office Suite',
  '模块分享预览': 'Xem trước chia sẻ',
  '整机备份与恢复': 'Sao lưu & khôi phục',
  '备份与恢复手机数据': 'Sao lưu & khôi phục dữ liệu',
  '自动备份手机照片': 'Tự động sao lưu ảnh điện thoại',
  '图片视频备份': 'Sao lưu ảnh & video',
  '将手机屏幕投屏到电脑': 'Chiếu màn hình điện thoại lên PC',
  '手机投屏': 'Chiếu màn hình',
  '局域网连接': 'Kết nối LAN',
  '云连接': 'Kết nối Cloud',
  '跨网云连接': 'Kết nối Cloud liên mạng',
  'USB连接': 'Kết nối USB',
  '无线连接': 'Kết nối không dây',
  '已连接': 'Đã kết nối',
  '未连接': 'Chưa kết nối',
  '连接中': 'Đang kết nối',
  '手机存储': 'Bộ nhớ điện thoại',
  '平板存储': 'Bộ nhớ máy tính bảng',
  '传输记录': 'Lịch sử truyền',
  '互联接力': 'Tiếp nối đa thiết bị',
  '文件管理': 'Quản lý tệp',
  '最近文件': 'Tệp gần đây',
  '导入电脑文件': 'Nhập tệp từ PC',
  '全选': 'Chọn tất cả',
  '取消全选': 'Bỏ chọn tất cả',
  '安装包': 'APK',
  '图片': 'Ảnh',
  '视频': 'Video',
  '音频': 'Âm thanh',
  '文档': 'Tài liệu',
  '压缩包': 'Tệp nén',
  '微信': 'WeChat',
  '最近删除': 'Thùng rác',
  '原子笔记': 'Ghi chú',
  '日历': 'Lịch',
  '相册': 'Album',
  '录音机': 'Ghi âm',
  '工具': 'Công cụ',
  '设置': 'Cài đặt',
  '首页': 'Trang chủ',
  '连接设备': 'Kết nối thiết bị',
  '已用': 'Đã dùng',
  '可用': 'Khả dụng',
  '剩余': 'Còn lại',
  '下载': 'Tải xuống',
  '截屏': 'Ảnh chụp màn hình',
  '录屏': 'Quay màn hình',
  '相机': 'Máy ảnh',
  '其他': 'Khác',
  '今天': 'Hôm nay',
  '昨天': 'Hôm qua',
  '前天': 'Hôm kia',
  '本周': 'Tuần này',
  '本月': 'Tháng này',
  '更早': 'Trước đó',
  '关闭窗口': 'Đóng cửa sổ',
  '关闭全部窗口': 'Đóng tất cả cửa sổ',
  '进入/退出全屏幕': 'Vào/Thoát toàn màn hình',
  '骚扰拦截': 'Chặn spam',
  '号码黑名单': 'Danh sách đen',
  '号码白名单': 'Danh sách trắng',
  '黑名单': 'Danh sách đen',
  '白名单': 'Danh sách trắng',
  '联系人': 'Danh bạ',
  '所有联系人': 'Tất cả liên hệ',
  '搜索联系人': 'Tìm liên hệ',
  '未选择联系人': 'Chưa chọn liên hệ',
  '新建联系人': 'Thêm liên hệ',
  '合并重复联系人': 'Gộp liên hệ trùng',
  '导入联系人': 'Nhập danh bạ',
  '导出所有联系人': 'Xuất danh bạ',
  '导出联系人': 'Xuất danh bạ',
  '导出': 'Xuất',
  '选择': 'Chọn',
  '浏览器': 'Trình duyệt',
  '网页': 'Trang web',
  '资讯': 'Tin tức',
  '小说': 'Tiểu thuyết',
  '书签': 'Dấu trang',
  '历史记录': 'Lịch sử',
  '云盘': 'Cloud Drive',
  '搜索云盘文件': 'Tìm tệp Cloud Drive',
  '全部文件': 'Tất cả tệp',
  '我的文件': 'Tệp của tôi',
  '上传': 'Tải lên',
  '上传文件': 'Tải tệp lên',
  '音乐': 'Âm nhạc',
  '微信文件': 'Tệp WeChat',
  'QQ文件': 'Tệp QQ',
  '其他文件': 'Tệp khác',
  '回收站': 'Thùng rác',
  '查找设备': 'Tìm thiết bị',
  '设备': 'Thiết bị',
  '共享成员': 'Thành viên chia sẻ',
  '地图': 'Bản đồ',
  '混合': 'Hỗn hợp',
  '播放声音': 'Phát âm thanh',
  '锁定设备': 'Khóa thiết bị',
  '清除数据': 'Xóa dữ liệu',
  '备份数据': 'Sao lưu dữ liệu',
  '数据备份': 'Sao lưu dữ liệu',
  '清除设备': 'Xóa thiết bị',
  '播放铃声': 'Phát chuông',
  '响铃': 'Đổ chuông',
  '指令记录': 'Lịch sử lệnh',
  '查找历史定位记录': 'Xem lịch sử định vị',
  '未发送指令': 'Chưa gửi lệnh',
  '定位': 'Định vị',
  '查看照片': 'Xem ảnh',
  '无照片': 'Không có ảnh',
  '进入丢失模式后，连续 2 次输入错误密码，前置摄像头将自动拍照，仅保存最近 8 张照片。': 'Sau khi bật Chế độ mất, nếu nhập sai mật khẩu 2 lần liên tiếp, camera trước sẽ tự động chụp và chỉ lưu 8 ảnh gần nhất.',
  '进入丢失模式后，连续2次输入错误密码，前置摄像头将自动拍照，仅保存最近8张照片。': 'Sau khi bật Chế độ mất, nếu nhập sai mật khẩu 2 lần liên tiếp, camera trước sẽ tự động chụp và chỉ lưu 8 ảnh gần nhất.',
  '设备将以最大音量播放铃声，可帮助您快速定位设备位置。': 'Thiết bị sẽ phát chuông ở âm lượng tối đa để giúp bạn nhanh chóng tìm thấy vị trí.',
  '如 SIM 卡已丢失，请联系运营商挂失': 'Nếu thẻ SIM bị mất, vui lòng liên hệ nhà mạng để khóa SIM',
  '如SIM卡已丢失，请联系运营商挂失': 'Nếu thẻ SIM bị mất, vui lòng liên hệ nhà mạng để khóa SIM',
  '开启后': 'Sau khi bật',
  '清除后': 'Sau khi xóa',
  '远程锁定设备，输入锁屏密码可解锁。': 'Khóa thiết bị từ xa, nhập mật khẩu màn hình khóa để mở.',
  '留言': 'Lời nhắn',
  '在锁屏显示联系方式和留言，以便拾到者与您联系。': 'Hiển thị thông tin liên hệ và lời nhắn trên màn hình khóa để người nhặt được liên hệ với bạn.',
  '远程拍照': 'Chụp ảnh từ xa',
  '在锁屏连续 2 次输入错误密码，前置摄像头自动拍照。': 'Nếu nhập sai mật khẩu 2 lần liên tiếp trên màn hình khóa, camera trước sẽ tự động chụp ảnh.',
  '在锁屏连续2次输入错误密码，前置摄像头自动拍照。': 'Nếu nhập sai mật khẩu 2 lần liên tiếp trên màn hình khóa, camera trước sẽ tự động chụp ảnh.',
  '下一步': 'Tiếp theo',
  '备份联系人、短信、日程等支持自动同步的数据至云服务。': 'Sao lưu danh bạ, tin nhắn, lịch trình và các dữ liệu hỗ trợ đồng bộ tự động lên Cloud.',
  '将联系人、短信等支持自动同步的数据备份至云服务。': 'Sao lưu danh bạ, tin nhắn và các dữ liệu hỗ trợ đồng bộ tự động lên Cloud.',
  '停用NFC': 'Tắt NFC',
  '停用 NFC': 'Tắt NFC',
  '设备不可作为虚拟卡片使用银行卡、交通卡、门禁卡。': 'Thiết bị sẽ không thể dùng làm thẻ ảo cho thẻ ngân hàng, thẻ giao thông hoặc thẻ ra vào.',
  '持续追踪': 'Theo dõi liên tục',
  '持续定位设备，您可在地图上查看设备移动轨迹。': 'Liên tục định vị thiết bị, bạn có thể xem lộ trình di chuyển của thiết bị trên bản đồ.',
  '恢复出厂设置': 'Khôi phục cài đặt gốc',
  '此设备上的所有设置和内容将永久性清除。': 'Mọi cài đặt và nội dung trên thiết bị này sẽ bị xóa vĩnh viễn.',
  '仍可定位设备': 'Vẫn có thể định vị thiết bị',
  '您仍可定位此设备，但无法对设备进行响铃、备份数据、开启丢失模式等操作。': 'Bạn vẫn có thể định vị thiết bị này, nhưng không thể đổ chuông, sao lưu dữ liệu hay bật Chế độ mất.',
  '激活时需要密码': 'Cần mật khẩu khi kích hoạt',
  '系统加密保护中，重新激活设备需输入 vivo 账号密码或锁屏密码。': 'Hệ thống đang được mã hóa bảo vệ, cần nhập mật khẩu tài khoản vivo hoặc mật khẩu màn hình khóa để kích hoạt lại.',
  '系统加密保护中，重新激活设备需输入vivo账号密码或锁屏密码。': 'Hệ thống đang được mã hóa bảo vệ, cần nhập mật khẩu tài khoản vivo hoặc mật khẩu màn hình khóa để kích hoạt lại.',
  '位置共享，安全守护': 'Chia sẻ vị trí, bảo vệ an toàn',
  '与亲友共享你的位置': 'Chia sẻ vị trí của bạn với người thân và bạn bè',
  '此功能仅在设备离线时使用。': 'Tính năng này chỉ dùng khi thiết bị ngoại tuyến.',
  '此功能仅在设备离线时使用': 'Tính năng này chỉ dùng khi thiết bị ngoại tuyến',
  '设备详情': 'Chi tiết thiết bị',
  '上线提醒': 'Nhắc khi trực tuyến',
  '定位成功': 'Định vị thành công',
  '定位失败': 'Định vị thất bại',
  '正在定位...': 'Đang định vị...',
  '正在定位': 'Đang định vị',
  'SIM 卡': 'Thẻ SIM',
  'SIM卡': 'Thẻ SIM',
  '丢失模式': 'Chế độ mất',
  '退出丢失模式': 'Thoát chế độ mất',
  '停止响铃': 'Dừng phát âm thanh',
  '响铃中': 'Đang đổ chuông',
  '已离线': 'Đã ngoại tuyến',
  '已在线': 'Đang trực tuyến',
  '正在加载...': 'Đang tải...',
  '加载中...': 'Đang tải...',
  '暂无数据': 'Không có dữ liệu',
  '暂无内容': 'Không có nội dung',
  // lunar calendar days, months, and 24 solar terms (kept in priority phrases for compound labels like "Ngày của Cha/夏至")
  '初一': 'Mùng 1', '初二': 'Mùng 2', '初三': 'Mùng 3', '初四': 'Mùng 4', '初五': 'Mùng 5',
  '初六': 'Mùng 6', '初七': 'Mùng 7', '初八': 'Mùng 8', '初九': 'Mùng 9', '初十': 'Mùng 10',
  '十一': '11', '十二': '12', '十三': '13', '十四': '14', '十五': '15',
  '十六': '16', '十七': '17', '十八': '18', '十九': '19', '二十': '20',
  '廿一': '21', '廿二': '22', '廿三': '23', '廿四': '24', '廿五': '25',
  '廿六': '26', '廿七': '27', '廿八': '28', '廿九': '29', '三十': '30',
  '闰正月': 'Tháng 1 (N)', '闰一月': 'Tháng 1 (N)', '闰二月': 'Tháng 2 (N)', '闰三月': 'Tháng 3 (N)',
  '闰四月': 'Tháng 4 (N)', '闰五月': 'Tháng 5 (N)', '闰六月': 'Tháng 6 (N)', '闰七月': 'Tháng 7 (N)',
  '闰八月': 'Tháng 8 (N)', '闰九月': 'Tháng 9 (N)', '闰十月': 'Tháng 10 (N)',
  '闰冬月': 'Tháng 11 (N)', '闰十一月': 'Tháng 11 (N)', '闰腊月': 'Tháng 12 (N)', '闰十二月': 'Tháng 12 (N)',
  '正月': 'Tháng 1', '二月': 'Tháng 2', '三月': 'Tháng 3', '四月': 'Tháng 4', '五月': 'Tháng 5',
  '六月': 'Tháng 6', '七月': 'Tháng 7', '八月': 'Tháng 8', '九月': 'Tháng 9', '十月': 'Tháng 10',
  '冬月': 'Tháng 11', '腊月': 'Tháng 12',
  '清明tiết': 'Tiết Thanh minh', '清明节': 'Tết Thanh minh',
  '小寒': 'Tiểu hàn', '大寒': 'Đại hàn', '立春': 'Lập xuân', '雨水': 'Vũ thủy',
  '惊蛰': 'Kinh trập', '春分': 'Xuân phân', '清明': 'Thanh minh', '谷雨': 'Cốc vũ',
  '立夏': 'Lập hạ', '小满': 'Tiểu mãn', '芒种': 'Mang chủng', '夏至': 'Hạ chí',
  '小暑': 'Tiểu thử', '大暑': 'Đại thử', '立秋': 'Lập thu', '处暑': 'Xử thử',
  '白露': 'Bạch lộ', '秋分': 'Thu phân', '寒露': 'Hàn lộ', '霜降': 'Sương giáng',
  '立冬': 'Lập đông', '小雪': 'Tiểu tuyết', '大雪': 'Đại tuyết', '冬至': 'Đông chí',
  // week/day headers (including broken substring(2) of "Thứ" + CJK weekday in Week view)
  'ứ日': 'CN', 'ứ一': 'T2', 'ứ二': 'T3', 'ứ三': 'T4', 'ứ四': 'T5', 'ứ五': 'T6', 'ứ六': 'T7',
  'Thứ 日': 'Chủ nhật', 'Thứ 一': 'Thứ 2', 'Thứ 二': 'Thứ 3', 'Thứ 三': 'Thứ 4', 'Thứ 四': 'Thứ 5', 'Thứ 五': 'Thứ 6', 'Thứ 六': 'Thứ 7',
  'Thứ日': 'Chủ nhật', 'Thứ一': 'Thứ 2', 'Thứ二': 'Thứ 3', 'Thứ三': 'Thứ 4', 'Thứ四': 'Thứ 5', 'Thứ五': 'Thứ 6', 'Thứ六': 'Thứ 7',
  '周日': 'CN', '周一': 'T2', '周二': 'T3', '周三': 'T4', '周四': 'T5', '周五': 'T6', '周六': 'T7',
  '星期日': 'Chủ nhật', '星期天': 'Chủ nhật', '星期一': 'Thứ 2', '星期二': 'Thứ 3', '星期三': 'Thứ 4', '星期四': 'Thứ 5', '星期五': 'Thứ 6', '星期六': 'Thứ 7'
};

const fullMap = new Map();
for (const [k, v] of Object.entries(baseDict)) fullMap.set(k, v);
for (const [k, v] of Object.entries(runtimeExtras)) fullMap.set(k, v);
for (const [k, v] of Object.entries(customDict)) fullMap.set(k, v);

// 2. Open clean backup ASAR when version matches so re-translation always starts from untouched source
function inspectAsarQuick(asarFile) {
  const fd = fs.openSync(asarFile, 'r');
  try {
    const sb = Buffer.alloc(16);
    fs.readSync(fd, sb, 0, 16, 0);
    const hdrSize = sb.readUInt32LE(4);
    const strSize = sb.readUInt32LE(12);
    const base = 8 + hdrSize;
    const hb = Buffer.alloc(strSize);
    fs.readSync(fd, hb, 0, strSize, 16);
    const hdr = JSON.parse(hb.toString('utf8'));
    let ver = null;
    if (hdr.files && hdr.files['package.json']) {
      const n = hdr.files['package.json'];
      const pb = Buffer.alloc(Number(n.size));
      fs.readSync(fd, pb, 0, pb.length, base + Number(n.offset));
      try { ver = JSON.parse(pb.toString('utf8')).version || null; } catch {}
    }
    let hasHook = false;
    (function walkHook(node) {
      if (!node || !node.files || hasHook) return;
      for (const [k, v] of Object.entries(node.files)) {
        if (k === 'vi_runtime_l10n.js') { hasHook = true; return; }
        walkHook(v);
      }
    })(hdr);
    return { ver, hasHook };
  } finally {
    fs.closeSync(fd);
  }
}

let sourceAsarPath = origAsarPath;
const backupAsarPath = path.join(installDir, '_backup', 'app.asar');
if (fs.existsSync(backupAsarPath) && path.resolve(backupAsarPath) !== path.resolve(origAsarPath)) {
  try {
    const liveInfo = inspectAsarQuick(origAsarPath);
    const bakInfo = inspectAsarQuick(backupAsarPath);
    if (!bakInfo.hasHook && (!liveInfo.ver || !bakInfo.ver || liveInfo.ver === bakInfo.ver)) {
      sourceAsarPath = backupAsarPath;
    }
  } catch {}
}

const inFd = fs.openSync(sourceAsarPath, 'r');
const sb = Buffer.alloc(16);
fs.readSync(inFd, sb, 0, 16, 0);
const origHeaderSize = sb.readUInt32LE(4);
const origStrSize = sb.readUInt32LE(12);
const origBaseOffset = 8 + origHeaderSize;

const origHeaderBuf = Buffer.alloc(origStrSize);
fs.readSync(inFd, origHeaderBuf, 0, origStrSize, 16);
const origHeader = JSON.parse(origHeaderBuf.toString('utf8'));

function getNode(headerObj, relPath) {
  let n = headerObj;
  for (const part of relPath.split('/')) {
    if (!n.files || !n.files[part]) return null;
    n = n.files[part];
  }
  return n;
}

function readAsarFile(relPath) {
  const node = getNode(origHeader, relPath);
  if (!node) return null;
  const buf = Buffer.alloc(Number(node.size));
  fs.readSync(inFd, buf, 0, buf.length, origBaseOffset + Number(node.offset));
  return buf;
}

// pull untouched main.js from _backup when versions match so re-patching heals prior main.js edits
function readCleanMainFromBackup(mainRelPath) {
  try {
    const bakAsarPath = path.join(installDir, '_backup', 'app.asar');
    if (!fs.existsSync(bakAsarPath)) return null;
    const curPkgBuf = readAsarFile('package.json');
    const curVer = curPkgBuf ? JSON.parse(curPkgBuf.toString('utf8')).version : null;
    const bFd = fs.openSync(bakAsarPath, 'r');
    try {
      const bsb = Buffer.alloc(16);
      fs.readSync(bFd, bsb, 0, 16, 0);
      const bHdrSize = bsb.readUInt32LE(4), bStrSize = bsb.readUInt32LE(12), bBase = 8 + bHdrSize;
      const bHdrBuf = Buffer.alloc(bStrSize);
      fs.readSync(bFd, bHdrBuf, 0, bStrSize, 16);
      const bHdr = JSON.parse(bHdrBuf.toString('utf8'));
      const readBak = (rel) => {
        const nd = getNode(bHdr, rel);
        if (!nd) return null;
        const bf = Buffer.alloc(Number(nd.size));
        fs.readSync(bFd, bf, 0, bf.length, bBase + Number(nd.offset));
        return bf;
      };
      const bakPkgBuf = readBak('package.json');
      const bakVer = bakPkgBuf ? JSON.parse(bakPkgBuf.toString('utf8')).version : null;
      if (curVer && bakVer && curVer !== bakVer) return null;
      const bakMain = readBak(mainRelPath || 'dist/electron/main.js');
      return bakMain ? bakMain.toString('utf8') : null;
    } finally {
      fs.closeSync(bFd);
    }
  } catch {
    return null;
  }
}

function listFiles(node, prefix = '', out = []) {
  if (node.files) {
    for (const [k, v] of Object.entries(node.files)) {
      listFiles(v, prefix ? `${prefix}/${k}` : k, out);
    }
  } else {
    out.push({ path: prefix, node });
  }
  return out;
}

const allFiles = listFiles(origHeader);
const replacements = new Map();

// detect renderer root dynamically so future folder reorgs (e.g. out/renderer) keep working
const indexHtmlEntry = allFiles.find(f => f.path === 'dist/electron/index.html')
  || allFiles.find(f => /(^|\/)index\.html$/.test(f.path) && !f.path.includes('node_modules'));
const rendererDir = indexHtmlEntry ? path.posix.dirname(indexHtmlEntry.path) : 'dist/electron';
const relFromRenderer = (name) => (rendererDir && rendererDir !== '.' ? `${rendererDir}/${name}` : name);

const curPkgBuf = readAsarFile('package.json');
const currentAppVersion = (() => {
  try {
    const metaFile = path.join(installDir, '_backup', 'backup_meta.json');
    if (fs.existsSync(metaFile)) {
      const mv = JSON.parse(fs.readFileSync(metaFile, 'utf8')).appVersion;
      if (mv && mv !== 'unknown') return mv;
    }
  } catch {}
  try { return curPkgBuf ? (JSON.parse(curPkgBuf.toString('utf8')).version || 'unknown') : 'unknown'; }
  catch { return 'unknown'; }
})();
if (currentAppVersion !== 'unknown' && isVersionNewer(currentAppVersion, TESTED_MAX_VERSION)) {
  console.warn(`[WARN] Phien ban vivo PC Suite v${currentAppVersion} moi hon ban da kiem thu (v${TESTED_MAX_VERSION}). Bo va se kiem tra chat che cau truc va bao cao neu co thay doi.`);
}
const moduleReport = [];

// 3. Patch webpack locales-zh_CN.js dynamically (supports Webpack 4 & Webpack 5)
function loadWebpackLocale(code) {
  const chunkMatch = code.match(/\b(?:self|window|this)\.(webpackChunk[\w$]*)\s*=/);
  const chunkVar = chunkMatch ? chunkMatch[1] : 'webpackJsonp';
  const sandbox = { [chunkVar]: [] };
  sandbox.this = sandbox;
  sandbox.self = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox);
  const arr = sandbox[chunkVar];
  if (!Array.isArray(arr) || !arr.length || !Array.isArray(arr[0])) {
    throw new Error(`Unsupported webpack chunk format (${chunkVar})`);
  }
  const [chunkIds, rawModules] = arr[0];
  const modules = {};
  const rawFns = {};
  for (const [id, fn] of Object.entries(rawModules || {})) {
    rawFns[id] = fn.toString();
    if (fn.length <= 1 && rawFns[id].includes('JSON.parse(')) {
      const mod = { exports: {} };
      fn(mod, mod.exports);
      modules[id] = mod.exports;
    }
  }
  return { chunkVar, isWp5: Boolean(chunkMatch), chunkIds, modules, rawFns };
}

const zhLocPath = relFromRenderer('locales-zh_CN.js');
const viLocPath = relFromRenderer('locales-vi_VN.js');
const zhLocBuf = readAsarFile(zhLocPath);
const viLocBuf = readAsarFile(viLocPath);
const splitLocaleReplacements = [];
let totalLocaleKeysPatched = 0;

function translateLocaleObj(zObj, allViByKey, counters) {
  const outObj = {};
  for (const [k, zVal] of Object.entries(zObj || {})) {
    counters.locTotal++;
    const viVal = allViByKey[k];
    const zNfc = typeof zVal === 'string' ? zVal.normalize('NFC') : '';
    const vNfc = typeof viVal === 'string' ? viVal.normalize('NFC') : '';
    if (zNfc && Object.prototype.hasOwnProperty.call(customDict, zNfc)) {
      outObj[k] = customDict[zNfc];
      counters.locFromDict++;
    } else if (vNfc && Object.prototype.hasOwnProperty.call(customDict, vNfc)) {
      outObj[k] = customDict[vNfc];
      counters.locFromDict++;
    } else if (viVal) {
      outObj[k] = viVal;
      if (typeof zVal === 'string' && !fullMap.has(zVal)) fullMap.set(zVal, viVal);
      counters.locFromVi++;
    } else if (typeof zVal === 'string' && fullMap.has(zVal)) {
      outObj[k] = fullMap.get(zVal);
      counters.locFromDict++;
    } else if (typeof zVal === 'string' && fullMap.has(zVal.trim())) {
      outObj[k] = fullMap.get(zVal.trim());
      counters.locFromDict++;
    } else {
      outObj[k] = zVal;
      counters.locFallback++;
    }
  }
  return outObj;
}

function extractContextIdMap(rawFns) {
  const merged = {};
  for (const fnSrc of Object.values(rawFns || {})) {
    const m = fnSrc.match(/var\s+[a-zA-Z_$][\w$]*\s*=\s*(\{[^}]+\})/);
    if (!m) continue;
    try {
      Object.assign(merged, JSON.parse(m[1]));
    } catch {}
  }
  return merged;
}

function extractJsonParseModuleLit(code, id) {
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
  const lit = code.slice(qStart, j + 1);
  const jsonStr = vm.runInNewContext(lit);
  return { lit, obj: JSON.parse(jsonStr) };
}

if (zhLocBuf && viLocBuf) {
  try {
    const zhLoc = loadWebpackLocale(zhLocBuf.toString('utf8'));
    const viLoc = loadWebpackLocale(viLocBuf.toString('utf8'));
    const counters = { locTotal: 0, locFromVi: 0, locFromDict: 0, locFallback: 0 };

    if (Object.keys(zhLoc.modules).length > 0) {
      const allViByKey = {};
      for (const obj of Object.values(viLoc.modules)) {
        for (const [k, v] of Object.entries(obj || {})) {
          if (v) allViByKey[k] = v;
        }
      }

      const patchedModsCode = [];
      for (const [zId, zObj] of Object.entries(zhLoc.modules)) {
        const outObj = translateLocaleObj(zObj, allViByKey, counters);
        const jsonLit = JSON.stringify(JSON.stringify(outObj));
        patchedModsCode.push(`${zId}:function(e){e.exports=JSON.parse(${jsonLit})}`);
      }

      // preserve non-JSON webpack context modules verbatim
      for (const [id, fnSrc] of Object.entries(zhLoc.rawFns)) {
        if (!Object.prototype.hasOwnProperty.call(zhLoc.modules, id)) {
          patchedModsCode.push(`${id}:${fnSrc}`);
        }
      }

      const hostObj = zhLoc.isWp5 ? 'self' : 'this';
      const outJs = `(${hostObj}.${zhLoc.chunkVar}=${hostObj}.${zhLoc.chunkVar}||[]).push([${JSON.stringify(zhLoc.chunkIds)},{${patchedModsCode.join(',')}}]);`;
      new vm.Script(outJs);
      replacements.set(zhLocPath, Buffer.from(outJs, 'utf8'));
      totalLocaleKeysPatched = counters.locTotal;
      console.log(`[OK] ${path.posix.basename(zhLocPath)}: ${counters.locTotal} khoa (vi_VN goc: ${counters.locFromVi}, tu dien: ${counters.locFromDict}, chua dich: ${counters.locFallback})`);
    } else {
      // v7.2.1+ splits locale JSON modules out of locales-zh_CN.js into shared webpack entry bundles
      const zhIdMap = extractContextIdMap(zhLoc.rawFns);
      const viIdMap = extractContextIdMap(viLoc.rawFns);
      const candidateBundles = allFiles
        .filter(f =>
          !f.node.unpacked &&
          f.path.startsWith(`${rendererDir}/`) &&
          f.path.endsWith('.js') &&
          !f.path.includes('locales-') &&
          !f.path.includes('node_modules/')
        )
        .sort((a, b) => (b.path.includes('child-window') ? 1 : 0) - (a.path.includes('child-window') ? 1 : 0));

      const allViByKey = {};
      const zhExtracted = [];
      const viIds = Object.values(viIdMap);
      const zhEntries = Object.entries(zhIdMap);
      const seenZhIds = new Set();

      for (const f of candidateBundles) {
        const src = readAsarFile(f.path).toString('utf8');
        if (!src.includes('exports=JSON.parse(')) continue;
        for (const vid of viIds) {
          const ex = extractJsonParseModuleLit(src, vid);
          if (ex && ex.obj) {
            for (const [k, v] of Object.entries(ex.obj)) {
              if (v) allViByKey[k] = v;
            }
          }
        }
        for (const [name, zid] of zhEntries) {
          if (seenZhIds.has(zid)) continue;
          const ex = extractJsonParseModuleLit(src, zid);
          if (ex && ex.obj) {
            seenZhIds.add(zid);
            zhExtracted.push({ name, zid, lit: ex.lit, obj: ex.obj });
          }
        }
        if (seenZhIds.size === zhEntries.length && Object.keys(allViByKey).length > 0) break;
      }

      for (const item of zhExtracted) {
        if (Object.keys(item.obj).length === 0) continue;
        const outObj = translateLocaleObj(item.obj, allViByKey, counters);
        const newLit = JSON.stringify(JSON.stringify(outObj));
        JSON.parse(vm.runInNewContext(newLit));
        splitLocaleReplacements.push({
          from: `JSON.parse(${item.lit})`,
          to: `JSON.parse(${newLit})`
        });
      }
      totalLocaleKeysPatched = counters.locTotal;
      console.log(`[OK] Split webpack locales (v7.2+): ${counters.locTotal} khoa (vi_VN goc: ${counters.locFromVi}, tu dien: ${counters.locFromDict}, chua dich: ${counters.locFallback})`);
    }
  } catch (e) {
    console.warn(`[WARN] Bo qua webpack locale chunk (${e.message}), chuyen sang va tinh/runtime.`);
  }
}

if (zhLocBuf && totalLocaleKeysPatched < 500) {
  console.error(`[ERROR] Phat hien thay doi cau truc dong goi (chi tim thay ${totalLocaleKeysPatched} khoa locale < 500). Da huy va de bao ve giao dien goc — can cap nhat Toolkit!`);
  process.exit(1);
}

// 4. Patch locales/zh_CN/framework.json
const zhFwPath = relFromRenderer('locales/zh_CN/framework.json');
const viFwPath = relFromRenderer('locales/vi_VN/framework.json');
const zhFwBuf = readAsarFile(zhFwPath);
const viFwBuf = readAsarFile(viFwPath);
if (zhFwBuf && viFwBuf) {
  const zhFw = JSON.parse(zhFwBuf.toString('utf8'));
  const viFw = JSON.parse(viFwBuf.toString('utf8'));
  const outFw = {};
  for (const [k, zVal] of Object.entries(zhFw)) {
    const vVal = viFw[k];
    const zNfc = typeof zVal === 'string' ? zVal.normalize('NFC') : '';
    const vNfc = typeof vVal === 'string' ? vVal.normalize('NFC') : '';
    if (zNfc && Object.prototype.hasOwnProperty.call(customDict, zNfc)) {
      outFw[k] = customDict[zNfc];
    } else if (vNfc && Object.prototype.hasOwnProperty.call(customDict, vNfc)) {
      outFw[k] = customDict[vNfc];
    } else if (vVal) {
      outFw[k] = vVal;
      if (!fullMap.has(zVal)) fullMap.set(zVal, vVal);
    } else if (fullMap.has(zVal)) {
      outFw[k] = fullMap.get(zVal);
    } else {
      outFw[k] = zVal;
    }
  }
  const outFwStr = JSON.stringify(outFw, null, 2);
  JSON.parse(outFwStr);
  replacements.set(zhFwPath, Buffer.from(outFwStr, 'utf8'));
  console.log(`[OK] locales/zh_CN/framework.json: ${Object.keys(outFw).length} khoa`);
}

// 5. Patch TinyMCE langs dynamically (works even if date folder changes)
const viTinyEntry = allFiles.find(f => /static\/tinymce\/[^/]+\/langs\/vi_VN\.js$/.test(f.path));
if (viTinyEntry) {
  const viTiny = readAsarFile(viTinyEntry.path).toString('utf8');
  const tinyDir = path.posix.dirname(viTinyEntry.path);
  for (const name of ['zh_CN.js', 'zh_CN_in.js']) {
    const p = `${tinyDir}/${name}`;
    const origBuf = readAsarFile(p);
    if (!origBuf) continue;
    const keyMatch = origBuf.toString('utf8').match(/tinymce\.addI18n\(['"]([^'"]+)['"]/);
    const langKey = keyMatch ? keyMatch[1] : name.replace('.js', '');
    const patched = viTiny.replace(/tinymce\.addI18n\(['"]vi_VN['"]/, `tinymce.addI18n('${langKey}'`);
    new vm.Script(patched);
    replacements.set(p, Buffer.from(patched, 'utf8'));
  }
  console.log('[OK] TinyMCE langs patched');
}

// 6. Build runtime MutationObserver script (enforce longest-first ordering, prioritizing custom & short Cloud UI keys)
const runtimeDict = {};
const priorityKeys = [...new Set([...Object.keys(customDict), ...Object.keys(runtimeExtras)])]
  .filter(k => /[\u4e00-\u9fa5]/.test(k) && k.trim().length >= 2 && k.trim().length <= 220 && !/[\r\n{}]/.test(k))
  .sort((a, b) => b.length - a.length);
for (const k of priorityKeys) {
  runtimeDict[k.trim()] = (customDict[k] || runtimeExtras[k]).trim();
}
const sortedAllKeys = [...fullMap.keys()].sort((a, b) => b.length - a.length);
for (const k of sortedAllKeys) {
  const v = fullMap.get(k);
  const kt = k.trim();
  if (kt.length >= 2 && kt.length <= 220 && !/[\r\n{}]/.test(kt) && !/Documents[\\/]vivo办公套件/.test(kt) && !runtimeDict[kt]) {
    runtimeDict[kt] = v.trim();
  }
}

const runtimeScript = `(function(){
  if (window.__VIVO_VI_RUNTIME_L10N__) return;
  window.__VIVO_VI_RUNTIME_L10N__ = true;
  var CJK = /[\\u4e00-\\u9fa5]/;
  var PATH_GUARD = /(?:^[A-Za-z]:\\\\|Documents[\\\\/]vivo办公套件)/;
  var DICT = ${JSON.stringify(runtimeDict)};
  var CAT_MAP = {
    '安装包':'APK','图片':'Ảnh','视频':'Video','音频':'Âm thanh','文档':'Tài liệu',
    '压缩包':'Tệp nén','微信':'WeChat','其他':'Khác','下载':'Tải xuống',
    '截屏':'Ảnh chụp màn hình','录屏':'Quay màn hình','相册':'Album','相机':'Máy ảnh'
  };
  var PRIORITY_PHRASES = ${JSON.stringify(priorityKeys.map(k => k.trim()))};
  var PHRASES = PRIORITY_PHRASES.concat(
    Object.keys(DICT)
      .filter(function(k){ return k.length >= 2 && k.length <= 40 && PRIORITY_PHRASES.indexOf(k) === -1; })
      .sort(function(a,b){ return b.length - a.length; })
      .slice(0, 1200)
  );

  var SINGLE_CHAR_EXACT = { '休': 'Nghỉ', '班': 'Làm' };
  var GAN_MAP = {'甲':'Giáp','乙':'Ất','丙':'Bính','丁':'Đinh','戊':'Mậu','己':'Kỷ','庚':'Canh','辛':'Tân','壬':'Nhâm','癸':'Quý'};
  var ZHI_MAP = {'子':'Tý','丑':'Sửu','寅':'Dần','卯':'Mão','辰':'Thìn','巳':'Tỵ','午':'Ngọ','未':'Mùi','申':'Thân','酉':'Dậu','戌':'Tuất','亥':'Hợi'};
  var MISS_CACHE = Object.create(null);
  var missCount = 0;

  function translateStr(raw) {
    if (!raw || !CJK.test(raw) || PATH_GUARD.test(raw)) return raw;
    if (MISS_CACHE[raw]) return raw;
    var trimmed = raw.trim();
    if (SINGLE_CHAR_EXACT[trimmed]) return raw.replace(trimmed, SINGLE_CHAR_EXACT[trimmed]);
    if (DICT[trimmed]) return raw.replace(trimmed, DICT[trimmed]);
    // translate lunar Can-Chi year headers like "丙午马Năm" -> "Năm Bính Ngọ"
    var ccM = trimmed.match(/^([甲乙丙丁戊己庚辛壬癸])([子丑寅卯辰巳午未申酉戌亥])[鼠牛虎兔龙蛇马羊猴鸡狗猪]?(?:Năm|年)$/);
    if (ccM) return raw.replace(trimmed, 'Năm ' + GAN_MAP[ccM[1]] + ' ' + ZHI_MAP[ccM[2]]);
    // Match labels with trailing counters like "所有联系人 (8)" or "号码黑名单 (3)"
    var cntM = trimmed.match(/^(.+?)(\\s*[\\(（]\\d+[\\)）])$/);
    if (cntM) {
      var baseKey = cntM[1].trim();
      if (DICT[baseKey]) return raw.replace(trimmed, DICT[baseKey] + cntM[2]);
    }
    var s = raw;
    s = s.replace(/搜索\\s*([^\\s的]+)\\s*的文件/g, 'Tìm tệp của $1');
    s = s.replace(/为\\s*[“"]([^”"]+)[”"]\\s*开启丢失模式/g, 'Bật Chế độ mất cho "$1"');
    s = s.replace(/清除\\s*[“"]([^”"]+)[”"]\\s*的全部数据/g, 'Xóa toàn bộ dữ liệu của "$1"');
    s = s.replace(/指令记录保存\\s*(\\d+)\\s*天/g, 'Lịch sử lệnh được lưu $1 ngày');
    // dynamic templates for delete / transfer / backup / restore / sync / schedule
    s = s.replace(/确定永久删除\\s*(\\d+)\\s*个项目吗[？?]/g, 'Bạn có chắc muốn xóa vĩnh viễn $1 mục không?');
    s = s.replace(/确定从所有设备及云端删除\\s*(\\d+)\\s*个项目吗[？?]/g, 'Bạn có chắc muốn xóa $1 mục khỏi tất cả thiết bị và Cloud không?');
    s = s.replace(/永久删除\\s*(\\d+)\\s*个项目[？?]/g, 'Xóa vĩnh viễn $1 mục?');
    s = s.replace(/从(?:电脑|套件)、云端及其他同步设备中(Vĩnh viễn|永久)?删除此图片[？?]/g, function(_, f){
      return f ? 'Xóa vĩnh viễn ảnh này khỏi PC, Cloud và các thiết bị đồng bộ khác?' : 'Xóa ảnh này khỏi PC, Cloud và các thiết bị đồng bộ khác?';
    });
    s = s.replace(/从(?:电脑|套件)、云端及其他同步设备中(Vĩnh viễn|永久)?删除此视频[？?]/g, function(_, f){
      return f ? 'Xóa vĩnh viễn video này khỏi PC, Cloud và các thiết bị đồng bộ khác?' : 'Xóa video này khỏi PC, Cloud và các thiết bị đồng bộ khác?';
    });
    s = s.replace(/从(?:电脑|套件)、云端及其他同步设备中(Vĩnh viễn|永久)?删除全部项目[？?]/g, function(_, f){
      return f ? 'Xóa vĩnh viễn tất cả mục khỏi PC, Cloud và các thiết bị đồng bộ khác?' : 'Xóa tất cả mục khỏi PC, Cloud và các thiết bị đồng bộ khác?';
    });
    s = s.replace(/从(?:电脑|套件)、云端及其他同步设备中(Vĩnh viễn|永久)?删除\\s*(\\d+)\\s*个项目[？?]/g, function(_, f, n){
      return f ? ('Xóa vĩnh viễn ' + n + ' mục khỏi PC, Cloud và các thiết bị đồng bộ khác?') : ('Xóa ' + n + ' mục khỏi PC, Cloud và các thiết bị đồng bộ khác?');
    });
    s = s.replace(/删除\\s*(\\d+)\\s*个项目[？?]/g, 'Xóa $1 mục?');
    s = s.replace(/正在下载\\s*(\\d+)\\s*个项目/g, 'Đang tải xuống $1 mục');
    s = s.replace(/正在上传\\s*(\\d+)\\s*个项目/g, 'Đang tải lên $1 mục');
    s = s.replace(/正在备份\\s*([\\d.]+%)/g, 'Đang sao lưu $1');
    s = s.replace(/正在恢复\\s*([\\d.]+%)/g, 'Đang khôi phục $1');
    s = s.replace(/已优化\\s*(.+?)\\s*空间/g, 'Đã tối ưu $1 dung lượng');
    s = s.replace(/正在转文本[，、]文本整理/g, 'Đang chuyển thành văn bản & sắp xếp');
    s = s.replace(/正在转文本/g, 'Đang chuyển thành văn bản');
    s = s.replace(/正在文本整理/g, 'Đang sắp xếp văn bản');
    s = s.replace(/来自录音机/g, 'Từ Ghi âm');
    s = s.replace(/## 以下内容为\\s*(.+?)\\s*的发言的总结/g, '## Tóm tắt phát biểu của $1');
    s = s.replace(/通过链接进行分享，需要开启(.+?)同步开关后重试。/g, 'Để chia sẻ qua liên kết, vui lòng bật đồng bộ $1 rồi thử lại.');
    s = s.replace(/此(.+?)已被加密/g, '$1 này đã được mã hóa');
    s = s.replace(/已成功保存到原子笔记[“"](.+?)[”"]/g, 'Đã lưu thành công vào Ghi chú "$1"');
    s = s.replace(/含有(.+?)的笔记、待办/g, 'Ghi chú & việc cần làm có chứa $1');
    s = s.replace(/含有(.+?)的笔记/g, 'Ghi chú có chứa $1');
    s = s.replace(/一次最多只可同时上传(\\d+)个文件进入[！!]/g, 'Chỉ có thể tải lên tối đa $1 tệp cùng lúc!');
    s = s.replace(/1\\. 若您使用的是vivo手机，请安装vivo\\s*(.+?)应用（版本高于(.+?)）后重试。/g, '1. Nếu dùng điện thoại vivo, hãy cài ứng dụng vivo $1 (phiên bản cao hơn $2) rồi thử lại.');
    s = s.replace(/2\\. 若您使用的是非vivo手机，暂不支持导入，请复制内容后使用。/g, '2. Nếu không phải điện thoại vivo, hiện chưa hỗ trợ nhập trực tiếp, vui lòng sao chép nội dung để sử dụng.');
    s = s.replace(/(.+?)的“备份至电脑”页已打开，请前往(.+?)操作/g, 'Trang "Sao lưu về PC" trên $1 đã mở, vui lòng thao tác trên $2');
    s = s.replace(/详细信息请前往(.+?)的“备份与恢复”查看。/g, 'Xem chi tiết tại mục "Sao lưu & khôi phục" trên $1.');
    s = s.replace(/成功备份\\s*([^，]+)，(\\d+)\\s*项失败，用时([^，]+)，?(.*)/g, 'Đã sao lưu $1 ($2 mục lỗi), thời gian $3 $4');
    s = s.replace(/已恢复完成\\s*([^，]+)，预计还剩([^。]+)。?/g, 'Đã khôi phục $1, ước tính còn $2.');
    s = s.replace(/成功恢复\\s*([^，]+)，(\\d+)\\s*项失败，用时([^，]+)，?(.*)/g, 'Đã khôi phục $1 ($2 mục lỗi), thời gian $3 $4');
    s = s.replace(/电脑的存储空间不足，可清理空间后重试（需大于\\s*([^）]+)），或在设置中更改备份的存储位置/g, 'Dung lượng PC không đủ (cần > $1). Hãy dọn bớt hoặc đổi vị trí lưu sao lưu trong Cài đặt');
    s = s.replace(/[“"](.+?)[”"](?:的)?图片视频备份已暂停。?/g, 'Sao lưu ảnh & video của "$1" đã tạm dừng.');
    s = s.replace(/当前处于云连接状态，每日传输数据限额为\\s*([^（]+)（当前剩余\\s*([^）]+)），不足以传输所选文件。如需继续传输，请使用 USB 连接该设备。/g, 'Đang kết nối Cloud (giới hạn $1/ngày, còn $2), không đủ để truyền tệp đã chọn. Hãy dùng cáp USB.');
    s = s.replace(/当前处于云连接状态，仅支持([^\\s]+)\\s*([^\\s]+)\\s*以下图片，如需([^\\s]+)较大图片，请使用 USB 连接该设备。/g, 'Đang kết nối Cloud (chỉ hỗ trợ ảnh dưới $2). Hãy dùng cáp USB cho ảnh lớn hơn.');
    s = s.replace(/当前处于云连接状态，每日传输数据限额为\\s*([^（]+)（当前剩余\\s*([^）]+)），不足以([^\\s]+)该图片。如需([^\\s]+)较大图片，请使用 USB 连接该设备。{1,2}/g, 'Đang kết nối Cloud (giới hạn $1/ngày, còn $2), không đủ để truyền ảnh này. Hãy dùng cáp USB.');
    s = s.replace(/当前处于云连接状态，如需([^，]+)，请使用 USB 连接该设备。/g, 'Đang kết nối Cloud. Để $1, vui lòng kết nối thiết bị bằng USB.');
    s = s.replace(/设备占线，(.+?)已连接/g, 'Thiết bị đang bận, $1 đã kết nối');
    s = s.replace(/开启(.+?)的蓝牙和WLAN开关[；;]?/g, 'Bật Bluetooth và Wi-Fi trên $1;');
    s = s.replace(/手机\\/平板接入同一网络[“"](.+?)[”"]，并保持解锁亮屏。/g, 'Kết nối điện thoại/máy tính bảng vào cùng mạng "$1" và giữ màn hình mở khóa.');
    s = s.replace(/[“"](.+?)[”"]暂时无法连接/g, 'Tạm thời không thể kết nối "$1"');
    s = s.replace(/办公套件仅支持连接一部([^，]+)，连接[“"](.+?)[”"]，将自动断开[“"](.+?)[”"]的连接。/g, 'Chỉ hỗ trợ kết nối một $1 cùng lúc. Kết nối "$2" sẽ tự ngắt "$3".');
    s = s.replace(/是否连接[“"](.+?)[”"][？?]/g, 'Kết nối "$1"?');
    s = s.replace(/因为(.+?)安全策略限制，暂时无法发现周围的(.+?)，请您使用扫码连接。/g, 'Do chính sách bảo mật của $1, không thể tự tìm $2 xung quanh. Vui lòng quét mã QR để kết nối.');
    s = s.replace(/请将(.+?)接入\\s*([^，]+)，并保持解锁亮屏。/g, 'Hãy kết nối $1 vào $2 và giữ màn hình mở khóa.');
    s = s.replace(/请将(.+?)接入同一网络，并保持(.+?)解锁亮屏。/g, 'Hãy kết nối $1 vào cùng mạng và giữ màn hình mở khóa.');
    s = s.replace(/请将(.+?)与电脑接入同一 WLAN 网络后重试。/g, 'Hãy kết nối $1 và PC vào cùng mạng Wi-Fi rồi thử lại.');
    s = s.replace(/(.+?)信息获取失败，请重新连接(.+)/g, 'Không thể lấy thông tin $1, vui lòng kết nối lại $2');
    s = s.replace(/请前往(.+?)[“"]相册[”"]同意隐私政策后重试/g, 'Vui lòng mở "Album" trên $1 để đồng ý chính sách quyền riêng tư rồi thử lại');
    s = s.replace(/关闭(.+?)同步开关/g, 'Tắt đồng bộ $1');
    s = s.replace(/(\\d+)\\s*小时/g, '$1 giờ');
    s = s.replace(/(\\d+)\\s*分钟/g, '$1 phút');
    s = s.replace(/(\\d+)\\s*秒/g, '$1 giây');
    s = s.replace(/每(\\d+)天/g, 'Mỗi $1 ngày');
    s = s.replace(/每(\\d+)周/g, 'Mỗi $1 tuần');
    s = s.replace(/每(\\d+)月/g, 'Mỗi $1 tháng');
    s = s.replace(/每(\\d+)年/g, 'Mỗi $1 năm');
    s = s.replace(/日程将(.+?)重复/g, 'Lịch biểu sẽ lặp lại $1');
    s = s.replace(/钉钉日程（(.+?)）/g, 'Lịch DingTalk ($1)');
    s = s.replace(/飞书（(.+?)）/g, 'Lark / Feishu ($1)');
    s = s.replace(/CalDAV账号（(.+?)）/g, 'Tài khoản CalDAV ($1)');
    s = s.replace(/已于\\s*(.+?)\\s*过期/g, 'Đã hết hạn vào $1');
    s = s.replace(/将于\\s*(.+?)\\s*到期/g, 'Sẽ hết hạn vào $1');
    s = s.replace(/将于\\s*(.+?)\\s*生效/g, 'Sẽ có hiệu lực vào $1');
    s = s.replace(/权限：([^·]+)·\\s*(.+)/g, 'Quyền: $1 · $2');
    s = s.replace(/(\\d{2}:\\d{2}:\\d{2}|\\d{4}\\/\\d{2}\\/\\d{2})\\s*同步/g, 'Đồng bộ lúc $1');
    s = s.replace(/至(\\d{2}:\\d{2})/g, 'đến $1');
    s = s.replace(/(\\d{4})年(\\d{1,2})月(?!\\d)/g, 'Tháng $2/$1');
    s = s.replace(/伊斯兰历(\\d+)年/g, 'Lịch Hồi giáo năm $1');
    s = s.replace(/周([一二三四五六日天])/g, function(_, d){
      return { '一':'T2','二':'T3','三':'T4','四':'T5','五':'T6','六':'T7','日':'CN','天':'CN' }[d] || d;
    });
    s = s.replace(/开始\\s*[:：]/g, 'Bắt đầu:');
    s = s.replace(/-\\s*开始/g, '- Bắt đầu');
    s = s.replace(/结束\\s*[:：]/g, 'Kết thúc:');
    s = s.replace(/结束\\s*-/g, 'Kết thúc -');
    s = s.replace(/非标准值\\(/g, 'Giá trị không chuẩn(');
    s = s.replace(/传输异常[，,]?/g, 'Lỗi truyền tải, ');
    s = s.replace(/加锁笔记[：:]/g, 'Ghi chú đã khóa: ');
    s = s.replace(/标准\\(/g, 'Giờ chuẩn(');
    s = s.replace(/意见反馈/g, 'Góp ý & phản hồi');
    s = s.replace(/反馈码[：:]/g, 'Mã phản hồi:');
    s = s.replace(/文件[：:]/g, 'Tệp: ');
    s = s.replace(/(\\d+)\\s*个(?=\\s*(?:Ảnh|Video|Tệp|Ghi chú|Mục|ảnh|video|tệp|ghi chú))/g, '$1 ');
    s = s.replace(/(\\|\\s*)(安装包|图片|视频|音频|文档|压缩包|微信|其他|下载|截屏|录屏|相册|相机)/g, function(_, sep, cat){
      return sep + (CAT_MAP[cat] || cat);
    });
    s = s.replace(/手机存储[：:]/g, 'Bộ nhớ điện thoại: ');
    s = s.replace(/平板存储[：:]/g, 'Bộ nhớ máy tính bảng: ');
    s = s.replace(/已用\\s*/g, 'Đã dùng ');
    s = s.replace(/可用\\s*/g, 'Khả dụng ');
    s = s.replace(/(\\d{4})年(\\d{1,2})月(\\d{1,2})日/g, '$3/$2/$1');
    s = s.replace(/(\\d{1,2})月(\\d{1,2})日/g, '$2/$1');
    s = s.replace(/Đến(?=Cài đặt hệ thống)/g, 'Đến ');
    if (!CJK.test(s)) return s;
    var st = s.trim();
    if (DICT[st]) return s.replace(st, DICT[st]);
    for (var i = 0; i < PHRASES.length; i++) {
      var p = PHRASES[i];
      if (s.indexOf(p) !== -1) {
        s = s.split(p).join(DICT[p]);
        if (!CJK.test(s)) break;
      }
    }
    if (s === raw) {
      if (missCount >= 500) { MISS_CACHE = Object.create(null); missCount = 0; }
      MISS_CACHE[raw] = 1;
      missCount++;
    }
    return s;
  }

  function isEditable(el) {
    if (!el || el.nodeType !== 1) return false;
    var tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'CODE' || tag === 'PRE') return true;
    if (el.isContentEditable) return true;
    if (el.closest && el.closest('[contenteditable="true"], .tox-edit-area, .ProseMirror, .ql-editor')) return true;
    return false;
  }

  function translateAttrs(el) {
    var attrs = ['placeholder', 'title', 'aria-label', 'alt'];
    for (var a = 0; a < attrs.length; a++) {
      var av = el.getAttribute(attrs[a]);
      if (av && CJK.test(av)) {
        var nv = translateStr(av);
        if (nv !== av) el.setAttribute(attrs[a], nv);
      }
    }
  }

  function processNode(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      if (node.parentElement && isEditable(node.parentElement)) return;
      var val = node.nodeValue;
      if (val && CJK.test(val)) {
        var next = translateStr(val);
        if (next !== val) node.nodeValue = next;
      }
      return;
    }
    if (node.nodeType !== 1) return;
    translateAttrs(node);
    // Also translate placeholder/title/aria-label on descendant inputs & buttons
    if (node.querySelectorAll) {
      var desc = node.querySelectorAll('[placeholder],[title],[aria-label],[alt]');
      for (var d = 0; d < desc.length; d++) translateAttrs(desc[d]);
    }
    // Translate default auto-generated item names in inputs, while skipping filesystem paths
    if (node.tagName === 'INPUT' && node.value && CJK.test(node.value) && !PATH_GUARD.test(node.value)) {
      var defVal = node.value
        .replace(/^新建相册(\(\d+\))?$/, function(_, n){ return n ? ('Album mới ' + n) : 'Album mới'; })
        .replace(/^新建笔记(\(\d+\))?$/, function(_, n){ return n ? ('Ghi chú mới ' + n) : 'Ghi chú mới'; })
        .replace(/^新建文件夹(\(\d+\))?$/, function(_, n){ return n ? ('Thư mục mới ' + n) : 'Thư mục mới'; });
      if (defVal !== node.value) {
        node.value = defVal;
        node.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    if (isEditable(node)) return;
    var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null);
    var cur;
    while ((cur = walker.nextNode())) {
      if (cur.parentElement && isEditable(cur.parentElement)) continue;
      var tv = cur.nodeValue;
      if (tv && CJK.test(tv)) {
        var ntv = translateStr(tv);
        if (ntv !== tv) cur.nodeValue = ntv;
      }
    }
  }

  function injectLayoutCss() {
    if (document.getElementById('vi-l10n-layout-fix')) return;
    var st = document.createElement('style');
    st.id = 'vi-l10n-layout-fix';
    st.textContent = [
      '.expose-left, .list-text, .v-list-item .expose-left { min-width: 0 !important; }',
      '.list-text-explain, .list-text-desc, .v-list-item .list-text-explain { white-space: normal !important; overflow-wrap: break-word !important; text-overflow: unset !important; }',
      '.upload .upload-wrapper .upload-btn { width: auto !important; min-width: 92px !important; padding: 0 12px !important; white-space: nowrap !important; flex-shrink: 0 !important; }',
      '.upload .support-type { min-width: 0 !important; white-space: normal !important; overflow-wrap: break-word !important; }',
      '#calendarMonthView .day-css .dateTitle-css, .calendar-month-css .day-css .dateTitle-css { display: flex !important; align-items: center !important; flex-wrap: nowrap !important; gap: 5px !important; }',
      '#calendarMonthView .day-css .dateTitle-css .filDay, .calendar-month-css .day-css .dateTitle-css .filDay, #calendarMonthView .day-css .dateTitle-css .workFreeColor, .calendar-month-css .day-css .dateTitle-css .workFreeColor { position: static !important; left: auto !important; right: auto !important; top: auto !important; margin: 0 !important; transform: none !important; white-space: nowrap !important; flex-shrink: 0 !important; }',
      '#calendarMonthView .workFreeColor.workCircle, .calendar-month-css .workFreeColor.workCircle, #containerWeek .header .day-css .isWork { width: auto !important; min-width: 18px !important; height: 16px !important; line-height: 16px !important; padding: 0 5px !important; border-radius: 999px !important; font-size: 11px !important; display: inline-flex !important; align-items: center !important; justify-content: center !important; }',
      '#calendarMonthView .workFreeColor:not(.workCircle), .calendar-month-css .workFreeColor:not(.workCircle) { font-size: 11px !important; }'
    ].join('\\n');
    (document.head || document.documentElement).appendChild(st);
  }

  function init() {
    injectLayoutCss();
    if (document.title && CJK.test(document.title)) document.title = translateStr(document.title);
    if (!document.body) return;
    processNode(document.body);
    var pending = [];
    var rafScheduled = false;
    function flushPending() {
      rafScheduled = false;
      var batch = pending;
      pending = [];
      for (var i = 0; i < batch.length; i++) {
        if (batch[i] && batch[i].isConnected !== false) processNode(batch[i]);
      }
    }
    function enqueue(node) {
      if (!node || (node.nodeType !== 1 && node.nodeType !== 3)) return;
      pending.push(node);
      if (!rafScheduled) {
        rafScheduled = true;
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flushPending);
        else setTimeout(flushPending, 16);
      }
    }
    new MutationObserver(function(mutations){
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type === 'characterData' || m.type === 'attributes') enqueue(m.target);
        else if (m.type === 'childList') {
          for (var j = 0; j < m.addedNodes.length; j++) enqueue(m.addedNodes[j]);
        }
      }
    }).observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label', 'alt']
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();`;

new vm.Script(runtimeScript);
const runtimeScriptBuf = Buffer.from(runtimeScript, 'utf8');

// 7. Static patch across all app JS & HTML files
const cjkRe = /[\u4e00-\u9fa5]/;
const uEscCjkRe = /\\u(?:4[eEfF][0-9a-fA-F]{2}|[5-8][0-9a-fA-F]{3}|9[0-9a-fA-F]{3})/;
const unsafeBeforeRe = /(===|!==|==|!=|case\s+|startsWith\(|endsWith\(|includes\(|indexOf\(|match\(|test\(|RegExp\(|JSON\.parse\()\s*$/;
const unsafeAfterRe = /^\s*(===|!==|==|!=)/;

function shouldSkipFile(p) {
  if (p.startsWith('node_modules/')) return true;
  if (/dist\/electron\/locales-/.test(p)) return true;
  if (/dist\/electron\/locales\//.test(p)) return true;
  if (/static\/tinymce\/[^/]+\/langs\//.test(p)) return true;
  if (p.includes('formatjs-polyfill-locale')) return true;
  if (p.endsWith('verdor3.js') || p.endsWith('vi_runtime_l10n.js')) return true;
  return false;
}

function decodeJsString(raw) {
  try {
    const normalized = raw
      .replace(/\\'/g, "'")
      .replace(/(?<!\\)"/g, '\\"')
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n');
    return JSON.parse('"' + normalized + '"');
  } catch {
    return raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }
}

function encodeJsString(quote, str) {
  let inner = JSON.stringify(str).slice(1, -1);
  if (quote === "'") inner = inner.replace(/\\"/g, '"').replace(/'/g, "\\'");
  else if (quote === '`') inner = inner.replace(/\\"/g, '"').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  return quote + inner + quote;
}

function lookupTranslation(decoded) {
  if (/Documents[\\/]vivo办公套件/.test(decoded)) return null;
  if (fullMap.has(decoded)) return fullMap.get(decoded);
  const tr = decoded.trim();
  if (fullMap.has(tr)) {
    const lead = decoded.slice(0, decoded.indexOf(tr));
    const trail = decoded.slice(decoded.indexOf(tr) + tr.length);
    return lead + fullMap.get(tr) + trail;
  }
  return null;
}

function patchJsCode(code) {
  const len = code.length;
  let i = 0, prevToken = '', lastEmit = 0, replacedCount = 0;
  const parts = [];
  const jsonGuards = [];
  const regexAllowedBefore = new Set([
    '', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '\n',
    '+', '-', '*', '/', '%', '^', '~', '<', '>',
    'return', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'throw', 'new', 'else', 'do', 'yield', 'await'
  ]);

  while (i < len) {
    const ch = code[i];
    if (ch === '/' && code[i + 1] === '/') { i += 2; while (i < len && code[i] !== '\n') i++; continue; }
    if (ch === '/' && code[i + 1] === '*') { i += 2; while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++; i += 2; continue; }
    if (ch === '/' && regexAllowedBefore.has(prevToken)) {
      i++; let inClass = false;
      while (i < len) {
        const c = code[i];
        if (c === '\\') { i += 2; continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) { i++; break; }
        else if (c === '\n') break;
        i++;
      }
      while (i < len && /[a-zA-Z]/.test(code[i])) i++;
      prevToken = 'R';
      continue;
    }
    if (ch === '`') {
      const start = i; i++; let raw = '', hasExpr = false;
      while (i < len) {
        const c = code[i];
        if (c === '\\') { raw += c + (code[i + 1] || ''); i += 2; continue; }
        if (c === '$' && code[i + 1] === '{') {
          hasExpr = true; i += 2; let depth = 1;
          while (i < len && depth > 0) {
            const tc = code[i];
            if (tc === '\\') { i += 2; continue; }
            if (tc === '{') depth++;
            else if (tc === '}') depth--;
            else if (tc === '"' || tc === "'") {
              const q = tc; i++;
              while (i < len) { if (code[i] === '\\') { i += 2; continue; } if (code[i] === q) { i++; break; } i++; }
              continue;
            }
            i++;
          }
          continue;
        }
        if (c === '`') { i++; break; }
        raw += c; i++;
      }
      if (!hasExpr && (cjkRe.test(raw) || uEscCjkRe.test(raw))) {
        const ctxBefore = code.slice(Math.max(0, start - 30), start);
        const ctxAfter = code.slice(i, Math.min(len, i + 10));
        if (!unsafeBeforeRe.test(ctxBefore) && !unsafeAfterRe.test(ctxAfter)) {
          const decoded = decodeJsString(raw);
          const tr = lookupTranslation(decoded);
          if (tr && tr !== decoded) {
            parts.push(code.slice(lastEmit, start), encodeJsString('`', tr));
            lastEmit = i; replacedCount++;
          }
        }
      }
      prevToken = 'S';
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch, start = i; i++; let raw = '';
      while (i < len) {
        const c = code[i];
        if (c === '\\') { raw += c + (code[i + 1] || ''); i += 2; continue; }
        if (c === quote) { i++; break; }
        raw += c; i++;
      }
      const ctxBefore = code.slice(Math.max(0, start - 30), start);
      // guard JSON.parse string literals from downstream regex passes
      if (/JSON\.parse\(\s*$/.test(ctxBefore)) {
        const guardIdx = jsonGuards.length;
        jsonGuards.push(code.slice(start, i));
        parts.push(code.slice(lastEmit, start), `__VIVO_JSON_PARSE_GUARD_${guardIdx}__`);
        lastEmit = i;
      } else if (cjkRe.test(raw) || uEscCjkRe.test(raw)) {
        const ctxAfter = code.slice(i, Math.min(len, i + 10));
        if (!unsafeBeforeRe.test(ctxBefore) && !unsafeAfterRe.test(ctxAfter)) {
          const decoded = decodeJsString(raw);
          const tr = lookupTranslation(decoded);
          if (tr && tr !== decoded) {
            parts.push(code.slice(lastEmit, start), encodeJsString(quote, tr));
            lastEmit = i; replacedCount++;
          }
        }
      }
      prevToken = 'S';
      continue;
    }
    if (/[a-zA-Z_$]/.test(ch)) {
      let id = ch; i++;
      while (i < len && /[a-zA-Z0-9_$]/.test(code[i])) { id += code[i]; i++; }
      prevToken = id;
      continue;
    }
    if (!/\s/.test(ch)) prevToken = ch;
    i++;
  }

  let out = (replacedCount === 0 && jsonGuards.length === 0) ? code : parts.join('') + code.slice(lastEmit);

  // second pass on direct UI call/property literals & concatenated Vue text fragments
  const uiLitRe = /(_v\(|title:|label:|placeholder:|defaultHeader:|defaultDesc:|desc:|description:|explain:|linkTitle:|subTitle:|tips?:|content:|message:|msg:|confirmButtonText:|cancelButtonText:|okText:|cancelText:|emptyText:|tooltip:|\?\s*|:\s*|\+\s*)(['"])((?:\\.|(?!\2).)*?)\2/g;
  out = out.replace(uiLitRe, (full, pfx, q, raw) => {
    if (!cjkRe.test(raw) && !uEscCjkRe.test(raw)) return full;
    const decoded = decodeJsString(raw);
    const tr = lookupTranslation(decoded);
    if (tr && tr !== decoded) {
      replacedCount++;
      return pfx + encodeJsString(q, tr);
    }
    return full;
  });

  // third pass: targeted template literals containing ${...} (sync banner & mixed Vi-Zh strings)
  const templatePatches = [
    [
      /`开启以下设备的(\$\{[^}]+\})同步开关，实现多端(\$\{[^}]+\})自动同步：!@#(\$\{[^}]+\})。!@#(\$\{[^}]+\})`/g,
      '`Bật công tắc đồng bộ của $1 trên thiết bị sau để tự động đồng bộ $2 đa thiết bị: !@#$3.!@#$4`'
    ],
    [
      /`(\$\{[^}]*?"Vĩnh viễn":"?"\})删除 (\$\{[^}]+\}) 张连拍照片？`/g,
      (_, cond, cnt) => '`Xóa ' + cond.replace('"Vĩnh viễn"', '"vĩnh viễn "') + cnt + ' ảnh chụp liên tiếp?`'
    ],
    [
      /`从电脑、云端及其他同步设备中(\$\{[^}]*?"Vĩnh viễn":"?"\})删除 (\$\{[^}]+\}) 张连拍照片？`/g,
      (_, cond, cnt) => '`Xóa ' + cond.replace('"Vĩnh viễn"', '"vĩnh viễn "') + cnt + ' ảnh chụp liên tiếp khỏi PC, Cloud và các thiết bị đồng bộ khác?`'
    ],
    [
      /`备份与恢复(\$\{[^`]+?\})数据`/g,
      '`Sao lưu & khôi phục dữ liệu $1`'
    ],
    [
      /`“(\$\{[^`]+?\})”数据备份(\$\{[^`]+?\})`/g,
      '`Sao lưu dữ liệu “$1” $2`'
    ],
    [
      /`“(\$\{[^`]+?\})”数据恢复(\$\{[^`]+?\})`/g,
      '`Khôi phục dữ liệu “$1” $2`'
    ],
    [
      /`此(\$\{[^}]+\})将在“最近删除”保留(\$\{[^}]+\})天。`/g,
      '`$1 này sẽ được giữ trong "Thùng rác" $2 ngày.`'
    ],
    [
      /`所选(\$\{[^}]+\})将在“最近删除”保留(\$\{[^}]+\})天。`/g,
      '`$1 đã chọn sẽ được giữ trong "Thùng rác" $2 ngày.`'
    ],
    [
      /0===?([a-zA-Z0-9_.]+)\?"Tạo Album mới":`新建相册\(\$\{([^}]+)\}\)`/g,
      '0==$1?"Album mới":`Album mới (${$2})`'
    ],
    [
      /`新建相册\((\$\{[^}]+\})\)`/g,
      '`Album mới ($1)`'
    ],
    [
      /`新建笔记\((\$\{[^}]+\})\)`/g,
      '`Ghi chú mới ($1)`'
    ],
    [
      /`新建文件夹\((\$\{[^}]+\})\)`/g,
      '`Thư mục mới ($1)`'
    ],
    [
      /`正在转文本 (\$\{[^}]+\})%`/g,
      '`Đang chuyển văn bản $1%`'
    ],
    [
      /`正在转文本、文本整理 (\$\{[^}]+\})%`/g,
      '`Đang chuyển & chỉnh lý văn bản $1%`'
    ],
    [
      /`正在生成文本整理 (\$\{[^}]+\})%`/g,
      '`Đang chỉnh lý văn bản $1%`'
    ],
    [
      /`，已存为“(\$\{[^}]+\})”`/g,
      '`, đã lưu thành “$1”`'
    ],
    [
      /`使用 USB 连接或扫码连接(\$\{[^}]+\})与电脑。`/g,
      '`Dùng cáp USB hoặc quét mã QR để kết nối $1 với PC.`'
    ],
    [
      /`仅与(\$\{[^}]+\})协同`/g,
      '`Chỉ phối hợp với $1`'
    ],
    [
      /`当前已存在此(\$\{[^}]+\})，是否用正在(\$\{[^}]+\})的(\$\{[^}]+\})替换它？`/g,
      '`Đã tồn tại $1 này. Thay thế bằng $3 đang $2?`'
    ],
    [
      /`正在导入 (\$\{[^}]+\})\/(\$\{[^}]+\}) 个项目至相册`/g,
      '`Đang nhập $1/$2 mục vào Album`'
    ],
    [
      /`已成功导入 (\$\{[^}]+\}) 项`/g,
      '`Đã nhập thành công $1 mục`'
    ],
    [
      /`已移动 (\$\{[^}]+\}) 项至“(\$\{[^}]+\})”`/g,
      '`Đã di chuyển $1 mục tới “$2”`'
    ],
    [
      /`已复制 (\$\{[^}]+\}) 项至“(\$\{[^}]+\})”`/g,
      '`Đã sao chép $1 mục tới “$2”`'
    ],
    [
      /`包含“<em>(\$\{[^}]+\})<\/em>”内容的录音`/g,
      '`Bản ghi âm chứa “<em>$1</em>”`'
    ],
    [
      /`(\$\{[^}]+\}) 至 (\$\{[^}]+\})`/g,
      '`$1 đến $2`'
    ],
    [
      /`(\$\{[^}]+\})周年-(\$\{[^}]+\})`/g,
      '`Kỷ niệm $1 năm - $2`'
    ],
    [
      /`(\$\{[^}]+\})的(\$\{[^}]+\})岁生日`/g,
      '`Sinh nhật lần thứ $2 của $1`'
    ],
    [
      /`(\$\{[^}]+\})天(\$\{[^}]+\})`/g,
      '`$1 ngày $2`'
    ],
    [
      /<span>正在导入<\/span>/g,
      '<span>Đang nhập</span>'
    ],
    [
      /`自动备份(\$\{[^}]+\})照片`/g,
      '`Tự động sao lưu ảnh trên $1`'
    ],
    [
      /`已备份(\$\{[^}]+\})个图片\/视频，还有(\$\{[^}]+\})个未备份`/g,
      '`Đã sao lưu $1 ảnh/video, còn $2 chưa sao lưu`'
    ],
    [
      /`有(\$\{[^}]+\})个图片\/视频未备份`/g,
      '`Có $1 ảnh/video chưa sao lưu`'
    ],
    [
      /`已备份<span class="backup-success-txt">(\$\{[^}]+\})<\/span>个图片\/视频`/g,
      '`Đã sao lưu <span class="backup-success-txt">$1</span> ảnh/video`'
    ],
    [
      /`，(\$\{[^}]+\})个备份失败`/g,
      '`, $1 sao lưu thất bại`'
    ],
    [
      /`已备份<span class="backup-error-txt">(\$\{[^}]+\})<\/span>个，未备份<span class="backup-error-txt">(\$\{[^}]+\})<\/span>个`/g,
      '`Đã sao lưu <span class="backup-error-txt">$1</span>, chưa sao lưu <span class="backup-error-txt">$2</span>`'
    ],
    [
      /`正在备份\((\$\{[^}]+\})\/(\$\{[^}]+\})\)`/g,
      '`Đang sao lưu ($1/$2)`'
    ],
    [
      /`正在备份(\$\{[^}]+\})\/(\$\{[^}]+\})个`/g,
      '`Đang sao lưu $1/$2`'
    ],
    [
      /`正在保存已备份信息 (\$\{[^}]+\})%`/g,
      '`Đang lưu thông tin sao lưu $1%`'
    ],
    [
      /`已备份完成 (\$\{[^}]+\})，预计还剩(\$\{[^}]+\})。`/g,
      '`Đã sao lưu $1, dự kiến còn $2.`'
    ],
    [
      /`从套件、云端及其他同步设备中永久删除 (\$\{[^}]+\}) 张连拍照片？`/g,
      '`Xóa vĩnh viễn $1 ảnh chụp liên tiếp khỏi Office Suite, Cloud và các thiết bị đồng bộ khác?`'
    ],
    [
      /`永久删除 (\$\{[^}]+\}) 张连拍照片？`/g,
      '`Xóa vĩnh viễn $1 ảnh chụp liên tiếp?`'
    ],
    [
      /`农历每年\((\$\{[^}]+\})(\$\{[^}]+\})\)`/g,
      '`Âm lịch hằng năm ($1 $2)`'
    ],
    [
      /`(\$\{[^}]+\})年(\$\{[^}]+\})月(\$\{[^}]+\})日(\$\{[^}]+\})`/g,
      '`$4, $3/$2/$1`'
    ],
    [
      /`(\$\{[^}]+\})月(\$\{[^}]+\})日`/g,
      '`$2/$1`'
    ],
    [
      /`(\$\{[^}]+\}) (\$\{[^}]+\})接收成功，`/g,
      '`Đã nhận thành công $1 $2, `'
    ],
    [
      /`(\$\{[^}]+\}) (\$\{[^}]+\})接收失败`/g,
      '`Nhận thất bại $1 $2`'
    ],
    [
      /`来自(\$\{[^}]+\})的`/g,
      '`Từ $1 `'
    ],
    [
      /`电脑与(\$\{[^}]+\})连接异常`/g,
      '`Kết nối giữa PC và $1 bất thường`'
    ]
  ];
  for (const [re, rep] of templatePatches) {
    const before = out;
    out = out.replace(re, rep);
    if (out !== before) replacedCount++;
  }

  // fourth pass: refine already-Vietnamese hardcoded strings in JS bundles (exact quoted literals)
  const viShortRefinements = [
    ['"Thay đổi"', '"Đổi"'],
    ['"Ghi chú Origin"', '"Ghi chú"'],
    ['"Trình ghi âm"', '"Ghi âm"'],
    ['"Chia sẻ máy ảnh"', '"Chia sẻ camera"'],
    ['"Phản chiếu điện thoại"', '"Chiếu màn hình"'],
    ['"Đã xóa gần đây"', '"Thùng rác"'],
    ['"Đã xoá gần đây"', '"Thùng rác"'],
    ['"Chặn làm phiền"', '"Chặn spam"'],
    ['"Ba mươi"', '"30"'],
    ['\'Thay đổi\'', '\'Đổi\''],
    ['\'Ghi chú Origin\'', '\'Ghi chú\''],
    ['\'Trình ghi âm\'', '\'Ghi âm\''],
    ['\'Chia sẻ máy ảnh\'', '\'Chia sẻ camera\''],
    ['\'Phản chiếu điện thoại\'', '\'Chiếu màn hình\''],
    ['\'Đã xóa gần đây\'', '\'Thùng rác\''],
    ['\'Đã xoá gần đây\'', '\'Thùng rác\''],
    ['\'Chặn làm phiền\'', '\'Chặn spam\''],
    ['\'Ba mươi\'', '\'30\'']
  ];
  for (const [fromLit, toLit] of viShortRefinements) {
    if (out.includes(fromLit)) {
      out = out.split(fromLit).join(toLit);
      replacedCount++;
    }
  }
  const beforeTrimmed = out;
  out = out.replace(/(["'])((?:\\n|\s)*)Thay đổi((?:\\n|\s)*)\1/g, '$1$2Đổi$3$1');
  out = out.replace(/(["'])((?:\\n|\s)*)Đã x[oó]a gần đây((?:\\n|\s)*)\1/g, '$1$2Thùng rác$3$1');
  out = out.replace(/trong "Đã xóa gần đây"/g, 'trong "Thùng rác"');
  if (out !== beforeTrimmed) replacedCount++;

  // fifth pass: replace China holiday tables & China work/free schedule with Vietnam calendar (from HolidayCountPro)
  if (out.includes('lfestival') || out.includes('getWorkOrFreeDay(')) {
    const vnFestivalObj = JSON.stringify({
      '1-1': { title: 'Tết Dương lịch' },
      '2-14': { title: 'Lễ Tình nhân (Valentine)' },
      '2-27': { title: 'Ngày Thầy thuốc Việt Nam' },
      '3-8': { title: 'Quốc tế Phụ nữ' },
      '3-26': { title: 'Ngày thành lập Đoàn TNCS' },
      '4-1': { title: 'Cá tháng Tư' },
      '4-21': { title: 'Ngày Sách và Văn hóa đọc' },
      '4-22': { title: 'Ngày Trái Đất' },
      '4-30': { title: 'Ngày Giải phóng miền Nam' },
      '5-1': { title: 'Quốc tế Lao động' },
      '6-1': { title: 'Quốc tế Thiếu nhi' },
      '6-28': { title: 'Ngày Gia đình Việt Nam' },
      '7-27': { title: 'Ngày Thương binh Liệt sĩ' },
      '9-2': { title: 'Quốc khánh' },
      '10-10': { title: 'Ngày Giải phóng Thủ đô' },
      '10-13': { title: 'Ngày Doanh nhân Việt Nam' },
      '10-20': { title: 'Ngày Phụ nữ Việt Nam' },
      '10-31': { title: 'Halloween' },
      '11-11': { title: 'Ngày Độc thân 11/11' },
      '11-19': { title: 'Quốc tế Nam giới' },
      '11-20': { title: 'Ngày Nhà giáo Việt Nam' },
      '12-22': { title: 'Ngày thành lập Quân đội Nhân dân' },
      '12-25': { title: 'Giáng sinh' },
      '12-31': { title: 'Đêm Giao thừa dương lịch' }
    });
    const vnLfestivalObj = JSON.stringify({
      '12-30': { title: 'Giao thừa' },
      '1-1': { title: 'Tết Nguyên Đán' },
      '1-15': { title: 'Rằm tháng Giêng' },
      '3-3': { title: 'Tết Hàn Thực' },
      '3-10': { title: 'Giỗ Tổ Hùng Vương' },
      '5-5': { title: 'Tết Đoan Ngọ' },
      '7-15': { title: 'Lễ Vu Lan' },
      '8-15': { title: 'Tết Trung Thu' },
      '12-23': { title: 'Ông Công Ông Táo' }
    });
    const beforeCal = out;
    // object-literal form: festival:{...},lfestival:{...}
    out = out.replace(
      /festival:\{(?:[^{}]|\{[^{}]*\})*\},lfestival:\{(?:[^{}]|\{[^{}]*\})*\}/g,
      `festival:${vnFestivalObj},lfestival:${vnLfestivalObj}`
    );
    // class-field assignment form: t.festival={...},t.lfestival={...}
    out = out.replace(
      /([a-zA-Z_$][\w$]*)\.festival=\{(?:[^{}]|\{[^{}]*\})*\},\1\.lfestival=\{(?:[^{}]|\{[^{}]*\})*\}/g,
      `$1.festival=${vnFestivalObj},$1.lfestival=${vnLfestivalObj}`
    );
    // replace Thanksgiving-only check to also include Black Friday (4th Friday of November)
    out = out.replace(
      /([a-zA-Z_$][\w$]*)&&11===\1&&4===([a-zA-Z_$][\w$]*)&&4===([a-zA-Z_$][\w$]*)&&\(([a-zA-Z_$][\w$]*)="(?:Lễ Tạ ơn|感恩节)"\)/g,
      '$1&&11===$1&&4===$2&&5===$3&&($4="Black Friday")'
    );
    // replace China statutory work/free days with Vietnam official public holidays
    out = out.replace(
      /getWorkOrFreeDay\(([a-zA-Z_$][\w$]*),([a-zA-Z_$][\w$]*),([a-zA-Z_$][\w$]*)\)\{[^{}]*forEach\([^)]*=>\{[^{}]*\}\)[^{}]*forEach\([^)]*=>\{[^{}]*\}\)[^{}]*\}/g,
      'getWorkOrFreeDay($1,$2,$3){if(!$1)return"";var _p=String($1).split("."),_y=Number(_p[0]),_d=Number(_p[1]);if(!_y||!_d)return"";var _t=new Date(_y,0,_d),_m=_t.getMonth()+1,_day=_t.getDate();if((_m===1&&_day===1)||(_m===4&&_day===30)||(_m===5&&_day===1)||(_m===9&&_day===2))return"Nghỉ";try{var _lu=this.solar2lunar(_y,_m,_day);if(_lu&&!_lu.isLeap&&((_lu.lMonth===3&&_lu.lDay===10)||(_lu.lMonth===1&&_lu.lDay>=1&&_lu.lDay<=5)))return"Nghỉ"}catch(_e){}return""}'
    );
    // clear all 24 Chinese solar terms so only Vietnam & international holidays appear
    const emptySolarTerms = JSON.stringify(Array(24).fill(''));
    out = out.replace(/solarTerm:\[[^\]]*\]/g, `solarTerm:${emptySolarTerms}`);
    out = out.replace(/([a-zA-Z_$][\w$]*)\.solarTerm=\[[^\]]*\]/g, `$1.solarTerm=${emptySolarTerms}`);
    if (out !== beforeCal) replacedCount++;
  }

  if (jsonGuards.length > 0) {
    let restoredCount = 0;
    out = out.replace(/__VIVO_JSON_PARSE_GUARD_(\d+)__/g, (_, idx) => {
      restoredCount++;
      return jsonGuards[Number(idx)];
    });
    if (restoredCount !== jsonGuards.length) {
      throw new Error(`JSON guard mismatch: expected ${jsonGuards.length}, restored ${restoredCount}`);
    }
  }
  return { code: out, replacedCount };
}

let filesPatched = 0, stringsReplaced = 0;
for (const { path: p, node } of allFiles) {
  if (node.unpacked || shouldSkipFile(p)) continue;

  if (p.endsWith('.css')) {
    let css = readAsarFile(p).toString('utf8');
    let nextCss = css;
    if (nextCss.includes('.list-text-explain') && nextCss.includes('white-space:nowrap')) {
      nextCss = nextCss.replace(
        /(\.list-text-explain[^{]*\{[^}]*?)white-space:nowrap/g,
        '$1white-space:normal;overflow-wrap:break-word;text-overflow:unset'
      );
    }
    if (nextCss.includes('.upload .upload-wrapper .upload-btn')) {
      nextCss = nextCss.replace(
        /(\.upload \.upload-wrapper \.upload-btn[^{]*\{[^}]*?)width:92px/g,
        '$1width:auto;min-width:92px;padding:0 12px;white-space:nowrap;flex-shrink:0'
      );
      nextCss = nextCss.replace(
        /(\.upload \.support-type[^{]*\{[^}]*?)\}/g,
        '$1;min-width:0;white-space:normal;overflow-wrap:break-word}'
      );
    }
    if (nextCss !== css) {
      replacements.set(p, Buffer.from(nextCss, 'utf8'));
      filesPatched++;
    }
    continue;
  }

  if (p.endsWith('.html')) {
    let html = readAsarFile(p).toString('utf8');
    let changed = false;
    if (html.includes('vivo办公套件')) { html = html.replaceAll('vivo办公套件', 'vivo Office Suite'); changed = true; }
    if (html.includes('模块分享预览')) { html = html.replaceAll('模块分享预览', 'Xem trước chia sẻ'); changed = true; }
    const injectTargets = [
      relFromRenderer('index.html'),
      relFromRenderer('child-window.html'),
      relFromRenderer('module-share-preview.html')
    ];
    if (injectTargets.includes(p)) {
      if (!html.includes('vi_runtime_l10n.js')) {
        html = html.replace('</head>', '<script src="vi_runtime_l10n.js"></script></head>');
        changed = true;
      }
    }
    if (changed) { replacements.set(p, Buffer.from(html, 'utf8')); filesPatched++; }
  } else if (p.endsWith('.js')) {
    const isMain = p === relFromRenderer('main.js');
    if (isMain) {
      // keep Electron main.js safe from broad regexes; only patch exact tray fallback literals and append web-contents hook
      let mainCode = readCleanMainFromBackup(p) || readAsarFile(p).toString('utf8');
      mainCode = mainCode.replace(/\r?\n?;(?:\(function\(\)|\(\(\)=>)\{if\(global\.__VIVO_VI_WEBCONTENTS_HOOK__\)return;[\s\S]*?\}\)\(\);\r?\n?$/, '');
      const trayVi = (zh, defVi) => (fullMap.get(zh) || defVi).normalize('NFC');
      let trayPatched = 0;
      const trayRules = [
        [/(\.menuSuiteEncryptionLock\)\s*\|\|\s*)(['"])加密锁定\2/g, trayVi('加密锁定', 'Khóa mã hóa')],
        [/(\.winRightMenuTitle1\s*:\s*)(['"])打开主窗口\2/g, trayVi('打开主窗口', 'Mở cửa sổ chính')],
        [/(\.winRightMenuTitle2\s*:\s*)(['"])退出应用\2/g, trayVi('退出应用', 'Thoát ứng dụng')],
        [/(\.winRightMenuTitle3\s*:\s*)(['"])vivo办公套件\2/g, trayVi('vivo办公套件', 'vivo Office Suite')]
      ];
      for (const [re, viText] of trayRules) {
        const next = mainCode.replace(re, (_, pfx) => { trayPatched++; return pfx + JSON.stringify(viText); });
        mainCode = next;
      }
      const hookSnippet = `\n;(()=>{if(global.__VIVO_VI_WEBCONTENTS_HOOK__)return;global.__VIVO_VI_WEBCONTENTS_HOOK__=true;try{const {app}=require("electron"),fs=require("fs"),path=require("path");let cached=null;const getCode=()=>{if(cached!==null)return cached;try{cached=fs.readFileSync(path.join(__dirname,"vi_runtime_l10n.js"),"utf8");}catch(e){cached="";}return cached;};if(app&&typeof app.on==="function"){app.on("web-contents-created",(_,wc)=>{const inject=()=>{try{if(!wc||wc.isDestroyed())return;const url=wc.getURL()||"";if(!/^https?:\\/\\//i.test(url))return;const code=getCode();if(code)wc.executeJavaScript(code,true).catch(()=>{});}catch(e){}};wc.on("dom-ready",inject);wc.on("did-finish-load",inject);wc.on("did-navigate-in-page",inject);});}}catch(e){}})();\n`;
      const patchedMain = mainCode + hookSnippet;
      new vm.Script(patchedMain);
      replacements.set(p, Buffer.from(patchedMain, 'utf8'));
      filesPatched++;
      stringsReplaced += 1 + trayPatched;
      continue;
    }
    let code = readAsarFile(p).toString('utf8');
    let splitReplacedCount = 0;
    if (splitLocaleReplacements.length > 0 && code.includes('JSON.parse(')) {
      for (const rep of splitLocaleReplacements) {
        if (code.includes(rep.from)) {
          code = code.split(rep.from).join(rep.to);
          splitReplacedCount++;
        }
      }
    }
    const hasViRefine = code.includes('Thay đổi') || code.includes('Ghi chú Origin') || code.includes('Trình ghi âm') || code.includes('Chia sẻ máy ảnh') || code.includes('Phản chiếu điện thoại') || code.includes('Đã xóa gần đây') || code.includes('Đã xoá gần đây') || code.includes('Chặn làm phiền') || code.includes('Ba mươi') || code.includes('lfestival') || code.includes('getWorkOrFreeDay(');
    if (!cjkRe.test(code) && !uEscCjkRe.test(code) && !hasViRefine && splitReplacedCount === 0) continue;
    const { code: patched, replacedCount } = patchJsCode(code);
    const totalReplaced = replacedCount + splitReplacedCount;

    if (totalReplaced > 0) {
      new vm.Script(patched);
      if (patched.includes('JSON.parse(')) {
        verifyAllJsonParseLiterals(patched, p);
      }
      replacements.set(p, Buffer.from(patched, 'utf8'));
      filesPatched++;
      stringsReplaced += totalReplaced;
    }
  }
}

console.log(`[OK] Da va tinh ${filesPatched} file (${stringsReplaced} chuoi JS/HTML, 100% hop le cu phap)`);

// 8. Repack ASAR with updated offsets and SHA-256 integrity
function computeIntegrity(buf, blockSize = 4194304) {
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const blocks = [];
  for (let off = 0; off < buf.length; off += blockSize) {
    blocks.push(crypto.createHash('sha256').update(buf.subarray(off, Math.min(off + blockSize, buf.length))).digest('hex'));
  }
  if (blocks.length === 0) blocks.push(crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex'));
  return { algorithm: 'SHA256', hash, blockSize, blocks };
}

const newHeader = JSON.parse(JSON.stringify(origHeader));
let rendererFilesNode = newHeader;
if (rendererDir && rendererDir !== '.') {
  for (const part of rendererDir.split('/')) {
    if (!rendererFilesNode.files) rendererFilesNode.files = {};
    if (!rendererFilesNode.files[part]) rendererFilesNode.files[part] = { files: {} };
    rendererFilesNode = rendererFilesNode.files[part];
  }
}
const electronFiles = rendererFilesNode.files;
const hasIntegrity = Boolean(electronFiles['index.html'] && electronFiles['index.html'].integrity);
electronFiles['vi_runtime_l10n.js'] = {
  size: runtimeScriptBuf.length,
  offset: '0',
  ...(hasIntegrity ? { integrity: computeIntegrity(runtimeScriptBuf) } : {})
};
replacements.set(relFromRenderer('vi_runtime_l10n.js'), runtimeScriptBuf);

const entries = [];
function collect(oNode, nNode, prefix = '') {
  if (nNode.files) {
    for (const k of Object.keys(nNode.files)) {
      collect(oNode ? oNode.files[k] : null, nNode.files[k], prefix ? `${prefix}/${k}` : k);
    }
  } else if (!nNode.unpacked && nNode.offset !== undefined) {
    entries.push({
      path: prefix,
      origOffset: oNode ? Number(oNode.offset) : Number.MAX_SAFE_INTEGER,
      origSize: oNode ? Number(oNode.size) : 0,
      newNode: nNode
    });
  }
}
collect(origHeader, newHeader);
entries.sort((a, b) => a.origOffset - b.origOffset);

let curOffset = 0;
for (const e of entries) {
  const rep = replacements.get(e.path);
  e.newNode.offset = String(curOffset);
  if (rep) {
    e.newNode.size = rep.length;
    if (e.newNode.integrity) e.newNode.integrity = computeIntegrity(rep, e.newNode.integrity.blockSize || 4194304);
    curOffset += rep.length;
  } else {
    curOffset += e.origSize;
  }
}

const hdrJsonBuf = Buffer.from(JSON.stringify(newHeader), 'utf8');
const padLen = (4 - (hdrJsonBuf.length % 4)) % 4;
const headerObjSize = 4 + hdrJsonBuf.length + padLen;
const headerSize = 4 + headerObjSize;
const pfxBuf = Buffer.alloc(16);
pfxBuf.writeUInt32LE(4, 0);
pfxBuf.writeUInt32LE(headerSize, 4);
pfxBuf.writeUInt32LE(headerObjSize, 8);
pfxBuf.writeUInt32LE(hdrJsonBuf.length, 12);

const outFd = fs.openSync(tempOutPath, 'w');
fs.writeSync(outFd, pfxBuf);
fs.writeSync(outFd, hdrJsonBuf);
if (padLen > 0) fs.writeSync(outFd, Buffer.alloc(padLen));

const copyBuf = Buffer.allocUnsafe(4 * 1024 * 1024);
for (const e of entries) {
  const rep = replacements.get(e.path);
  if (rep) {
    fs.writeSync(outFd, rep);
  } else {
    let rem = e.origSize, pos = origBaseOffset + e.origOffset;
    while (rem > 0) {
      const n = fs.readSync(inFd, copyBuf, 0, Math.min(rem, copyBuf.length), pos);
      fs.writeSync(outFd, copyBuf, 0, n);
      pos += n; rem -= n;
    }
  }
}
fs.closeSync(outFd);
fs.closeSync(inFd);

console.log(`[OK] Da dong goi xong file tam: ${tempOutPath} (${(fs.statSync(tempOutPath).size / 1024 / 1024).toFixed(2)} MB)`);
moduleReport.push({
  module: 'Core Electron UI (app.asar)',
  status: 'OK',
  detail: `${totalLocaleKeysPatched} khoa locale, ${filesPatched} file`
});

// 9. Patch embedded Qt vi-VN.qm (with polished strings) in vivoScreen / PCMode / vCamera_core
const MIRROR_POLISH_MAP = {
  'Ảnh chụp màn hình trên điện thoại': 'Chụp màn hình điện thoại',
  'Ảnh chụp màn hình PC': 'Chụp màn hình PC',
  'Ghim cửa sổ phản chiếu lên đầu': 'Luôn hiển thị trên cùng',
  'Tự động ẩn thanh tiêu đề và thanh điều hướng ảo': 'Tự ẩn thanh tiêu đề & điều hướng ảo',
  'Ẩn thông báo, cuộc gọi đến, Trung tâm điều khiển và thanh trạng thái': 'Ẩn thông báo, cuộc gọi, trung tâm điều khiển & thanh trạng thái',
  'Thoát hiển thị sống động toàn màn hình': 'Thoát toàn màn hình',
  'Hiển thị sống động toàn màn hình': 'Toàn màn hình',
  'Thiết bị xuất âm thanh': 'Đầu ra âm thanh'
};

function rebuildPolishedQm(qmBuf, polishMap) {
  const chunks = [];
  let pos = 16;
  let hashesIdx = -1;
  let msgsIdx = -1;
  while (pos + 5 <= qmBuf.length) {
    const tag = qmBuf[pos];
    const ln = qmBuf.readUInt32BE(pos + 1);
    const payload = qmBuf.subarray(pos + 5, pos + 5 + ln);
    if (tag === 0x42) hashesIdx = chunks.length;
    if (tag === 0x69) msgsIdx = chunks.length;
    chunks.push({ tag, payload });
    pos += 5 + ln;
  }
  if (msgsIdx === -1) return { buf: qmBuf, replaced: 0 };

  const oldMsgPayload = chunks[msgsIdx].payload;
  const newParts = [];
  const offsetMap = new Map();
  let r = 0, newOff = 0, replaced = 0;

  while (r < oldMsgPayload.length) {
    const entryStartOld = r;
    const entryStartNew = newOff;
    offsetMap.set(entryStartOld, entryStartNew);

    while (r < oldMsgPayload.length) {
      const t = oldMsgPayload[r++];
      if (t === 1) {
        newParts.push(Buffer.from([1]));
        newOff += 1;
        break;
      }
      if (t === 5) {
        newParts.push(Buffer.from([5]), oldMsgPayload.subarray(r, r + 4));
        r += 4; newOff += 5;
        continue;
      }
      const l = oldMsgPayload.readUInt32BE(r);
      r += 4;
      const body = oldMsgPayload.subarray(r, r + l);
      r += l;

      if (t === 3) {
        const nfc = Buffer.from(body).swap16().toString('utf16le').normalize('NFC');
        if (Object.prototype.hasOwnProperty.call(polishMap, nfc)) {
          const newBe = Buffer.from(polishMap[nfc], 'utf16le').swap16();
          const hdr = Buffer.alloc(5);
          hdr[0] = 3;
          hdr.writeUInt32BE(newBe.length, 1);
          newParts.push(hdr, newBe);
          newOff += 5 + newBe.length;
          replaced++;
          continue;
        }
      }
      const hdr = Buffer.alloc(5);
      hdr[0] = t;
      hdr.writeUInt32BE(body.length, 1);
      newParts.push(hdr, body);
      newOff += 5 + body.length;
    }
  }

  chunks[msgsIdx].payload = Buffer.concat(newParts);

  // Remap 0x42 hash-table offsets into the rebuilt 0x69 messages section
  if (hashesIdx !== -1 && replaced > 0) {
    const oldH = chunks[hashesIdx].payload;
    const newH = Buffer.from(oldH);
    for (let i = 0; i + 8 <= newH.length; i += 8) {
      const oldOff = newH.readUInt32BE(i + 4);
      const mapped = offsetMap.get(oldOff);
      if (mapped === undefined) throw new Error(`Missing 0x42 offset mapping for ${oldOff}`);
      newH.writeUInt32BE(mapped, i + 4);
    }
    chunks[hashesIdx].payload = newH;
  }

  const outParts = [qmBuf.subarray(0, 16)];
  for (const c of chunks) {
    const h = Buffer.alloc(5);
    h[0] = c.tag;
    h.writeUInt32BE(c.payload.length, 1);
    outParts.push(h, c.payload);
  }
  return { buf: Buffer.concat(outParts), replaced };
}

function getPeIdentity(buf) {
  let stamp = 0;
  try {
    if (buf.length > 0x40 && buf[0] === 0x4d && buf[1] === 0x5a) {
      const peOff = buf.readUInt32LE(0x3c);
      if (peOff + 12 <= buf.length && buf.toString('ascii', peOff, peOff + 4) === 'PE\0\0') {
        stamp = buf.readUInt32LE(peOff + 8);
      }
    }
  } catch {}
  return `${buf.length}:${stamp}`;
}

function loadMirrorMeta(metaPath) {
  try {
    return fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : {};
  } catch {
    return {};
  }
}

function patchQtBinaryInPlace(relPath) {
  const fullPath = path.join(installDir, relPath);
  if (!fs.existsSync(fullPath)) return;

  const bakDir = path.join(installDir, '_backup_mirror');
  fs.mkdirSync(bakDir, { recursive: true });
  const baseName = path.basename(relPath);
  const bakFile = path.join(bakDir, baseName);
  const metaPath = path.join(bakDir, 'mirror_meta.json');
  const meta = loadMirrorMeta(metaPath);

  const curBuf = fs.readFileSync(fullPath);
  const curPeId = getPeIdentity(curBuf);

  // our in-place Qt .qm patch preserves PE size and TimeDateStamp, so a different PE identity means PC Suite upgraded
  let needRefreshBak = !fs.existsSync(bakFile);
  if (!needRefreshBak) {
    const bakPeId = getPeIdentity(fs.readFileSync(bakFile));
    if (bakPeId !== curPeId) needRefreshBak = true;
  }
  if (needRefreshBak) {
    fs.writeFileSync(bakFile, curBuf);
    console.log(`[Backup] Cap nhat ban sao luu Qt goc (${currentAppVersion}): ${baseName}`);
  }

  // Always build from clean backup so zh-CN.qm slot offsets are intact
  const cleanBuf = fs.readFileSync(bakFile);
  const buf = Buffer.from(cleanBuf);
  const tNeedle = Buffer.from('translations', 'utf16le').swap16();
  const tPos = buf.indexOf(tNeedle);
  if (tPos === -1) return;
  const namesStart = tPos - 6;
  let p = namesStart;
  const names = {};
  while (p + 6 < buf.length) {
    const ln = buf.readUInt16BE(p);
    if (ln === 0 || ln > 60) break;
    const raw = Buffer.from(buf.subarray(p + 6, p + 6 + ln * 2)).swap16().toString('utf16le');
    if (!/^[\x20-\x7e]+$/.test(raw)) break;
    names[raw] = p - namesStart;
    p += 6 + ln * 2;
  }
  const sStart = p, sEnd = Math.min(buf.length, p + 4096);
  function getNode(name) {
    if (names[name] === undefined) return null;
    const k = Buffer.alloc(4); k.writeUInt32BE(names[name], 0);
    const pos = buf.indexOf(k, sStart);
    if (pos === -1 || pos >= sEnd) return null;
    return { pos, flags: buf.readUInt16BE(pos + 4), doff: buf.readUInt32BE(pos + 10) };
  }

  const viNode = getNode('vi-VN.qm');
  const zhNode = getNode('zh-CN.qm');
  const zh2Node = getNode('zh-cn.qm');
  if (!viNode || !zhNode) return;

  // Locate qt_resource_data base using QM magic at zh-CN.qm & zh-cn.qm
  const qmMagic = Buffer.from('3cb86418caef9c95cd211cbf60a1bddd', 'hex');
  let dataBase = -1, idx = 0;
  while ((idx = buf.indexOf(qmMagic, idx)) !== -1) {
    const cand = idx - 4 - zhNode.doff;
    if (cand >= 0 && (!zh2Node || buf.subarray(cand + zh2Node.doff + 4, cand + zh2Node.doff + 20).equals(qmMagic))) {
      dataBase = cand;
      break;
    }
    idx += 16;
  }

  let targetMeta = Buffer.from(buf.subarray(viNode.pos + 4, viNode.pos + 14));
  let polishedCount = 0;

  if (dataBase !== -1) {
    const viLen = buf.readUInt32BE(dataBase + viNode.doff);
    const viRaw = buf.subarray(dataBase + viNode.doff + 4, dataBase + viNode.doff + 4 + viLen);
    const viQm = (viNode.flags & 1) ? zlib.inflateSync(viRaw.subarray(4)) : viRaw;
    const { buf: polishedQm, replaced } = rebuildPolishedQm(viQm, MIRROR_POLISH_MAP);
    polishedCount = replaced;

    if (replaced > 0) {
      const comp = zlib.deflateSync(polishedQm, { level: 9 });
      const zhSlotCap = buf.readUInt32BE(dataBase + zhNode.doff);
      const needed = 4 + comp.length;
      if (needed <= zhSlotCap) {
        const slotAbs = dataBase + zhNode.doff;
        buf.writeUInt32BE(needed, slotAbs);
        buf.writeUInt32BE(polishedQm.length, slotAbs + 4);
        comp.copy(buf, slotAbs + 8);
        // Zero-pad remainder of original slot cleanly
        if (needed < zhSlotCap) buf.fill(0, slotAbs + 4 + needed, slotAbs + 4 + zhSlotCap);
        // Build compressed meta pointing to zh-CN.qm's slot (flags = 1)
        targetMeta = Buffer.from(buf.subarray(zhNode.pos + 4, zhNode.pos + 14));
        targetMeta.writeUInt16BE(1, 0);
      }
    }
  }

  targetMeta.copy(buf, zhNode.pos + 4);
  if (zh2Node) targetMeta.copy(buf, zh2Node.pos + 4);
  const tmpBin = fullPath + '.tmp';
  fs.writeFileSync(tmpBin, buf);
  fs.renameSync(tmpBin, fullPath);
  meta[baseName] = {
    relPath,
    appVersion: currentAppVersion,
    peIdentity: curPeId
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
  console.log(`[OK] Da va Qt vi-VN.qm: ${relPath} (tinh chinh ${polishedCount} chuoi)`);
  moduleReport.push({ module: `Qt (${relPath})`, status: 'OK', detail: `tinh chinh ${polishedCount} chuoi` });
}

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

const qtTargets = discoverQtTranslationBinaries(installDir);
for (const rel of qtTargets) {
  try {
    patchQtBinaryInPlace(rel);
  } catch (e) {
    console.warn(`[WARN] Bo qua ${rel}: ${e.message}`);
    moduleReport.push({ module: `Qt (${rel})`, status: 'WARN', detail: e.message });
  }
}

// 10. Patch vivoControl (Remote Control PC / 远控PC) Electron ASAR & Privacy Mode JSON
function polishVivoControlVi(str) {
  return String(str)
    .normalize('NFC')
    .replace(/PC từ xa vivo/g, 'vivo Điều khiển PC từ xa')
    .replace(/PC từ xa/g, 'Điều khiển PC từ xa')
    .replace(/vivo办公套件/g, 'vivo Office Suite');
}

const sortedFullMapKeys = [...fullMap.keys()].sort((a, b) => b.length - a.length);

function translateVivoControlLeaf(zhVal, viVal) {
  if (typeof zhVal !== 'string') return viVal !== undefined ? viVal : zhVal;
  const zTrim = zhVal.trim();
  const zNfc = zTrim.normalize('NFC');
  if (Object.prototype.hasOwnProperty.call(customDict, zTrim)) return customDict[zTrim];
  if (Object.prototype.hasOwnProperty.call(customDict, zNfc)) return customDict[zNfc];
  if (fullMap.has(zhVal)) return fullMap.get(zhVal);
  if (fullMap.has(zTrim)) return fullMap.get(zTrim);
  if (fullMap.has(zNfc)) return fullMap.get(zNfc);
  if (typeof viVal === 'string' && viVal.trim() && !cjkRe.test(viVal)) {
    return polishVivoControlVi(viVal);
  }
  let out = zhVal;
  for (const k of sortedFullMapKeys) {
    if (out.includes(k)) out = out.split(k).join(fullMap.get(k));
  }
  return polishVivoControlVi(out);
}

function mergeVivoControlLocale(zhNode, viNode) {
  if (typeof zhNode === 'string') return translateVivoControlLeaf(zhNode, viNode);
  if (Array.isArray(zhNode)) {
    return zhNode.map((item, idx) => mergeVivoControlLocale(item, Array.isArray(viNode) ? viNode[idx] : undefined));
  }
  if (zhNode && typeof zhNode === 'object') {
    const res = {};
    for (const [k, v] of Object.entries(zhNode)) {
      res[k] = mergeVivoControlLocale(v, viNode && typeof viNode === 'object' ? viNode[k] : undefined);
    }
    return res;
  }
  return zhNode;
}

function replaceInlinedVzhLocale(code, serializedJsonStrLiteral) {
  const marker = 'JSON.parse(\'{"remote":{"VivoRemotePC":"vivo远控PC"';
  let out = code;
  let searchFrom = 0;
  let replaced = 0;
  while (true) {
    const idx = out.indexOf(marker, searchFrom);
    if (idx === -1) break;
    const quoteStart = idx + 'JSON.parse('.length;
    let j = quoteStart + 1;
    let quoteEnd = -1;
    while (j < out.length) {
      const ch = out[j];
      if (ch === '\\') { j += 2; continue; }
      if (ch === '\'') { quoteEnd = j; break; }
      j++;
    }
    if (quoteEnd === -1) break;
    out = out.slice(0, quoteStart) + serializedJsonStrLiteral + out.slice(quoteEnd + 1);
    searchFrom = quoteStart + serializedJsonStrLiteral.length;
    replaced++;
  }
  return { code: out, replaced };
}

function patchVivoControlAsar() {
  const vcAsarPath = path.join(installDir, 'vivoControl', 'resources', 'app.asar');
  if (!fs.existsSync(vcAsarPath)) return;

  checkElectronFuse(path.join(installDir, 'vivoControl', 'vivocontrol.exe'), 'vivocontrol.exe');

  const bakDir = path.join(installDir, '_backup');
  fs.mkdirSync(bakDir, { recursive: true });
  const vcBakPath = path.join(bakDir, 'vivoControl_app.asar');
  const vcMetaPath = path.join(bakDir, 'vivoControl_meta.json');
  const vcExePath = path.join(installDir, 'vivoControl', 'vivocontrol.exe');
  const exeIdentity = fs.existsSync(vcExePath) ? getPeIdentity(fs.readFileSync(vcExePath)) : 'none';

  const openAsarRaw = (asarFile) => {
    const afd = fs.openSync(asarFile, 'r');
    const asb = Buffer.alloc(16);
    fs.readSync(afd, asb, 0, 16, 0);
    const hdrSize = asb.readUInt32LE(4);
    const strSize = asb.readUInt32LE(12);
    const baseOff = 8 + hdrSize;
    const hb = Buffer.alloc(strSize);
    fs.readSync(afd, hb, 0, strSize, 16);
    const hdrObj = JSON.parse(hb.toString('utf8'));
    const readRel = (rel) => {
      const n = getNode(hdrObj, rel);
      if (!n || n.unpacked) return null;
      const b = Buffer.alloc(Number(n.size));
      fs.readSync(afd, b, 0, b.length, baseOff + Number(n.offset));
      return b;
    };
    return { afd, baseOff, hdrObj, readRel };
  };

  let liveIsUnpatched = false;
  try {
    const liveCheck = openAsarRaw(vcAsarPath);
    try {
      const vzhLive = liveCheck.readRel('dist/assets/lang/vzh_rCN.json');
      if (vzhLive) {
        const s = vzhLive.toString('utf8');
        liveIsUnpatched = s.includes('本设备已准备就绪') || s.includes('vivo远控PC');
      }
    } finally {
      fs.closeSync(liveCheck.afd);
    }
  } catch {}

  const prevMeta = loadMirrorMeta(vcMetaPath);
  const needRefreshBak = !fs.existsSync(vcBakPath)
    || (liveIsUnpatched && prevMeta.peIdentity !== exeIdentity);
  if (needRefreshBak) {
    fs.copyFileSync(vcAsarPath, vcBakPath);
    fs.writeFileSync(vcMetaPath, JSON.stringify({ appVersion: currentAppVersion, peIdentity: exeIdentity }, null, 2), 'utf8');
    console.log(`[Backup] Cap nhat ban sao luu goc vivoControl_app.asar (${currentAppVersion})`);
  }

  const srcAsarPath = fs.existsSync(vcBakPath) ? vcBakPath : vcAsarPath;
  const vcIn = openAsarRaw(srcAsarPath);
  try {
    const vzhBuf = vcIn.readRel('dist/assets/lang/vzh_rCN.json');
    const vviBuf = vcIn.readRel('dist/assets/lang/vvi.json');
    if (!vzhBuf) {
      console.warn('[WARN] Khong tim thay dist/assets/lang/vzh_rCN.json trong vivoControl');
      return;
    }

    const zhObj = JSON.parse(vzhBuf.toString('utf8'));
    const viObj = vviBuf ? JSON.parse(vviBuf.toString('utf8')) : {};
    const mergedObj = mergeVivoControlLocale(zhObj, viObj);
    const mergedStr = JSON.stringify(mergedObj);
    const serializedJsonStrLiteral = JSON.stringify(mergedStr);

    const vcReplacements = new Map();
    vcReplacements.set('dist/assets/lang/vzh_rCN.json', Buffer.from(mergedStr, 'utf8'));

    const vcFiles = listFiles(vcIn.hdrObj);
    let vcFilesPatched = 1;
    let vcInlineHits = 0;
    let vcStaticHits = 0;

    for (const { path: rel, node } of vcFiles) {
      if (node.unpacked || rel.startsWith('node_modules/') || rel.startsWith('dist/assets/lang/')) continue;
      if (rel.endsWith('.html')) {
        let html = vcIn.readRel(rel).toString('utf8');
        const origHtml = html;
        for (const k of sortedFullMapKeys) {
          if (html.includes(k)) html = html.split(k).join(fullMap.get(k));
        }
        if (html !== origHtml) {
          vcReplacements.set(rel, Buffer.from(html, 'utf8'));
          vcFilesPatched++;
        }
        continue;
      }
      if (!rel.endsWith('.js') || !rel.startsWith('dist/')) continue;

      let jsCode = vcIn.readRel(rel).toString('utf8');
      let changed = false;

      if (jsCode.includes('{"remote":{"VivoRemotePC":"vivo远控PC"')) {
        const inlineRes = replaceInlinedVzhLocale(jsCode, serializedJsonStrLiteral);
        if (inlineRes.replaced > 0) {
          jsCode = inlineRes.code;
          vcInlineHits += inlineRes.replaced;
          changed = true;
        }
      }

      // patch hardcoded renderer UI strings (like "手机或平板远程控制电脑" in dist/3.js) while keeping main.js safe
      if (rel !== 'dist/main.js' && (cjkRe.test(jsCode) || uEscCjkRe.test(jsCode))) {
        const staticRes = patchJsCode(jsCode);
        if (staticRes.replacedCount > 0) {
          jsCode = staticRes.code;
          vcStaticHits += staticRes.replacedCount;
          changed = true;
        }
      }

      if (changed) {
        new vm.Script(jsCode);
        if (jsCode.includes('JSON.parse(')) {
          verifyAllJsonParseLiterals(jsCode, `vivoControl/${rel}`);
        }
        vcReplacements.set(rel, Buffer.from(jsCode, 'utf8'));
        vcFilesPatched++;
      }
    }

    const vcNewHdr = JSON.parse(JSON.stringify(vcIn.hdrObj));
    const vcEntries = [];
    (function collectVc(oNode, nNode, prefix = '') {
      if (nNode.files) {
        for (const k of Object.keys(nNode.files)) {
          collectVc(oNode ? oNode.files[k] : null, nNode.files[k], prefix ? `${prefix}/${k}` : k);
        }
      } else if (!nNode.unpacked && nNode.offset !== undefined) {
        vcEntries.push({
          path: prefix,
          origOffset: oNode ? Number(oNode.offset) : Number.MAX_SAFE_INTEGER,
          origSize: oNode ? Number(oNode.size) : 0,
          newNode: nNode
        });
      }
    })(vcIn.hdrObj, vcNewHdr);
    vcEntries.sort((a, b) => a.origOffset - b.origOffset);

    let vcOff = 0;
    for (const e of vcEntries) {
      const rep = vcReplacements.get(e.path);
      e.newNode.offset = String(vcOff);
      if (rep) {
        e.newNode.size = rep.length;
        if (e.newNode.integrity) e.newNode.integrity = computeIntegrity(rep, e.newNode.integrity.blockSize || 4194304);
        vcOff += rep.length;
      } else {
        vcOff += e.origSize;
      }
    }

    const vcHdrBuf = Buffer.from(JSON.stringify(vcNewHdr), 'utf8');
    const vcPadLen = (4 - (vcHdrBuf.length % 4)) % 4;
    const vcHdrObjSize = 4 + vcHdrBuf.length + vcPadLen;
    const vcHdrSize = 4 + vcHdrObjSize;
    const vcPfx = Buffer.alloc(16);
    vcPfx.writeUInt32LE(4, 0);
    vcPfx.writeUInt32LE(vcHdrSize, 4);
    vcPfx.writeUInt32LE(vcHdrObjSize, 8);
    vcPfx.writeUInt32LE(vcHdrBuf.length, 12);

    const vcTmpPath = vcAsarPath + '.tmp';
    const vcOutFd = fs.openSync(vcTmpPath, 'w');
    try {
      fs.writeSync(vcOutFd, vcPfx);
      fs.writeSync(vcOutFd, vcHdrBuf);
      if (vcPadLen > 0) fs.writeSync(vcOutFd, Buffer.alloc(vcPadLen));
      const vcCopyBuf = Buffer.allocUnsafe(4 * 1024 * 1024);
      for (const e of vcEntries) {
        const rep = vcReplacements.get(e.path);
        if (rep) {
          fs.writeSync(vcOutFd, rep);
        } else {
          let rem = e.origSize, pos = vcIn.baseOff + e.origOffset;
          while (rem > 0) {
            const n = fs.readSync(vcIn.afd, vcCopyBuf, 0, Math.min(rem, vcCopyBuf.length), pos);
            fs.writeSync(vcOutFd, vcCopyBuf, 0, n);
            pos += n; rem -= n;
          }
        }
      }
    } finally {
      fs.closeSync(vcOutFd);
    }
    fs.renameSync(vcTmpPath, vcAsarPath);
    console.log(`[OK] Da va vivoControl\\resources\\app.asar (${vcFilesPatched} file, ${vcInlineHits} goi locale, ${vcStaticHits} chuoi JS)`);
    moduleReport.push({
      module: 'Remote Control PC (vivoControl)',
      status: 'OK',
      detail: `${vcFilesPatched} file, ${vcInlineHits} goi locale, ${vcStaticHits} chuoi JS`
    });
  } finally {
    fs.closeSync(vcIn.afd);
  }
}

function patchPrivacyScreenI18n() {
  const candidates = [
    { rel: path.join('vivoControl', 'depends', 'x64', 'privacy_screen_i18n.json'), bakName: 'privacy_screen_i18n.json' },
    { rel: path.join('vivoControl', 'depends', 'x32', 'privacy_screen_i18n.json'), bakName: 'privacy_screen_i18n_x32.json' }
  ];
  const bakDir = path.join(installDir, '_backup_mirror');
  fs.mkdirSync(bakDir, { recursive: true });

  for (const { rel, bakName } of candidates) {
    const fullPath = path.join(installDir, rel);
    if (!fs.existsSync(fullPath)) continue;

    const bakPath = path.join(bakDir, bakName);
    const curRaw = fs.readFileSync(fullPath, 'utf8');
    let curIsUnpatched = false;
    try {
      const parsed = JSON.parse(curRaw);
      const zhEntry = (parsed.i18n || []).find(item => item && item.language === 'vzh_rCN');
      curIsUnpatched = Boolean(zhEntry && zhEntry.content && CJK_KEY_RE.test(zhEntry.content.line1 || ''));
    } catch {}

    if (!fs.existsSync(bakPath) || curIsUnpatched) {
      fs.writeFileSync(bakPath, curRaw, 'utf8');
    }

    const cleanObj = JSON.parse(fs.readFileSync(bakPath, 'utf8'));
    if (!Array.isArray(cleanObj.i18n)) continue;
    const viEntry = cleanObj.i18n.find(item => item && item.language === 'vvi');
    let updated = 0;

    for (const item of cleanObj.i18n) {
      if (!item || item.language !== 'vzh_rCN') continue;
      if (item.title && typeof item.title === 'object') {
        if (typeof item.title.primary === 'string') {
          item.title.primary = translateVivoControlLeaf(item.title.primary, viEntry && viEntry.title ? viEntry.title.primary : undefined);
          updated++;
        }
        if (typeof item.title.secondary === 'string') {
          item.title.secondary = translateVivoControlLeaf(item.title.secondary, viEntry && viEntry.title ? viEntry.title.secondary : undefined);
          updated++;
        }
      }
      if (item.content && typeof item.content === 'object') {
        for (const [k, v] of Object.entries(item.content)) {
          if (typeof v !== 'string') continue;
          const exact = translateVivoControlLeaf(v, viEntry && viEntry.content ? viEntry.content[k] : undefined);
          item.content[k] = exact;
          updated++;
        }
      }
    }

    const nextJson = JSON.stringify(cleanObj, null, 4) + '\n';
    JSON.parse(nextJson);
    const tmpPath = fullPath + '.tmp';
    fs.writeFileSync(tmpPath, nextJson, 'utf8');
    fs.renameSync(tmpPath, fullPath);
    console.log(`[OK] Da va ${rel} (${updated} muc Che do rieng tu)`);
    moduleReport.push({ module: `Privacy Mode (${rel})`, status: 'OK', detail: `${updated} muc` });
  }
}

try { patchVivoControlAsar(); } catch (e) {
  console.warn(`[WARN] Bo qua vivoControl: ${e.message}`);
  moduleReport.push({ module: 'Remote Control PC (vivoControl)', status: 'WARN', detail: e.message });
}
try { patchPrivacyScreenI18n(); } catch (e) {
  console.warn(`[WARN] Bo qua privacy_screen_i18n.json: ${e.message}`);
  moduleReport.push({ module: 'Privacy Mode (privacy_screen_i18n.json)', status: 'WARN', detail: e.message });
}

console.log(`[INFO] === TONG KET PHAN HE (v${currentAppVersion}) ===`);
for (const entry of moduleReport) {
  console.log(`[${entry.status}] ${entry.module}: ${entry.detail}`);
}
