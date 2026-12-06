fn main() {
    slint_build::compile("ui/app.slint").unwrap();

    #[cfg(windows)]
    {
        let pkg_ver = std::env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "1.1.0".into());
        let file_ver = format!("{pkg_ver}.0");
        let mut res = winresource::WindowsResource::new();
        res.set_icon("assets/app.ico");
        res.set("ProductName", "Vivo PCSuite - Việt Hóa Toolkit");
        res.set("FileDescription", "Bộ công cụ Việt hóa vivo PC Suite (Rust/Slint)");
        res.set("FileVersion", &file_ver);
        res.set("ProductVersion", &pkg_ver);
        res.set("CompanyName", "CheemsGalaxy");
        res.set("LegalCopyright", "Copyright (c) 2026 CheemsGalaxy (MIT)");
        res.set_manifest(
            r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="requireAdministrator" uiAccess="false" />
      </requestedPrivileges>
    </security>
  </trustInfo>
</assembly>"#,
        );
        res.compile().unwrap();
    }
}
