// DLPHub Universal Storage & Asset Manager
// Uses writable storage (<exe_dir>/DLPHubStorage if writable, else %APPDATA%\DLPHub\storage).
// Downloads and verifies official Deadworks / mod packages with size caps, locking, and zip SHA-256 checks.

use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Once;
use std::time::{Duration, Instant};
use tauri::Emitter;

static DOWNLOAD_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
static LEGACY_MIGRATED: Once = Once::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerLoaderProgressEvent {
    pub current_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub speed_kbps: u64,
    pub status: String,
}

#[derive(Debug, Clone)]
pub struct PackageMeta {
    pub filename: &'static str,
    pub size_bytes: u64,
    pub sha256: &'static str,
}

pub const OFFICIAL_SERVER_LOADER: PackageMeta = PackageMeta {
    filename: "server_loader.zip",
    size_bytes: 5_704_241,
    sha256: "da238a690ab1f24cba803cf6e4ada329d1fe24d0f648e7f8e3b92f4c2826fd55",
};

pub const OFFICIAL_CLIENT_BOOTSTRAP: PackageMeta = PackageMeta {
    filename: "client_bootstrap.zip",
    size_bytes: 342_339,
    sha256: "976f2077099008c078365e4f4476af041129bf75ce39369097fb2b36e2a86293",
};

pub const OFFICIAL_CLIENT_ABILITY_BRAWL: PackageMeta = PackageMeta {
    filename: "client_ability_brawl.zip",
    size_bytes: 422_990,
    sha256: "58bbb5d9f00e55774beae6f693060ca3db997944e34b6b53866b3c438939b942",
};

pub const OFFICIAL_CLIENT_CURSED_ARENA: PackageMeta = PackageMeta {
    filename: "client_cursed_arena.zip",
    size_bytes: 263_970,
    sha256: "432c9e96612fa395a27129647cb8feb93a75304a75828e8415f38ce8df327ae4",
};

fn is_dir_writable(dir: &Path) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(format!(".write_probe_{}", std::process::id()));
    let ok = std::fs::write(&probe, b"ok").is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

/// Prefer existing portable `<exe_dir>/DLPHubStorage` if writable, else `%APPDATA%\DLPHub\storage`.
pub fn get_storage_dir() -> PathBuf {
    #[cfg(debug_assertions)]
    if let Ok(custom) = std::env::var("DLPHUB_STORAGE_DIR") {
        let p = PathBuf::from(custom);
        let _ = std::fs::create_dir_all(&p);
        return p;
    }

    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."));

    let direct_storage = exe_dir.join("DLPHubStorage");
    if (direct_storage.join("client_assets").exists() || direct_storage.join("server_loader").exists())
        && is_dir_writable(&direct_storage)
    {
        return direct_storage;
    }

    #[cfg(debug_assertions)]
    if let Some(root) = exe_dir.ancestors().find(|a| {
        a.join("DLPHubStorage").join("client_assets").exists()
            || a.join("DLPHubStorage").join("server_loader").exists()
            || (a.join("src-tauri").is_dir() && a.join("DLPHubStorage").is_dir())
    }) {
        let storage = root.join("DLPHubStorage");
        if is_dir_writable(&storage) {
            return storage;
        }
    }

    if is_dir_writable(&direct_storage) {
        return direct_storage;
    }

    let fallback = dlp_core::settings::data_dir().join("storage");
    let _ = std::fs::create_dir_all(&fallback);
    fallback
}

pub fn get_mods_storage_dir() -> PathBuf {
    let p = get_storage_dir().join("mods");
    let _ = std::fs::create_dir_all(&p);

    LEGACY_MIGRATED.call_once(|| {
        let legacy = dlp_core::settings::data_dir().join("cache").join("addons");
        if legacy.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&legacy) {
                for entry in entries.flatten() {
                    let src = entry.path();
                    if src.is_file() {
                        let dst = p.join(entry.file_name());
                        if !dst.exists() {
                            let _ = std::fs::copy(&src, &dst);
                        }
                    }
                }
            }
        }
    });

    p
}

pub fn get_client_assets_dir() -> PathBuf {
    let p = get_storage_dir().join("client_assets");
    let _ = std::fs::create_dir_all(&p);
    p
}

pub fn get_client_bootstrap_file() -> PathBuf {
    get_client_assets_dir().join("bootstrap").join("pak01_dir.vpk")
}

pub fn get_client_addon_file(mode: &str) -> PathBuf {
    let clean = mode.trim().to_lowercase();
    let vpk_name = if clean == "cursed_arena" || clean == "cursedarena" {
        "pak84_dir.vpk"
    } else {
        "pak45_dir.vpk"
    };
    get_client_assets_dir().join("addons").join(clean).join(vpk_name)
}

pub fn get_client_addon_loose_dir(mode: &str) -> PathBuf {
    let clean = mode.trim().to_lowercase();
    get_client_assets_dir().join("addons").join(clean).join("loose_files")
}

pub fn get_server_loader_dir() -> PathBuf {
    let p = get_storage_dir().join("server_loader");
    let _ = std::fs::create_dir_all(&p);
    p
}

pub fn get_lan_matches_dir() -> PathBuf {
    let p = get_storage_dir().join("lan_matches");
    let _ = std::fs::create_dir_all(&p);
    p
}

