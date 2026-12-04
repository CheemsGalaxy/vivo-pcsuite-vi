#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use slint::{Model, ModelRc, VecModel, Weak};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x08000000;

const EMBED_CORE_FILES: &[(&str, &[u8])] = &[
    ("patch_engine.js", include_bytes!("../../core/patch_engine.js")),
    ("audit_engine.js", include_bytes!("../../core/audit_engine.js")),
    ("dictionary_vi.json", include_bytes!("../../core/dictionary_vi.json")),
    ("custom_vi.json", include_bytes!("../../core/custom_vi.json")),
    ("download_latest.ps1", include_bytes!("../../core/download_latest.ps1")),
    ("clean_all_vivo.ps1", include_bytes!("../../core/clean_all_vivo.ps1")),
    ("task_check.ps1", include_bytes!("../../core/task_check.ps1")),
];

slint::include_modules!();

#[repr(C)]
struct SystemTime {
    year: u16,
    month: u16,
    day_of_week: u16,
    day: u16,
    hour: u16,
    minute: u16,
    second: u16,
    milliseconds: u16,
}

#[cfg(windows)]
extern "system" {
    fn GetLocalTime(lp_system_time: *mut SystemTime);
}

fn local_time_hms() -> String {
    #[cfg(windows)]
    unsafe {
        let mut st = SystemTime {
            year: 0, month: 0, day_of_week: 0, day: 0,
            hour: 0, minute: 0, second: 0, milliseconds: 0,
        };
        GetLocalTime(&mut st);
        return format!("{:02}:{:02}:{:02}", st.hour, st.minute, st.second);
    }
    #[cfg(not(windows))]
    {
        "00:00:00".into()
    }
}

fn local_timestamp_compact() -> String {
    #[cfg(windows)]
    unsafe {
        let mut st = SystemTime {
            year: 0, month: 0, day_of_week: 0, day: 0,
            hour: 0, minute: 0, second: 0, milliseconds: 0,
        };
        GetLocalTime(&mut st);
        return format!(
            "{:04}{:02}{:02}-{:02}{:02}{:02}",
            st.year, st.month, st.day, st.hour, st.minute, st.second
        );
    }
    #[cfg(not(windows))]
    {
        "00000000-000000".into()
    }
}

fn hidden_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn classify_line(raw: &str) -> (String, i32, String) {
    let s = raw.trim();
    let lower = s.to_lowercase();
    if lower.starts_with("[lỗi]") || lower.starts_with("[loi]") || lower.starts_with("[error]") || lower.contains("error:") || lower.contains("exception") {
        let cleaned = s.trim_start_matches('[').split_once(']').map(|(_, r)| r.trim()).unwrap_or(s);
        return ("ERR".into(), 3, cleaned.into());
    }
    if lower.starts_with("[warn]") || lower.starts_with("[cảnh báo]") || lower.starts_with("[canh bao]") {
        let cleaned = s.trim_start_matches('[').split_once(']').map(|(_, r)| r.trim()).unwrap_or(s);
        return ("WARN".into(), 2, cleaned.into());
    }
    if lower.starts_with("[ok]") || lower.starts_with("[hoàn tất]") || lower.starts_with("[hoan tat]") {
        let cleaned = s.trim_start_matches('[').split_once(']').map(|(_, r)| r.trim()).unwrap_or(s);
        return ("OK".into(), 1, cleaned.into());
    }
    if lower.starts_with("[run]") || lower.starts_with("[quét]") || lower.starts_with("[tải về]") || lower.starts_with("[gỡ bỏ]")
        || s.starts_with("[1/") || s.starts_with("[2/") || s.starts_with("[3/") || s.starts_with("[4/") || s.starts_with("[5/")
    {
        return ("RUN".into(), 4, s.into());
    }
    if lower.starts_with("[check]") || lower.starts_with("[sys]") || lower.starts_with("[system]") || lower.starts_with("[open]") || lower.starts_with("[link]") {
        let (tag, rest) = s.trim_start_matches('[').split_once(']').unwrap_or(("INFO", s));
        let short_tag = if tag.eq_ignore_ascii_case("system") { "SYS".to_string() } else { tag.to_uppercase().chars().take(5).collect() };
        return (short_tag, 0, rest.trim().into());
    }
    ("INFO".into(), 0, s.into())
}

