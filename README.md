# vivo PC Suite Vietnamese Patcher

![vivo PC Suite Vietnamese Patcher](assets/banner.png)

[Tải xuống](#tai-xuong) | [Cách dùng](#cach-dung) | [Xử lý lỗi](#xu-ly-loi) | [Liên hệ](#tac-gia-va-lien-he) | [Ủng hộ](#donate)

Bộ script `.bat` vá trực tiếp gói ngôn ngữ tiếng Việt cho vivo PC Suite (vivo Office Suite) bản nội địa trên Windows. Bản vá phủ giao diện chính (`app.asar`), cửa sổ phản chiếu màn hình (`vivoScreen.exe`, `PCMode.exe`, `vCamera_core.dll`), các trang dịch vụ Cloud (`yun.vivo.com.cn`) và menu chuột phải Windows.

[Issues](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/issues) | [Discord](https://discord.gg/n7JTT7ssNR) | [YouTube](https://www.youtube.com/@cheemsnogy)

Đã thử nghiệm trên **vivo PC Suite v7.0.6.0** (Windows 10/11). **Khuyến nghị cập nhật app lên phiên bản mới nhất hiện tại** là phiên bản **vivo PC Suite v7.0.6.0** (dùng file số 7) trước khi chạy bản vá để tránh lỗi tương thích.

<a name="tai-xuong"></a>
## Tải xuống

Tải gói sẵn dùng tại [vivo-pcsuite-vi.zip](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/raw/main/vivo-pcsuite-vi.zip), sau đó giải nén ra một thư mục cố định (ví dụ `D:\vivo-pcsuite-vi\`).

Yêu cầu:

- Windows 10 hoặc Windows 11, đã cài vivo PC Suite tại `C:\Program Files (x86)\pcsuite` (có thể dùng file số 7 để tải bộ cài trực tiếp từ vivo).
- Chạy các file `.bat` với quyền Administrator.
- Không cần cài Node.js. Nếu máy chưa có Node.js, script tự dùng runtime tích hợp sẵn trong `pcsuite.exe`.

<a name="cach-dung"></a>
## Cách dùng

1. Nếu chưa cài app hoặc muốn lên bản mới nhất, chạy `7_Tai_Ban_Moi_Nhat_Vivo.bat` để tải bộ cài `.exe` từ máy chủ vivo và cài đặt như bình thường.
2. Chạy `1_VietHoa_PCSuite.bat` và xác nhận hộp thoại UAC.
3. Chờ khoảng 10 đến 15 giây để script sao lưu file gốc, vá ngôn ngữ, dọn cache tạm và mở lại ứng dụng.

## Danh sách file `.bat`

| File | Chức năng |
|---|---|
| `1_VietHoa_PCSuite.bat` | Sao lưu bản gốc, vá tiếng Việt cho `app.asar`, `vivoScreen.exe`, `PCMode.exe`, `vCamera_core.dll`, dọn cache tạm và mở lại app. Dùng lại được sau khi app cập nhật. |
| `2_KhoiPhuc_BanGoc.bat` | Khôi phục file gốc từ `_backup` (gồm `app.asar` và thư mục `_backup_mirror`) hoặc từ `_backup_auto`. |
| `3_Quet_Chuoi_Sot.bat` | Quét các chuỗi UI tiếng Trung mới xuất hiện sau khi app cập nhật và xuất ra `missing_new.json`. |
| `4_Don_Cache_App.bat` | Xóa `Cache`, `Code Cache`, `GPUCache`, `DawnCache` trong `%AppData%\pcsuite` mà không xóa dữ liệu ghép nối hay database. |
| `5_Bat_Tat_AutoUpdate.bat` | Tắt hoặc bật lại cơ chế tự cập nhật ngầm (`update.exe`, `app-update.yml`). |
| `6_CaiDat_TuDong_Va_Khi_Update.bat` | Đăng ký hoặc gỡ tác vụ Task Scheduler kiểm tra lúc đăng nhập Windows để tự vá lại khi app vừa cập nhật. |
| `7_Tai_Ban_Moi_Nhat_Vivo.bat` | Đọc `latest.yml` từ máy chủ vivo, tải bộ cài Windows mới nhất và kiểm tra SHA-512 cùng chữ ký số. |
| `8_Go_Sach_Vivo_PCSuite.bat` | Gỡ sạch hoàn toàn mọi phiên bản vivo PC Suite / Office Suite (services, tiến trình, thư mục cài đặt, AppData, ProgramData, Registry, Firewall, shortcut) để cài mới không xung đột. Giữ nguyên thư mục sao lưu trong `Documents\vivo办公套件`. |

## Tùy chỉnh bản dịch

Mở `core/custom_vi.json`, thêm cặp `"Chuỗi gốc": "Bản dịch mới"` rồi chạy lại `1_VietHoa_PCSuite.bat`. Các mục trong file này luôn được ưu tiên ghi đè lên từ điển mặc định.

<a name="xu-ly-loi"></a>
## Xử lý lỗi và giới hạn

- **Windows SmartScreen chặn file `.bat`**: chuột phải vào `vivo-pcsuite-vi.zip`, chọn Properties, tích chọn Unblock rồi mới giải nén. Nếu đã giải nén, bấm More info rồi chọn Run anyway.
- **Cài app ở thư mục khác**: mở file `.bat` bằng Notepad và sửa đường dẫn tại dòng `set "INSTALL_DIR=..."`.
- **Gặp lỗi chiếu màn hình, giao diện lỗi hoặc xung đột phiên bản cũ**:
  1. Đảm bảo đã cập nhật vivo PC Suite lên phiên bản mới nhất (chạy `7_Tai_Ban_Moi_Nhat_Vivo.bat`).
  2. Thử chạy `4_Don_Cache_App.bat` để xóa cache tạm và mở lại ứng dụng.
  3. Nếu vẫn lỗi, chạy `8_Go_Sach_Vivo_PCSuite.bat` để gỡ sạch toàn bộ bản cũ (khởi động lại máy nếu có báo file đang bị khóa), sau đó cài lại bản mới nhất từ đầu bằng `7_Tai_Ban_Moi_Nhat_Vivo.bat` rồi chạy `1_VietHoa_PCSuite.bat`.
- **Mất tiếng Việt sau khi app cập nhật**: bộ cài mới sẽ ghi đè `app.asar`. Chỉ cần chạy lại `1_VietHoa_PCSuite.bat`, hoặc dùng file số 5 để tắt cập nhật tự động.
- **Trang Cloud web (`yun.vivo.com.cn`)**: các mục trong Dịch vụ Cloud khác tải trực tiếp từ máy chủ vivo nên vẫn có thể sót một số chuỗi mới khi vivo thay đổi giao diện web. Bạn có thể tự thêm vào `core/custom_vi.json` hoặc mở Issue kèm ảnh chụp màn hình.
- **Sao lưu và đường dẫn dữ liệu**: script giữ nguyên bản sao lưu gốc trong `C:\Program Files (x86)\pcsuite\_backup\` và `_backup_mirror\`, không đổi đường dẫn thư mục hệ thống `Documents\vivo办公套件`, và kiểm tra cú pháp JS trước khi ghi đè.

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
