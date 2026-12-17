#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use slint::{Model, ModelRc, VecModel, Weak};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_UI_LOG_ROWS: usize = 500;
const DICT_PAGE_SIZE: usize = 60;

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

#[cfg(windows)]
#[repr(C)]
struct TokenElevation {
    token_is_elevated: u32,
}

#[cfg(windows)]
#[repr(C)]
struct RtlOsVersionInfoW {
    dw_os_version_info_size: u32,
    dw_major_version: u32,
    dw_minor_version: u32,
    dw_build_number: u32,
    dw_platform_id: u32,
    sz_csd_version: [u16; 128],
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> isize;
    fn CloseHandle(h_object: isize) -> i32;
    fn GetModuleHandleW(lp_module_name: *const u16) -> isize;
    fn GetProcAddress(h_module: isize, lp_proc_name: *const u8) -> *const std::ffi::c_void;
}

#[cfg(windows)]
#[link(name = "advapi32")]
extern "system" {
    fn OpenProcessToken(process_handle: isize, desired_access: u32, token_handle: *mut isize) -> i32;
    fn GetTokenInformation(
        token_handle: isize,
        token_information_class: u32,
        token_information: *mut std::ffi::c_void,
        token_information_length: u32,
        return_length: *mut u32,
    ) -> i32;
}

#[cfg(windows)]
#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        hwnd: isize,
        lp_operation: *const u16,
        lp_file: *const u16,
        lp_parameters: *const u16,
        lp_directory: *const u16,
        n_show_cmd: i32,
    ) -> isize;
}

#[cfg(windows)]
#[repr(C)]
struct VsFixedFileInfo {
    dw_signature: u32,
    dw_struc_version: u32,
    dw_file_version_ms: u32,
    dw_file_version_ls: u32,
}

#[cfg(windows)]
#[link(name = "version")]
extern "system" {
    fn GetFileVersionInfoSizeW(lptstr_filename: *const u16, lpdw_handle: *mut u32) -> u32;
    fn GetFileVersionInfoW(lptstr_filename: *const u16, dw_handle: u32, dw_len: u32, lp_data: *mut u8) -> i32;
    fn VerQueryValueW(
        p_block: *const u8,
        lp_sub_block: *const u16,
        lplp_buffer: *mut *const std::ffi::c_void,
        pu_len: *mut u32,
    ) -> i32;
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// prepend \\?\ for long Windows paths (>=248 UTF-16 units) so Win32 APIs stay compatible past MAX_PATH
fn to_long_path_wide(path: &Path) -> Vec<u16> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let units: Vec<u16> = path.as_os_str().encode_wide().collect();
        let unc_or_ext = units.len() >= 4
            && units[0] == b'\\' as u16
            && units[1] == b'\\' as u16
            && units[2] == b'?' as u16
            && units[3] == b'\\' as u16;
        if units.len() >= 248 && !unc_or_ext {
            if units.len() >= 2 && units[0] == b'\\' as u16 && units[1] == b'\\' as u16 {
                let mut out: Vec<u16> = r"\\?\UNC\".encode_utf16().collect();
                out.extend_from_slice(&units[2..]);
                out.push(0);
                return out;
            }
            if units.len() >= 3 && units[1] == b':' as u16 && (units[2] == b'\\' as u16 || units[2] == b'/' as u16) {
                let mut out: Vec<u16> = r"\\?\".encode_utf16().collect();
                for &u in &units {
                    out.push(if u == b'/' as u16 { b'\\' as u16 } else { u });
                }
                out.push(0);
                return out;
            }
        }
        let mut out = units;
        out.push(0);
        out
    }
    #[cfg(not(windows))]
    {
        to_wide_null(&path.to_string_lossy())
    }
}

fn shell_execute_wide(verb: &str, target: &str, params: Option<&str>) -> bool {
    #[cfg(windows)]
    unsafe {
        let op = to_wide_null(verb);
        let file = to_wide_null(target);
        let param_buf = params.map(to_wide_null);
        let param_ptr = param_buf.as_ref().map(|v| v.as_ptr()).unwrap_or(std::ptr::null());
        ShellExecuteW(0, op.as_ptr(), file.as_ptr(), param_ptr, std::ptr::null(), 1) > 32
    }
    #[cfg(not(windows))]
    {
        let _ = (verb, target, params);
        false
    }
}

fn relaunch_as_admin() -> bool {
    match std::env::current_exe() {
        Ok(exe) => shell_execute_wide("runas", &exe.to_string_lossy(), None),
        Err(_) => false,
    }
}

// resolve true Windows build via ntdll!RtlGetVersion because GetVersionEx caps at 8.1 without compatibility checks
fn get_windows_version_string() -> String {
    let arch = std::env::consts::ARCH;
    #[cfg(windows)]
    unsafe {
        let h_ntdll = GetModuleHandleW(to_wide_null("ntdll.dll").as_ptr());
        if h_ntdll != 0 {
            let proc = GetProcAddress(h_ntdll, b"RtlGetVersion\0".as_ptr());
            if !proc.is_null() {
                type RtlGetVersionFn = unsafe extern "system" fn(*mut RtlOsVersionInfoW) -> i32;
                let func: RtlGetVersionFn = std::mem::transmute(proc);
                let mut info = RtlOsVersionInfoW {
                    dw_os_version_info_size: std::mem::size_of::<RtlOsVersionInfoW>() as u32,
                    dw_major_version: 0,
                    dw_minor_version: 0,
                    dw_build_number: 0,
                    dw_platform_id: 0,
                    sz_csd_version: [0; 128],
                };
                if func(&mut info) == 0 {
                    let os_name = if info.dw_major_version >= 10 && info.dw_build_number >= 22000 {
                        "Windows 11".to_string()
                    } else if info.dw_major_version == 10 {
                        "Windows 10".to_string()
                    } else {
                        format!("Windows {}.{}", info.dw_major_version, info.dw_minor_version)
                    };
                    return format!("{os_name} (Build {}) [{arch}]", info.dw_build_number);
                }
            }
        }
    }
    format!("Windows [{arch}]")
}