#[derive(Clone)]
struct LogStore {
    lines: Arc<Mutex<Vec<(String, String, String)>>>,
}

impl LogStore {
    fn new() -> Self {
        Self {
            lines: Arc::new(Mutex::new(Vec::new())),
        }
    }

    fn push_ui(&self, ui: &AppWindow, model: &Rc<VecModel<LogEntry>>, raw: &str) {
        let time = local_time_hms();
        let (tag, level, message) = classify_line(raw);
        if let Ok(mut guard) = self.lines.lock() {
            guard.push((time.clone(), tag.clone(), message.clone()));
        }
        model.push(LogEntry {
            time: time.into(),
            tag: tag.into(),
            message: message.into(),
            level,
        });
        ui.set_log_count(model.row_count() as i32);
        ui.invoke_scroll_log_to_bottom();
    }

    fn clear_ui(&self, ui: &AppWindow, model: &Rc<VecModel<LogEntry>>) {
        if let Ok(mut guard) = self.lines.lock() {
            guard.clear();
        }
        model.set_vec(Vec::new());
        ui.set_log_count(0);
    }

    fn build_report(&self, ui: &AppWindow) -> String {
        let mut out = String::new();
        out.push_str("=== VIVO PCSUITE VIET HOA TOOLKIT - DIAGNOSTIC LOG ===\r\n");
        out.push_str("Version      : v1.0.0 (Rust/Slint Standalone)\r\n");
        out.push_str(&format!("Exported At  : {}\r\n", local_timestamp_compact()));
        out.push_str(&format!("Work Dir     : {}\r\n", ui.get_toolkit_dir()));
        out.push_str(&format!("Install Dir  : {}\r\n", ui.get_install_dir()));
        out.push_str(&format!("App Status   : {} ({})\r\n", ui.get_device_status(), ui.get_app_installed_text()));
        out.push_str(&format!("Backup Status: {}\r\n", ui.get_backup_status_text()));
        out.push_str(&format!("Runtime Mode : {}\r\n", ui.get_runtime_mode_text()));
        out.push_str("======================================================\r\n\r\n");
        if let Ok(guard) = self.lines.lock() {
            for (t, tag, msg) in guard.iter() {
                out.push_str(&format!("[{t}] [{tag:<5}] {msg}\r\n"));
            }
        }
        out
    }
}

fn find_work_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            return dir.to_path_buf();
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

// store embedded core scripts in LocalAppData so Task Scheduler tasks survive temp cleanups
fn prepare_core_dir(work_dir: &Path) -> Result<PathBuf, String> {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| work_dir.to_path_buf())
        .join("VivoPCSuiteToolkit")
        .join("core");
    fs::create_dir_all(&base).map_err(|e| format!("Không tạo được thư mục core: {e}"))?;

    for (name, bytes) in EMBED_CORE_FILES {
        let dst = base.join(name);
        if *name == "custom_vi.json" && dst.exists() {
            continue;
        }
        fs::write(&dst, bytes).map_err(|e| format!("Không ghi được {name}: {e}"))?;
    }

    // let user place a custom_vi.json beside the .exe to override embedded translations
    for ext in [work_dir.join("custom_vi.json"), work_dir.join("core").join("custom_vi.json")] {
        if ext.exists() {
            let _ = fs::copy(&ext, base.join("custom_vi.json"));
            break;
        }
    }
    Ok(base)
}

fn is_pcsuite_running() -> bool {
    if let Ok(out) = hidden_cmd("tasklist")
        .args(["/FI", "IMAGENAME eq pcsuite.exe", "/NH"])
        .output()
    {
        let txt = String::from_utf8_lossy(&out.stdout);
        return txt.to_ascii_lowercase().contains("pcsuite.exe");
    }
    false
}