pub fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.is_dir() {
        return Ok(());
    }
    std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if ft.is_dir() {
            copy_dir_recursive(&path, &target)?;
        } else {
            std::fs::copy(&path, &target)
                .map_err(|e| format!("Failed copying {path:?} -> {target:?}: {e}"))?;
        }
    }
    Ok(())
}

pub fn check_dotnet10_installed() -> bool {
    let candidates = [
        std::env::var_os("ProgramFiles").map(|p| PathBuf::from(p).join("dotnet").join("dotnet.exe")),
        std::env::var_os("ProgramFiles(x86)").map(|p| PathBuf::from(p).join("dotnet").join("dotnet.exe")),
    ];
    let Some(dotnet_exe) = candidates.into_iter().flatten().find(|p| p.is_file()) else {
        return false;
    };
    let mut cmd = std::process::Command::new(dotnet_exe);
    cmd.arg("--list-runtimes");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    if let Ok(out) = cmd.output() {
        let text = String::from_utf8_lossy(&out.stdout);
        return text.contains("Microsoft.NETCore.App 10.")
            || text.contains("Microsoft.WindowsDesktop.App 10.");
    }
    false
}

fn collect_rel_files(root: &Path, cur: &Path, out: &mut std::collections::BTreeMap<String, String>) -> Result<(), String> {
    for entry in std::fs::read_dir(cur).map_err(|e| e.to_string())?.flatten() {
        let ft = entry.file_type().map_err(|e| e.to_string())?;
        if ft.is_symlink() {
            return Err("Unexpected symlink in verified package directory".into());
        }
        let path = entry.path();
        if ft.is_dir() {
            collect_rel_files(root, &path, out)?;
        } else if ft.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .replace('\\', "/");
            if rel.starts_with('.') && rel.ends_with(".verified") && !rel.contains('/') {
                continue;
            }
            if rel.ends_with(".tmp") && !rel.contains('/') {
                continue;
            }
            let sha = crate::mod_cache::sha256_file_hex(&path)
                .ok_or_else(|| format!("Failed hashing extracted file: {rel}"))?;
            out.insert(rel, sha);
        }
    }
    Ok(())
}

fn verify_marker_file(dir: &Path, pkg: &PackageMeta, expected_file: &Path) -> bool {
    if !expected_file.is_file() {
        return false;
    }
    let marker = dir.join(format!(".{}.verified", pkg.filename));
    let Ok(raw) = std::fs::read_to_string(&marker) else {
        return false;
    };
    let mut lines = raw.lines();
    let Some(zip_sha) = lines.next() else { return false };
    if !zip_sha.eq_ignore_ascii_case(pkg.sha256) {
        return false;
    }
    let mut recorded = std::collections::BTreeMap::new();
    for line in lines {
        let Some((rel, sha)) = line.split_once('\t') else { return false };
        if rel.is_empty() || sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            return false;
        }
        recorded.insert(rel.to_string(), sha.to_ascii_lowercase());
    }
    if recorded.is_empty() {
        return false;
    }
    let Ok(expected_rel) = expected_file.strip_prefix(dir) else { return false };
    let expected_key = expected_rel.to_string_lossy().replace('\\', "/");
    if !recorded.contains_key(&expected_key) {
        return false;
    }
    // Re-hash every file in dir and reject both tampered files and unexpected planted extras.
    let mut actual = std::collections::BTreeMap::new();
    if collect_rel_files(dir, dir, &mut actual).is_err() {
        return false;
    }
    actual == recorded
}

fn write_marker_file(dir: &Path, pkg: &PackageMeta) -> Result<(), String> {
    let mut files = std::collections::BTreeMap::new();
    collect_rel_files(dir, dir, &mut files)?;
    let mut content = format!("{}\n", pkg.sha256.to_ascii_lowercase());
    for (rel, sha) in files {
        content.push_str(&format!("{rel}\t{sha}\n"));
    }
    let marker = dir.join(format!(".{}.verified", pkg.filename));
    std::fs::write(marker, content).map_err(|e| format!("Failed writing verification marker: {e}"))
}

