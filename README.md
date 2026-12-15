# vivo PC Suite Vietnamese Patcher

![vivo PC Suite Vietnamese Patcher](assets/banner.png)

[![Release](https://img.shields.io/github/v/release/CheemsGalaxy/vivo-pcsuite-vi?style=flat-square&color=0284c7&label=Release)](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/CheemsGalaxy/vivo-pcsuite-vi/total?style=flat-square&color=16a34a&label=Downloads)](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases)
[![Stars](https://img.shields.io/github/stars/CheemsGalaxy/vivo-pcsuite-vi?style=flat-square&color=eab308)](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/stargazers)
![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?style=flat-square&logo=windows&logoColor=white)
![Stack](https://img.shields.io/badge/Built%20with-Rust%20%2B%20Slint-f97316?style=flat-square&logo=rust&logoColor=white)
[![License](https://img.shields.io/github/license/CheemsGalaxy/vivo-pcsuite-vi?style=flat-square&color=64748b)](LICENSE)

[Tải xuống](#tai-xuong) | [Cách dùng](#cach-dung) | [Xử lý lỗi](#xu-ly-loi) | [Liên hệ](#tac-gia-va-lien-he) | [Ủng hộ](#donate)

Ứng dụng điều khiển giao diện đồ họa (viết bằng **Rust + Slint**) giúp vá trực tiếp gói ngôn ngữ tiếng Việt cho vivo PC Suite (vivo Office Suite) bản nội địa trên Windows. Bản vá phủ giao diện chính (`app.asar`), cửa sổ phản chiếu màn hình (`vivoScreenUI.dll`, `vivoScreen.exe`, `PCMode.exe`, `vCamera_core.dll`), Điều khiển PC từ xa (`vivoControl`) & Chế độ riêng tư (`privacy_screen_i18n.json`), các trang dịch vụ Cloud (`yun.vivo.com.cn`) và menu chuột phải Windows.

[Releases](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases) | [Tải trực tiếp bản mới nhất](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases/latest/download/VivoPCSuiteToolkit.exe) | [Issues](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/issues) | [Discord](https://discord.gg/n7JTT7ssNR) | [YouTube](https://www.youtube.com/@cheemsnogy)

Đã thử nghiệm trên **vivo PC Suite v7.0.6.0 – v7.2.1** (Windows 10/11). **Khuyến nghị cập nhật app lên phiên bản mới nhất hiện tại** (dùng nút **Tải về** ngay trong app) trước khi vá để tránh lỗi tương thích.

<a name="tai-xuong"></a>
## Tải xuống

[![Tải VivoPCSuiteToolkit.exe](https://img.shields.io/badge/T%E1%BA%A3i%20ngay-VivoPCSuiteToolkit.exe%20(M%E1%BB%9Bi%20nh%E1%BA%A5t)-0284c7?style=for-the-badge&logo=windows)](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases/latest/download/VivoPCSuiteToolkit.exe)

- Tải trực tiếp 1 file duy nhất: **[VivoPCSuiteToolkit.exe (Bản mới nhất)](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases/latest/download/VivoPCSuiteToolkit.exe)** (hoặc xem tất cả phiên bản tại [GitHub Releases](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases)).
- Không cần giải nén, không cần cài Node.js, Visual C++ Redistributable hay file `.bat` đi kèm.

Yêu cầu:

- Windows 10 (1809+) hoặc Windows 11 (hỗ trợ High-DPI Per-Monitor V2, đường dẫn dài & UTF-8; tự động dò thư mục cài vivo PC Suite từ Registry hoặc tải bộ cài chính chủ ngay trong app).
- Ứng dụng chạy mặc định ở quyền chuẩn (`asInvoker`), chỉ yêu cầu quyền Administrator khi thực hiện các tác vụ cần ghi vào `Program Files` hoặc cài đặt hệ thống (`VIET_HOA`, `KHOI_PHUC`, `AUTO_UPDATE`, `TASK_AUTO`, `GO_SACH`).

<a name="cach-dung"></a>
## Cách dùng nhanh (3 bước)

1. Tải và mở **[VivoPCSuiteToolkit.exe](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases/latest/download/VivoPCSuiteToolkit.exe)** (nếu Windows SmartScreen hiện cảnh báo, bấm **More info → Run anyway**; khi chạy tác vụ cần ghi vào `Program Files`, bấm đồng ý mở lại với quyền Administrator ở hộp thoại trong app).
2. Nếu chưa cài vivo PC Suite hoặc đang dùng bản cũ, bấm **Tải về** (`TAI_BAN_MOI`) để tải bộ cài chính chủ từ máy chủ vivo và cài đặt.
3. Bấm **Chạy ngay** (`VIET_HOA`) hoặc **Chạy nhanh toàn bộ** ở góc trên để sao lưu bản gốc, vá tiếng Việt, dọn cache tạm và tự mở lại vivo PC Suite.
4. Theo dõi tiến trình trực tiếp tại khung **Console Log** bên dưới (có nút **Sao chép** và **Xuất .txt** để gửi log cho dev khi cần hỗ trợ).

## Các tính năng trong app

| Mã tác vụ / Mục | Chức năng |
|---|---|
| `VIET_HOA` | Sao lưu bản gốc theo đúng phiên bản, vá tiếng Việt cho `app.asar`, `vivoControl` (Điều khiển PC từ xa & Chế độ riêng tư) và các module Qt tự động nhận diện (`vivoScreenUI.dll`, `vivoScreen.exe`, `PCMode.exe`, `vCamera_core.dll`), dọn cache tạm và mở lại app (giữ nguyên quyền user chuẩn để kéo-thả tệp bình thường). |
| `KHOI_PHUC` | Khôi phục file gốc từ `_backup\app.asar`, `_backup\vivoControl_app.asar` và `_backup_mirror` (tự chặn nếu phát hiện bản sao lưu lệch phiên bản PC Suite đang cài). |
| `QUET_CHUOI` | Quét đa tầng các chuỗi UI tiếng Trung mới xuất hiện sau khi app cập nhật và xuất ra `missing_new.json`. |
| `DON_CACHE` | Xóa `Cache`, `Code Cache`, `GPUCache`, `DawnCache` trong `%AppData%\pcsuite` mà không xóa dữ liệu ghép nối hay database. |
| `AUTO_UPDATE` | Tắt hoặc bật lại cơ chế tự cập nhật ngầm (`update.exe`, `app-update.yml`). |
| `TASK_AUTO` | Đăng ký hoặc gỡ tác vụ Task Scheduler kiểm tra lúc đăng nhập Windows để tự vá lại khi app vừa cập nhật. |
| `TAI_BAN_MOI` | Đọc `latest.yml` từ máy chủ vivo, tải bộ cài Windows mới nhất kèm thanh tiến độ `%` thời gian thực, xác minh SHA-512 và chữ ký số. |
| `GO_SACH` | Gỡ sạch hoàn toàn mọi phiên bản vivo PC Suite / Office Suite (services, tiến trình, thư mục cài đặt, AppData, ProgramData, Registry, Firewall, shortcut). Giữ nguyên thư mục sao lưu trong `Documents\vivo办公套件`. |
| **Từ điển cá nhân** | Tra cứu, tìm kiếm và chỉnh sửa trực tiếp hơn 6.200 chuỗi tiếng Trung → tiếng Việt ngay trong ứng dụng, thêm chuỗi mới, khôi phục mặc định và bấm **Áp dụng (Việt Hóa)** ngay. |
| **Tổng quan & Cài đặt** | Tự động dò thư mục cài đặt từ Registry, hiển thị trạng thái thực tế (phiên bản PC Suite, Đã Việt hóa / Bản gốc, Auto-Update, Task tự vá) và kiểm tra bản cập nhật mới cho Toolkit. |

## Tùy chỉnh bản dịch

Vào tab **Từ điển cá nhân** ngay trong app để tìm kiếm theo tiếng Trung hoặc tiếng Việt, bấm **Sửa** để đổi bản dịch theo ý muốn (hoặc bấm **+ Thêm mới** cho chuỗi chưa có), rồi bấm **Áp dụng (Việt Hóa)**.

Nếu muốn sao lưu hoặc chia sẻ từ điển cá nhân, bấm **Mở JSON** ở góc dưới tab để mở `user_custom_vi.json` (hoặc đặt file này cạnh `VivoPCSuiteToolkit.exe`). Các mục cá nhân luôn được ưu tiên cao nhất và không bị ghi đè khi nâng cấp Toolkit bản mới.

## Cấu trúc mã nguồn

- `gui/`: Mã nguồn giao diện và bộ thực thi **Rust + Slint** (tự động nhúng toàn bộ `core/` vào 1 file `.exe` duy nhất khi build `--release`).
- `core/`: Engine vá (`patch_engine.js`), từ điển (`dictionary_vi.json`, `custom_vi.json`), kiểm tra chuỗi sót (`audit_engine.js`) và các script hệ thống PowerShell.
- `assets/`: Ảnh minh họa dùng trong README.

<a name="xu-ly-loi"></a>
## Xử lý lỗi và giới hạn

- **Windows SmartScreen chặn file `.exe`**: bấm **More info** → **Run anyway** (hoặc chuột phải `VivoPCSuiteToolkit.exe` → **Properties** → tích **Unblock**).
- **Cài app ở thư mục khác**: vào tab **Cài đặt & Cập nhật** trong app và sửa đường dẫn ở ô **Thư mục cài vivo PC Suite**.
- **Gặp lỗi chiếu màn hình, giao diện lỗi hoặc xung đột phiên bản cũ**:
  1. Đảm bảo đã cập nhật vivo PC Suite lên phiên bản mới nhất (**Tải về**).
  2. Thử bấm **Dọn dẹp** (`DON_CACHE`) để xóa cache tạm và mở lại ứng dụng.
  3. Nếu vẫn lỗi, bấm **Gỡ bỏ** (`GO_SACH`) để gỡ sạch toàn bộ bản cũ (khởi động lại máy nếu có báo file đang bị khóa), sau đó cài lại bản mới nhất từ đầu rồi mới chạy **Việt Hóa**.
- **Mất tiếng Việt sau khi app cập nhật**: bộ cài mới ghi đè `app.asar`. Chỉ cần mở app bấm **Chạy ngay** lại, hoặc dùng **Bật / Tắt Auto-Update** để tắt cập nhật tự động.
- **Trang Cloud web (`yun.vivo.com.cn`)**: các mục trong Dịch vụ Cloud khác tải trực tiếp từ máy chủ vivo nên vẫn có thể sót một số chuỗi mới khi vivo thay đổi giao diện web. Bạn có thể tự thêm vào tab **Từ điển cá nhân** (`user_custom_vi.json`) hoặc mở Issue kèm ảnh chụp màn hình và file log xuất từ app.
- **Sao lưu và đường dẫn dữ liệu**: giữ nguyên bản sao lưu gốc trong `C:\Program Files (x86)\pcsuite\_backup\` và `_backup_mirror\`, không đổi đường dẫn thư mục hệ thống `Documents\vivo办公套件`, và kiểm tra cú pháp JS trước khi ghi đè.

<a name="tac-gia-va-lien-he"></a>
## Tác giả, liên hệ hỗ trợ và giấy phép

| Liên hệ | Link |
|---|---|
| Tác giả | [CheemsGalaxy](https://github.com/CheemsGalaxy) |
| YouTube | [@cheemsnogy](https://www.youtube.com/@cheemsnogy) |
| Discord | [Server cộng đồng](https://discord.gg/n7JTT7ssNR) |

Phát hành theo [MIT License](LICENSE).

Copyright (c) 2026 CheemsGalaxy.

---

<a name="donate"></a>

<div align="center">

### ☕ Support This Project - Ủng hộ dự án 💌 - Donate:

[![Donate MoMo](https://img.shields.io/badge/Donate-MoMo-pink?style=for-the-badge&logo=momo&logoColor=white)](https://me.momo.vn/chimchimkl28)

<img src="https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=https://me.momo.vn/chimchimkl28" alt="MoMo QR Code" width="180"/>

</div>