fn is_elevated() -> bool {
    hidden_cmd("net")
        .arg("session")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn build_script_rows() -> ModelRc<ScriptRow> {
    let rows = vec![
        ScriptRow {
            file_name: "VIET_HOA".into(),
            title: "Việt Hóa Vivo PCSuite".into(),
            description: "Cài đặt gói ngôn ngữ tiếng Việt hoàn chỉnh".into(),
            button_label: "Chạy ngay".into(),
            style_kind: 1,
            show_play: true,
        },
        ScriptRow {
            file_name: "KHOI_PHUC".into(),
            title: "Khôi phục Bản Gốc".into(),
            description: "Gỡ bỏ việt hóa, khôi phục giao diện gốc".into(),
            button_label: "Khôi phục".into(),
            style_kind: 0,
            show_play: false,
        },
        ScriptRow {
            file_name: "QUET_CHUOI".into(),
            title: "Quét Chuỗi Sót".into(),
            description: "Tìm và xuất các chuỗi dịch chưa hoàn thiện".into(),
            button_label: "Quét".into(),
            style_kind: 0,
            show_play: false,
        },
        ScriptRow {
            file_name: "DON_CACHE".into(),
            title: "Dọn Cache Ứng Dụng".into(),
            description: "Xóa tệp tạm và bộ nhớ đệm Vivo PCSuite".into(),
            button_label: "Dọn dẹp".into(),
            style_kind: 0,
            show_play: false,
        },
        ScriptRow {
            file_name: "AUTO_UPDATE".into(),
            title: "Bật/Tắt Tự Động Cập Nhật".into(),
            description: "Ngăn ứng dụng tự động tải bản update mới".into(),
            button_label: "Bật / Tắt".into(),
            style_kind: 0,
            show_play: false,
        },
        ScriptRow {
            file_name: "TASK_AUTO".into(),
            title: "Cài Đặt Tự Động & Khi Update".into(),
            description: "Tự động thiết lập cấu hình khi nâng cấp".into(),
            button_label: "Thiết lập".into(),
            style_kind: 0,
            show_play: false,
        },
        ScriptRow {
            file_name: "TAI_BAN_MOI".into(),
            title: "Tải Bản Mới Nhất".into(),
            description: "Tải bộ cài đặt Vivo PCSuite từ trang chủ".into(),
            button_label: "Tải về".into(),
            style_kind: 0,
            show_play: false,
        },
        ScriptRow {
            file_name: "GO_SACH".into(),
            title: "Gỡ Sạch PCSuite".into(),
            description: "Gỡ bỏ hoàn toàn ứng dụng và file rác".into(),
            button_label: "Gỡ bỏ".into(),
            style_kind: 2,
            show_play: false,
        },
    ];
    ModelRc::from(Rc::new(VecModel::from(rows)))
}

fn log_async(weak: &Weak<AppWindow>, store: &LogStore, msg: impl Into<String>) {
    let msg = msg.into();
    let weak = weak.clone();
    let store = store.clone();
    let _ = slint::invoke_from_event_loop(move || {
        if let Some(ui) = weak.upgrade() {
            if let Some(model) = ui.get_log_entries().as_any().downcast_ref::<VecModel<LogEntry>>() {
                let time = local_time_hms();
                let (tag, level, message) = classify_line(&msg);
                if let Ok(mut guard) = store.lines.lock() {
                    guard.push((time.clone(), tag.clone(), message.clone()));
                }
                model.push(LogEntry {
                    time: time.into(),
                    tag: tag.into(),
                    message: message.into(),
                    level,
                });
                ui.set_log_count(model.row_count() as i32);
                ui.invoke_scroll_log_to_bottom();
            }
        }
    });
}

fn flash_feedback(weak: Weak<AppWindow>, text: &str) {
    if let Some(ui) = weak.upgrade() {
        ui.set_log_feedback(text.into());
    }
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(3));
        let _ = slint::invoke_from_event_loop(move || {
            if let Some(ui) = weak.upgrade() {
                ui.set_log_feedback("".into());
            }
        });
    });
}

fn refresh_ui_status(ui: &AppWindow) {
    let install_dir = PathBuf::from(ui.get_install_dir().to_string());
    let pcsuite_exe = install_dir.join("pcsuite.exe");
    let backup_asar = install_dir.join("_backup").join("app.asar");
    let backup_mirror = install_dir.join("_backup_mirror");

    let running = is_pcsuite_running();
    let installed = pcsuite_exe.exists();

    if running {
        ui.set_device_status("Đang chạy".into());
        ui.set_device_connected(true);
    } else if installed {
        ui.set_device_status("Đã cài đặt".into());
        ui.set_device_connected(true);
    } else {
        ui.set_device_status("Chưa cài app".into());
        ui.set_device_connected(false);
    }

    ui.set_app_installed_text(
        if installed {
            format!("Đã cài tại {}", install_dir.display())
        } else {
            format!("Không tìm thấy tại {}", install_dir.display())
        }
        .into(),
    );

    ui.set_backup_status_text(
        match (backup_asar.exists(), backup_mirror.exists()) {
            (true, true) => "Đầy đủ (_backup\\app.asar + _backup_mirror)",
            (true, false) => "Có _backup\\app.asar",
            (false, _) => "Chưa có (sẽ tự tạo khi chạy bước 1)",
        }
        .into(),
    );

    let admin_str = if is_elevated() {
        "Độc lập (Admin • Embedded Core)"
    } else {
        "Độc lập (Embedded Core • chưa có quyền Admin)"
    };
    ui.set_runtime_mode_text(admin_str.into());
}