/// Shared size-capped, SHA-256-verified download & zip extraction helper.
async fn download_and_extract_package(
    api_path: &str,
    pkg: &PackageMeta,
    dest_dir: &Path,
    expected_file: &Path,
    emit_loader_events: bool,
    app_handle: Option<&tauri::AppHandle>,
    timeout_secs: u64,
) -> Result<(), String> {
    std::fs::create_dir_all(dest_dir).map_err(|e| e.to_string())?;
    let client = crate::http_client();
    let candidates = crate::lan_vip::ordered_candidates();
    let mut last_error = String::new();

    use tokio::io::AsyncWriteExt;

    for (idx, api_base) in candidates.iter().enumerate() {
        let vps_url = format!(
            "{}/{}",
            api_base.trim_end_matches('/'),
            api_path.trim_start_matches('/')
        );
        if emit_loader_events {
            if let Some(app) = app_handle {
                let _ = app.emit(
                    "server-loader-progress",
                    ServerLoaderProgressEvent {
                        current_bytes: 0,
                        total_bytes: pkg.size_bytes,
                        percent: 0,
                        speed_kbps: 0,
                        status: "downloading".to_string(),
                    },
                );
            }
        }

        let mut response = match client
            .get(&vps_url)
            .timeout(Duration::from_secs(timeout_secs))
            .send()
            .await
        {
            Ok(r) => {
                let status = r.status();
                if !status.is_success() {
                    last_error = format!("VPS returned HTTP {status} from {vps_url}");
                    if (status.is_server_error() || status == reqwest::StatusCode::GATEWAY_TIMEOUT)
                        && idx + 1 < candidates.len()
                    {
                        continue;
                    }
                    return Err(last_error);
                }
                r
            }
            Err(e) => {
                last_error = format!("Failed to reach VPS at {vps_url}: {e}");
                continue;
            }
        };

        let tmp_zip = dest_dir.join(format!(
            "{}.{}.{}.tmp",
            pkg.filename,
            std::process::id(),
            TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let mut file = tokio::fs::File::create(&tmp_zip)
            .await
            .map_err(|e| format!("Failed creating temp file {tmp_zip:?}: {e}"))?;

        let mut downloaded = 0u64;
        let max_bytes = pkg.size_bytes.saturating_add(1024 * 1024);
        let start_time = Instant::now();
        let mut last_emit = Instant::now();
        let mut stream_failed = false;

        loop {
            match tokio::time::timeout(Duration::from_secs(35), response.chunk()).await {
                Ok(Ok(Some(chunk))) => {
                    let next = downloaded.saturating_add(chunk.len() as u64);
                    if next > max_bytes {
                        drop(file);
                        let _ = std::fs::remove_file(&tmp_zip);
                        return Err(format!("Download exceeded expected size for {}", pkg.filename));
                    }
                    if let Err(e) = file.write_all(&chunk).await {
                        drop(file);
                        let _ = std::fs::remove_file(&tmp_zip);
                        return Err(format!("Disk write error: {e}"));
                    }
                    downloaded = next;

                    if emit_loader_events
                        && (last_emit.elapsed().as_millis() >= 150 || downloaded >= pkg.size_bytes)
                    {
                        last_emit = Instant::now();
                        let elapsed = start_time.elapsed().as_secs_f64().max(0.001);
                        let speed_kbps = ((downloaded as f64 / 1024.0) / elapsed) as u64;
                        let percent = ((downloaded as f64 / pkg.size_bytes.max(1) as f64) * 100.0)
                            .min(100.0) as u8;
                        if let Some(app) = app_handle {
                            let _ = app.emit(
                                "server-loader-progress",
                                ServerLoaderProgressEvent {
                                    current_bytes: downloaded,
                                    total_bytes: pkg.size_bytes,
                                    percent,
                                    speed_kbps,
                                    status: "downloading".to_string(),
                                },
                            );
                        }
                    }
                }
                Ok(Ok(None)) => break,
                Ok(Err(e)) => {
                    last_error = format!("Network read error: {e}");
                    stream_failed = true;
                    break;
                }
                Err(_) => {
                    last_error = "Network stream idle timeout (no data for 35s)".to_string();
                    stream_failed = true;
                    break;
                }
            }
        }

        let _ = file.flush().await;
        drop(file);

        if stream_failed {
            let _ = std::fs::remove_file(&tmp_zip);
            continue;
        }

        let tmp_verify = tmp_zip.clone();
        let pkg_sha = pkg.sha256;
        let dest_extract = dest_dir.to_path_buf();
        let pkg_name = pkg.filename;
        let expected_c = expected_file.to_path_buf();
        let pkg_owned = pkg.clone();
        let verify_and_extract = tokio::task::spawn_blocking(move || -> Result<bool, String> {
            if !crate::mod_cache::verify_file_sha256(&tmp_verify, pkg_sha) {
                let _ = std::fs::remove_file(&tmp_verify);
                return Ok(false);
            }
            let zip_file = File::open(&tmp_verify).map_err(|e| format!("Open zip failed: {e}"))?;
            let mut archive = zip::ZipArchive::new(BufReader::new(zip_file))
                .map_err(|e| format!("Corrupt zip: {e}"))?;
            if let Err(e) = archive.extract(&dest_extract) {
                let _ = std::fs::remove_file(&tmp_verify);
                return Err(format!("Failed to extract {pkg_name}: {e}"));
            }
            let _ = std::fs::remove_file(&tmp_verify);
            if !expected_c.is_file() {
                return Err(format!(
                    "Extraction of {pkg_name} did not produce expected file {:?}",
                    expected_c.file_name().unwrap_or_default()
                ));
            }
            write_marker_file(&dest_extract, &pkg_owned)?;
            Ok(true)
        })
        .await
        .map_err(|e| format!("Extraction task failed: {e}"))??;

        if !verify_and_extract {
            last_error = format!(
                "SHA-256 verification failed for {}. Download rejected.",
                pkg.filename
            );
            continue;
        }

        crate::lan_vip::mark_vip_api_success(api_base);

        if emit_loader_events {
            if let Some(app) = app_handle {
                let _ = app.emit(
                    "server-loader-progress",
                    ServerLoaderProgressEvent {
                        current_bytes: downloaded,
                        total_bytes: pkg.size_bytes,
                        percent: 100,
                        speed_kbps: 0,
                        status: "completed".to_string(),
                    },
                );
            }
        }
        return Ok(());
    }

    if emit_loader_events {
        if let Some(app) = app_handle {
            let _ = app.emit(
                "server-loader-progress",
                ServerLoaderProgressEvent {
                    current_bytes: 0,
                    total_bytes: 0,
                    percent: 100,
                    speed_kbps: 0,
                    status: "error".to_string(),
                },
            );
        }
    }
    Err(last_error)
}

pub async fn ensure_server_loader_available(
    app_handle: Option<&tauri::AppHandle>,
) -> Result<PathBuf, String> {
    let _lock = DOWNLOAD_LOCK.lock().await;
    let loader_dir = get_server_loader_dir();
    let deadworks_exe = loader_dir
        .join("deadworks")
        .join("game")
        .join("bin")
        .join("win64")
        .join("deadworks.exe");
    let stat_mod_dll = loader_dir
        .join("deadworks")
        .join("game")
        .join("bin")
        .join("win64")
        .join("managed")
        .join("plugins")
        .join("DLPStatMod.dll");

    let ld_c = loader_dir.clone();
    let exe_c = deadworks_exe.clone();
    let mod_c = stat_mod_dll.clone();
    if tokio::task::spawn_blocking(move || {
        mod_c.is_file() && verify_marker_file(&ld_c, &OFFICIAL_SERVER_LOADER, &exe_c)
    })
    .await
    .unwrap_or(false)
    {
        return Ok(loader_dir);
    }

    #[cfg(debug_assertions)]
    if deadworks_exe.is_file() && stat_mod_dll.is_file() {
        return Ok(loader_dir);
    }

    download_and_extract_package(
        "/api/server-loader/download",
        &OFFICIAL_SERVER_LOADER,
        &loader_dir,
        &deadworks_exe,
        true,
        app_handle,
        180,
    )
    .await?;

    Ok(loader_dir)
}

pub async fn ensure_client_bootstrap_available(
    _app_handle: Option<&tauri::AppHandle>,
) -> Result<PathBuf, String> {
    let _lock = DOWNLOAD_LOCK.lock().await;
    let target_vpk = get_client_bootstrap_file();
    let Some(boot_dir) = target_vpk.parent() else {
        return Err("Invalid bootstrap directory".into());
    };
    let bd_c = boot_dir.to_path_buf();
    let tv_c = target_vpk.clone();
    if tokio::task::spawn_blocking(move || verify_marker_file(&bd_c, &OFFICIAL_CLIENT_BOOTSTRAP, &tv_c))
        .await
        .unwrap_or(false)
    {
        return Ok(target_vpk);
    }
    #[cfg(debug_assertions)]
    if target_vpk.is_file() {
        return Ok(target_vpk);
    }
    download_and_extract_package(
        "/api/deadworks/client-bootstrap/download",
        &OFFICIAL_CLIENT_BOOTSTRAP,
        boot_dir,
        &target_vpk,
        false,
        None,
        60,
    )
    .await?;
    Ok(target_vpk)
}

pub async fn ensure_client_addon_available(
    mode: &str,
    _app_handle: Option<&tauri::AppHandle>,
) -> Result<PathBuf, String> {
    let _lock = DOWNLOAD_LOCK.lock().await;
    let clean_mode = mode.trim().to_lowercase();
    let pkg = if clean_mode == "ability_brawl" {
        &OFFICIAL_CLIENT_ABILITY_BRAWL
    } else if clean_mode == "cursed_arena" || clean_mode == "cursedarena" {
        &OFFICIAL_CLIENT_CURSED_ARENA
    } else {
        return Err(format!("Unknown or unauthorized addon requested: '{clean_mode}'"));
    };

    let target_vpk = get_client_addon_file(&clean_mode);
    let Some(addon_dir) = target_vpk.parent() else {
        return Err("Invalid addon directory".into());
    };
    let ad_c = addon_dir.to_path_buf();
    let tv_c = target_vpk.clone();
    let pkg_c = pkg.clone();
    if tokio::task::spawn_blocking(move || verify_marker_file(&ad_c, &pkg_c, &tv_c))
        .await
        .unwrap_or(false)
    {
        return Ok(target_vpk);
    }
    #[cfg(debug_assertions)]
    if target_vpk.is_file() {
        return Ok(target_vpk);
    }

    download_and_extract_package(
        &format!("/api/deadworks/client-addon/{clean_mode}/download"),
        pkg,
        addon_dir,
        &target_vpk,
        false,
        None,
        60,
    )
    .await?;
    Ok(target_vpk)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DeadworksManifest {
    pub deployed_files: Vec<String>,
}

pub fn resolve_open_pak_slot(
    dst_dir: &Path,
    preferred_name: &str,
    deployed_files: &[String],
    deadlock_dir: &Path,
) -> Result<String, String> {
    let target = dst_dir.join(preferred_name);
    let rel_target = target
        .strip_prefix(deadlock_dir)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| target.to_string_lossy().replace('\\', "/"));

    if !target.exists() || deployed_files.contains(&rel_target) {
        return Ok(preferred_name.to_string());
    }

    for n in (11..=90).rev() {
        let candidate = format!("pak{:02}_dir.vpk", n);
        let candidate_path = dst_dir.join(&candidate);
        let rel_candidate = candidate_path
            .strip_prefix(deadlock_dir)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|_| candidate_path.to_string_lossy().replace('\\', "/"));
        if !candidate_path.exists() && !deployed_files.contains(&rel_candidate) {
            return Ok(candidate);
        }
    }

    for n in 91..=99 {
        let candidate = format!("pak{:02}_dir.vpk", n);
        let candidate_path = dst_dir.join(&candidate);
        let rel_candidate = candidate_path
            .strip_prefix(deadlock_dir)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|_| candidate_path.to_string_lossy().replace('\\', "/"));
        if !candidate_path.exists() && !deployed_files.contains(&rel_candidate) {
            return Ok(candidate);
        }
    }

    Err(format!(
        "No available open pak slot in {:?} for {}",
        dst_dir, preferred_name
    ))
}

