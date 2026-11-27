# vivo PC Suite (vivo Office Suite) — Bộ công cụ Việt hóa 100%

[Tải xuống](#tai-nhanh) | [Hướng dẫn](#huong-dan-nhanh-3-buoc) | [Liên hệ](#tac-gia-va-lien-he) | [Ủng hộ](#donate)

Bộ công cụ vá ngôn ngữ trực tiếp sang **tiếng Việt tự nhiên, đầy đủ** cho ứng dụng **vivo PC Suite / vivo Office Suite** (bản nội địa Windows), bao gồm cả giao diện chính (`app.asar`), cửa sổ **Phản chiếu màn hình** (`vivoScreen.exe`, `PCMode.exe`, `vCamera_core.dll`) và menu chuột phải Windows.

[Issues](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/issues) | [Discord](https://discord.gg/n7JTT7ssNR) | [YouTube](https://www.youtube.com/@cheemsnogy)

<a name="tai-nhanh"></a>
## Tải nhanh (Gói `.zip` sẵn dùng)

- Tải trực tiếp: **[vivo-pcsuite-vi.zip](https://github.com/CheemsGalaxy/vivo-pcsuite-vi/raw/main/vivo-pcsuite-vi.zip)**
- Giải nén vào bất kỳ thư mục nào (ví dụ `D:\vivo-pcsuite-vi\`).

## Yêu cầu

- Windows 10 / 11 (đã cài đặt `vivo PC Suite` tại `C:\Program Files (x86)\pcsuite` — hoặc dùng file số 7 để tải trực tiếp từ vivo).
- **Không cần cài thêm Node.js** (công cụ tự tận dụng Node.js tích hợp sẵn trong `pcsuite.exe` nếu máy chưa cài Node.js).

<a name="huong-dan-nhanh-3-buoc"></a>
## Hướng dẫn nhanh (3 bước)

1. Nếu chưa có hoặc muốn cập nhật bản mới nhất từ vivo: chạy **`7_Tai_Ban_Moi_Nhat_Vivo.bat`** để tải bộ cài `.exe` chính chủ và cài đặt.
2. Click đúp **`1_VietHoa_PCSuite.bat`** → nhấn **Yes** ở hộp thoại UAC.
3. Chờ khoảng 10–15 giây để công cụ tự sao lưu bản gốc, Việt hóa, dọn cache tạm và tự mở lại ứng dụng.

## Danh sách các file `.bat`

| File | Chức năng |
| :--- | :--- |
| `1_VietHoa_PCSuite.bat` | **Vá Việt hóa 1 chạm** cho cả app chính (`app.asar`), cửa sổ Phản chiếu màn hình (`vivoScreen.exe`, `PCMode.exe`, `vCamera_core.dll`), nhúng bộ dịch runtime `MutationObserver`, dọn cache và mở lại app. Tương thích các bản cập nhật mới. |
| `2_KhoiPhuc_BanGoc.bat` | Khôi phục nguyên trạng bản gốc từ `_backup` (gồm cả `app.asar` và các file trong `_backup_mirror`) hoặc từ `_backup_auto`. |
| `3_Quet_Chuoi_Sot.bat` | Quét kiểm toán chuỗi UI tiếng Trung mới phát sinh sau khi app cập nhật và xuất ra `missing_new.json`. |
| `4_Don_Cache_App.bat` | Dọn sạch `Cache`, `Code Cache`, `GPUCache`, `DawnCache` trong `%AppData%\pcsuite` (giữ nguyên dữ liệu ghép nối & database). |
| `5_Bat_Tat_AutoUpdate.bat` | Bật / Tắt tự động cập nhật ngầm (`update.exe`, `app-update.yml`) để giữ bản Việt hóa bền vững. |
| `6_CaiDat_TuDong_Va_Khi_Update.bat` | Đăng ký / Gỡ tác vụ Windows Task Scheduler tự kiểm tra lúc đăng nhập và tự vá lại nếu phát hiện app vừa cập nhật. |
| `7_Tai_Ban_Moi_Nhat_Vivo.bat` | Tự động kiểm tra `latest.yml` từ máy chủ chính chủ vivo, tải bộ cài `.exe` mới nhất và xác minh SHA-512 + chữ ký số. |

## Tùy chỉnh bản dịch

- Mở `core/custom_vi.json`, thêm cặp `"Chuỗi gốc": "Bản dịch của bạn"` (có độ ưu tiên cao nhất) rồi chạy lại `1_VietHoa_PCSuite.bat`.

## Ghi chú an toàn

- Luôn giữ nguyên bản sao lưu gốc tại `C:\Program Files (x86)\pcsuite\_backup\` và `_backup_mirror\`.
- Không sửa đổi đường dẫn thư mục hệ thống (`Documents\vivo办公套件`) và tự động kiểm tra cú pháp JS 100% trước khi ghi đè.

<a name="tac-gia-va-lien-he"></a>
## Tác giả và liên hệ

| Liên hệ | Link |
|---|---|
| Tác giả | [CheemsGalaxy](https://github.com/CheemsGalaxy) |
| YouTube | [@cheemsnogy](https://www.youtube.com/@cheemsnogy) |
| Discord | [Server cộng đồng](https://discord.gg/n7JTT7ssNR) |

Copyright (c) 2026 CheemsGalaxy.

---

<a name="donate"></a>

<div align="center">

### ☕ Support This Project - Ủng hộ dự án 💌 - Donate:

[![Donate MoMo](https://img.shields.io/badge/Donate-MoMo-pink?style=for-the-badge&logo=momo&logoColor=white)](https://me.momo.vn/chimchimkl28)

<img src="https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=https://me.momo.vn/chimchimkl28" alt="MoMo QR Code" width="180"/>

</div>