fn stream_command(
    mut cmd: Command,
    weak: &Weak<AppWindow>,
    store: &LogStore,
    stdin_input: Option<&str>,
) -> Result<i32, String> {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    if stdin_input.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    let mut child = cmd.spawn().map_err(|e| format!("Không thể khởi chạy tiến trình: {e}"))?;

    if let Some(input) = stdin_input {
        if let Some(mut sin) = child.stdin.take() {
            let _ = sin.write_all(input.as_bytes());
        }
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let w_err = weak.clone();
    let s_err = store.clone();
    let err_thread = thread::spawn(move || {
        if let Some(err) = stderr {
            let reader = BufReader::new(err);
            for line in reader.lines().map_while(Result::ok) {
                let t = line.trim();
                if !t.is_empty() {
                    log_async(&w_err, &s_err, t);
                }
            }
        }
    });

    if let Some(out) = stdout {
        let reader = BufReader::new(out);
        for line in reader.lines().map_while(Result::ok) {
            let t = line.trim();
            if !t.is_empty() {
                log_async(weak, store, t);
            }
        }
    }

    let _ = err_thread.join();
    let status = child.wait().map_err(|e| format!("Lỗi chờ tiến trình: {e}"))?;
    Ok(status.code().unwrap_or(-1))
}

fn stop_pcsuite_processes(install_dir: &Path) {
    let dir_str = install_dir.to_string_lossy().replace('\'', "''");
    let ps = format!(
        "Get-Process -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -and $_.Path.StartsWith('{dir_str}', [System.StringComparison]::OrdinalIgnoreCase) }} | Stop-Process -Force -ErrorAction SilentlyContinue"
    );
    let _ = hidden_cmd("powershell")
        .args(["-NoProfile", "-Command", &ps])
        .output();
    thread::sleep(Duration::from_secs(2));
}

fn clear_ui_cache(weak: &Weak<AppWindow>, store: &LogStore) {
    let appdata = std::env::var("APPDATA").unwrap_or_default();
    let base = PathBuf::from(appdata).join("pcsuite");
    for name in ["Cache", "Code Cache", "GPUCache", "DawnCache"] {
        let p = base.join(name);
        if p.exists() {
            match fs::remove_dir_all(&p) {
                Ok(()) => log_async(weak, store, format!("[OK] Đã xóa cache {name}")),
                Err(e) => log_async(weak, store, format!("[WARN] Không xóa được {name}: {e}")),
            }
        }
    }
}

fn launch_pcsuite(install_dir: &Path) {
    let exe = install_dir.join("pcsuite.exe");
    if exe.exists() {
        let _ = Command::new(&exe).current_dir(install_dir).spawn();
    }
}

// prefer standalone node if available, otherwise reuse Electron's embedded Node runtime inside pcsuite.exe
fn make_node_cmd(install_dir: &Path, script: &Path, extra_args: &[String]) -> Result<Command, String> {
    let has_node = hidden_cmd("where")
        .arg("node")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if has_node {
        let mut c = hidden_cmd("node");
        c.arg(script);
        for a in extra_args {
            c.arg(a);
        }
        return Ok(c);
    }
    let exe = install_dir.join("pcsuite.exe");
    if exe.exists() {
        let mut c = hidden_cmd(&exe.to_string_lossy());
        c.env("ELECTRON_RUN_AS_NODE", "1")
            .env("ELECTRON_NO_ASAR", "1")
            .arg(script);
        for a in extra_args {
            c.arg(a);
        }
        return Ok(c);
    }
    Err("Không tìm thấy Node.js hoặc pcsuite.exe.".into())
}

fn execute_task(action: &str, work_dir: &Path, install_dir: &Path, weak: &Weak<AppWindow>, store: &LogStore) {
    let core_dir = match prepare_core_dir(work_dir) {
        Ok(d) => d,
        Err(e) => {
            log_async(weak, store, format!("[Lỗi] {e}"));
            return;
        }
    };
    let target_asar = install_dir.join("resources").join("app.asar");

    match action {
        "VIET_HOA" => {
            log_async(weak, store, "[1/5] Đang tắt toàn bộ tiến trình vivo PC Suite...");
            stop_pcsuite_processes(install_dir);

            if !target_asar.exists() {
                log_async(weak, store, format!("[Lỗi] Không tìm thấy: {}", target_asar.display()));
                return;
            }

            log_async(weak, store, "[2/5] Đang sao lưu bản gốc...");
            let bak_dir = install_dir.join("_backup");
            let bak_auto_dir = install_dir.join("_backup_auto");
            let _ = fs::create_dir_all(&bak_dir);
            let _ = fs::create_dir_all(&bak_auto_dir);
            let bak_orig = bak_dir.join("app.asar");
            if !bak_orig.exists() {
                if let Err(e) = fs::copy(&target_asar, &bak_orig) {
                    log_async(weak, store, format!("[Lỗi] Không thể tạo bản sao lưu gốc: {e}"));
                    return;
                }
                log_async(weak, store, "[OK] Đã tạo _backup\\app.asar");
            } else {
                log_async(weak, store, "Giữ nguyên _backup\\app.asar");
            }
            let _ = fs::copy(&target_asar, bak_auto_dir.join("app.asar"));

            log_async(weak, store, "[3/5] Đang chạy patch_engine.js...");
            let script = core_dir.join("patch_engine.js");
            match make_node_cmd(install_dir, &script, &[install_dir.to_string_lossy().to_string()]) {
                Ok(cmd) => match stream_command(cmd, weak, store, None) {
                    Ok(0) => {}
                    Ok(rc) => {
                        log_async(weak, store, format!("[Lỗi] patch_engine.js thoát với mã {rc}."));
                        return;
                    }
                    Err(e) => {
                        log_async(weak, store, format!("[Lỗi] {e}"));
                        return;
                    }
                },
                Err(e) => {
                    log_async(weak, store, format!("[Lỗi] {e}"));
                    return;
                }
            }

            log_async(weak, store, "[4/5] Đang ghi đè app.asar và dọn cache...");
            let tmp_asar = core_dir.join("app.asar.tmp");
            if let Err(e) = fs::copy(&tmp_asar, &target_asar) {
                log_async(weak, store, format!("[Lỗi] Không thể ghi đè app.asar: {e}"));
                return;
            }
            let _ = fs::remove_file(&tmp_asar);
            clear_ui_cache(weak, store);

            log_async(weak, store, "[5/5] Đang khởi chạy lại vivo PC Suite...");
            launch_pcsuite(install_dir);
            log_async(weak, store, "[HOÀN TẤT] Đã Việt hóa thành công!");
        }

        "KHOI_PHUC" => {
            let bak_orig = install_dir.join("_backup").join("app.asar");
            if !bak_orig.exists() {
                log_async(weak, store, "[Lỗi] Không tìm thấy _backup\\app.asar để khôi phục.");
                return;
            }
            log_async(weak, store, "[1/3] Đang tắt tiến trình vivo PC Suite...");
            stop_pcsuite_processes(install_dir);

            log_async(weak, store, "[2/3] Đang khôi phục app.asar và _backup_mirror...");
            if let Err(e) = fs::copy(&bak_orig, &target_asar) {
                log_async(weak, store, format!("[Lỗi] Không thể khôi phục app.asar: {e}"));
                return;
            }
            let mirror_bak = install_dir.join("_backup_mirror");
            for (src_name, rel_dst) in [
                ("vivoScreen.exe", "vivoScreen\\vivoScreen.exe"),
                ("PCMode.exe", "vivoScreen\\PCMode.exe"),
                ("vCamera_core.dll", "vivoCamera\\vCamera_core.dll"),
            ] {
                let s = mirror_bak.join(src_name);
                if s.exists() {
                    let _ = fs::copy(&s, install_dir.join(rel_dst));
                }
            }
            clear_ui_cache(weak, store);
            log_async(weak, store, "[3/3] Đang mở lại vivo PC Suite...");
            launch_pcsuite(install_dir);
            log_async(weak, store, "[HOÀN TẤT] Đã khôi phục bản gốc!");
        }

        "QUET_CHUOI" => {
            log_async(weak, store, "[Quét] Đang chạy audit_engine.js (quét đa tầng)...");
            let script = core_dir.join("audit_engine.js");
            let args = vec![
                install_dir.to_string_lossy().to_string(),
                work_dir.to_string_lossy().to_string(),
            ];
            let mut cmd = match make_node_cmd(install_dir, &script, &args) {
                Ok(c) => c,
                Err(e) => {
                    log_async(weak, store, format!("[Lỗi] {e}"));
                    return;
                }
            };
            cmd.current_dir(work_dir);
            match stream_command(cmd, weak, store, None) {
                Ok(0) => log_async(weak, store, "[HOÀN TẤT] Đã quét xong chuỗi sót."),
                Ok(rc) => log_async(weak, store, format!("[Cảnh báo] audit_engine.js kết thúc với mã {rc}.")),
                Err(e) => log_async(weak, store, format!("[Lỗi] {e}")),
            }
        }

        "DON_CACHE" => {
            log_async(weak, store, "[1/3] Đang tắt vivo PC Suite...");
            stop_pcsuite_processes(install_dir);
            log_async(weak, store, "[2/3] Đang xóa Cache giao diện tạm...");
            clear_ui_cache(weak, store);
            log_async(weak, store, "[3/3] Đang mở lại vivo PC Suite...");
            launch_pcsuite(install_dir);
            log_async(weak, store, "[HOÀN TẤT] Đã dọn cache thành công!");
        }

        "AUTO_UPDATE" => {
            let yml = install_dir.join("resources").join("app-update.yml");
            let yml_dis = install_dir.join("resources").join("app-update.yml.disabled");
            let upd = install_dir.join("update.exe");
            let upd_dis = install_dir.join("update.exe.disabled");
            if yml.exists() || upd.exists() {
                if yml.exists() { let _ = fs::rename(&yml, &yml_dis); }
                if upd.exists() { let _ = fs::rename(&upd, &upd_dis); }
                log_async(weak, store, "[HOÀN TẤT] Đã TẮT tự động cập nhật ngầm.");
            } else if yml_dis.exists() || upd_dis.exists() {
                if yml_dis.exists() { let _ = fs::rename(&yml_dis, &yml); }
                if upd_dis.exists() { let _ = fs::rename(&upd_dis, &upd); }
                log_async(weak, store, "[HOÀN TẤT] Đã BẬT lại tự động cập nhật.");
            } else {
                log_async(weak, store, "[WARN] Không tìm thấy file app-update.yml hoặc update.exe.");
            }
        }

        "TASK_AUTO" => {
            let exists = hidden_cmd("schtasks")
                .args(["/Query", "/TN", "VivoPCSuite_AutoPatchVi"])
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);
            if exists {
                let mut c = hidden_cmd("schtasks");
                c.args(["/Delete", "/TN", "VivoPCSuite_AutoPatchVi", "/F"]);
                let _ = stream_command(c, weak, store, None);
                log_async(weak, store, "[HOÀN TẤT] Đã gỡ tác vụ tự động vá khi mở máy.");
            } else {
                let task_ps = core_dir.join("task_check.ps1");
                let tr = format!(
                    "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"{}\"",
                    task_ps.display()
                );
                let mut c = hidden_cmd("schtasks");
                c.args([
                    "/Create", "/TN", "VivoPCSuite_AutoPatchVi",
                    "/TR", &tr, "/SC", "ONLOGON", "/RL", "HIGHEST", "/F",
                ]);
                let _ = stream_command(c, weak, store, None);
                log_async(weak, store, "[HOÀN TẤT] Đã đăng ký tác vụ tự kiểm tra khi mở máy.");
            }
        }

        "TAI_BAN_MOI" => {
            log_async(weak, store, "[Tải về] Đang kiểm tra & tải bản mới nhất từ máy chủ vivo...");
            let ps_script = core_dir.join("download_latest.ps1");
            let mut c = hidden_cmd("powershell");
            c.args([
                "-NoProfile", "-ExecutionPolicy", "Bypass",
                "-File", &ps_script.to_string_lossy(),
                "-OutDir", &work_dir.to_string_lossy(),
            ]);
            match stream_command(c, weak, store, Some("N\r\n")) {
                Ok(0) => {
                    log_async(weak, store, "[HOÀN TẤT] Đã kiểm tra/tải xong bộ cài mới nhất.");
                    // find newest verified vivo_pcsuite_v*_setup.exe in work_dir and prompt user in-app
                    if let Ok(entries) = fs::read_dir(work_dir) {
                        let newest = entries
                            .flatten()
                            .map(|e| e.path())
                            .filter(|p| {
                                p.file_name()
                                    .and_then(|n| n.to_str())
                                    .map(|s| s.starts_with("vivo_pcsuite_v") && s.ends_with("_setup.exe"))
                                    .unwrap_or(false)
                            })
                            .max_by_key(|p| p.metadata().and_then(|m| m.modified()).ok());
                        if let Some(setup_path) = newest {
                            let setup_str = setup_path.to_string_lossy().to_string();
                            let w_modal = weak.clone();
                            let _ = slint::invoke_from_event_loop(move || {
                                if let Some(ui) = w_modal.upgrade() {
                                    ui.set_installer_ready_path(setup_str.into());
                                }
                            });
                        }
                    }
                }
                Ok(rc) => log_async(weak, store, format!("[Lỗi] download_latest.ps1 thoát với mã {rc}.")),
                Err(e) => log_async(weak, store, format!("[Lỗi] {e}")),
            }
        }

        "GO_SACH" => {
            log_async(weak, store, "[Gỡ bỏ] Đang chạy clean_all_vivo.ps1...");
            let ps_script = core_dir.join("clean_all_vivo.ps1");
            let mut c = hidden_cmd("powershell");
            c.args([
                "-NoProfile", "-ExecutionPolicy", "Bypass",
                "-File", &ps_script.to_string_lossy(),
            ]);
            match stream_command(c, weak, store, None) {
                Ok(0) => log_async(weak, store, "[HOÀN TẤT] Đã gỡ sạch vivo PC Suite."),
                Ok(rc) => log_async(weak, store, format!("[Cảnh báo] clean_all_vivo.ps1 thoát với mã {rc}.")),
                Err(e) => log_async(weak, store, format!("[Lỗi] {e}")),
            }
        }

        other => {
            log_async(weak, store, format!("[Lỗi] Tác vụ không xác định: {other}"));
        }
    }
}