pub fn safe_remove_file_with_retry(path: &Path) -> Result<(), std::io::Error> {
    if !path.exists() {
        return Ok(());
    }
    let mut last_err = None;
    for delay_ms in [0, 100, 250, 500] {
        if delay_ms > 0 {
            std::thread::sleep(Duration::from_millis(delay_ms));
        }
        match std::fs::remove_file(path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                if !path.exists() {
                    return Ok(());
                }
                last_err = Some(e);
            }
        }
    }
    Err(last_err.unwrap_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::Other, "Failed to remove file")
    }))
}

pub fn link_or_copy_file(src: &Path, dst: &Path) -> Result<(), String> {
    if let Some(parent) = dst.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if dst.is_file() {
        if let (Ok(sm), Ok(dm)) = (src.metadata(), dst.metadata()) {
            if sm.len() > 0 && sm.len() == dm.len() {
                if crate::mod_cache::sha256_file_hex(src) == crate::mod_cache::sha256_file_hex(dst) {
                    return Ok(());
                }
            }
        }
        let _ = safe_remove_file_with_retry(dst);
    }
    std::fs::copy(src, dst)
        .map_err(|e| format!("Failed to copy {:?} to {:?}: {e}", src, dst))?;
    Ok(())
}

impl DeadworksManifest {
    pub fn manifest_path(deadlock_dir: &Path) -> PathBuf {
        deadlock_dir
            .join("game")
            .join("citadel")
            .join("deadworks_manifest.json")
    }

