// Tauri commands: IPC layer over dlp-core and native Windows subsystems.
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Instant;

use dlp_core::{backup, detect, discovery, guard, install, settings};

// ---------- discovery ----------
#[derive(Serialize)]
pub struct FoundDto {
    pub deadlock: String,
    pub owned: bool,
}

impl From<discovery::Found> for FoundDto {
    fn from(f: discovery::Found) -> Self {
        FoundDto { deadlock: f.deadlock, owned: f.owned }
    }
}

#[tauri::command]
pub async fn find_game() -> Option<FoundDto> {
    tauri::async_runtime::spawn_blocking(|| discovery::find_game().map(Into::into))
        .await
        .ok()
        .flatten()
}

#[tauri::command]
pub async fn pick_game(path: String) -> Option<FoundDto> {
    tauri::async_runtime::spawn_blocking(move || discovery::validate_manual(&path).map(Into::into))
        .await
        .ok()
        .flatten()
}

// ---------- guard ----------
#[tauri::command]
pub async fn check_running() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(guard::game_running)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn get_mod_cache_status_cmd() -> Vec<crate::mod_cache::ModStatusDto> {
    tauri::async_runtime::spawn_blocking(crate::mod_cache::get_all_mod_statuses)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn clear_mod_cache_cmd() -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(crate::mod_cache::clear_mod_cache)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn apply_perf_optimization_cmd(
    app: tauri::AppHandle,
    req: dlp_core::perf_overlay::OptimizationRequest,
) -> Result<Vec<install::StepLog>, String> {
    let deadlock = resolve_path(&req.deadlock_path)?;
    let mut req_mut = req;
    req_mut.deadlock_path = deadlock;

    // Outdated graphics addons have been removed; do not download or deploy any VPKs.
    let cache_dir = crate::mod_cache::get_cache_dir();
    let _ = &app;
    let data_dir = settings::data_dir();

    tauri::async_runtime::spawn_blocking(move || {
        dlp_core::perf_overlay::apply_optimization_flow(req_mut, &data_dir, &cache_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn apply_fov_only_cmd(
    path: String,
    fov: u32,
    aspect_ratio: String,
    aspect_ratio_enabled: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let deadlock = resolve_path(&path)?;
        let data_dir = settings::data_dir();
        dlp_core::perf_overlay::apply_fov_only_flow(
            std::path::Path::new(&deadlock),
            fov,
            &aspect_ratio,
            aspect_ratio_enabled,
            Some(&data_dir),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn apply_fps_only_cmd(path: String, fps_limit: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let deadlock = resolve_path(&path)?;
        let data_dir = settings::data_dir();
        let limit = fps_limit.unwrap_or_else(|| "DEFAULT".to_string());
        dlp_core::perf_overlay::apply_fps_only_flow(
            std::path::Path::new(&deadlock),
            &limit,
            Some(&data_dir),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

fn require_main_window(window: &tauri::Window) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Command is only permitted from the main window".into());
    }
    Ok(())
}

fn is_safe_local_disk_path(p: &str) -> bool {
    let trimmed = p.trim();
    if trimmed.is_empty() || trimmed.starts_with("\\\\") || trimmed.starts_with("//") || trimmed.starts_with("\\??\\") {
        return false;
    }
    matches!(
        std::path::Path::new(trimmed).components().next(),
        Some(std::path::Component::Prefix(pref)) if matches!(pref.kind(), std::path::Prefix::Disk(_))
    )
}

fn resolve_path(path: &str) -> Result<String, String> {
    let p = if path.trim().is_empty() {
        settings::load().last_path.unwrap_or_default()
    } else {
        path.to_string()
    };
    if !is_safe_local_disk_path(&p) || !std::path::Path::new(&p).join("game").join("citadel").is_dir() {
        return Err("no valid Deadlock path — locate the game first".into());
    }
    Ok(p)
}

// ---------- backup / restore ----------
#[derive(Serialize)]
pub struct BackupInfo {
    pub name: String,
    pub size_bytes: u64,
    pub is_main: bool,
}

#[tauri::command]
pub async fn do_backup_cmd(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let deadlock = resolve_path(&path)?;
        let cit = std::path::Path::new(&deadlock).join("game").join("citadel");
        backup::do_backup(&cit, &settings::data_dir())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_backups() -> Vec<BackupInfo> {
    tauri::async_runtime::spawn_blocking(|| {
        backup::list_backups_with_details(&settings::data_dir())
            .into_iter()
            .map(|b| BackupInfo {
                name: b.name,
                size_bytes: b.size_bytes,
                is_main: b.is_main,
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn delete_backup_cmd(name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = name.trim();
        if trimmed.is_empty()
            || !trimmed.starts_with("backup_")
            || trimmed.len() > 128
            || !trimmed
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            return Err("invalid backup name".into());
        }
        let mut comps = std::path::Path::new(trimmed).components();
        match (comps.next(), comps.next()) {
            (Some(std::path::Component::Normal(_)), None) => {}
            _ => return Err("invalid backup name".into()),
        }
        let data_dir = settings::data_dir();
        if backup::is_main_backup(&data_dir, trimmed) {
            return Err("Cannot delete the initial original game backup".into());
        }
        let root = backup::backups_root(&data_dir)
            .canonicalize()
            .map_err(|e| format!("backup root error: {e}"))?;
        let bdir = root.join(trimmed);
        let meta = std::fs::symlink_metadata(&bdir)
            .map_err(|_| format!("backup not found: {trimmed}"))?;
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("invalid backup directory".into());
        }
        let canon = bdir.canonicalize().map_err(|e| e.to_string())?;
        if !canon.starts_with(&root) || canon == root {
            return Err("backup path escapes backups directory".into());
        }
        backup::rm_ro(&canon);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct RestoreReportDto {
    pub restored_gi: bool,
    pub restored_video: bool,
    pub removed_addons: Vec<String>,
    pub restored_addons: usize,
}

#[tauri::command]
pub async fn do_restore(name: String, path: String) -> Result<RestoreReportDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let running = guard::game_running();
        if !running.is_empty() {
            return Err(format!("game running: {} — close Deadlock first", running.join(", ")));
        }
        let deadlock = resolve_path(&path)?;
        let cit = std::path::Path::new(&deadlock).join("game").join("citadel");
        backup::restore(&cit, &settings::data_dir(), &name).map(|r| RestoreReportDto {
            restored_gi: r.restored_gi,
            restored_video: r.restored_video,
            removed_addons: r.removed_addons,
            restored_addons: r.restored_addons,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn revert_original_cmd(path: String) -> Result<RestoreReportDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let running = guard::game_running();
        if !running.is_empty() {
            return Err(format!("game running: {} — close Deadlock first", running.join(", ")));
        }
        let deadlock = resolve_path(&path)?;
        let cit = std::path::Path::new(&deadlock).join("game").join("citadel");
        backup::revert_original(&cit).map(|r| RestoreReportDto {
            restored_gi: r.restored_gi,
            restored_video: r.restored_video,
            removed_addons: r.removed_addons,
            restored_addons: r.restored_addons,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- settings ----------
#[derive(Serialize)]
pub struct SettingsDto {
    pub lang: String,
    pub last_path: Option<String>,
    pub better_breakables: bool,
    pub higher_brightness: bool,
    pub reduce_clutter: bool,
    pub hero_potato: bool,
    pub fov: u32,
    pub aspect_ratio: String,
    pub aspect_ratio_enabled: bool,
    pub reduced_motion: bool,
    pub fps_max: Option<u32>,
    pub custom_autoexec: String,
    pub renderer: String,
    pub stop_cloth_anim: bool,
    pub ragdoll_fade: bool,
}

impl From<settings::Settings> for SettingsDto {
    fn from(s: settings::Settings) -> Self {
        SettingsDto {
            lang: s.lang,
            last_path: s.last_path,
            better_breakables: s.better_breakables,
            higher_brightness: s.higher_brightness,
            reduce_clutter: s.reduce_clutter,
            hero_potato: s.hero_potato,
            fov: s.fov,
            aspect_ratio: s.aspect_ratio,
            aspect_ratio_enabled: s.aspect_ratio_enabled,
            reduced_motion: s.reduced_motion,
            fps_max: s.fps_max,
            custom_autoexec: s.custom_autoexec,
            renderer: s.renderer,
            stop_cloth_anim: s.stop_cloth_anim,
            ragdoll_fade: s.ragdoll_fade,
        }
    }
}

#[derive(Deserialize)]
pub struct SettingsPatch {
    pub lang: Option<String>,
    pub last_path: Option<String>,
    pub better_breakables: Option<bool>,
    pub higher_brightness: Option<bool>,
    pub reduce_clutter: Option<bool>,
    pub hero_potato: Option<bool>,
    pub fov: Option<u32>,
    pub aspect_ratio: Option<String>,
    pub aspect_ratio_enabled: Option<bool>,
    pub reduced_motion: Option<bool>,
    pub fps_max: Option<i32>,
    pub custom_autoexec: Option<String>,
    pub renderer: Option<String>,
    pub stop_cloth_anim: Option<bool>,
    pub ragdoll_fade: Option<bool>,
}

#[tauri::command]
pub async fn get_settings() -> SettingsDto {
    tauri::async_runtime::spawn_blocking(|| settings::load().into())
        .await
        .unwrap_or_else(|_| settings::Settings::default().into())
}

#[tauri::command]
pub async fn set_settings(patch: SettingsPatch) -> Result<SettingsDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut s = settings::load();
        if let Some(lang) = patch.lang {
            if lang != "en" && lang != "fa" {
                return Err("lang must be en".into());
            }
            s.lang = "en".into();
        }
        if let Some(p) = patch.last_path {
            let trimmed = p.trim();
            if trimmed.is_empty() {
                s.last_path = None;
            } else {
                let valid = discovery::validate_manual(trimmed)
                    .ok_or_else(|| "Invalid Deadlock directory".to_string())?;
                s.last_path = Some(valid.deadlock);
            }
        }
        if let Some(fov) = patch.fov {
            let clamped = fov.clamp(70, 120);
            s.fov = clamped - (clamped % 5);
        }
        if let Some(ar) = patch.aspect_ratio {
            s.aspect_ratio = ar;
        }
        if let Some(are) = patch.aspect_ratio_enabled {
            s.aspect_ratio_enabled = are;
        }
        if let Some(rm) = patch.reduced_motion {
            s.reduced_motion = rm;
        }
        if let Some(b) = patch.better_breakables {
            s.better_breakables = b;
        }
        if let Some(hb) = patch.higher_brightness {
            s.higher_brightness = hb;
        }
        if let Some(rc) = patch.reduce_clutter {
            s.reduce_clutter = rc;
        }
        if let Some(hp) = patch.hero_potato {
            s.hero_potato = hp;
        }
        if let Some(ca_stop) = patch.stop_cloth_anim {
            s.stop_cloth_anim = ca_stop;
        }
        if let Some(rf) = patch.ragdoll_fade {
            s.ragdoll_fade = rf;
        }
        if let Some(fm) = patch.fps_max {
            s.fps_max = if fm < 0 { None } else { Some((fm as u32).min(1000)) };
        }
        if let Some(ca) = patch.custom_autoexec {
            s.custom_autoexec = ca;
        }
        if let Some(r) = patch.renderer {
            if !["default", "dx11", "vulkan"].contains(&r.as_str()) {
                return Err("renderer must be default, dx11, or vulkan".into());
            }
            s.renderer = r;
        }
        settings::save(&s).map_err(|e| e.to_string())?;
        Ok(s.into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn reset_settings_cmd() -> Result<SettingsDto, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let s = settings::reset().map_err(|e| format!("Failed to reset settings: {e}"))?;
        dlp_core::logger::log(&settings::data_dir(), "INFO", "Settings reset to defaults by user");
        Ok(s.into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_diagnostics() -> String {
    tauri::async_runtime::spawn_blocking(|| {
        let data_dir = settings::data_dir();
        let mut diag = String::new();
        diag.push_str("=== DLPHub Diagnostics Report ===\n");
        diag.push_str(&format!("OS: {}\n", std::env::consts::OS));
        diag.push_str(&format!("Arch: {}\n", std::env::consts::ARCH));
        diag.push_str(&format!("Data Dir: {:?}\n", data_dir));
        diag.push_str(&format!("Log Path: {:?}\n", dlp_core::logger::active_log_path(&data_dir)));

        let s = settings::load();
        diag.push_str(&format!(
            "Settings: lang={}, last_path={:?}, fov={}, aspect_ratio={}, aspect_ratio_enabled={}, fps_max={:?}, hero_potato={}\n",
            s.lang, s.last_path, s.fov, s.aspect_ratio, s.aspect_ratio_enabled, s.fps_max, s.hero_potato
        ));

        let vram_bytes = detect::detect_vram_bytes();
        diag.push_str(&format!("Detected Dedicated VRAM: {} MB\n", vram_bytes / (1024 * 1024)));
        diag.push_str(&format!("Deadlock Detected: {:?}\n", discovery::find_game()));
        diag.push_str(&format!("Game Running: {:?}\n", guard::game_running()));

        let backups = backup::list_backups_with_details(&data_dir);
        diag.push_str(&format!("Backups Count: {}\n", backups.len()));
        for b in backups {
            diag.push_str(&format!("  - {}: {} bytes\n", b.name, b.size_bytes));
        }

        diag.push_str("\n=== Recent Logs (Last 50 lines) ===\n");
        let logs = dlp_core::logger::recent_logs(&data_dir, 50);
        if logs.is_empty() {
            diag.push_str("(No logs recorded yet)\n");
        } else {
            for line in logs {
                diag.push_str(&line);
                diag.push('\n');
            }
        }
        diag
    })
    .await
    .unwrap_or_else(|e| format!("Diagnostics failed: {e}"))
}

#[tauri::command]
pub fn get_app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

// ---------- updater ----------
#[derive(Serialize, Deserialize)]
pub struct UpdateCheckDto {
    pub should_update: bool,
    pub current_version: String,
    pub version: String,
    pub body: Option<String>,
    pub download_url: Option<String>,
    pub html_url: Option<String>,
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

fn is_version_greater(latest: &str, current: &str) -> bool {
    let parse = |s: &str| semver::Version::parse(s.trim().trim_start_matches(['v', 'V']));
    match (parse(latest), parse(current)) {
        (Ok(l), Ok(c)) => l > c,
        _ => false,
    }
}

#[tauri::command]
pub async fn check_for_updates(app: tauri::AppHandle) -> Result<UpdateCheckDto, String> {
    let curr = app.package_info().version.to_string();
    let res = crate::http_client()
        .get("https://api.github.com/repos/aryobw9/DLPHub/releases/latest")
        .header("Accept", "application/vnd.github.v3+json")
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| format!("Network request failed: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("Update server returned HTTP {}", res.status()));
    }

    let release: GitHubRelease = res.json().await.map_err(|e| format!("Failed to parse release: {e}"))?;
    let latest_tag = release.tag_name.clone();
    let should = is_version_greater(&latest_tag, &curr);

    let download_url = release
        .assets
        .iter()
        .find(|a| a.name.ends_with(".exe"))
        .map(|a| a.browser_download_url.clone())
        .unwrap_or_else(|| release.html_url.clone());

    Ok(UpdateCheckDto {
        should_update: should,
        current_version: curr,
        version: latest_tag,
        body: release.body,
        download_url: Some(download_url),
        html_url: Some(release.html_url),
    })
}

pub(crate) fn validate_external_url(raw: &str) -> Result<url::Url, String> {
    let trimmed = raw.trim();
    if trimmed.contains('\\') || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Invalid characters in URL".into());
    }
    let parsed = url::Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("Only https:// URLs are allowed".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() || parsed.port().is_some() {
        return Err("URL credentials and custom ports are not allowed".into());
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let path = parsed.path().to_ascii_lowercase();
    let allowed = match host.as_str() {
        "github.com" => path.starts_with("/aryobw9/dlphub/"),
        "deadlockpersian.com" | "deadlockpersian.ir" => true,
        _ => false,
    };
    if !allowed {
        return Err(format!("Blocked untrusted host or path: {host}{}", parsed.path()));
    }
    Ok(parsed)
}

#[tauri::command]
pub async fn open_download_url(url: String) -> Result<(), String> {
    let parsed = validate_external_url(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        open::that(parsed.as_str()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn open_logs_folder() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let data_dir = settings::data_dir();
        let active = dlp_core::logger::active_log_path(&data_dir);
        let logs_dir = active
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| data_dir.join("logs"));
        let _ = std::fs::create_dir_all(&logs_dir);
        open::that(&logs_dir).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn log_client_error(level: String, message: String) -> Result<(), String> {
    static RATE: Mutex<Option<(Instant, u32)>> = Mutex::new(None);
    {
        let mut guard = RATE.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        match *guard {
            Some((start, count)) if now.duration_since(start).as_secs() < 60 => {
                if count >= 20 {
                    return Ok(());
                }
                *guard = Some((start, count + 1));
            }
            _ => *guard = Some((now, 1)),
        }
    }
    let safe_level = match level.trim().to_ascii_uppercase().as_str() {
        "INFO" => "INFO",
        "WARN" => "WARN",
        _ => "ERROR",
    };
    let clean_msg: String = message
        .chars()
        .map(|c| if c == '\r' || c == '\n' || c.is_control() { ' ' } else { c })
        .take(1024)
        .collect();
    dlp_core::logger::log(&settings::data_dir(), safe_level, &clean_msg);
    Ok(())
}

// ---------- Latency & Valve SDR Server Picker ----------

#[tauri::command]
pub async fn check_admin_status() -> bool {
    tauri::async_runtime::spawn_blocking(crate::latency::is_elevated)
        .await
        .unwrap_or(false)
}

#[tauri::command]
pub async fn restart_as_admin() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        if let Ok(exe) = std::env::current_exe() {
            let verb: Vec<u16> = "runas\0".encode_utf16().collect();
            let file: Vec<u16> = exe.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
            let rc = unsafe {
                ShellExecuteW(
                    std::ptr::null_mut(),
                    verb.as_ptr(),
                    file.as_ptr(),
                    std::ptr::null(),
                    std::ptr::null(),
                    1,
                ) as isize
            };
            if rc > 32 {
                crate::perform_safe_shutdown_cleanup();
                std::process::exit(0);
            }
            return Err("UAC elevation was cancelled or failed".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn get_valve_clusters() -> Result<Vec<crate::latency::ValveCluster>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let blocked = crate::latency::get_firewall_blocked_clusters_raw();
        let mut list = Vec::new();
        for def in crate::latency::VALVE_CLUSTERS_RAW {
            list.push(crate::latency::ValveCluster {
                id: def.id.to_string(),
                name: def.name.to_string(),
                name_fa: def.name_fa.to_string(),
                region: def.region.to_string(),
                region_name: def.region_name.to_string(),
                region_name_fa: def.region_name_fa.to_string(),
                primary_ip: def.primary_ip.to_string(),
                relay_ips: def.relay_ips.iter().map(|s| s.to_string()).collect(),
                ping_ms: None,
                avg_ms: None,
                jitter_ms: None,
                loss_pct: 0.0,
                stability: None,
                is_blocked: blocked.contains(def.id),
                is_top5: false,
            });
        }
        list
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ping_valve_clusters() -> Result<Vec<crate::latency::ValveCluster>, String> {
    tauri::async_runtime::spawn_blocking(crate::latency::benchmark_clusters_parallel)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn deep_benchmark_clusters_cmd(
    duration_secs: Option<u32>,
) -> Result<Vec<crate::latency::ValveCluster>, String> {
    let secs = duration_secs.unwrap_or(30);
    tauri::async_runtime::spawn_blocking(move || crate::latency::deep_benchmark_clusters(secs))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_cluster_block(id: String, blocked: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if blocked {
            if let Some(def) = crate::latency::VALVE_CLUSTERS_RAW.iter().find(|c| c.id == id) {
                let ips: Vec<String> = def.relay_ips.iter().map(|s| s.to_string()).collect();
                crate::latency::block_cluster_relay(&id, &ips)?;
            }
        } else {
            crate::latency::unblock_cluster_relay(&id)?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn apply_top5_clusters(top5_ids: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || crate::latency::apply_top5_firewall_rules(&top5_ids))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn unblock_all_clusters() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(crate::latency::unblock_all_clusters_relays)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn apply_cluster_preset_cmd(blocked_ids: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::latency::apply_cluster_preset_rules(&blocked_ids)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- LAN & VIP Account Auth ----------
use crate::lan_query::{self, A2SServerInfo};
use crate::lan_supervisor::{self, LanHostConfig, LanServerStatus, LocalIpInfo};
use crate::lan_vip::{
    self, VipCreateResponse, VipJoinResponse, VipRedeemResponse, VipRoomStatus, VipStatusResponse,
};

fn resolve_account_token(passed: Option<String>) -> Option<String> {
    passed
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
}

#[tauri::command]
pub async fn request_ts_otp_cmd() -> Result<serde_json::Value, String> {
    lan_vip::request_ts_otp().await
}

#[tauri::command]
pub async fn check_ts_otp_cmd(code: String) -> Result<serde_json::Value, String> {
    let data = lan_vip::check_ts_otp(code).await?;
    let mut sanitized = data.clone();
    if let Some(tok) = data["session_token"]
        .as_str()
        .or_else(|| data["token"].as_str())
        .filter(|s| !s.trim().is_empty())
    {
        let nick = data["nickname"].as_str().map(str::to_string);
        let fc = data["friend_code"].as_str().map(str::to_string);
        let _ = crate::identity::update_identity_links(nick, None, Some(tok.to_string()), fc);
        if let Some(obj) = sanitized.as_object_mut() {
            obj.remove("session_token");
            obj.remove("token");
            obj.insert("linked".to_string(), serde_json::Value::Bool(true));
        }
    }
    Ok(sanitized)
}

#[tauri::command]
pub async fn poke_ts_otp_cmd(code: String, nickname: String) -> Result<serde_json::Value, String> {
    lan_vip::poke_ts_otp(code, nickname).await
}

#[tauri::command]
pub async fn verify_ts_otp_cmd(code: String, otp: String) -> Result<serde_json::Value, String> {
    let data = lan_vip::verify_ts_otp(code, otp).await?;
    let tok = data["session_token"]
        .as_str()
        .or_else(|| data["token"].as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Coordinator did not return a session token".to_string())?;
    let nick = data["nickname"].as_str().map(str::to_string);
    let fc = data["friend_code"].as_str().map(str::to_string);
    let id = crate::identity::update_identity_links(nick.clone(), None, Some(tok.to_string()), fc.clone())?;
    Ok(serde_json::json!({
        "success": true,
        "linked": true,
        "nickname": id.nickname,
        "friend_code": id.website_friend_code,
    }))
}

#[tauri::command]
pub async fn sign_out_website_cmd() -> Result<crate::identity::VoiceIdentityPublic, String> {
    tauri::async_runtime::spawn_blocking(crate::identity::clear_website_token)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_lan_local_ips() -> Vec<LocalIpInfo> {
    tauri::async_runtime::spawn_blocking(lan_supervisor::get_local_ipv4_addresses)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn start_lan_server(
    app: tauri::AppHandle,
    config: LanHostConfig,
) -> Result<LanServerStatus, String> {
    lan_supervisor::start_dedicated_server(Some(&app), config).await
}

#[tauri::command]
pub async fn stop_lan_server() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(lan_supervisor::stop_dedicated_server)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_lan_server_status() -> LanServerStatus {
    tauri::async_runtime::spawn_blocking(lan_supervisor::get_server_status)
        .await
        .unwrap_or(LanServerStatus {
            is_running: false,
            pid: None,
            host_ip: String::new(),
            public_port: 27005,
            map_name: String::new(),
            crashed: false,
            exit_code: None,
        })
}

#[tauri::command]
pub fn send_lan_server_command(command: String) -> Result<(), String> {
    lan_supervisor::send_server_command(&command)
}

#[tauri::command]
pub async fn query_lan_server(ip: String, port: u16) -> Result<A2SServerInfo, String> {
    lan_query::query_a2s_info(&ip, port).await
}

#[tauri::command]
pub async fn create_vip_room_cmd(
    api_url: Option<String>,
    nickname: String,
    mode: Option<String>,
    is_modded: Option<bool>,
    mod_mode: Option<String>,
    enable_sdr: Option<bool>,
    room_name: Option<String>,
    is_hidden: Option<bool>,
    friends_only: Option<bool>,
    password: Option<String>,
    max_players: Option<usize>,
    account_token: Option<String>,
) -> Result<VipCreateResponse, String> {
    lan_vip::create_vip_room(
        api_url,
        nickname,
        mode,
        is_modded,
        mod_mode,
        enable_sdr,
        room_name,
        is_hidden,
        friends_only,
        password,
        max_players,
        resolve_account_token(account_token),
    )
    .await
}

#[tauri::command]
pub async fn join_vip_room_cmd(
    api_url: Option<String>,
    room_code: String,
    nickname: String,
    password: Option<String>,
    account_token: Option<String>,
) -> Result<VipJoinResponse, String> {
    lan_vip::join_vip_room(
        api_url,
        room_code,
        nickname,
        password,
        resolve_account_token(account_token),
    )
    .await
}

#[tauri::command]
pub async fn get_vip_room_status_cmd(
    api_url: Option<String>,
    room_code: String,
    account_token: Option<String>,
) -> Result<VipRoomStatus, String> {
    lan_vip::get_vip_room_status(api_url, room_code, resolve_account_token(account_token)).await
}

#[tauri::command]
pub async fn leave_vip_room_cmd(
    api_url: Option<String>,
    room_code: String,
    account_token: Option<String>,
) -> Result<(), String> {
    lan_vip::leave_vip_room(api_url, room_code, resolve_account_token(account_token)).await
}

#[tauri::command]
pub async fn kick_vip_peer_cmd(
    api_url: Option<String>,
    room_code: String,
    peer_name: String,
    account_token: Option<String>,
) -> Result<(), String> {
    lan_vip::kick_vip_peer(api_url, room_code, peer_name, resolve_account_token(account_token)).await
}

#[tauri::command]
pub async fn ban_vip_peer_cmd(
    api_url: Option<String>,
    room_code: String,
    peer_name: String,
    account_token: Option<String>,
) -> Result<(), String> {
    lan_vip::ban_vip_peer(api_url, room_code, peer_name, resolve_account_token(account_token)).await
}

#[tauri::command]
pub async fn unban_vip_peer_cmd(
    api_url: Option<String>,
    room_code: String,
    peer_name: String,
    account_token: Option<String>,
) -> Result<(), String> {
    lan_vip::unban_vip_peer(api_url, room_code, peer_name, resolve_account_token(account_token)).await
}

#[tauri::command]
pub async fn list_vip_devices_cmd(
    api_url: Option<String>,
    account_token: Option<String>,
) -> Result<Vec<lan_vip::VipDevice>, String> {
    lan_vip::list_vip_devices(api_url, resolve_account_token(account_token)).await
}

#[tauri::command]
pub async fn unbind_vip_device_cmd(
    api_url: Option<String>,
    hwid: String,
    account_token: Option<String>,
) -> Result<(), String> {
    lan_vip::unbind_vip_device(api_url, hwid, resolve_account_token(account_token)).await
}

#[tauri::command]
pub async fn list_vip_rooms_cmd(
    api_url: Option<String>,
) -> Result<Vec<lan_vip::VipRoomSummary>, String> {
    lan_vip::list_vip_rooms(api_url).await
}

#[tauri::command]
pub async fn prepare_modded_client_cmd(mode: String) -> Result<(), String> {
    lan_supervisor::prepare_modded_client(&mode).await
}

#[tauri::command]
pub async fn setup_host_server_env_cmd(mode: String) -> Result<(), String> {
    lan_supervisor::setup_host_server_environment(&mode).await
}

#[tauri::command]
pub async fn close_deadlock_game_cmd() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(lan_supervisor::close_deadlock_game)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn is_deadlock_running_cmd() -> bool {
    tauri::async_runtime::spawn_blocking(lan_supervisor::is_deadlock_running)
        .await
        .unwrap_or(false)
}

#[tauri::command]
pub async fn restore_vanilla_client_cmd(force_close: Option<bool>) -> Result<String, String> {
    let close = force_close.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let found = discovery::find_game()
            .ok_or_else(|| "Deadlock installation folder not found".to_string())?;
        let deadlock_dir = std::path::Path::new(&found.deadlock);
        let reasons = crate::storage::get_active_custom_files_needing_cleanup(deadlock_dir);
        if reasons.is_empty() {
            return Ok("clean".to_string());
        }
        if lan_supervisor::is_deadlock_running() {
            if !close {
                return Ok("game_running".to_string());
            }
            lan_supervisor::close_deadlock_game();
            std::thread::sleep(std::time::Duration::from_millis(400));
        }
        crate::storage::clean_all_mods_and_restore_vanilla(false);
        Ok("reverted".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn auto_join_deadlock_cmd(
    connect_target: String,
    mode: Option<String>,
) -> Result<(), String> {
    if let Some(m) = mode {
        if !m.trim().is_empty() {
            lan_supervisor::prepare_modded_client(&m).await?;
        }
    }
    tauri::async_runtime::spawn_blocking(move || lan_supervisor::launch_deadlock_target(&connect_target))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn check_deadworks_env_cmd() -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(|| {
        let dotnet_ok = crate::storage::check_dotnet10_installed();
        let found = discovery::find_game();
        let game_found = found.is_some();
        let bootstrap_cached = crate::storage::get_client_bootstrap_file().is_file();
        let ability_brawl_cached = crate::storage::get_client_addon_file("ability_brawl").is_file();
        let cursed_arena_cached = crate::storage::get_client_addon_file("cursed_arena").is_file()
            || crate::storage::get_client_addon_loose_dir("cursed_arena").is_dir();
        let automatch_cached = crate::storage::get_server_loader_dir()
            .join("plugins")
            .join("automatch")
            .exists();
        let stat_mod_cached = crate::storage::get_server_loader_dir()
            .join("deadworks")
            .join("game")
            .join("bin")
            .join("win64")
            .join("managed")
            .join("plugins")
            .join("DLPStatMod.dll")
            .is_file();

        let mut gameinfo_patched = false;
        if let Some(ref g) = found {
            let gi_path = std::path::Path::new(&g.deadlock)
                .join("game")
                .join("citadel")
                .join("gameinfo.gi");
            if let Ok(c) = std::fs::read_to_string(gi_path) {
                gameinfo_patched = c.contains("citadel/custom") && c.contains("deadworks_mods");
            }
        }

        serde_json::json!({
            "dotnet10": dotnet_ok,
            "dotnet_ok": dotnet_ok,
            "game_found": game_found,
            "bootstrap_cached": bootstrap_cached,
            "ability_brawl_cached": ability_brawl_cached,
            "cursed_arena_cached": cursed_arena_cached,
            "automatch_cached": automatch_cached,
            "stat_mod_cached": stat_mod_cached,
            "gameinfo_patched": gameinfo_patched
        })
    })
    .await
    .unwrap_or_else(|_| serde_json::json!({}))
}

#[tauri::command]
pub async fn list_lan_match_history_cmd() -> Result<Vec<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut dirs: Vec<std::path::PathBuf> = Vec::new();
        if let Some(found) = discovery::find_game() {
            let root = std::path::PathBuf::from(&found.deadlock);
            dirs.push(root.join("game").join("citadel").join("stats"));
            dirs.push(root.join("game").join("citadel").join("lan_matches"));
        }
        dirs.push(crate::storage::get_lan_matches_dir());

        let mut by_id: std::collections::HashMap<String, (u64, serde_json::Value)> =
            std::collections::HashMap::new();

        for dir in dirs {
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let fname = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                if !fname.ends_with(".json")
                    || fname == "latest_match.json"
                    || fname == "lobby_status.json"
                {
                    continue;
                }
                let Ok(meta) = std::fs::metadata(&path) else { continue };
                if meta.len() > 2 * 1024 * 1024 {
                    continue;
                }
                let Ok(raw) = std::fs::read_to_string(&path) else { continue };
                let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) else { continue };

                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);

                // Normalize both DLPStatMod JSON ({ match_id, players, ... }) and legacy lan_matches ({ match_info: { ... } }).
                let (match_id, recorded_at, duration_s, winning_team, players_val, source) =
                    if let Some(mi) = parsed.get("match_info").and_then(|v| v.as_object()) {
                        let mid = mi
                            .get("match_id")
                            .and_then(|v| v.as_u64().or_else(|| v.as_i64().map(|n| n as u64)))
                            .map(|n| n.to_string())
                            .unwrap_or_else(|| fname.trim_end_matches(".json").to_string());
                        let rec = mi
                            .get("start_time")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(mtime);
                        let dur = mi.get("duration_s").and_then(|v| v.as_u64()).unwrap_or(0);
                        let win_raw = mi.get("winning_team").and_then(|v| v.as_i64()).unwrap_or(0);
                        let win = if win_raw == 3 { 1 } else if win_raw == 2 { 0 } else { win_raw };
                        let players = mi
                            .get("players")
                            .and_then(|v| v.as_array())
                            .cloned()
                            .unwrap_or_default()
                            .into_iter()
                            .map(|p| {
                                let team_raw = p["team"].as_i64().unwrap_or(0);
                                let team = if team_raw == 3 { 1 } else if team_raw == 2 { 0 } else { team_raw };
                                let stats = p.get("stats");
                                serde_json::json!({
                                    "account_id": p["account_id"].as_u64().unwrap_or(0),
                                    "player_name": p["player_name"].as_str().unwrap_or(""),
                                    "player_slot": p["player_slot"].as_i64().unwrap_or(0),
                                    "team": team,
                                    "hero_id": p["hero_id"].as_i64().unwrap_or(0),
                                    "hero_name": p["hero_name"].as_str().unwrap_or(""),
                                    "kills": p["kills"].as_i64().unwrap_or(0),
                                    "deaths": p["deaths"].as_i64().unwrap_or(0),
                                    "assists": p["assists"].as_i64().unwrap_or(0),
                                    "net_worth": p["net_worth"].as_i64().unwrap_or(0),
                                    "player_damage": stats.and_then(|s| s["hero_damage"].as_i64()).unwrap_or(0),
                                    "teammate_healing": stats.and_then(|s| s["hero_healing"].as_i64()).unwrap_or(0),
                                    "prebase_objective_damage": stats.and_then(|s| s["objective_damage"].as_i64()).unwrap_or(0),
                                    "base_objective_damage": 0,
                                    "lane_creep_kills": p["last_hits"].as_i64().unwrap_or(0),
                                    "denies": p["denies"].as_i64().unwrap_or(0),
                                    "mvp_score": 0.0,
                                    "grade": "",
                                    "badges": [],
                                })
                            })
                            .collect::<Vec<_>>();
                        (mid, rec, dur, win, serde_json::Value::Array(players), "lan_matches")
                    } else if parsed.get("players").and_then(|v| v.as_array()).is_some() {
                        let mid = parsed
                            .get("match_id")
                            .and_then(|v| v.as_u64().or_else(|| v.as_i64().map(|n| n as u64)))
                            .map(|n| n.to_string())
                            .unwrap_or_else(|| fname.trim_end_matches(".json").to_string());
                        let rec = parsed
                            .get("recorded_at")
                            .and_then(|v| v.as_u64())
                            .filter(|&t| t > 0)
                            .unwrap_or(mtime);
                        let dur = parsed.get("duration_s").and_then(|v| v.as_u64()).unwrap_or(0);
                        let win_raw = parsed.get("winning_team").and_then(|v| v.as_i64()).unwrap_or(0);
                        let win = if win_raw == 3 { 1 } else if win_raw == 2 { 0 } else { win_raw };
                        let players = parsed.get("players").cloned().unwrap_or(serde_json::Value::Array(vec![]));
                        (mid, rec, dur, win, players, "dlpstatmod")
                    } else {
                        continue;
                    };

                let normalized = serde_json::json!({
                    "match_id": match_id,
                    "recorded_at": recorded_at,
                    "duration_s": duration_s,
                    "winning_team": winning_team,
                    "players": players_val,
                    "source": source,
                });

                // Prefer DLPStatMod entry if both exist for the same match_id.
                let replace = match by_id.get(&match_id) {
                    None => true,
                    Some((_, existing)) => {
                        existing["source"].as_str() != Some("dlpstatmod") && source == "dlpstatmod"
                    }
                };
                if replace {
                    by_id.insert(match_id, (recorded_at, normalized));
                }
            }
        }

        let mut list: Vec<(u64, serde_json::Value)> = by_id.into_values().collect();
        list.sort_by(|a, b| b.0.cmp(&a.0));
        list.truncate(50);
        Ok(list.into_iter().map(|(_, v)| v).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn check_vip_binaries_cmd() -> bool {
    tauri::async_runtime::spawn_blocking(lan_vip::check_vip_binaries_installed)
        .await
        .unwrap_or(false)
}

#[tauri::command]
pub async fn redeem_vip_key_cmd(
    api_url: Option<String>,
    key: String,
    nickname: Option<String>,
    account_token: Option<String>,
) -> Result<VipRedeemResponse, String> {
    lan_vip::redeem_vip_license(api_url, key, nickname, resolve_account_token(account_token)).await
}

#[tauri::command]
pub async fn check_vip_status_cmd(
    api_url: Option<String>,
    account_token: Option<String>,
) -> Result<VipStatusResponse, String> {
    lan_vip::check_vip_license_status(api_url, resolve_account_token(account_token)).await
}

// ---------- voice identity, TS3 sync & global hotkeys ----------

#[tauri::command]
pub async fn get_voice_identity_cmd() -> Result<crate::identity::VoiceIdentityPublic, String> {
    tauri::async_runtime::spawn_blocking(crate::identity::get_or_init_identity)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn detect_ts3_identity_cmd() -> Result<Option<crate::identity::Ts3DetectedInfo>, String> {
    tauri::async_runtime::spawn_blocking(crate::identity::detect_ts3_identity)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn adopt_ts3_uid_cmd() -> Result<crate::identity::VoiceIdentityPublic, String> {
    tauri::async_runtime::spawn_blocking(crate::identity::adopt_ts3_uid)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn sign_voice_challenge_cmd(
    nonce: String,
) -> Result<crate::identity::ChallengeSignature, String> {
    tauri::async_runtime::spawn_blocking(move || crate::identity::sign_voice_challenge(&nonce))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn sign_voice_login_cmd(
    nonce: String,
) -> Result<crate::identity::ChallengeSignature, String> {
    tauri::async_runtime::spawn_blocking(move || crate::identity::sign_voice_login(&nonce))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn bind_voice_uid_cmd(
    uid: String,
    nickname: Option<String>,
) -> Result<crate::identity::VoiceIdentityPublic, String> {
    tauri::async_runtime::spawn_blocking(move || crate::identity::bind_active_uid(&uid, nickname))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn rotate_voice_identity_cmd() -> Result<crate::identity::VoiceIdentityPublic, String> {
    tauri::async_runtime::spawn_blocking(crate::identity::rotate_identity_uid)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn export_voice_identity_cmd(
    window: tauri::Window,
    passphrase: Option<String>,
) -> Result<String, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || crate::identity::export_identity_backup(passphrase.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn import_voice_identity_cmd(
    window: tauri::Window,
    payload: String,
    passphrase: Option<String>,
) -> Result<crate::identity::VoiceIdentityPublic, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || crate::identity::import_identity_backup(&payload, passphrase.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn update_identity_links_cmd(
    window: tauri::Window,
    nickname: Option<String>,
    steam_id: Option<String>,
    _website_token: Option<String>,
    website_friend_code: Option<String>,
) -> Result<crate::identity::VoiceIdentityPublic, String> {
    require_main_window(&window)?;
    // Never accept website_token mutations from JS (prevent session fixation); only OTP commands may seal it.
    tauri::async_runtime::spawn_blocking(move || {
        crate::identity::update_identity_links(nickname, steam_id, None, website_friend_code)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn sync_steam_rank_cmd(steam_id: String) -> Result<serde_json::Value, String> {
    crate::identity::sync_steam_rank(&steam_id).await
}

#[tauri::command]
pub fn set_voice_hotkeys_cmd(app: tauri::AppHandle, config: crate::ptt::VoiceHotkeysConfig) {
    crate::ptt::set_voice_hotkeys(app, config);
}

// ---------- native screen & window capture ----------

#[tauri::command]
pub async fn list_capture_sources_cmd() -> Result<Vec<crate::screen_capture::CaptureSource>, String> {
    tauri::async_runtime::spawn_blocking(crate::screen_capture::list_capture_sources)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn capture_frame_cmd(
    source_id: String,
    width: u32,
    height: u32,
    force_full: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    let force = force_full.unwrap_or(false);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        crate::screen_capture::capture_frame_packet(&source_id, width, height, force)
    })
    .await
    .map_err(|e| format!("Capture task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn reset_capture_session_cmd() {
    crate::screen_capture::reset_capture_session();
}

#[tauri::command]
pub async fn start_screen_audio_cmd(
    source_id: String,
    on_audio: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::screen_audio::start_screen_audio(source_id, on_audio)
    })
    .await
    .map_err(|e| format!("Screen audio task failed: {e}"))?
}

#[tauri::command]
pub fn stop_screen_audio_cmd() {
    crate::screen_audio::stop_screen_audio();
}

// ---------- floating stream popout & pin-on-top ----------

#[tauri::command]
pub fn set_main_pin_cmd(app: tauri::AppHandle, pinned: bool) -> Result<(), String> {
    use tauri::Manager;
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    win.set_always_on_top(pinned).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_ss_popout_topmost_cmd(app: tauri::AppHandle, pinned: bool) -> Result<(), String> {
    crate::set_ss_popout_topmost(&app, pinned)
}

#[tauri::command]
pub fn start_ss_popout_drag_cmd(app: tauri::AppHandle) -> Result<(), String> {
    crate::start_ss_popout_drag(&app)
}

#[tauri::command]
pub fn close_ss_popout_cmd(app: tauri::AppHandle) {
    crate::close_ss_popout(&app);
}

// Must be async so WebviewWindowBuilder::build() never deadlocks Windows WebView2's UI thread.
#[tauri::command]
pub async fn open_draw_overlay_cmd(
    app: tauri::AppHandle,
    theme: Option<String>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || crate::open_draw_overlay(&app, theme))
        .await
        .map_err(|e| format!("Overlay open task failed: {e}"))?
}

#[tauri::command]
pub async fn set_draw_overlay_state_cmd(
    app: tauri::AppHandle,
    drawing: Option<bool>,
    bar_width: Option<f64>,
    bar_height: Option<f64>,
    payload: Option<String>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        crate::set_draw_overlay_state(&app, drawing, bar_width, bar_height, payload)
    })
    .await
    .map_err(|e| format!("Overlay state task failed: {e}"))?
}

#[tauri::command]
pub async fn close_draw_overlay_cmd(app: tauri::AppHandle) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        crate::close_draw_overlay(&app);
    })
    .await
    .map_err(|e| format!("Overlay close task failed: {e}"))
}

// ---------- native Win32 file picker (bypasses WebView2 <input type="file"> quirk) ----------

#[derive(serde::Serialize)]
pub struct PickedFileDto {
    pub name: String,
    pub mime: String,
    pub size: u64,
    pub data_base64: String,
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "json" | "dlp-id" => "application/json",
        _ => "application/octet-stream",
    }
}

#[tauri::command]
pub async fn pick_file_cmd(
    app: tauri::AppHandle,
    title: Option<String>,
    filter_name: Option<String>,
    extensions: Vec<String>,
    max_bytes: Option<u64>,
) -> Result<Option<PickedFileDto>, String> {
    use tauri::Manager;
    let max_len = max_bytes.unwrap_or(10 * 1024 * 1024).min(25 * 1024 * 1024);
    let clean_exts: Vec<String> = extensions
        .into_iter()
        .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|e| !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .collect();
    if clean_exts.is_empty() {
        return Err("No valid file extensions requested.".to_string());
    }
    let hwnd_raw = app
        .get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize)
        .unwrap_or(0);
    let dlg_title = title.unwrap_or_else(|| "Select File".to_string());
    let f_name = filter_name.unwrap_or_else(|| "Supported Files".to_string());

    tokio::task::spawn_blocking(move || -> Result<Option<PickedFileDto>, String> {
        #[cfg(windows)]
        {
            use windows_sys::Win32::UI::Controls::Dialogs::{
                GetOpenFileNameW, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST,
                OPENFILENAMEW,
            };

            let pattern = clean_exts
                .iter()
                .map(|e| format!("*.{e}"))
                .collect::<Vec<_>>()
                .join(";");
            let mut filter_w: Vec<u16> = Vec::new();
            filter_w.extend(format!("{f_name} ({pattern})").encode_utf16());
            filter_w.push(0);
            filter_w.extend(pattern.encode_utf16());
            filter_w.push(0);
            filter_w.extend("All Files (*.*)".encode_utf16());
            filter_w.push(0);
            filter_w.extend("*.*".encode_utf16());
            filter_w.push(0);
            filter_w.push(0);

            let mut title_w: Vec<u16> = dlg_title.encode_utf16().collect();
            title_w.push(0);

            let mut path_buf: Vec<u16> = vec![0u16; 32768];
            let mut ofn: OPENFILENAMEW = unsafe { std::mem::zeroed() };
            ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
            ofn.hwndOwner = hwnd_raw as _;
            ofn.lpstrFilter = filter_w.as_ptr();
            ofn.lpstrFile = path_buf.as_mut_ptr();
            ofn.nMaxFile = path_buf.len() as u32;
            ofn.lpstrTitle = title_w.as_ptr();
            ofn.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

            let ok = unsafe { GetOpenFileNameW(&mut ofn) };
            if ok == 0 {
                return Ok(None);
            }
            let nul = path_buf.iter().position(|&c| c == 0).unwrap_or(path_buf.len());
            let path = std::path::PathBuf::from(String::from_utf16_lossy(&path_buf[..nul]));
            let file = std::fs::File::open(&path).map_err(|e| format!("Cannot read file: {e}"))?;
            let meta = file.metadata().map_err(|e| format!("Cannot read file: {e}"))?;
            if !meta.is_file() {
                return Err("Selected path is not a file.".to_string());
            }
            if meta.len() > max_len {
                return Err(format!(
                    "File is too large ({} KB). Max allowed is {} KB.",
                    meta.len() / 1024,
                    max_len / 1024
                ));
            }
            use std::io::Read;
            let mut bytes = Vec::new();
            file.take(max_len.saturating_add(1))
                .read_to_end(&mut bytes)
                .map_err(|e| format!("Failed to read file: {e}"))?;
            if bytes.len() as u64 > max_len {
                return Err(format!(
                    "File is too large ({} KB). Max allowed is {} KB.",
                    bytes.len() / 1024,
                    max_len / 1024
                ));
            }
            let actual_size = bytes.len() as u64;
            let name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("file")
                .to_string();
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            Ok(Some(PickedFileDto {
                name,
                mime: mime_for_ext(&ext).to_string(),
                size: actual_size,
                data_base64: crate::identity::b64_encode(&bytes),
            }))
        }
        #[cfg(not(windows))]
        {
            let _ = (hwnd_raw, dlg_title, f_name, clean_exts, max_len);
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("File dialog task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::validate_external_url;

    #[test]
    fn validate_external_url_enforces_allowlist_and_hygiene() {
        assert!(validate_external_url("https://github.com/aryobw9/DLPHub/releases/latest").is_ok());
        assert!(validate_external_url("https://deadlockpersian.com/download").is_ok());
        assert!(validate_external_url("https://objects.githubusercontent.com/file.exe").is_err());
        assert!(validate_external_url("http://deadlockpersian.com/download").is_err());
        assert!(validate_external_url("https://github.com/evil/repo/releases").is_err());
        assert!(validate_external_url("https://evil.example/payload").is_err());
        assert!(validate_external_url("https://user:pass@deadlockpersian.com/").is_err());
        assert!(validate_external_url("https://deadlockpersian.com:8443/").is_err());
        assert!(validate_external_url("https://deadlockpersian.com\\evil").is_err());
        assert!(validate_external_url("https://deadlockpersian.com/\nfoo").is_err());
    }

    #[test]
    fn sanitize_overlay_theme_strips_unsafe_values() {
        assert_eq!(crate::sanitize_overlay_theme(Some("pure-matte")), "pure-matte");
        assert_eq!(crate::sanitize_overlay_theme(Some("obsidian_2")), "obsidian_2");
        assert_eq!(crate::sanitize_overlay_theme(Some("../evil")), "");
        assert_eq!(crate::sanitize_overlay_theme(Some("a&b=1")), "");
        assert_eq!(crate::sanitize_overlay_theme(Some("   ")), "");
        assert_eq!(crate::sanitize_overlay_theme(None), "");
    }
}
