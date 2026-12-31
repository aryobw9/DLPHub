use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// Set before the hook is installed so repeated calls cannot stack hooks.
static PANIC_HOOK_INSTALLED: AtomicBool = AtomicBool::new(false);
/// Re-entry guard: a panic while writing the panic record must not recurse.
static LOGGING_PANIC: AtomicBool = AtomicBool::new(false);
/// Log file that actually received the last successful write. Lets diag-
/// nostics and the startup error dialog point at the fallback location.
static ACTIVE_LOG_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);
/// Serializes rotation + append across threads.
static LOG_LOCK: Mutex<()> = Mutex::new(());

/// Candidate log files in fallback order: the canonical AppData location,
/// then `%TEMP%\DLPHub\logs`, then `<exe dir>\logs`. An unwritable AppData is
/// one of the failure modes this logging exists to capture, so a write must
/// never be the reason a diagnostic is lost.
fn candidate_paths(data_dir: &Path) -> Vec<PathBuf> {
    let mut paths = vec![log_path(data_dir)];

    let mut temp = std::env::temp_dir();
    temp.push("DLPHub");
    temp.push("logs");
    temp.push("app.log");
    paths.push(temp);

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            paths.push(dir.join("logs").join("app.log"));
        }
    }

    paths
}

/// Log file currently in use. Falls back to the canonical AppData path when
/// nothing has been written yet, so callers always get a usable location.
pub fn active_log_path(data_dir: &Path) -> PathBuf {
    let guard = ACTIVE_LOG_PATH
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    guard
        .clone()
        .unwrap_or_else(|| log_path(data_dir))
}

fn remember_path(path: &Path) {
    let mut guard = ACTIVE_LOG_PATH
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if guard.as_deref() != Some(path) {
        *guard = Some(path.to_path_buf());
    }
}

/// Append one line, rotating first. Returns `false` when the location is not
/// writable so the caller can try the next candidate.
fn append_line(path: &Path, line: &str) -> bool {
    let _guard = LOG_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let Some(dir) = path.parent() else {
        return false;
    };
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }

    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() > 1_000_000 {
            let old = dir.join("app.old.log");
            let _ = std::fs::remove_file(&old);
            let _ = std::fs::rename(path, &old);
        }
    }

    match OpenOptions::new().create(true).append(true).open(path) {
        Ok(mut file) => file.write_all(line.as_bytes()).is_ok(),
        Err(_) => false,
    }
}

pub fn log_path(data_dir: &Path) -> PathBuf {
    data_dir.join("logs").join("app.log")
}

/// Append a line to the log, rotating if larger than 1MB.
///
/// Writes go to `%APPDATA%\DLPHub\logs\app.log` when that location is usable;
/// otherwise they fall back to `%TEMP%\DLPHub\logs\app.log` and then
/// `<exe dir>\logs\app.log` (see `candidate_paths`).
pub fn log(data_dir: &Path, level: &str, msg: &str) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let ts = crate::install::timestamp_utc(now);
    let line = format!("[{ts}] [{level}] {msg}\n");

    for path in candidate_paths(data_dir) {
        if append_line(&path, &line) {
            remember_path(&path);
            return;
        }
    }
}

/// Install a process-wide panic hook that persists panics to `app.log`.
///
/// Release builds use `panic = "abort"` together with
/// `windows_subsystem = "windows"`, so a panic prints nothing and the process
/// simply disappears. `set_hook` still runs before the abort, which makes this
/// the only way an instant exit leaves evidence on disk. The default hook is
/// kept so debug builds still print to the console.
pub fn install_panic_hook(data_dir: PathBuf) {
    if PANIC_HOOK_INSTALLED.swap(true, Ordering::SeqCst) {
        return;
    }

    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if !LOGGING_PANIC.swap(true, Ordering::SeqCst) {
            let payload = info
                .payload()
                .downcast_ref::<&str>()
                .map(|s| (*s).to_string())
                .or_else(|| info.payload().downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "<non-string panic payload>".into());
            let location = info
                .location()
                .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
                .unwrap_or_else(|| "<unknown location>".into());
            let thread = std::thread::current()
                .name()
                .map(str::to_string)
                .unwrap_or_else(|| "<unnamed>".into());
            // Symbols may be stripped in release builds, but the frame
            // addresses still pin down the failing module.
            let backtrace = std::backtrace::Backtrace::force_capture();
            log(
                &data_dir,
                "PANIC",
                &format!("thread '{thread}' panicked at {location}: {payload}\n{backtrace}"),
            );
        }
        previous(info);
    }));
}

/// Retrieve the last `lines_count` log lines for diagnostics reporting.
pub fn recent_logs(data_dir: &Path, lines_count: usize) -> Vec<String> {
    let p = active_log_path(data_dir);
    let Ok(content) = std::fs::read_to_string(&p) else {
        return vec![];
    };
    let all: Vec<&str> = content.lines().collect();
    let start = all.len().saturating_sub(lines_count);
    all[start..].iter().map(|s| s.to_string()).collect()
}