    pub fn load(deadlock_dir: &Path) -> Self {
        std::fs::read_to_string(Self::manifest_path(deadlock_dir))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, deadlock_dir: &Path) {
        let path = Self::manifest_path(deadlock_dir);
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(data) = serde_json::to_string_pretty(self) {
            let _ = std::fs::write(path, data);
        }
    }

    pub fn revert_all(&mut self, deadlock_dir: &Path) -> Result<(), String> {
        let mut errs = Vec::new();
        let root_canon = deadlock_dir
            .canonicalize()
            .map_err(|e| format!("Cannot canonicalize game root: {e}"))?;
        for rel in &self.deployed_files {
            let norm = rel.replace('/', std::path::MAIN_SEPARATOR_STR);
            let rel_path = Path::new(&norm);
            let all_normal = !norm.is_empty()
                && rel_path
                    .components()
                    .all(|c| matches!(c, std::path::Component::Normal(_)));
            if !all_normal {
                errs.push(format!("Refused unsafe manifest path: {rel}"));
                continue;
            }
            let full = deadlock_dir.join(rel_path);
            let Ok(meta) = std::fs::symlink_metadata(&full) else {
                continue;
            };
            if meta.file_type().is_symlink() || !meta.is_file() {
                continue;
            }
            let canon = match full.canonicalize() {
                Ok(c) => c,
                Err(_) => {
                    errs.push(format!("Refused unverifiable manifest path: {rel}"));
                    continue;
                }
            };
            if !canon.starts_with(&root_canon) {
                errs.push(format!("Refused escaping manifest path: {rel}"));
                continue;
            }
            if let Err(e) = safe_remove_file_with_retry(&full) {
                errs.push(format!("Failed to remove {:?}: {e}", full));
            }
        }
        self.deployed_files.clear();

        // Remove empty Deadworks-owned directories left behind after deleting files.
        let win64_managed = deadlock_dir.join("game").join("bin").join("win64").join("managed");
        for dir in [
            win64_managed.join("plugins"),
            win64_managed.join("builtin"),
            win64_managed,
            deadlock_dir.join("game").join("citadel").join("deadworks_mods"),
        ] {
            let _ = std::fs::remove_dir(&dir);
        }

        let manifest_path = Self::manifest_path(deadlock_dir);
        if manifest_path.is_file() {
            let _ = safe_remove_file_with_retry(&manifest_path);
        }

        if errs.is_empty() {
            Ok(())
        } else {
            Err(errs.join("; "))
        }
    }

    pub fn deploy_vpk_slot(
        &mut self,
        deadlock_dir: &Path,
        src: &Path,
        dst_dir: &Path,
        preferred_name: &str,
    ) -> Result<PathBuf, String> {
        let slot_name =
            resolve_open_pak_slot(dst_dir, preferred_name, &self.deployed_files, deadlock_dir)?;
        let dst = dst_dir.join(&slot_name);
        let rel_dst = dst
            .strip_prefix(deadlock_dir)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|_| dst.to_string_lossy().replace('\\', "/"));

