# vivo PC Suite Vietnamese Patcher

![vivo PC Suite Vietnamese Patcher](assets/banner.png)

[Tải xuống](#tai-xuong) | [Cách dùng](#cach-dung) | [Xử lý lỗi](#xu-ly-loi) | [Liên hệ](#tac-gia-va-lien-he) | [Ủng hộ](#donate)

Ứng dụng điều khiển giao diện đồ họa (viết bằng **Rust + Slint**) giúp vá trực tiếp gói ngôn ngữ tiếng Việt cho vivo PC Suite (vivo Office Suite) bản nội địa trên Windows. Bản vá phủ giao diện chính (`app.asar`), cửa sổ phản chiếu màn hình (`vivoScreen.exe`, `PCMode.exe`, `vCamera_core.dll`), các trang dịch vụ Cloud (`yun.vivo.com.cn`) và menu chuột phải Windows.

[Releases](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases) | [Issues](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/issues) | [Discord](https://discord.gg/n7JTT7ssNR) | [YouTube](https://www.youtube.com/@cheemsnogy)

Đã thử nghiệm trên **vivo PC Suite v7.0.6.0** (Windows 10/11). **Khuyến nghị cập nhật app lên phiên bản mới nhất hiện tại** (dùng nút **Tải về** ngay trong app) trước khi vá để tránh lỗi tương thích.

<a name="tai-xuong"></a>
## Tải xuống

Tải file chạy độc lập duy nhất **`VivoPCSuiteToolkit.exe`** tại mục [GitHub Releases](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/releases). Không cần giải nén, không cần cài Node.js hay file `.bat` đi kèm.

Yêu cầu:

- Windows 10 hoặc Windows 11, đã cài vivo PC Suite tại `C:\Program Files (x86)\pcsuite` (có thể bấm **Tải về** ngay trong app để tải bộ cài chính chủ từ vivo).
- Xác nhận hộp thoại quyền Administrator (UAC) khi mở ứng dụng để app có quyền ghi vào `Program Files (x86)`.

<a name="cach-dung"></a>
## Cách dùng

1. Mở **`VivoPCSuiteToolkit.exe`** (xác nhận UAC).
2. Nếu chưa cài app hoặc muốn lên bản mới nhất, bấm **Tải về** (`TAI_BAN_MOI`) để tải bộ cài `.exe` từ máy chủ vivo và cài đặt.
3. Bấm **Chạy ngay** (`VIET_HOA`) hoặc **Chạy nhanh toàn bộ** ở góc trên để sao lưu bản gốc, vá tiếng Việt, dọn cache tạm và mở lại vivo PC Suite.
4. Theo dõi tiến trình trực tiếp tại khung **Console Log** bên dưới (có nút **Sao chép** và **Xuất .txt** để gửi log cho dev khi cần hỗ trợ).

## Các tính năng trong app

| Mã tác vụ | Chức năng |
|---|---|
| `VIET_HOA` | Sao lưu bản gốc, vá tiếng Việt cho `app.asar`, `vivoScreen.exe`, `PCMode.exe`, `vCamera_core.dll`, dọn cache tạm và mở lại app. |
| `KHOI_PHUC` | Khôi phục file gốc từ `_backup\app.asar` và `_backup_mirror`. |
| `QUET_CHUOI` | Quét các chuỗi UI tiếng Trung mới xuất hiện sau khi app cập nhật và xuất ra `missing_new.json`. |
| `DON_CACHE` | Xóa `Cache`, `Code Cache`, `GPUCache`, `DawnCache` trong `%AppData%\pcsuite` mà không xóa dữ liệu ghép nối hay database. |
| `AUTO_UPDATE` | Tắt hoặc bật lại cơ chế tự cập nhật ngầm (`update.exe`, `app-update.yml`). |
| `TASK_AUTO` | Đăng ký hoặc gỡ tác vụ Task Scheduler kiểm tra lúc đăng nhập Windows để tự vá lại khi app vừa cập nhật. |
| `TAI_BAN_MOI` | Đọc `latest.yml` từ máy chủ vivo, tải bộ cài Windows mới nhất và kiểm tra SHA-512 cùng chữ ký số. |
| `GO_SACH` | Gỡ sạch hoàn toàn mọi phiên bản vivo PC Suite / Office Suite (services, tiến trình, thư mục cài đặt, AppData, ProgramData, Registry, Firewall, shortcut). Giữ nguyên thư mục sao lưu trong `Documents\vivo办公套件`. |

## Tùy chỉnh bản dịch

Đặt file `custom_vi.json` ngay cạnh `VivoPCSuiteToolkit.exe` (hoặc mở qua tab **Trình quản lý tệp → Mở custom_vi.json**), thêm cặp `"Chuỗi gốc": "Bản dịch mới"` rồi chạy lại **Việt Hóa**. Các mục trong file này luôn được ưu tiên ghi đè lên từ điển mặc định.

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
- **Trang Cloud web (`yun.vivo.com.cn`)**: các mục trong Dịch vụ Cloud khác tải trực tiếp từ máy chủ vivo nên vẫn có thể sót một số chuỗi mới khi vivo thay đổi giao diện web. Bạn có thể tự thêm vào `custom_vi.json` hoặc mở Issue kèm ảnh chụp màn hình và file log xuất từ app.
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
