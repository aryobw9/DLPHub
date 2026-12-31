#[allow(
    non_snake_case,
    non_upper_case_globals,
    non_camel_case_types,
    dead_code,
    clippy::all
)]
pub mod Microsoft {
    pub mod Web {
        pub mod WebView2 {
            pub mod Win32 {
                mod windows_link {
                    extern "system" {
                        fn LoadLibraryExW(
                            lpLibFileName: *const u16,
                            hFile: *mut core::ffi::c_void,
                            dwFlags: u32,
                        ) -> *mut core::ffi::c_void;
                        fn GetModuleHandleW(lpModuleName: *const u16) -> *mut core::ffi::c_void;
                        fn GetProcAddress(
                            hModule: *mut core::ffi::c_void,
                            lpProcName: *const u8,
                        ) -> *mut core::ffi::c_void;
                        fn GetEnvironmentVariableW(
                            lpName: *const u16,
                            lpBuffer: *mut u16,
                            nSize: u32,
                        ) -> u32;
                    }

                    const EMBEDDED_DLL: &[u8] = include_bytes!("../x64/WebView2Loader.dll");
                    const LOAD_WITH_ALTERED_SEARCH_PATH: u32 = 0x0000_0008;

                    unsafe fn ensure_and_load(p: &std::path::Path) -> *mut core::ffi::c_void {
                        if let Some(parent) = p.parent() {
                            let _ = std::fs::create_dir_all(parent);
                        }
                        let matches = std::fs::read(p).ok().as_deref() == Some(EMBEDDED_DLL);
                        if !matches {
                            if std::fs::write(p, EMBEDDED_DLL).is_err() {
                                return core::ptr::null_mut();
                            }
                            if std::fs::read(p).ok().as_deref() != Some(EMBEDDED_DLL) {
                                return core::ptr::null_mut();
                            }
                        }
                        let wide: Vec<u16> = p
                            .as_os_str()
                            .to_string_lossy()
                            .encode_utf16()
                            .chain(core::iter::once(0))
                            .collect();
                        LoadLibraryExW(
                            wide.as_ptr(),
                            core::ptr::null_mut(),
                            LOAD_WITH_ALTERED_SEARCH_PATH,
                        )
                    }

                    unsafe fn load_webview2_loader() -> *mut core::ffi::c_void {
                        // 1. Reuse if already mapped in this process
                        let dll_name: [u16; 18] = [
                            'W' as u16, 'e' as u16, 'b' as u16, 'V' as u16, 'i' as u16, 'e' as u16,
                            'w' as u16, '2' as u16, 'L' as u16, 'o' as u16, 'a' as u16, 'd' as u16,
                            'e' as u16, 'r' as u16, '.' as u16, 'd' as u16, 'l' as u16, 0,
                        ];
                        let handle = GetModuleHandleW(dll_name.as_ptr());
                        if !handle.is_null() {
                            return handle;
                        }

                        // 2. Verify exact embedded bytes at %APPDATA%\DLPHub\WebView2Loader.dll
                        let mut appdata_buf = [0u16; 32768];
                        let appdata_var: [u16; 8] = [
                            'A' as u16, 'P' as u16, 'P' as u16, 'D' as u16, 'A' as u16, 'T' as u16,
                            'A' as u16, 0,
                        ];
                        let len = GetEnvironmentVariableW(
                            appdata_var.as_ptr(),
                            appdata_buf.as_mut_ptr(),
                            32768,
                        );
                        if len > 0 && (len as usize) < 32000 {
                            let appdata = String::from_utf16_lossy(&appdata_buf[..len as usize]);
                            let p = std::path::PathBuf::from(appdata)
                                .join("DLPHub")
                                .join("WebView2Loader.dll");
                            let h = ensure_and_load(&p);
                            if !h.is_null() {
                                return h;
                            }
                        }

                        // 3. Verified fallback at %TEMP%\DLPHub\WebView2Loader.dll
                        let temp_dll = std::env::temp_dir()
                            .join("DLPHub")
                            .join("WebView2Loader.dll");
                        ensure_and_load(&temp_dll)
                    }

                    pub unsafe fn resolve_proc(name: &[u8]) -> *mut core::ffi::c_void {
                        static HMODULE_CACHE: core::sync::atomic::AtomicUsize =
                            core::sync::atomic::AtomicUsize::new(0);
                        let mut h = HMODULE_CACHE.load(core::sync::atomic::Ordering::Relaxed);
                        if h == 0 {
                            let loaded = load_webview2_loader();
                            if loaded.is_null() {
                                return core::ptr::null_mut();
                            }
                            h = loaded as usize;
                            HMODULE_CACHE.store(h, core::sync::atomic::Ordering::Relaxed);
                        }
                        GetProcAddress(h as *mut core::ffi::c_void, name.as_ptr())
                    }

                    macro_rules! link_webview2 {
                        ($library:literal $abi:literal fn $function:ident ( $($arg:ident : $arg_ty:ty),* $(,)? ) -> $ret:ty) => {
                            #[inline]
                            pub unsafe fn $function($($arg : $arg_ty),*) -> $ret {
                                type Func = unsafe extern "system" fn($($arg_ty),*) -> $ret;
                                static ADDR: core::sync::atomic::AtomicUsize =
                                    core::sync::atomic::AtomicUsize::new(0);
                                let mut ptr = ADDR.load(core::sync::atomic::Ordering::Relaxed);
                                if ptr == 0 {
                                    let resolved = $crate::Microsoft::Web::WebView2::Win32::windows_link::resolve_proc(
                                        concat!(stringify!($function), "\0").as_bytes(),
                                    );
                                    if resolved.is_null() {
                                        return windows_core::HRESULT(-2147467259); // E_FAIL
                                    }
                                    ptr = resolved as usize;
                                    ADDR.store(ptr, core::sync::atomic::Ordering::Relaxed);
                                }
                                let f: Func = core::mem::transmute(ptr);
                                f($($arg),*)
                            }
                        };
                    }

                    pub(crate) use link_webview2 as link;
                }

                include!("bindings.rs");
            }
        }
    }
}

pub mod declared_interfaces;

#[cfg(test)]
mod test {
    use windows_core::w;

    use crate::Microsoft::Web::WebView2::Win32::*;

    #[test]
    fn compare_eq() {
        let mut result = 1;
        unsafe { CompareBrowserVersions(w!("1.0.0"), w!("1.0.0"), &mut result) }.unwrap();
        assert_eq!(0, result);
    }

    #[test]
    fn compare_lt() {
        let mut result = 0;
        unsafe { CompareBrowserVersions(w!("1.0.0"), w!("1.0.1"), &mut result) }.unwrap();
        assert_eq!(-1, result);
    }

    #[test]
    fn compare_gt() {
        let mut result = 0;
        unsafe { CompareBrowserVersions(w!("2.0.0"), w!("1.0.1"), &mut result) }.unwrap();
        assert_eq!(1, result);
    }
}