        if dst.exists() && !self.deployed_files.contains(&rel_dst) {
            return Err(format!(
                "Destination file {:?} exists and is not managed by DLPHub. Aborting to protect user files.",
                dst
            ));
        }

        link_or_copy_file(src, &dst)?;
        if !self.deployed_files.contains(&rel_dst) {
            self.deployed_files.push(rel_dst);
        }
        Ok(dst)
    }

    pub fn deploy_file(
        &mut self,
        deadlock_dir: &Path,
        src: &Path,
        dst: &Path,
    ) -> Result<(), String> {
        let rel_dst = dst
            .strip_prefix(deadlock_dir)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|_| dst.to_string_lossy().replace('\\', "/"));

        if dst.is_file() && !self.deployed_files.contains(&rel_dst) {
            let fname = dst.file_name().unwrap_or_default().to_string_lossy();
            if fname.starts_with("pak") && fname.ends_with("_dir.vpk") {
                if let Some(dst_dir) = dst.parent() {
                    let _ = self.deploy_vpk_slot(deadlock_dir, src, dst_dir, &fname)?;
                    return Ok(());
                }
            }
            if let (Some(src_sha), Some(dst_sha)) = (
                crate::mod_cache::sha256_file_hex(src),
                crate::mod_cache::sha256_file_hex(dst),
            ) {
                if src_sha.eq_ignore_ascii_case(&dst_sha) {
                    let norm_rel = rel_dst.to_ascii_lowercase();
                    if norm_rel.contains("bin/win64/managed/")
                        || norm_rel.ends_with("bin/win64/deadworks.exe")
                        || norm_rel.ends_with("citadel/cfg/deadworks_mem.jsonc")
                        || norm_rel.contains("citadel/deadworks_mods/")
                    {
                        self.deployed_files.push(rel_dst);
                    }
                    return Ok(());
                }
            }
        }

        link_or_copy_file(src, dst)?;
        if !self.deployed_files.contains(&rel_dst) {
            self.deployed_files.push(rel_dst);
        }
        Ok(())
    }

    pub fn deploy_dir_recursive(
        &mut self,
        deadlock_dir: &Path,
        src: &Path,
        dst: &Path,
    ) -> Result<(), String> {
        if !src.is_dir() {
            return Ok(());
        }
        let _ = std::fs::create_dir_all(dst);
        for entry in std::fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            let path = entry.path();
            let target = dst.join(entry.file_name());
            if ft.is_dir() {
                self.deploy_dir_recursive(deadlock_dir, &path, &target)?;
            } else if ft.is_file() {
                self.deploy_file(deadlock_dir, &path, &target)?;
            }
        }
        Ok(())
    }
}

pub fn deploy_deadworks_to_game(deadlock_dir: &Path, mode: &str) -> Result<(), String> {
    let mut manifest = DeadworksManifest::load(deadlock_dir);
    let loader_dir = get_server_loader_dir();
    let deadworks_src = loader_dir.join("deadworks").join("game");
    let alt_src = loader_dir.join("game");
    let actual_src = if deadworks_src.is_dir() {
        Some(deadworks_src)
    } else if alt_src.is_dir() {
        Some(alt_src)
    } else {
        None
    };

    let target_game = deadlock_dir.join("game");
    if let Some(src) = actual_src {
        manifest.deploy_dir_recursive(deadlock_dir, &src, &target_game)?;
    } else {
        let existing = target_game.join("bin").join("win64").join("deadworks.exe");
        if !existing.is_file() {
            return Err("Deadworks base files not found in DLPHubStorage".into());
        }
    }

    let plugins_target = target_game
        .join("bin")
        .join("win64")
        .join("managed")
        .join("plugins");
    let _ = std::fs::create_dir_all(&plugins_target);
    if let Ok(entries) = std::fs::read_dir(&plugins_target) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                let fname = path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_lowercase();
                if fname.starts_with("abilitydraft")
                    || fname.starts_with("cursedarena")
                    || fname.starts_with("automatch")
                {
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
    }

    let clean_mode = mode.trim().to_lowercase();
    if clean_mode == "ability_brawl" {
        let ab_plugins = loader_dir.join("plugins").join("ability_brawl");
        if ab_plugins.is_dir() {
            manifest.deploy_dir_recursive(deadlock_dir, &ab_plugins, &plugins_target)?;
        }
    } else if clean_mode == "automatch" {
        let am_plugins = loader_dir.join("plugins").join("automatch");
        if am_plugins.is_dir() {
            manifest.deploy_dir_recursive(deadlock_dir, &am_plugins, &plugins_target)?;
        }
    } else if clean_mode == "cursed_arena" || clean_mode == "cursedarena" {
        let ca_plugins = loader_dir.join("plugins").join("cursed_arena");
        if ca_plugins.is_dir() {
            manifest.deploy_dir_recursive(deadlock_dir, &ca_plugins, &plugins_target)?;
        }
    }

    manifest.save(deadlock_dir);
    deploy_client_modded_assets(deadlock_dir, &clean_mode)?;
    Ok(())
}

