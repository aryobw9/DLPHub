fn main() {
    println!("cargo:rerun-if-changed=../ui");

    #[cfg(target_os = "windows")]
    {
        const APP_MANIFEST: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false" />
      </requestedPrivileges>
    </security>
  </trustInfo>
</assembly>
"#;

        // Embed icons & version info via tauri-build without an app manifest so we can attach
        // one single Common-Controls v6 + asInvoker manifest cleanly to both bins and lib tests.
        let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
        let attrs = tauri_build::Attributes::new().windows_attributes(windows);
        tauri_build::try_build(attrs).expect("failed to run tauri-build");

        let out_dir = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        let manifest_path = out_dir.join("dlpbooster.manifest");
        std::fs::write(&manifest_path, APP_MANIFEST).expect("failed to write app manifest");

        let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
        if target_env == "msvc" {
            println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
            println!("cargo:rustc-link-arg=/MANIFESTUAC:NO");
            println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest_path.display());
        } else if target_env == "gnu" {
            // Compile manifest-only resource object so bins (which already get icons/version from
            // tauri-winres) and lib unit-test binaries (which need comctl32 v6 for TaskDialogIndirect)
            // both receive one manifest with zero duplicate .rsrc leaf warnings.
            let rc_path = out_dir.join("dlpbooster_manifest.rc");
            let obj_path = out_dir.join("dlpbooster_manifest.o");
            std::fs::write(&rc_path, "1 24 \"dlpbooster.manifest\"\n")
                .expect("failed to write manifest rc");
            let windres = std::process::Command::new("windres")
                .current_dir(&out_dir)
                .args(["-i", "dlpbooster_manifest.rc", "-o", "dlpbooster_manifest.o"])
                .status()
                .expect("failed to invoke windres for app manifest");
            assert!(windres.success(), "windres failed compiling app manifest");
            println!("cargo:rustc-link-arg={}", obj_path.display());

            // Strip MinGW's implicit default-manifest.o to prevent ld.exe .rsrc merge conflicts.
            if let Ok(out) = std::process::Command::new("x86_64-w64-mingw32-gcc")
                .arg("-dumpspecs")
                .output()
            {
                if out.status.success() {
                    let specs = String::from_utf8_lossy(&out.stdout);
                    let needle = "%{!shared:%:if-exists(default-manifest.o%s)}";
                    if specs.contains(needle) {
                        let patched = specs.replace(needle, "");
                        let specs_path = out_dir.join("no-default-manifest.specs");
                        if std::fs::write(&specs_path, patched).is_ok() {
                            println!("cargo:rustc-link-arg=-specs={}", specs_path.display());
                        }
                    }
                }
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        tauri_build::build();
    }
}