fn spawn_task(
    ui: &AppWindow,
    log_model: &Rc<VecModel<LogEntry>>,
    store: &LogStore,
    action: String,
    work_dir: PathBuf,
) {
    if ui.get_is_busy() {
        return;
    }
    ui.set_is_busy(true);
    let install_dir = PathBuf::from(ui.get_install_dir().to_string());
    let weak = ui.as_weak();
    store.push_ui(ui, log_model, &format!("[Run] Đang thực thi {action} trực tiếp trong app..."));

    let store_bg = store.clone();
    thread::spawn(move || {
        execute_task(&action, &work_dir, &install_dir, &weak, &store_bg);
        let weak_done = weak.clone();
        let _ = slint::invoke_from_event_loop(move || {
            if let Some(ui) = weak_done.upgrade() {
                ui.set_is_busy(false);
                refresh_ui_status(&ui);
            }
        });
    });
}

fn main() -> Result<(), slint::PlatformError> {
    let work_dir = find_work_dir();
    let ui = AppWindow::new()?;
    let log_model = Rc::new(VecModel::<LogEntry>::default());
    let log_store = LogStore::new();

    ui.set_scripts(build_script_rows());
    ui.set_log_entries(ModelRc::from(log_model.clone()));
    ui.set_toolkit_dir(work_dir.to_string_lossy().to_string().into());
    refresh_ui_status(&ui);

    match prepare_core_dir(&work_dir) {
        Ok(_) => log_store.push_ui(&ui, &log_model, "[SYS] Sẵn sàng."),
        Err(e) => log_store.push_ui(&ui, &log_model, &format!("[Lỗi] {e}")),
    }

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    let wd = work_dir.clone();
    ui.on_run_script(move |name| {
        if let Some(ui) = ui_handle.upgrade() {
            let name_str = name.to_string();
            if name_str == "GO_SACH" {
                ui.set_confirm_clean_visible(true);
                return;
            }
            spawn_task(&ui, &lm, &ls, name_str, wd.clone());
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    let wd = work_dir.clone();
    ui.on_confirm_clean_all(move || {
        if let Some(ui) = ui_handle.upgrade() {
            spawn_task(&ui, &lm, &ls, "GO_SACH".into(), wd.clone());
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    ui.on_open_installer(move |path| {
        if let Some(ui) = ui_handle.upgrade() {
            let p = path.to_string();
            ls.push_ui(&ui, &lm, &format!("[Run] Đang mở bộ cài đặt: {p}"));
            let _ = Command::new(&p).spawn();
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    let wd = work_dir.clone();
    ui.on_run_quick_all(move || {
        if let Some(ui) = ui_handle.upgrade() {
            spawn_task(&ui, &lm, &ls, "VIET_HOA".into(), wd.clone());
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    ui.on_clear_log(move || {
        if let Some(ui) = ui_handle.upgrade() {
            ls.clear_ui(&ui, &lm);
            ls.push_ui(&ui, &lm, "[System] Đã xóa nhật ký cũ.");
        }
    });

    let ui_handle = ui.as_weak();
    let ls = log_store.clone();
    ui.on_copy_log(move || {
        if let Some(ui) = ui_handle.upgrade() {
            let report = ls.build_report(&ui);
            let mut cmd = hidden_cmd("powershell");
            cmd.args([
                "-NoProfile",
                "-Command",
                "[Console]::InputEncoding=[System.Text.Encoding]::UTF8; $in=[Console]::In.ReadToEnd(); Set-Clipboard -Value $in",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
            if let Ok(mut child) = cmd.spawn() {
                if let Some(mut sin) = child.stdin.take() {
                    let _ = sin.write_all(report.as_bytes());
                }
                let _ = child.wait();
                flash_feedback(ui.as_weak(), "Đã sao chép log gửi dev");
            }
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    let wd = work_dir.clone();
    ui.on_export_log(move || {
        if let Some(ui) = ui_handle.upgrade() {
            let report = ls.build_report(&ui);
            let file_name = format!("vivo-toolkit-log-{}.txt", local_timestamp_compact());
            let desktop = std::env::var("USERPROFILE")
                .map(|u| PathBuf::from(u).join("Desktop"))
                .ok()
                .filter(|p| p.exists());
            let out_path = desktop.unwrap_or_else(|| wd.clone()).join(&file_name);
            match fs::write(&out_path, report.as_bytes()) {
                Ok(()) => {
                    ls.push_ui(&ui, &lm, &format!("[OK] Đã xuất log: {}", out_path.display()));
                    flash_feedback(ui.as_weak(), &format!("Đã lưu {file_name}"));
                    let _ = hidden_cmd("explorer.exe")
                        .arg(format!("/select,{}", out_path.display()))
                        .spawn();
                }
                Err(e) => {
                    ls.push_ui(&ui, &lm, &format!("[Lỗi] Không thể xuất file log: {e}"));
                }
            }
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    ui.on_refresh_status(move || {
        if let Some(ui) = ui_handle.upgrade() {
            refresh_ui_status(&ui);
            ls.push_ui(&ui, &lm, "[Check] Đã cập nhật trạng thái hệ thống.");
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    let wd = work_dir.clone();
    ui.on_open_folder(move |kind| {
        if let Some(ui) = ui_handle.upgrade() {
            let target = match kind.as_str() {
                "toolkit" => wd.to_string_lossy().to_string(),
                "custom_vi" => {
                    let ext = wd.join("custom_vi.json");
                    if ext.exists() {
                        ext.to_string_lossy().to_string()
                    } else {
                        prepare_core_dir(&wd)
                            .map(|d| d.join("custom_vi.json").to_string_lossy().to_string())
                            .unwrap_or_else(|_| ext.to_string_lossy().to_string())
                    }
                }
                "install" => ui.get_install_dir().to_string(),
                "applog" => {
                    let appdata = std::env::var("APPDATA").unwrap_or_default();
                    PathBuf::from(appdata).join("pcsuite").join("log").to_string_lossy().to_string()
                }
                _ => return,
            };
            ls.push_ui(&ui, &lm, &format!("[Open] {target}"));
            let _ = hidden_cmd("explorer.exe").arg(&target).spawn();
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    ui.on_open_url(move |url| {
        if let Some(ui) = ui_handle.upgrade() {
            let u = url.to_string();
            ls.push_ui(&ui, &lm, &format!("[Link] {u}"));
            let _ = hidden_cmd("rundll32").args(["url.dll,FileProtocolHandler", &u]).spawn();
        }
    });

    ui.run()
}