pub fn deploy_client_modded_assets(deadlock_dir: &Path, mode: &str) -> Result<(), String> {
    let mut manifest = DeadworksManifest::load(deadlock_dir);
    let boot_vpk = get_client_bootstrap_file();
    if boot_vpk.is_file() {
        let client_boot_dir = deadlock_dir
            .join("game")
            .join("citadel")
            .join("deadworks_mods");
        let _ = std::fs::create_dir_all(&client_boot_dir);
        manifest.deploy_file(deadlock_dir, &boot_vpk, &client_boot_dir.join("pak01_dir.vpk"))?;
    }

    let clean_mode = mode.trim().to_lowercase();
    if clean_mode == "ability_brawl" {
        let addon_vpk = get_client_addon_file("ability_brawl");
        if addon_vpk.is_file() {
            let client_addon_dir = deadlock_dir.join("game").join("citadel").join("addons");
            let _ = std::fs::create_dir_all(&client_addon_dir);
            manifest.deploy_vpk_slot(deadlock_dir, &addon_vpk, &client_addon_dir, "pak45_dir.vpk")?;
        }
    } else if clean_mode == "cursed_arena" || clean_mode == "cursedarena" {
        let addon_vpk = get_client_addon_file("cursed_arena");
        if addon_vpk.is_file() {
            let custom_dir = deadlock_dir.join("game").join("citadel").join("custom");
            let _ = std::fs::create_dir_all(&custom_dir);
            manifest.deploy_vpk_slot(deadlock_dir, &addon_vpk, &custom_dir, "pak84_dir.vpk")?;

            let client_addon_dir = deadlock_dir.join("game").join("citadel").join("addons");
            let _ = std::fs::create_dir_all(&client_addon_dir);
            manifest.deploy_vpk_slot(deadlock_dir, &addon_vpk, &client_addon_dir, "pak84_dir.vpk")?;
        }
        let loose_dir = get_client_addon_loose_dir("cursed_arena");
        let custom_dir = deadlock_dir.join("game").join("citadel").join("custom");
        if loose_dir.is_dir() {
            manifest.deploy_dir_recursive(deadlock_dir, &loose_dir, &custom_dir)?;
        }
    }

    manifest.save(deadlock_dir);
    Ok(())
}

fn is_custom_addon_rel(rel: &str) -> bool {
    let norm = rel.replace('\\', "/").to_ascii_lowercase();
    norm.starts_with("game/citadel/addons/") || norm.starts_with("game/citadel/deadworks_mods/")
}

pub fn get_active_custom_files_needing_cleanup(deadlock_dir: &Path) -> Vec<String> {
    let mut files = Vec::new();
    let manifest_path = DeadworksManifest::manifest_path(deadlock_dir);
    if manifest_path.is_file() {
        let manifest = DeadworksManifest::load(deadlock_dir);
        for rel in &manifest.deployed_files {
            if !is_custom_addon_rel(rel) {
                continue;
            }
            let full = deadlock_dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            if full.is_file() {
                files.push(format!("Deployed addon: {}", rel));
            }
        }
    }

    let deadworks_mods_dir = deadlock_dir
        .join("game")
        .join("citadel")
        .join("deadworks_mods");
    if deadworks_mods_dir.is_dir() {
        if let Ok(entries) = std::fs::read_dir(&deadworks_mods_dir) {
            let mut count = 0;
            for e in entries.flatten() {
                count += 1;
                if count <= 3 {
                    let entry_name = e.file_name().to_string_lossy().to_string();
                    if !files.iter().any(|f| f.ends_with(&format!("deadworks_mods/{entry_name}"))) {
                        files.push(format!("citadel/deadworks_mods/{entry_name}"));
                    }
                }
            }
            if count > 3 {
                files.push(format!("citadel/deadworks_mods/ ({count} files total)"));
            }
        }
    }

    let gameinfo_path = deadlock_dir.join("game").join("citadel").join("gameinfo.gi");
    if let Ok(c) = std::fs::read_to_string(&gameinfo_path) {
        if c.contains(crate::lan_supervisor::SEARCHPATH_BLOCK_START) {
            let has_uncommented = c.lines().any(|line| {
                let t = line.trim();
                !t.starts_with("//") && t.contains("citadel/deadworks_mods")
            });
            if has_uncommented {
                files.push("gameinfo.gi (active Deadworks SearchPaths)".to_string());
            }
        }
    }
    files
}

#[cfg(windows)]
pub fn prompt_user_to_close_deadlock(reasons: &[String]) -> bool {
    let mut msg = String::from(
        "Your game has been modified. If you want to play ONLINE-Deadlock, \
         the app needs to close your game and delete extra mods:\n\n",
    );
    for r in reasons.iter().take(6) {
        msg.push_str(&format!("  • {r}\n"));
    }
    if reasons.len() > 6 {
        msg.push_str(&format!("  • ... and {} more file(s)\n", reasons.len() - 6));
    }
    msg.push_str(
        "\nChoose Yes to close Deadlock and revert changes, or No to ignore.",
    );
    prompt_user_to_close_deadlock_custom(&msg, "DLPHub - Close And Revert Changes?")
}

#[cfg(not(windows))]
pub fn prompt_user_to_close_deadlock(_reasons: &[String]) -> bool {
    false
}