// read PE FileVersion of pcsuite.exe (e.g. 7.0.6) instead of internal Electron package.json version (1.3.22)
fn read_exe_file_version(exe_path: &Path) -> Option<String> {
    #[cfg(windows)]
    {
        if !exe_path.exists() {
            return None;
        }
        let wide = to_long_path_wide(exe_path);
        unsafe {
            let mut handle: u32 = 0;
            let size = GetFileVersionInfoSizeW(wide.as_ptr(), &mut handle);
            if size == 0 {
                return None;
            }
            let mut buf = vec![0u8; size as usize];
            if GetFileVersionInfoW(wide.as_ptr(), handle, size, buf.as_mut_ptr()) == 0 {
                return None;
            }
            let sub_block: [u16; 2] = [b'\\' as u16, 0];
            let mut ptr: *const std::ffi::c_void = std::ptr::null();
            let mut len: u32 = 0;
            if VerQueryValueW(buf.as_ptr(), sub_block.as_ptr(), &mut ptr, &mut len) == 0 || ptr.is_null() {
                return None;
            }
            let info = &*(ptr as *const VsFixedFileInfo);
            if info.dw_signature != 0xFEEF04BD {
                return None;
            }
            let major = (info.dw_file_version_ms >> 16) & 0xFFFF;
            let minor = info.dw_file_version_ms & 0xFFFF;
            let patch = (info.dw_file_version_ls >> 16) & 0xFFFF;
            let build = info.dw_file_version_ls & 0xFFFF;
            if build == 0 {
                Some(format!("{major}.{minor}.{patch}"))
            } else {
                Some(format!("{major}.{minor}.{patch}.{build}"))
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = exe_path;
        None
    }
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
        while model.row_count() > MAX_UI_LOG_ROWS {
            model.remove(0);
        }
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
        out.push_str(&format!("Version      : v{APP_VERSION} (Rust/Slint Standalone)\r\n"));
        out.push_str(&format!("OS / Arch    : {}\r\n", get_windows_version_string()));
        out.push_str(&format!("Exported At  : {}\r\n", local_timestamp_compact()));
        out.push_str(&format!("Work Dir     : {}\r\n", ui.get_toolkit_dir()));
        out.push_str(&format!("Install Dir  : {}\r\n", ui.get_install_dir()));
        out.push_str(&format!("PC Suite Ver : {} ({})\r\n", ui.get_pcsuite_version_text(), ui.get_patch_status_text()));
        out.push_str(&format!("App Status   : {} ({})\r\n", ui.get_device_status(), ui.get_app_installed_text()));
        out.push_str(&format!("Backup Status: {}\r\n", ui.get_backup_status_text()));
        out.push_str(&format!("Auto-Update  : {}\r\n", ui.get_autoupdate_status_text()));
        out.push_str(&format!("Task Auto    : {}\r\n", ui.get_task_status_text()));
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

// always route writable toolkit state to user appdata or temp so Program Files never gets written to
fn app_data_root() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|p| !p.as_os_str().is_empty())
        .or_else(|| {
            std::env::var_os("APPDATA")
                .map(PathBuf::from)
                .filter(|p| !p.as_os_str().is_empty())
        })
        .unwrap_or_else(std::env::temp_dir)
        .join("VivoPCSuiteToolkit")
}

fn config_file_path() -> PathBuf {
    app_data_root().join("config.txt")
}

fn save_install_dir_config(install_dir: &str) {
    let cfg = config_file_path();
    if let Some(parent) = cfg.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(cfg, install_dir.trim());
}

fn normalize_win_path_str(p: &Path) -> String {
    p.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

fn is_protected_system_dir(path: &Path) -> bool {
    let norm = normalize_win_path_str(path);
    if norm.is_empty() {
        return false;
    }
    let mut roots: Vec<String> = vec![
        r"c:\program files".into(),
        r"c:\program files (x86)".into(),
        r"c:\windows".into(),
        r"c:\programdata".into(),
    ];
    for var in ["ProgramFiles", "ProgramFiles(x86)", "ProgramFiles(Arm)", "SystemRoot", "ProgramData"] {
        if let Some(val) = std::env::var_os(var) {
            let s = normalize_win_path_str(Path::new(&val));
            if !s.is_empty() {
                roots.push(s);
            }
        }
    }
    roots.iter().any(|r| norm == *r || norm.starts_with(&format!("{r}\\")))
}

fn probe_dir_writable(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let probe = dir.join(format!(".write_probe_{}", std::process::id()));
    match fs::OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(f) => {
            drop(f);
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn resolve_writable_output_dir(work_dir: &Path, sub: &str) -> PathBuf {
    if !is_protected_system_dir(work_dir) && probe_dir_writable(work_dir) {
        return work_dir.to_path_buf();
    }
    if sub == "downloads" {
        if let Some(up) = std::env::var_os("USERPROFILE") {
            let dl = PathBuf::from(up).join("Downloads");
            if probe_dir_writable(&dl) {
                return dl;
            }
        }
    }
    let fallback = app_data_root().join(sub);
    let _ = fs::create_dir_all(&fallback);
    fallback
}

fn default_pcsuite_install_dir() -> PathBuf {
    let mut candidates = Vec::new();
    for var in ["ProgramFiles(x86)", "ProgramFiles", "ProgramFiles(Arm)"] {
        if let Some(base) = std::env::var_os(var) {
            candidates.push(PathBuf::from(base).join("pcsuite"));
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local).join("Programs").join("pcsuite"));
    }
    for c in &candidates {
        if c.join("resources").join("app.asar").exists() || c.join("pcsuite.exe").exists() {
            return c.clone();
        }
    }
    candidates
        .into_iter()
        .next()
        .unwrap_or_else(|| PathBuf::from("C:\\Program Files (x86)").join("pcsuite"))
}

fn detect_install_dir_from_registry() -> Option<PathBuf> {
    let keys = [
        r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\pcsuite",
        r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\pcsuite",
        r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\pcsuite",
    ];
    for key in keys {
        for value_name in ["InstallLocation", "UninstallString"] {
            if let Ok(out) = hidden_cmd("reg").args(["query", key, "/v", value_name]).output() {
                if !out.status.success() {
                    continue;
                }
                let txt = String::from_utf8_lossy(&out.stdout);
                for line in txt.lines() {
                    if let Some((_, rhs)) = line.split_once("REG_SZ") {
                        let raw = rhs.trim().trim_matches('"');
                        let candidate = if value_name == "UninstallString" {
                            let exe_part = raw.split(".exe").next().map(|s| format!("{s}.exe")).unwrap_or_else(|| raw.to_string());
                            PathBuf::from(exe_part).parent().map(Path::to_path_buf)
                        } else {
                            Some(PathBuf::from(raw.trim_end_matches('\\')))
                        };
                        if let Some(dir) = candidate {
                            if dir.join("resources").join("app.asar").exists() || dir.join("pcsuite.exe").exists() {
                                return Some(dir);
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

fn resolve_initial_install_dir() -> String {
    if let Ok(saved) = fs::read_to_string(config_file_path()) {
        let trimmed = saved.trim();
        if !trimmed.is_empty() && Path::new(trimmed).exists() {
            return trimmed.to_string();
        }
    }
    if let Some(reg_dir) = detect_install_dir_from_registry() {
        return reg_dir.to_string_lossy().to_string();
    }
    default_pcsuite_install_dir().to_string_lossy().to_string()
}

// inspect ASAR header directly in Rust (<1ms) to check patch marker and package.json version
fn inspect_asar(asar_path: &Path) -> Option<(bool, String)> {
    let mut f = File::open(asar_path).ok()?;
    let mut prefix = [0u8; 16];
    f.read_exact(&mut prefix).ok()?;
    let hdr_size = u32::from_le_bytes([prefix[4], prefix[5], prefix[6], prefix[7]]) as u64;
    let str_size = u32::from_le_bytes([prefix[12], prefix[13], prefix[14], prefix[15]]) as usize;
    if str_size == 0 || str_size > 64 * 1024 * 1024 {
        return None;
    }
    let mut hdr_buf = vec![0u8; str_size];
    f.read_exact(&mut hdr_buf).ok()?;
    let hdr_str = String::from_utf8_lossy(&hdr_buf);
    let is_patched = hdr_str.contains("\"vi_runtime_l10n.js\"");

    let mut version = String::from("unknown");
    if let Some(pkg_idx) = hdr_str.rfind("\"package.json\"") {
        let slice = &hdr_str[pkg_idx..hdr_str.len().min(pkg_idx + 512)];
        let size = extract_json_u64(slice, "\"size\":");
        let offset = extract_json_str_u64(slice, "\"offset\":\"");
        if let (Some(sz), Some(off)) = (size, offset) {
            if sz > 0 && sz < 256 * 1024 {
                let base_offset = 8 + hdr_size;
                if f.seek(SeekFrom::Start(base_offset + off)).is_ok() {
                    let mut pkg_buf = vec![0u8; sz as usize];
                    if f.read_exact(&mut pkg_buf).is_ok() {
                        let pkg_str = String::from_utf8_lossy(&pkg_buf);
                        if let Some(v) = extract_json_string(&pkg_str, "\"version\"") {
                            version = v;
                        }
                    }
                }
            }
        }
    }
    Some((is_patched, version))
}

fn extract_json_u64(s: &str, key: &str) -> Option<u64> {
    let idx = s.find(key)? + key.len();
    let digits: String = s[idx..].trim_start().chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

fn extract_json_str_u64(s: &str, key: &str) -> Option<u64> {
    let idx = s.find(key)? + key.len();
    let digits: String = s[idx..].chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

fn extract_json_string(s: &str, key: &str) -> Option<String> {
    let idx = s.find(key)? + key.len();
    let rest = s[idx..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let rest = rest.strip_prefix('"')?;
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn read_backup_meta_version(bak_dir: &Path) -> Option<String> {
    let content = fs::read_to_string(bak_dir.join("backup_meta.json")).ok()?;
    extract_json_string(&content, "\"appVersion\"")
}

fn write_backup_meta_version(bak_dir: &Path, version: &str) {
    let json = format!("{{\n  \"appVersion\": \"{version}\",\n  \"updatedAt\": \"{}\"\n}}\n", local_timestamp_compact());
    let _ = fs::write(bak_dir.join("backup_meta.json"), json);
}

fn find_work_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            return dir.to_path_buf();
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

// always sync built-in core files so toolkit updates ship fresh dictionaries; keep user edits in user_custom_vi.json
fn prepare_core_dir(work_dir: &Path) -> Result<PathBuf, String> {
    let base = app_data_root().join("core");
    fs::create_dir_all(&base).map_err(|e| format!("Không tạo được thư mục core: {e}"))?;

    for (name, bytes) in EMBED_CORE_FILES {
        let dst = base.join(name);
        fs::write(&dst, bytes).map_err(|e| format!("Không ghi được {name}: {e}"))?;
    }

    let user_dict = base.join("user_custom_vi.json");
    if !user_dict.exists() {
        let _ = fs::write(&user_dict, "{\n}\n");
    }

    // allow optional user_custom_vi.json or custom_vi.json beside the .exe to override translations
    for ext in [work_dir.join("user_custom_vi.json"), work_dir.join("custom_vi.json")] {
        if ext.exists() {
            let _ = fs::copy(&ext, &user_dict);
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
    #[cfg(windows)]
    unsafe {
        let mut token: isize = 0;
        if OpenProcessToken(GetCurrentProcess(), 0x0008, &mut token) == 0 {
            return false;
        }
        let mut info = TokenElevation { token_is_elevated: 0 };
        let mut ret_len: u32 = 0;
        let ok = GetTokenInformation(
            token,
            20,
            &mut info as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<TokenElevation>() as u32,
            &mut ret_len,
        );
        CloseHandle(token);
        ok != 0 && info.token_is_elevated != 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn action_requires_elevation(action: &str, install_dir: &Path) -> bool {
    match action {
        "TASK_AUTO" | "GO_SACH" => true,
        "VIET_HOA" | "KHOI_PHUC" | "AUTO_UPDATE" => {
            is_protected_system_dir(install_dir) || !probe_dir_writable(install_dir)
        }
        _ => false,
    }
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
                while model.row_count() > MAX_UI_LOG_ROWS {
                    model.remove(0);
                }
                ui.set_log_count(model.row_count() as i32);
                ui.invoke_scroll_log_to_bottom();
            }
        }
    });
}

fn parse_curl_percent(segment: &str) -> Option<i32> {
    let pct_idx = segment.rfind('%')?;
    let before = &segment[..pct_idx];
    let num_str: String = before
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    let val: f32 = num_str.parse().ok()?;
    Some(val.round().clamp(0.0, 100.0) as i32)
}

fn set_download_progress_async(weak: &Weak<AppWindow>, pct: i32) {
    let weak = weak.clone();
    let _ = slint::invoke_from_event_loop(move || {
        if let Some(ui) = weak.upgrade() {
            ui.set_download_progress(pct);
        }
    });
}

fn is_task_registered() -> bool {
    hidden_cmd("schtasks")
        .args(["/Query", "/TN", "VivoPCSuite_AutoPatchVi"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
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
    let target_asar = install_dir.join("resources").join("app.asar");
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

    let exe_ver = read_exe_file_version(&pcsuite_exe);
    if let Some((is_patched, asar_ver)) = inspect_asar(&target_asar) {
        ui.set_is_patched(is_patched);
        ui.set_patch_status_text(if is_patched { "Đã Việt hóa" } else { "Bản gốc (chưa vá)" }.into());
        let display_ver = exe_ver.unwrap_or(asar_ver);
        ui.set_pcsuite_version_text(if display_ver == "unknown" { "Không rõ".into() } else { format!("v{display_ver}").into() });
    } else if let Some(v) = exe_ver {
        ui.set_is_patched(false);
        ui.set_patch_status_text("Thiếu app.asar".into());
        ui.set_pcsuite_version_text(format!("v{v}").into());
    } else {
        ui.set_is_patched(false);
        ui.set_patch_status_text("Chưa cài đặt".into());
        ui.set_pcsuite_version_text("—".into());
    }

    let yml_active = install_dir.join("resources").join("app-update.yml").exists()
        || install_dir.join("update.exe").exists();
    let yml_disabled = install_dir.join("resources").join("app-update.yml.disabled").exists()
        || install_dir.join("update.exe.disabled").exists();
    if !installed {
        ui.set_autoupdate_blocked(false);
        ui.set_autoupdate_status_text("Chưa cài đặt".into());
    } else if !yml_active && yml_disabled {
        ui.set_autoupdate_blocked(true);
        ui.set_autoupdate_status_text("Đã tắt (an toàn)".into());
    } else if yml_active {
        ui.set_autoupdate_blocked(false);
        ui.set_autoupdate_status_text("Đang bật".into());
    } else {
        ui.set_autoupdate_blocked(false);
        ui.set_autoupdate_status_text("Không rõ".into());
    }

    let task_on = is_task_registered();
    ui.set_task_enabled(task_on);
    ui.set_task_status_text(if task_on { "Đang bật" } else { "Chưa bật" }.into());

    ui.set_app_installed_text(
        if installed {
            format!("Đã cài tại {}", install_dir.display())
        } else {
            format!("Không tìm thấy tại {}", install_dir.display())
        }
        .into(),
    );

    let bak_ver = read_backup_meta_version(&install_dir.join("_backup"));
    let bak_suffix = bak_ver.map(|v| format!(" (v{v})")).unwrap_or_default();
    ui.set_backup_status_text(
        match (backup_asar.exists(), backup_mirror.exists()) {
            (true, true) => format!("Đầy đủ{bak_suffix}"),
            (true, false) => format!("Có _backup\\app.asar{bak_suffix}"),
            (false, _) => "Chưa có (sẽ tự tạo khi Việt hóa)".into(),
        }
        .into(),
    );

    let elevated = is_elevated();
    ui.set_is_admin(elevated);
    let admin_str = if elevated {
        "Độc lập (Admin • Embedded Core)"
    } else {
        "Độc lập (Chuẩn • Embedded Core)"
    };
    ui.set_runtime_mode_text(admin_str.into());
}

// read process output splitting on both \r and \n so curl --progress-bar updates UI live
fn read_stream_with_cr<R: Read>(mut reader: R, weak: &Weak<AppWindow>, store: &LogStore, parse_progress: bool) {
    let mut buf = [0u8; 2048];
    let mut acc: Vec<u8> = Vec::with_capacity(256);
    let mut last_pct: i32 = -1;
    while let Ok(n) = reader.read(&mut buf) {
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            if b == b'\r' || b == b'\n' {
                if !acc.is_empty() {
                    let s = String::from_utf8_lossy(&acc);
                    let t = s.trim();
                    if !t.is_empty() {
                        if parse_progress && b == b'\r' {
                            if let Some(pct) = parse_curl_percent(t) {
                                if pct != last_pct {
                                    last_pct = pct;
                                    set_download_progress_async(weak, pct);
                                }
                                acc.clear();
                                continue;
                            }
                        }
                        if !(parse_progress && t.contains('#') && parse_curl_percent(t).is_some()) {
                            log_async(weak, store, t);
                        }
                    }
                    acc.clear();
                }
            } else {
                acc.push(b);
            }
        }
    }
    if !acc.is_empty() {
        let s = String::from_utf8_lossy(&acc);
        let t = s.trim();
        if !t.is_empty() && !(parse_progress && t.contains('#') && parse_curl_percent(t).is_some()) {
            log_async(weak, store, t);
        }
    }
}

fn stream_command(
    mut cmd: Command,
    weak: &Weak<AppWindow>,
    store: &LogStore,
    stdin_input: Option<&str>,
    parse_progress: bool,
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
            read_stream_with_cr(err, &w_err, &s_err, parse_progress);
        }
    });

    if let Some(out) = stdout {
        read_stream_with_cr(out, weak, store, parse_progress);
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
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &ps])
        .output();
    thread::sleep(Duration::from_secs(2));
}

fn clear_ui_cache(weak: &Weak<AppWindow>, store: &LogStore) {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .filter(|p| !p.as_os_str().is_empty())
        .map(|p| p.join("pcsuite"))
        .unwrap_or_default();
    if base.as_os_str().is_empty() {
        return;
    }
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

// launch via explorer.exe when elevated so pcsuite stays standard-user and keeps Windows Drag & Drop (UIPI)
fn launch_pcsuite(install_dir: &Path) {
    let exe = install_dir.join("pcsuite.exe");
    if !exe.exists() {
        return;
    }
    if is_elevated() {
        let _ = hidden_cmd("explorer.exe").arg(&exe).spawn();
    } else {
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

            log_async(weak, store, "[2/5] Đang kiểm tra & sao lưu bản gốc...");
            let bak_dir = install_dir.join("_backup");
            let _ = fs::create_dir_all(&bak_dir);
            let bak_orig = bak_dir.join("app.asar");
            let (is_already_patched, asar_ver) = inspect_asar(&target_asar).unwrap_or((false, "unknown".into()));
            let cur_ver = read_exe_file_version(&install_dir.join("pcsuite.exe")).unwrap_or(asar_ver);
            let saved_ver = read_backup_meta_version(&bak_dir).unwrap_or_default();
            let need_refresh_backup = !bak_orig.exists()
                || (!is_already_patched && cur_ver != "unknown" && saved_ver != cur_ver);

            if need_refresh_backup {
                if let Err(e) = fs::copy(&target_asar, &bak_orig) {
                    log_async(weak, store, format!("[Lỗi] Không thể tạo bản sao lưu gốc: {e}"));
                    return;
                }
                if cur_ver != "unknown" {
                    write_backup_meta_version(&bak_dir, &cur_ver);
                    log_async(weak, store, format!("[OK] Đã sao lưu _backup\\app.asar (v{cur_ver})"));
                } else {
                    log_async(weak, store, "[OK] Đã tạo _backup\\app.asar");
                }
            } else {
                if saved_ver.is_empty() && cur_ver != "unknown" {
                    write_backup_meta_version(&bak_dir, &cur_ver);
                }
                log_async(weak, store, format!("Giữ nguyên _backup\\app.asar (v{cur_ver})"));
            }

            log_async(weak, store, "[3/5] Đang chạy patch_engine.js...");
            let script = core_dir.join("patch_engine.js");
            let tmp_asar = install_dir.join("resources").join("app.asar.tmp");
            let args = vec![
                install_dir.to_string_lossy().to_string(),
                tmp_asar.to_string_lossy().to_string(),
            ];
            match make_node_cmd(install_dir, &script, &args) {
                Ok(cmd) => match stream_command(cmd, weak, store, None, false) {
                    Ok(0) => {}
                    Ok(rc) => {
                        let _ = fs::remove_file(&tmp_asar);
                        log_async(weak, store, format!("[Lỗi] patch_engine.js thoát với mã {rc}."));
                        return;
                    }
                    Err(e) => {
                        let _ = fs::remove_file(&tmp_asar);
                        log_async(weak, store, format!("[Lỗi] {e}"));
                        return;
                    }
                },
                Err(e) => {
                    log_async(weak, store, format!("[Lỗi] {e}"));
                    return;
                }
            }

            log_async(weak, store, "[4/5] Đang thay thế nguyên tử app.asar và dọn cache...");
            if let Err(e) = fs::rename(&tmp_asar, &target_asar) {
                let _ = fs::remove_file(&tmp_asar);
                log_async(weak, store, format!("[Lỗi] Không thể thay thế app.asar: {e}"));
                return;
            }
            clear_ui_cache(weak, store);

            log_async(weak, store, "[5/5] Đang khởi chạy lại vivo PC Suite...");
            launch_pcsuite(install_dir);
            log_async(weak, store, "[HOÀN TẤT] Đã Việt hóa thành công!");
        }

        "KHOI_PHUC" => {
            let bak_dir = install_dir.join("_backup");
            let bak_orig = bak_dir.join("app.asar");
            if !bak_orig.exists() {
                log_async(weak, store, "[Lỗi] Không tìm thấy _backup\\app.asar để khôi phục.");
                return;
            }
            if let (Some(bak_ver), Some(exe_ver)) = (
                read_backup_meta_version(&bak_dir),
                read_exe_file_version(&install_dir.join("pcsuite.exe")),
            ) {
                if !bak_ver.is_empty() && bak_ver != "unknown" && bak_ver != exe_ver {
                    log_async(
                        weak,
                        store,
                        format!(
                            "[Lỗi] Bản sao lưu (v{bak_ver}) khác phiên bản PC Suite hiện tại (v{exe_ver}). Đã chặn khôi phục để tránh lỗi lệch phiên bản!"
                        ),
                    );
                    return;
                }
            }
            log_async(weak, store, "[1/3] Đang tắt tiến trình vivo PC Suite...");
            stop_pcsuite_processes(install_dir);

            log_async(weak, store, "[2/3] Đang khôi phục app.asar và _backup_mirror...");
            if let Err(e) = fs::copy(&bak_orig, &target_asar) {
                log_async(weak, store, format!("[Lỗi] Không thể khôi phục app.asar: {e}"));
                return;
            }
            let vc_bak = bak_dir.join("vivoControl_app.asar");
            let vc_target = install_dir.join("vivoControl").join("resources").join("app.asar");
            if vc_bak.exists() && vc_target.parent().map(|p| p.exists()).unwrap_or(false) {
                let _ = fs::copy(&vc_bak, &vc_target);
            }
            let mirror_bak = install_dir.join("_backup_mirror");
            for (src_name, rel_dst) in [
                ("vivoScreen.exe", Path::new("vivoScreen").join("vivoScreen.exe")),
                ("PCMode.exe", Path::new("vivoScreen").join("PCMode.exe")),
                ("vivoScreenUI.dll", Path::new("vivoScreen").join("vivoScreenUI.dll")),
                ("vCamera_core.dll", Path::new("vivoCamera").join("vCamera_core.dll")),
                ("privacy_screen_i18n.json", Path::new("vivoControl").join("depends").join("x64").join("privacy_screen_i18n.json")),
                ("privacy_screen_i18n_x32.json", Path::new("vivoControl").join("depends").join("x32").join("privacy_screen_i18n.json")),
            ] {
                let s = mirror_bak.join(src_name);
                if s.exists() {
                    let _ = fs::copy(&s, install_dir.join(rel_dst));
                }
            }
            if let Ok(meta_str) = fs::read_to_string(mirror_bak.join("mirror_meta.json")) {
                let mut rest = meta_str.as_str();
                while let Some(rel) = extract_json_string(rest, "\"relPath\"") {
                    let unescaped = rel.replace("\\\\", "\\");
                    if let Some(fname) = Path::new(&unescaped).file_name() {
                        let s = mirror_bak.join(fname);
                        if s.exists() {
                            let _ = fs::copy(&s, install_dir.join(&unescaped));
                        }
                    }
                    if let Some(pos) = rest.find("\"relPath\"") {
                        rest = &rest[pos + 9..];
                    } else {
                        break;
                    }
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
            let exe_ver = read_exe_file_version(&install_dir.join("pcsuite.exe")).unwrap_or_else(|| "unknown".into());
            let out_dir = resolve_writable_output_dir(work_dir, "output");
            let args = vec![
                install_dir.to_string_lossy().to_string(),
                out_dir.to_string_lossy().to_string(),
                exe_ver,
            ];
            let mut cmd = match make_node_cmd(install_dir, &script, &args) {
                Ok(c) => c,
                Err(e) => {
                    log_async(weak, store, format!("[Lỗi] {e}"));
                    return;
                }
            };
            cmd.current_dir(&out_dir);
            match stream_command(cmd, weak, store, None, false) {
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
            let exists = is_task_registered();
            if exists {
                let mut c = hidden_cmd("schtasks");
                c.args(["/Delete", "/TN", "VivoPCSuite_AutoPatchVi", "/F"]);
                let _ = stream_command(c, weak, store, None, false);
                log_async(weak, store, "[HOÀN TẤT] Đã gỡ tác vụ tự động vá khi mở máy.");
            } else {
                let task_ps = core_dir.join("task_check.ps1");
                let tr = format!(
                    "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"{}\" -InstallDir \"{}\"",
                    task_ps.display(),
                    install_dir.display()
                );
                let mut c = hidden_cmd("schtasks");
                c.args([
                    "/Create", "/TN", "VivoPCSuite_AutoPatchVi",
                    "/TR", &tr, "/SC", "ONLOGON", "/RL", "HIGHEST", "/F",
                ]);
                let _ = stream_command(c, weak, store, None, false);
                log_async(weak, store, "[HOÀN TẤT] Đã đăng ký tác vụ tự kiểm tra khi mở máy.");
            }
        }

        "TAI_BAN_MOI" => {
            log_async(weak, store, "[Tải về] Đang kiểm tra & tải bản mới nhất từ máy chủ vivo...");
            set_download_progress_async(weak, 0);
            let ps_script = core_dir.join("download_latest.ps1");
            let out_dir = resolve_writable_output_dir(work_dir, "downloads");
            let mut c = hidden_cmd("powershell");
            c.args([
                "-NoProfile", "-ExecutionPolicy", "Bypass",
                "-File", &ps_script.to_string_lossy(),
                "-OutDir", &out_dir.to_string_lossy(),
            ]);
            match stream_command(c, weak, store, Some("N\r\n"), true) {
                Ok(0) => {
                    set_download_progress_async(weak, -1);
                    log_async(weak, store, "[HOÀN TẤT] Đã kiểm tra/tải xong bộ cài mới nhất.");
                    // find newest verified vivo_pcsuite_v*_setup.exe in out_dir and prompt user in-app
                    if let Ok(entries) = fs::read_dir(&out_dir) {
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
                Ok(rc) => {
                    set_download_progress_async(weak, -1);
                    log_async(weak, store, format!("[Lỗi] download_latest.ps1 thoát với mã {rc}."));
                }
                Err(e) => {
                    set_download_progress_async(weak, -1);
                    log_async(weak, store, format!("[Lỗi] {e}"));
                }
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
            match stream_command(c, weak, store, None, false) {
                Ok(0) => log_async(weak, store, "[HOÀN TẤT] Đã gỡ sạch vivo PC Suite."),
                Ok(rc) => log_async(weak, store, format!("[Cảnh báo] clean_all_vivo.ps1 thoát với mã {rc}.")),
                Err(e) => log_async(weak, store, format!("[Lỗi] {e}")),
            }
        }

        "CHECK_TOOLKIT_UPDATE" => {
            log_async(weak, store, "[Check] Đang kiểm tra bản cập nhật mới của VivoPCSuiteToolkit trên GitHub...");
            let curl_tag = hidden_cmd("curl.exe")
                .args([
                    "-sL", "--max-time", "12",
                    "-H", "User-Agent: VivoPCSuiteToolkit",
                    "https://api.github.com/repos/CheemsGalaxy/vivo-pcsuite-vi/releases/latest",
                ])
                .output()
                .ok()
                .filter(|o| o.status.success())
                .and_then(|o| extract_json_string(&String::from_utf8_lossy(&o.stdout), "\"tag_name\""));

            let tag_opt = curl_tag.or_else(|| {
                hidden_cmd("powershell")
                    .args([
                        "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
                        "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; (Invoke-RestMethod -Uri 'https://api.github.com/repos/CheemsGalaxy/vivo-pcsuite-vi/releases/latest' -Headers @{'User-Agent'='VivoPCSuiteToolkit'} -TimeoutSec 12).tag_name",
                    ])
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                    .filter(|s| !s.is_empty())
            });

            if let Some(tag) = tag_opt {
                let latest_clean = tag.trim_start_matches('v');
                let current_tag = format!("v{APP_VERSION}");
                let w_upd = weak.clone();
                if latest_clean == APP_VERSION {
                    log_async(weak, store, format!("[OK] Bạn đang dùng bản Toolkit mới nhất ({current_tag})."));
                    let _ = slint::invoke_from_event_loop(move || {
                        if let Some(ui) = w_upd.upgrade() {
                            ui.set_toolkit_update_text(format!("Đang dùng bản mới nhất ({current_tag})").into());
                        }
                    });
                } else {
                    log_async(weak, store, format!("[OK] Có bản Toolkit mới: {tag} (hiện tại {current_tag})."));
                    let tag_clone = tag.clone();
                    let _ = slint::invoke_from_event_loop(move || {
                        if let Some(ui) = w_upd.upgrade() {
                            ui.set_toolkit_update_text(format!("Có bản mới: {tag_clone} — bấm GitHub Releases để tải").into());
                        }
                    });
                }
            } else {
                log_async(weak, store, "[WARN] Không thể kết nối GitHub để kiểm tra cập nhật.");
            }
        }

        other => {
            log_async(weak, store, format!("[Lỗi] Tác vụ không xác định: {other}"));
        }
    }
}

fn read_json_string_token(chars: &[char], idx: &mut usize) -> Option<String> {
    if *idx >= chars.len() || chars[*idx] != '"' {
        return None;
    }
    *idx += 1;
    let mut out = String::new();
    while *idx < chars.len() {
        let ch = chars[*idx];
        *idx += 1;
        if ch == '"' {
            return Some(out);
        }
        if ch == '\\' && *idx < chars.len() {
            let esc = chars[*idx];
            *idx += 1;
            match esc {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                '/' => out.push('/'),
                'b' => out.push('\u{0008}'),
                'f' => out.push('\u{000C}'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                'u' if *idx + 4 <= chars.len() => {
                    let hex: String = chars[*idx..*idx + 4].iter().collect();
                    if let Ok(code) = u32::from_str_radix(&hex, 16) {
                        if let Some(c) = char::from_u32(code) {
                            out.push(c);
                        }
                    }
                    *idx += 4;
                }
                other => out.push(other),
            }
        } else {
            out.push(ch);
        }
    }
    None
}

fn parse_flat_json_pairs_raw(src: &str) -> Vec<(String, String)> {
    let chars: Vec<char> = src.chars().collect();
    let mut idx = 0;
    let mut pairs = Vec::new();
    while idx < chars.len() {
        while idx < chars.len() && chars[idx] != '"' {
            idx += 1;
        }
        let Some(k) = read_json_string_token(&chars, &mut idx) else { break };
        while idx < chars.len() && chars[idx] != ':' {
            idx += 1;
        }
        if idx >= chars.len() {
            break;
        }
        idx += 1;
        while idx < chars.len() && chars[idx].is_whitespace() {
            idx += 1;
        }
        if let Some(v) = read_json_string_token(&chars, &mut idx) {
            pairs.push((k, v));
        }
    }
    pairs
}

// silently drop non-CJK keys so Vietnamese strings never leak into the Chinese source column
fn parse_flat_json_pairs(src: &str) -> Vec<(String, String)> {
    parse_flat_json_pairs_raw(src)
        .into_iter()
        .filter(|(k, _)| has_cjk(k))
        .collect()
}

fn escape_json_str(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn serialize_flat_json_map(map: &BTreeMap<String, String>) -> String {
    let filtered: Vec<(&String, &String)> = map.iter().filter(|(k, _)| has_cjk(k)).collect();
    if filtered.is_empty() {
        return "{\n}\n".into();
    }
    let mut out = String::from("{\n");
    let len = filtered.len();
    for (i, (k, v)) in filtered.into_iter().enumerate() {
        out.push_str("  \"");
        out.push_str(&escape_json_str(k));
        out.push_str("\": \"");
        out.push_str(&escape_json_str(v));
        out.push('"');
        if i + 1 < len {
            out.push(',');
        }
        out.push('\n');
    }
    out.push_str("}\n");
    out
}

fn has_cjk(s: &str) -> bool {
    s.chars()
        .any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || ('\u{3400}'..='\u{4DBF}').contains(&c))
}

fn clean_display_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_space = true;
    for ch in s.chars() {
        if ch == '\r' || ch == '\n' || ch == '\t' || ch.is_control() || ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

struct DictManager {
    app_data_dir: PathBuf,
    base_entries: Vec<(String, String)>,
    base_map: HashMap<String, String>,
    user_overrides: BTreeMap<String, String>,
    query: String,
    only_custom: bool,
    page: usize,
}

impl DictManager {
    fn load(work_dir: &Path) -> Self {
        Self::load_with_app_data(work_dir, app_data_root())
    }

    fn load_with_app_data(work_dir: &Path, app_data_dir: PathBuf) -> Self {
        let mut order: Vec<String> = Vec::new();
        let mut base_map: HashMap<String, String> = HashMap::new();

        for name in ["dictionary_vi.json", "custom_vi.json"] {
            if let Some((_, bytes)) = EMBED_CORE_FILES.iter().find(|(n, _)| *n == name) {
                let text = String::from_utf8_lossy(bytes);
                for (k, v) in parse_flat_json_pairs(&text) {
                    // keep only Chinese source keys in the Personal Dictionary tab
                    if !has_cjk(&k) {
                        continue;
                    }
                    if !base_map.contains_key(&k) {
                        order.push(k.clone());
                    }
                    base_map.insert(k, v);
                }
            }
        }

        let base_entries: Vec<(String, String)> = order
            .into_iter()
            .filter_map(|k| base_map.get(&k).map(|v| (k, v.clone())))
            .collect();

        let mut user_overrides = BTreeMap::new();
        let core_user = app_data_dir.join("core").join("user_custom_vi.json");
        let ext_user = work_dir.join("user_custom_vi.json");
        let load_path = if ext_user.exists() { ext_user } else { core_user };
        if let Ok(text) = fs::read_to_string(&load_path) {
            for (k, v) in parse_flat_json_pairs(&text) {
                user_overrides.insert(k, v);
            }
        }

        Self {
            app_data_dir,
            base_entries,
            base_map,
            user_overrides,
            query: String::new(),
            only_custom: false,
            page: 0,
        }
    }

    fn save_user_overrides(&self, work_dir: &Path) -> Result<(), String> {
        let json = serialize_flat_json_map(&self.user_overrides);
        let core_dir = self.app_data_dir.join("core");
        fs::create_dir_all(&core_dir).map_err(|e| format!("Không tạo được thư mục core: {e}"))?;
        let core_file = core_dir.join("user_custom_vi.json");
        fs::write(&core_file, &json).map_err(|e| format!("Không lưu được user_custom_vi.json: {e}"))?;
        let ext_file = work_dir.join("user_custom_vi.json");
        if ext_file.exists() && !is_protected_system_dir(work_dir) && probe_dir_writable(work_dir) {
            let _ = fs::write(&ext_file, &json);
        }
        Ok(())
    }

    fn upsert_override(&mut self, zh: String, vi: String, work_dir: &Path) -> Result<(), String> {
        let key = if self.base_map.contains_key(&zh) {
            zh
        } else {
            zh.trim().to_string()
        };
        if key.trim().is_empty() {
            return Err("Chuỗi gốc tiếng Trung không được để trống.".into());
        }
        if !has_cjk(&key) {
            return Err("Chuỗi gốc phải chứa ít nhất 1 ký tự tiếng Trung (CJK).".into());
        }
        if let Some(def) = self.base_map.get(&key) {
            if def == &vi {
                self.user_overrides.remove(&key);
            } else {
                self.user_overrides.insert(key, vi);
            }
        } else {
            self.user_overrides.insert(key, vi);
        }
        self.save_user_overrides(work_dir)
    }

    fn reset_override(&mut self, zh: &str, work_dir: &Path) -> Result<(), String> {
        self.user_overrides.remove(zh);
        self.save_user_overrides(work_dir)
    }

    fn build_filtered_rows(&self) -> Vec<DictRow> {
        let q = self.query.trim().to_lowercase();
        let mut matched: Vec<DictRow> = Vec::new();

        // show user-added entries not present in base dictionary first
        for (source_zh, vi) in &self.user_overrides {
            if self.base_map.contains_key(source_zh) || !has_cjk(source_zh) {
                continue;
            }
            if !q.is_empty() && !source_zh.to_lowercase().contains(&q) && !vi.to_lowercase().contains(&q) {
                continue;
            }
            matched.push(DictRow {
                source_zh: source_zh.clone().into(),
                zh_display: clean_display_text(source_zh).into(),
                vi: vi.clone().into(),
                vi_display: clean_display_text(vi).into(),
                default_vi: "(Tự thêm mới)".into(),
                is_custom: true,
            });
        }

        for (source_zh, def_vi) in &self.base_entries {
            let custom_val = self.user_overrides.get(source_zh);
            let is_custom = custom_val.is_some();
            if self.only_custom && !is_custom {
                continue;
            }
            let cur_vi = custom_val.unwrap_or(def_vi);
            if !q.is_empty()
                && !source_zh.to_lowercase().contains(&q)
                && !cur_vi.to_lowercase().contains(&q)
                && !def_vi.to_lowercase().contains(&q)
            {
                continue;
            }
            matched.push(DictRow {
                source_zh: source_zh.clone().into(),
                zh_display: clean_display_text(source_zh).into(),
                vi: cur_vi.clone().into(),
                vi_display: clean_display_text(cur_vi).into(),
                default_vi: clean_display_text(def_vi).into(),
                is_custom,
            });
        }

        matched
    }

    fn refresh_ui(&mut self, ui: &AppWindow, model: &Rc<VecModel<DictRow>>) {
        let matched = self.build_filtered_rows();

        let total_filtered = matched.len();
        let total_pages = total_filtered.div_ceil(DICT_PAGE_SIZE).max(1);
        if self.page >= total_pages {
            self.page = total_pages - 1;
        }
        let start = self.page * DICT_PAGE_SIZE;
        let end = (start + DICT_PAGE_SIZE).min(total_filtered);
        let page_rows = if start < end {
            matched[start..end].to_vec()
        } else {
            Vec::new()
        };

        model.set_vec(page_rows);
        ui.set_dict_total_count((self.base_entries.len() + self.user_overrides.keys().filter(|k| !self.base_map.contains_key(*k)).count()) as i32);
        ui.set_dict_custom_count(self.user_overrides.len() as i32);
        ui.set_dict_filtered_count(total_filtered as i32);
        ui.set_dict_page_text(format!("Trang {} / {}", self.page + 1, total_pages).into());
        ui.set_dict_can_prev(self.page > 0);
        ui.set_dict_can_next(self.page + 1 < total_pages);
    }
}

fn try_start_task(
    ui: &AppWindow,
    log_model: &Rc<VecModel<LogEntry>>,
    store: &LogStore,
    action: String,
    work_dir: &Path,
) {
    let install_dir_str = ui.get_install_dir().to_string();
    let install_dir = PathBuf::from(&install_dir_str);
    if action_requires_elevation(&action, &install_dir) && !is_elevated() {
        store.push_ui(
            ui,
            log_model,
            &format!("[WARN] Tác vụ {action} cần quyền Administrator để ghi vào thư mục hệ thống."),
        );
        ui.set_elevation_prompt_action(action.into());
        return;
    }
    spawn_task(ui, log_model, store, action, work_dir.to_path_buf());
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
    let install_dir_str = ui.get_install_dir().to_string();
    save_install_dir_config(&install_dir_str);
    let install_dir = PathBuf::from(install_dir_str);
    let weak = ui.as_weak();
    store.push_ui(ui, log_model, &format!("[Run] Đang thực thi {action} trực tiếp trong app..."));

    let store_bg = store.clone();
    thread::spawn(move || {
        execute_task(&action, &work_dir, &install_dir, &weak, &store_bg);
        let weak_done = weak.clone();
        let _ = slint::invoke_from_event_loop(move || {
            if let Some(ui) = weak_done.upgrade() {
                ui.set_is_busy(false);
                ui.set_download_progress(-1);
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
    let dict_model = Rc::new(VecModel::<DictRow>::default());
    let dict_mgr = Rc::new(RefCell::new(DictManager::load(&work_dir)));

    ui.set_install_dir(resolve_initial_install_dir().into());
    ui.set_scripts(build_script_rows());
    ui.set_log_entries(ModelRc::from(log_model.clone()));
    ui.set_dict_rows(ModelRc::from(dict_model.clone()));
    ui.set_toolkit_dir(work_dir.to_string_lossy().to_string().into());
    refresh_ui_status(&ui);
    dict_mgr.borrow_mut().refresh_ui(&ui, &dict_model);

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
                let install_dir = PathBuf::from(ui.get_install_dir().to_string());
                if action_requires_elevation("GO_SACH", &install_dir) && !is_elevated() {
                    ls.push_ui(&ui, &lm, "[WARN] Tác vụ GO_SACH cần quyền Administrator để ghi vào thư mục hệ thống.");
                    ui.set_elevation_prompt_action("GO_SACH".into());
                    return;
                }
                ui.set_confirm_clean_visible(true);
                return;
            }
            try_start_task(&ui, &lm, &ls, name_str, &wd);
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    let wd = work_dir.clone();
    ui.on_confirm_clean_all(move || {
        if let Some(ui) = ui_handle.upgrade() {
            try_start_task(&ui, &lm, &ls, "GO_SACH".into(), &wd);
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    ui.on_relaunch_admin(move || {
        if relaunch_as_admin() {
            std::process::exit(0);
        } else if let Some(ui) = ui_handle.upgrade() {
            ls.push_ui(&ui, &lm, "[WARN] Đã hủy yêu cầu quyền Administrator.");
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    ui.on_open_installer(move |path| {
        if let Some(ui) = ui_handle.upgrade() {
            let p = path.to_string();
            ls.push_ui(&ui, &lm, &format!("[Run] Đang mở bộ cài đặt: {p}"));
            if !shell_execute_wide("open", &p, None) {
                let _ = Command::new(&p).spawn();
            }
        }
    });

    let ui_handle = ui.as_weak();
    let lm = log_model.clone();
    let ls = log_store.clone();
    let wd = work_dir.clone();
    ui.on_run_quick_all(move || {
        if let Some(ui) = ui_handle.upgrade() {
            try_start_task(&ui, &lm, &ls, "VIET_HOA".into(), &wd);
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
                "-ExecutionPolicy",
                "Bypass",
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
    ui.on_export_log(move || {
        if let Some(ui) = ui_handle.upgrade() {
            let report = ls.build_report(&ui);
            let file_name = format!("vivo-toolkit-log-{}.txt", local_timestamp_compact());
            let export_dir = std::env::var_os("USERPROFILE")
                .map(|u| PathBuf::from(u).join("Desktop"))
                .filter(|p| probe_dir_writable(p))
                .or_else(|| {
                    std::env::var_os("OneDrive")
                        .map(|o| PathBuf::from(o).join("Desktop"))
                        .filter(|p| probe_dir_writable(p))
                })
                .unwrap_or_else(|| {
                    let logs = app_data_root().join("logs");
                    let _ = fs::create_dir_all(&logs);
                    logs
                });
            let out_path = export_dir.join(&file_name);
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
            save_install_dir_config(&ui.get_install_dir().to_string());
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
                    let ext = wd.join("user_custom_vi.json");
                    if ext.exists() {
                        ext.to_string_lossy().to_string()
                    } else {
                        prepare_core_dir(&wd)
                            .map(|d| d.join("user_custom_vi.json").to_string_lossy().to_string())
                            .unwrap_or_else(|_| ext.to_string_lossy().to_string())
                    }
                }
                "install" => ui.get_install_dir().to_string(),
                "applog" => {
                    let appdata = std::env::var_os("APPDATA").unwrap_or_default();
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
            shell_execute_wide("open", &u, None);
        }
    });

    let ui_handle = ui.as_weak();
    let dm = dict_mgr.clone();
    let dmodel = dict_model.clone();
    ui.on_dict_search_changed(move |q| {
        if let Some(ui) = ui_handle.upgrade() {
            let mut mgr = dm.borrow_mut();
            mgr.query = q.to_string();
            mgr.page = 0;
            mgr.refresh_ui(&ui, &dmodel);
        }
    });

    let ui_handle = ui.as_weak();
    let dm = dict_mgr.clone();
    let dmodel = dict_model.clone();
    ui.on_dict_toggle_filter(move |only_custom| {
        if let Some(ui) = ui_handle.upgrade() {
            let mut mgr = dm.borrow_mut();
            mgr.only_custom = only_custom;
            mgr.page = 0;
            mgr.refresh_ui(&ui, &dmodel);
        }
    });

    let ui_handle = ui.as_weak();
    let dm = dict_mgr.clone();
    let dmodel = dict_model.clone();
    ui.on_dict_prev_page(move || {
        if let Some(ui) = ui_handle.upgrade() {
            let mut mgr = dm.borrow_mut();
            if mgr.page > 0 {
                mgr.page -= 1;
                mgr.refresh_ui(&ui, &dmodel);
            }
        }
    });

    let ui_handle = ui.as_weak();
    let dm = dict_mgr.clone();
    let dmodel = dict_model.clone();
    ui.on_dict_next_page(move || {
        if let Some(ui) = ui_handle.upgrade() {
            let mut mgr = dm.borrow_mut();
            mgr.page += 1;
            mgr.refresh_ui(&ui, &dmodel);
        }
    });

    let ui_handle = ui.as_weak();
    let dm = dict_mgr.clone();
    let dmodel = dict_model.clone();
    let lm = log_model.clone();
    let ls = log_store.clone();
    let wd = work_dir.clone();
    ui.on_dict_save_entry(move |zh, vi| {
        if let Some(ui) = ui_handle.upgrade() {
            let zh_s = zh.to_string();
            let vi_s = vi.to_string();
            let mut mgr = dm.borrow_mut();
            match mgr.upsert_override(zh_s.clone(), vi_s.clone(), &wd) {
                Ok(()) => {
                    mgr.refresh_ui(&ui, &dmodel);
                    ls.push_ui(&ui, &lm, &format!("[OK] Đã lưu từ điển: \"{zh_s}\" -> \"{vi_s}\" (bấm 'Áp dụng (Việt Hóa)' để áp lên app)"));
                    flash_feedback(ui.as_weak(), "Đã lưu từ điển cá nhân");
                }
                Err(e) => {
                    ls.push_ui(&ui, &lm, &format!("[Lỗi] {e}"));
                }
            }
        }
    });

    let ui_handle = ui.as_weak();
    let dm = dict_mgr.clone();
    let dmodel = dict_model.clone();
    let lm = log_model.clone();
    let ls = log_store.clone();
    let wd = work_dir.clone();
    ui.on_dict_reset_entry(move |zh| {
        if let Some(ui) = ui_handle.upgrade() {
            let zh_s = zh.to_string();
            let mut mgr = dm.borrow_mut();
            match mgr.reset_override(&zh_s, &wd) {
                Ok(()) => {
                    mgr.refresh_ui(&ui, &dmodel);
                    ls.push_ui(&ui, &lm, &format!("[OK] Đã khôi phục bản dịch mặc định cho \"{zh_s}\""));
                    flash_feedback(ui.as_weak(), "Đã khôi phục mặc định");
                }
                Err(e) => {
                    ls.push_ui(&ui, &lm, &format!("[Lỗi] {e}"));
                }
            }
        }
    });

    ui.run()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_synthetic_asar(header_json: &str, files_payload: &[u8]) -> Vec<u8> {
        let hdr_bytes = header_json.as_bytes();
        let pad_len = (4 - (hdr_bytes.len() % 4)) % 4;
        let hdr_obj_size = 4 + hdr_bytes.len() + pad_len;
        let hdr_size = 4 + hdr_obj_size;

        let mut out = Vec::with_capacity(16 + hdr_bytes.len() + pad_len + files_payload.len());
        out.extend_from_slice(&4u32.to_le_bytes());
        out.extend_from_slice(&(hdr_size as u32).to_le_bytes());
        out.extend_from_slice(&(hdr_obj_size as u32).to_le_bytes());
        out.extend_from_slice(&(hdr_bytes.len() as u32).to_le_bytes());
        out.extend_from_slice(hdr_bytes);
        out.extend(std::iter::repeat_n(0u8, pad_len));
        out.extend_from_slice(files_payload);
        out
    }

    #[test]
    fn json_roundtrip_unicode_and_escapes() {
        let mut map = BTreeMap::new();
        map.insert("手机投屏".into(), "Chiếu màn hình".into());
        map.insert("多行\"引号\"\n换行".into(), "Nhiều dòng \"nháy\"\nXuống dòng".into());
        let serialized = serialize_flat_json_map(&map);
        let parsed: BTreeMap<String, String> = parse_flat_json_pairs(&serialized).into_iter().collect();
        assert_eq!(parsed, map);

        let u_esc = r#"{"\u4e2d\u6587": "Tiếng Trung"}"#;
        let u_pairs = parse_flat_json_pairs(u_esc);
        assert_eq!(u_pairs, vec![("中文".into(), "Tiếng Trung".into())]);
    }

    #[test]
    fn cjk_and_display_text_cleaning() {
        assert!(has_cjk("原子笔记"));
        assert!(has_cjk("hello 世界"));
        assert!(!has_cjk("Tiếng Việt 123"));
        assert!(!has_cjk("25fps"));
        assert_eq!(clean_display_text("\r\n  另存为新笔记\t\n "), "另存为新笔记");
        assert_eq!(clean_display_text("A   B\r\nC"), "A B C");
    }

    #[test]
    fn curl_progress_and_log_classification() {
        assert_eq!(parse_curl_percent("### 0.0%"), Some(0));
        assert_eq!(parse_curl_percent("#### 42.6%"), Some(43));
        assert_eq!(parse_curl_percent("########## 100.0%"), Some(100));
        assert_eq!(parse_curl_percent("no percent here"), None);

        assert_eq!(classify_line("[Lỗi] Thất bại").1, 3);
        assert_eq!(classify_line("[WARN] Cảnh báo").1, 2);
        assert_eq!(classify_line("[OK] Xong").1, 1);
        assert_eq!(classify_line("[3/5] Đang chạy").1, 4);
        assert_eq!(classify_line("[SYS] Sẵn sàng").0, "SYS");
    }

    #[test]
    fn inspect_asar_detects_patch_and_version() {
        let pkg = br#"{"name":"pcsuite","version":"7.0.6"}"#;
        let sub_pkg = br#"{"name":"sub","version":"1.3.22"}"#;
        let mut payload = Vec::new();
        payload.extend_from_slice(sub_pkg);
        let root_off = payload.len();
        payload.extend_from_slice(pkg);

        let unpatched_hdr = format!(
            r#"{{"files":{{"node_modules":{{"files":{{"sub":{{"files":{{"package.json":{{"size":{},"offset":"0"}}}}}}}}}},"package.json":{{"size":{},"offset":"{}"}}}}}}"#,
            sub_pkg.len(),
            pkg.len(),
            root_off
        );
        let unpatched_path = std::env::temp_dir().join(format!("test_unpatched_{}.asar", std::process::id()));
        fs::write(&unpatched_path, build_synthetic_asar(&unpatched_hdr, &payload)).unwrap();
        let res1 = inspect_asar(&unpatched_path);
        let _ = fs::remove_file(&unpatched_path);
        assert_eq!(res1, Some((false, "7.0.6".into())));

        let patched_hdr = format!(
            r#"{{"files":{{"dist":{{"files":{{"electron":{{"files":{{"vi_runtime_l10n.js":{{"size":0,"offset":"0"}}}}}}}}}},"package.json":{{"size":{},"offset":"{}"}}}}}}"#,
            pkg.len(),
            root_off
        );
        let patched_path = std::env::temp_dir().join(format!("test_patched_{}.asar", std::process::id()));
        fs::write(&patched_path, build_synthetic_asar(&patched_hdr, &payload)).unwrap();
        let res2 = inspect_asar(&patched_path);
        let _ = fs::remove_file(&patched_path);
        assert_eq!(res2, Some((true, "7.0.6".into())));
    }

    #[test]
    fn protected_dirs_and_long_paths_and_elevation() {
        assert!(is_protected_system_dir(Path::new(r"C:\Program Files\pcsuite")));
        assert!(is_protected_system_dir(Path::new(r"C:\Program Files (x86)\pcsuite")));
        assert!(is_protected_system_dir(Path::new(r"C:\Windows\System32")));
        assert!(!is_protected_system_dir(Path::new(r"D:\UserApps\pcsuite")));

        let short_w = to_long_path_wide(Path::new(r"C:\pcsuite\pcsuite.exe"));
        assert!(!String::from_utf16_lossy(&short_w).starts_with(r"\\?\"));

        let long_seg = "a".repeat(260);
        let long_path = PathBuf::from(format!(r"C:\Users\Trần Văn A\{long_seg}\pcsuite.exe"));
        let long_w = to_long_path_wide(&long_path);
        let long_s = String::from_utf16_lossy(&long_w);
        assert!(long_s.starts_with(r"\\?\"));
        assert!(long_s.contains("Trần Văn A"));

        assert!(!action_requires_elevation("QUET_CHUOI", Path::new(r"C:\Program Files (x86)\pcsuite")));
        assert!(!action_requires_elevation("DON_CACHE", Path::new(r"C:\Program Files (x86)\pcsuite")));
        assert!(!action_requires_elevation("TAI_BAN_MOI", Path::new(r"C:\Program Files (x86)\pcsuite")));
        assert!(action_requires_elevation("TASK_AUTO", Path::new(r"D:\Portable\pcsuite")));
        assert!(action_requires_elevation("GO_SACH", Path::new(r"D:\Portable\pcsuite")));
        assert!(action_requires_elevation("VIET_HOA", Path::new(r"C:\Program Files (x86)\pcsuite")));
    }

    #[test]
    fn embedded_dictionaries_parse_cleanly() {
        let dict_bytes = EMBED_CORE_FILES.iter().find(|(n, _)| *n == "dictionary_vi.json").unwrap().1;
        let raw_dict_pairs = parse_flat_json_pairs_raw(&String::from_utf8_lossy(dict_bytes));
        let bad_dict: Vec<&str> = raw_dict_pairs
            .iter()
            .filter(|(k, _)| !has_cjk(k))
            .map(|(k, _)| k.as_str())
            .collect();
        assert!(bad_dict.is_empty(), "dictionary_vi.json contains non-CJK keys: {bad_dict:?}");
        assert!(raw_dict_pairs.len() > 6000, "expected >6000 CJK entries, got {}", raw_dict_pairs.len());
        assert!(raw_dict_pairs.iter().any(|(k, _)| k == "远控PC"));
        assert!(raw_dict_pairs.iter().any(|(k, _)| k == "电脑正在被远程控制，退出隐私模式请按下：Ctrl+Alt+Shift+Delete"));

        let custom_bytes = EMBED_CORE_FILES.iter().find(|(n, _)| *n == "custom_vi.json").unwrap().1;
        let raw_custom_pairs = parse_flat_json_pairs_raw(&String::from_utf8_lossy(custom_bytes));
        let bad_custom: Vec<&str> = raw_custom_pairs
            .iter()
            .filter(|(k, _)| !has_cjk(k))
            .map(|(k, _)| k.as_str())
            .collect();
        assert!(bad_custom.is_empty(), "custom_vi.json contains non-CJK keys: {bad_custom:?}");
        assert!(!raw_custom_pairs.is_empty());
    }

    #[test]
    fn rejects_non_cjk_keys_in_parse_serialize_and_upsert() {
        let dirty = r#"{
            "手机投屏": "Chiếu màn hình",
            "Phản chiếu điện thoại": "Chiếu màn hình mới",
            "25fps": "25fps"
        }"#;
        let parsed = parse_flat_json_pairs(dirty);
        assert_eq!(parsed, vec![("手机投屏".into(), "Chiếu màn hình".into())]);

        let mut map = BTreeMap::new();
        map.insert("手机投屏".into(), "Chiếu màn hình".into());
        map.insert("Thay đổi".into(), "Đổi".into());
        let serialized = serialize_flat_json_map(&map);
        assert!(serialized.contains("手机投屏"));
        assert!(!serialized.contains("Thay đổi"));

        let tmp_work = std::env::temp_dir().join(format!("vivo_dict_test_{}", std::process::id()));
        let tmp_app_data = std::env::temp_dir().join(format!("vivo_dict_appdata_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp_work);
        let _ = fs::remove_dir_all(&tmp_app_data);
        let _ = fs::create_dir_all(&tmp_work);
        let mut mgr = DictManager::load_with_app_data(&tmp_work, tmp_app_data.clone());
        let err = mgr.upsert_override("Phản chiếu điện thoại".into(), "Chiếu màn hình".into(), &tmp_work);
        let _ = fs::remove_dir_all(&tmp_work);
        let _ = fs::remove_dir_all(&tmp_app_data);
        assert!(err.is_err());
    }

    #[test]
    fn retranslating_preserves_original_source_zh() {
        let tmp_work = std::env::temp_dir().join(format!("vivo_retrans_test_{}", std::process::id()));
        let tmp_app_data = std::env::temp_dir().join(format!("vivo_retrans_appdata_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp_work);
        let _ = fs::remove_dir_all(&tmp_app_data);
        let _ = fs::create_dir_all(&tmp_work);
        let ext_file = tmp_work.join("user_custom_vi.json");
        fs::write(&ext_file, "{\n}\n").unwrap();

        let mut mgr = DictManager::load_with_app_data(&tmp_work, tmp_app_data.clone());
        mgr.upsert_override("手机投屏".into(), "Chiếu màn hình v1".into(), &tmp_work).unwrap();
        mgr.query = "Chiếu màn hình".into();
        let rows = mgr.build_filtered_rows();
        let row = rows.iter().find(|r| r.source_zh == "手机投屏").expect("expected 手机投屏 row");
        assert_eq!(row.vi, "Chiếu màn hình v1");

        // re-translate using immutable row.source_zh
        mgr.upsert_override(row.source_zh.to_string(), "Chiếu màn hình v2".into(), &tmp_work).unwrap();
        let saved = fs::read_to_string(&ext_file).unwrap();
        let _ = fs::remove_dir_all(&tmp_work);
        let _ = fs::remove_dir_all(&tmp_app_data);
        assert!(saved.contains("\"手机投屏\": \"Chiếu màn hình v2\""));
        assert!(!saved.contains("\"Chiếu màn hình v1\""));
    }
}
