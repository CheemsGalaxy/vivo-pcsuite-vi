fn main() {
    println!("cargo:rerun-if-changed=app.manifest");
    println!("cargo:rerun-if-changed=assets/app.ico");

    slint_build::compile("ui/app.slint").unwrap();

    #[cfg(windows)]
    {
        let pkg_ver = std::env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "1.1.2".into());
        let file_ver = format!("{pkg_ver}.0");
        let mut res = winresource::WindowsResource::new();
        res.set_icon("assets/app.ico");
        res.set("ProductName", "Vivo PCSuite - Việt Hóa Toolkit");
        res.set("FileDescription", "Bộ công cụ Việt hóa vivo PC Suite (Rust/Slint)");
        res.set("FileVersion", &file_ver);
        res.set("ProductVersion", &pkg_ver);
        res.set("CompanyName", "CheemsGalaxy");
        res.set("LegalCopyright", "Copyright (c) 2026 CheemsGalaxy (MIT)");
        res.set_manifest_file("app.manifest");
        res.compile().unwrap();
    }
}