#[cfg(windows)]
pub fn prompt_user_to_close_deadlock_custom(msg: &str, title: &str) -> bool {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_SETFOREGROUND, MB_TOPMOST, MB_YESNO,
    };
    let wide_msg: Vec<u16> = std::ffi::OsStr::new(msg).encode_wide().chain(Some(0)).collect();
    let wide_title: Vec<u16> = std::ffi::OsStr::new(title).encode_wide().chain(Some(0)).collect();
    let result = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide_msg.as_ptr(),
            wide_title.as_ptr(),
            MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_TOPMOST | MB_SETFOREGROUND,
        )
    };
    result == IDYES
}

#[cfg(not(windows))]
pub fn prompt_user_to_close_deadlock_custom(_msg: &str, _title: &str) -> bool {
    false
}

/// Restores vanilla `gameinfo.gi` and removes deployed LAN mod files.
/// Never blocks with `MessageBoxW` when `interactive == false` (startup/shutdown/ctrl handler).
pub fn clean_all_mods_and_restore_vanilla(interactive: bool) {
    let Some(found) = dlp_core::discovery::find_game() else {
        return;
    };
    let deadlock_dir = Path::new(&found.deadlock);
    let reasons = get_active_custom_files_needing_cleanup(deadlock_dir);
    if reasons.is_empty() {
        return;
    }

    if crate::lan_supervisor::is_deadlock_running() {
        if !interactive {
            // Non-blocking: comment-toggle gameinfo.gi safely and avoid killing the running game.
            let _ = crate::lan_supervisor::restore_gameinfo_vanilla(deadlock_dir);
            return;
        }
        if !prompt_user_to_close_deadlock(&reasons) {
            return;
        }
        crate::lan_supervisor::close_deadlock_game();
        std::thread::sleep(Duration::from_millis(300));
    }

    // Only remove custom addons we placed in addons/ or deadworks_mods/; leave DeadWorks binaries alone.
    let mut manifest = DeadworksManifest::load(deadlock_dir);
    let root_canon = deadlock_dir.canonicalize().ok();
    let mut remaining = Vec::new();
    for rel in std::mem::take(&mut manifest.deployed_files) {
        if !is_custom_addon_rel(&rel) {
            remaining.push(rel);
            continue;
        }
        let norm = rel.replace('/', std::path::MAIN_SEPARATOR_STR);
        let rel_path = Path::new(&norm);
        let all_normal = !norm.is_empty()
            && rel_path
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)));
        if !all_normal {
            remaining.push(rel);
            continue;
        }
        let full = deadlock_dir.join(rel_path);
        if let Ok(meta) = std::fs::symlink_metadata(&full) {
            if !meta.file_type().is_symlink() && meta.is_file() {
                if let (Some(rc), Ok(fc)) = (&root_canon, full.canonicalize()) {
                    if fc.starts_with(rc) {
                        let _ = safe_remove_file_with_retry(&full);
                    }
                }
            }
        }
    }
    manifest.deployed_files = remaining;
    if manifest.deployed_files.is_empty() {
        let manifest_path = DeadworksManifest::manifest_path(deadlock_dir);
        if manifest_path.is_file() {
            let _ = safe_remove_file_with_retry(&manifest_path);
        }
    } else {
        manifest.save(deadlock_dir);
    }

    let deadworks_mods_dir = deadlock_dir
        .join("game")
        .join("citadel")
        .join("deadworks_mods");
    if deadworks_mods_dir.is_dir() {
        let _ = std::fs::remove_dir_all(&deadworks_mods_dir);
    }

    let _ = crate::lan_supervisor::restore_gameinfo_vanilla(deadlock_dir);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multi_file_marker_rejects_tampered_and_extra_files() {
        let dir = std::env::temp_dir().join(format!("dlpb_marker_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let plugins = dir.join("plugins");
        std::fs::create_dir_all(&plugins).unwrap();
        let exe = dir.join("deadworks.exe");
        let dll = plugins.join("mode.dll");
        std::fs::write(&exe, b"exe-ok").unwrap();
        std::fs::write(&dll, b"dll-ok").unwrap();

        let pkg = PackageMeta {
            filename: "test_pkg.zip",
            size_bytes: 12,
            sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        };
        write_marker_file(&dir, &pkg).unwrap();
        assert!(verify_marker_file(&dir, &pkg, &exe));

        // Tampering a secondary plugin DLL must fail verification.
        std::fs::write(&dll, b"dll-evil").unwrap();
        assert!(!verify_marker_file(&dir, &pkg, &exe));

        // Restoring DLL passes; planting an extra DLL must fail verification.
        std::fs::write(&dll, b"dll-ok").unwrap();
        assert!(verify_marker_file(&dir, &pkg, &exe));
        std::fs::write(plugins.join("planted.dll"), b"evil").unwrap();
        assert!(!verify_marker_file(&dir, &pkg, &exe));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn revert_all_fails_closed_on_missing_root_and_unsafe_paths() {
        let nonexistent = std::env::temp_dir().join("dlpb_nonexistent_root_xyz_999");
        let mut m = DeadworksManifest {
            deployed_files: vec!["../escape.txt".to_string()],
        };
        assert!(m.revert_all(&nonexistent).is_err());

        let root = std::env::temp_dir().join(format!("dlpb_revert_safe_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        assert!(m.revert_all(&root).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
