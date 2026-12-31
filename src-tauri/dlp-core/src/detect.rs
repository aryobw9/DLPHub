// System/hardware helpers (MD5 helper retained for backward-compatible HWID hashing).

pub fn md5_hex(data: &[u8]) -> String {
    use md5::{Digest, Md5};
    let mut h = Md5::new();
    h.update(data);
    let d = h.finalize();
    d.iter().map(|b| format!("{b:02x}")).collect()
}

/// Query Windows display class keys in the registry for dedicated GPU VRAM (bytes).
pub fn detect_vram_bytes() -> u64 {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_LOCAL_MACHINE;
        use winreg::RegKey;
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        let class_path =
            r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";
        let Ok(class_key) = hklm.open_subkey(class_path) else {
            return 0;
        };
        let mut max_vram = 0u64;
        for subkey_name in class_key.enum_keys().flatten() {
            if subkey_name.starts_with("00") {
                if let Ok(sub) = class_key.open_subkey(&subkey_name) {
                    if let Ok(qw) = sub.get_value::<u64, _>("HardwareInformation.qwMemorySize") {
                        max_vram = max_vram.max(qw);
                    } else if let Ok(dw) = sub.get_value::<u32, _>("HardwareInformation.MemorySize")
                    {
                        max_vram = max_vram.max(dw as u64);
                    }
                }
            }
        }
        max_vram
    }
    #[cfg(not(windows))]
    {
        0
    }
}
