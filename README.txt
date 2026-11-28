BO CONG CU VIET HOA BEN VUNG - VIVO PC SUITE
=============================================

Danh sach cac file .bat (chi can click dup de chay):

1. 1_VietHoa_PCSuite.bat
   - Va Viet hoa 1 cham cho vivo PC Suite (tu dong xin quyen Admin, tat app,
     sao luu an toan, tan dung goi vi_VN moi nhat + tu dien 5.181 muc, nhung
     bo dich runtime cho chuoi dong tu dien thoai, don cache va mo lai app).
   - Dung file nay moi khi app vua cap nhat len phien ban moi.

2. 2_KhoiPhuc_BanGoc.bat
   - Khoi phuc lai file app.asar goc tu _backup (hoac ban truoc lan va gan nhat
     trong _backup_auto).

3. 3_Quet_Chuoi_Sot.bat
   - Quet kiem tra xem ban cap nhat moi co chuoi UI tieng Trung nao chua duoc
     dich khong. Neu co, xuat ra file missing_new.json de ban bo sung vao
     core\custom_vi.json roi chay lai buoc 1.

4. 4_Don_Cache_App.bat
   - Xoa nhanh Cache, Code Cache, GPUCache, DawnCache trong %AppData%\pcsuite
     (giu nguyen du lieu ghep noi thiet bi va database) roi mo lai app.

5. 5_Bat_Tat_AutoUpdate.bat
   - Bat hoac Tat tinh nang tu dong cap nhat cua vivo PC Suite (vo hieu hoa
     an toan update.exe va app-update.yml de tranh bi ghi de ngam).

6. 6_CaiDat_TuDong_Va_Khi_Update.bat
   - Dang ky / Go tac vu Windows Task Scheduler tu kiem tra luc mo may: neu
     phat hien app vua tu update lam mat Viet hoa thi tu dong chay lai bo va.

7. 7_Tai_Ban_Moi_Nhat_Vivo.bat
   - Tu dong kiem tra phien ban Windows moi nhat tu may chu chinh chu vivo,
     tai nhanh bo cai .exe (co thanh tien trinh), xac minh SHA-512 & chu ky
     so, va hoi mo trinh cai dat ngay.

8. 8_Go_Sach_Vivo_PCSuite.bat
   - Go sach hoan toan moi phien ban vivo PC Suite / Office Suite (services,
     tien trinh, thu muc cai dat, AppData, ProgramData, Registry, Firewall,
     shortcut) de tranh xung dot phien ban truoc khi cai moi. Giu nguyen thu
     muc sao luu ca nhan trong Documents\vivo办公套件.

Thu muc core\:
- dictionary_vi.json : Bo tu dien goc da dich chuan.
- custom_vi.json     : Tu dien rieng cua ban (uu tien cao nhat, tu do them/sua).
- patch_engine.js    : Engine va thong minh, tu do chunk theo noi dung.
- audit_engine.js    : Engine kiem toan chuoi sot.
- task_check.ps1     : Script kiem tra nhanh cho Task Scheduler.
- download_latest.ps1: Script tu dong tai & xac minh ban cai moi nhat tu vivo.
- clean_all_vivo.ps1 : Script go sach moi phien ban vivo PC Suite.
