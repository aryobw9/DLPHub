// Abort edits if Deadlock is running (it overwrites configs on exit).
// DLPB_NOGUARD=1 bypasses checks in sandbox tests.
pub const GUARD_NAMES: [&str; 1] = ["deadlock"];

fn guarded_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    GUARD_NAMES.contains(&lower.strip_suffix(".exe").unwrap_or(&lower))
}

/// Returns lowercase names of running Deadlock processes. Empty = safe.
pub fn game_running() -> Vec<String> {
    if std::env::var("DLPB_NOGUARD").as_deref() == Ok("1") {
        return vec![];
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        };
        let mut found = Vec::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return found;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut entry) != 0 {
                loop {
                    let end = entry
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(entry.szExeFile.len());
                    let name = String::from_utf16_lossy(&entry.szExeFile[..end]).to_lowercase();
                    if guarded_name(&name) && !found.contains(&name) {
                        found.push(name);
                    }
                    if Process32NextW(snap, &mut entry) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
        }
        found
    }
    #[cfg(not(windows))]
    {
        vec![]
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn windows_executable_names_match_guard() {
        for name in ["Deadlock.EXE", "deadlock.exe", "deadlock"] {
            assert!(super::guarded_name(name), "Windows executable must be recognized: {name}");
        }
        assert!(!super::guarded_name("deadlock-helper.exe"));
        assert!(!super::guarded_name("deadlock-mod-manager.exe"));
        assert!(!super::guarded_name("DeadlockModManager.exe"));
    }

    #[test]
    fn env_bypass_returns_empty() {
        std::env::set_var("DLPB_NOGUARD", "1");
        assert!(super::game_running().is_empty());
        std::env::remove_var("DLPB_NOGUARD");
    }
}
