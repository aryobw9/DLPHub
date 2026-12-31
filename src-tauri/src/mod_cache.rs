// DLPHub Cryptographic Verified Mod Cache Manager
// Manages on-demand downloading, local caching, and SHA-256 verification of official Deadlock mods.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::Emitter;

static MOD_DOWNLOAD_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModMeta {
    pub filename: &'static str,
    pub display_name_fa: &'static str,
    pub display_name_en: &'static str,
    pub size_bytes: u64,
    pub sha256: &'static str,
}

pub const OFFICIAL_MODS: &[ModMeta] = &[
    ModMeta {
        filename: "pak01_dir.vpk",
        display_name_fa: "Higher Brightness",
        display_name_en: "Higher Brightness",
        size_bytes: 8_538_815,
        sha256: "f85de14dac40a8a2297a1516159774a0c5ae5925e5d8a48341a3c771ac8e75c9",
    },
    ModMeta {
        filename: "pak02_dir.vpk",
        display_name_fa: "Reduce Clutter",
        display_name_en: "Reduce Clutter",
        size_bytes: 5_593_087,
        sha256: "774a68d473ef38bbd212ce68669fc1cce716236b4a8fd38b4f0c897cf758a9dc",
    },
    ModMeta {
        filename: "pak03_dir.vpk",
        display_name_fa: "Better Breakables",
        display_name_en: "Better Breakables",
        size_bytes: 102_990_771,
        sha256: "65e676367df25968a809401bebd63de5d28ff255722f022b922262972118f23a",
    },
    ModMeta {
        filename: "pak04_dir.vpk",
        display_name_fa: "Essential Fixes (Level 2)",
        display_name_en: "Essential Fixes (Level 2)",
        size_bytes: 2_123_337,
        sha256: "9915f861f2f90aedf88da39368772000ada526b39b637e6dd148f2d51c926f48",
    },
    ModMeta {
        filename: "pak05_dir.vpk",
        display_name_fa: "Anti Clutter (Level 2)",
        display_name_en: "Anti Clutter (Level 2)",
        size_bytes: 8_066_673,
        sha256: "54f185301a674c0d0105b7d404a20b35a070d355e21a8a9cd39d3022ad3e0f89",
    },
    ModMeta {
        filename: "pak06_dir.vpk",
        display_name_fa: "Doorman Portal Fix (Level 2 and 3)",
        display_name_en: "Doorman Portal Fix (Level 2 and 3)",
        size_bytes: 21_683,
        sha256: "95a3f96dafd193a97fd714658f9bcda77f91f18b496fa2dc67362a295aa3b685",
    },
    ModMeta {
        filename: "pak31_dir.vpk",
        display_name_fa: "Potato Graphics",
        display_name_en: "Potato Graphics",
        size_bytes: 4_135_302,
        sha256: "a469bd7980a88f11baab52ee4166104dcc16204b268fe269d112c829cec40c61",
    },
    ModMeta {
        filename: "pak33_dir.vpk",
        display_name_fa: "Hero Potato",
        display_name_en: "Hero Potato",
        size_bytes: 5_714_638,
        sha256: "5d2aa2d721525a20da4b5971da4c65047a2e609ec42bee5c92c0d3919a5d0517",
    },
];

pub fn find_mod(filename: &str) -> Option<&'static ModMeta> {
    OFFICIAL_MODS.iter().find(|m| m.filename.eq_ignore_ascii_case(filename))
}

const BUNDLE_UNAVAILABLE_MARKER: &str = "MOD_BUNDLE_UNAVAILABLE";

fn bundle_label(meta: &ModMeta) -> String {
    format!("{} ({})", meta.display_name_en, meta.filename)
}

async fn find_unavailable_bundles(required: &[&str]) -> Vec<String> {
    let client = crate::http_client();
    let candidates = crate::lan_vip::ordered_candidates();
    let mut missing = Vec::new();

    for &fname in required {
        let Some(meta) = find_mod(fname.trim()) else { continue };
        let fname_owned = meta.filename;
        if tokio::task::spawn_blocking(move || is_mod_cached(fname_owned))
            .await
            .unwrap_or(false)
        {
            continue;
        }
        let mut probes = 0usize;
        let mut available = false;
        for base in &candidates {
            let url = format!("{}/api/mods/download/{}", base.trim_end_matches('/'), meta.filename);
            if let Ok(resp) = client
                .get(&url)
                .header(reqwest::header::RANGE, "bytes=0-0")
                .timeout(Duration::from_secs(10))
                .send()
                .await
            {
                probes += 1;
                if resp.status().is_success() {
                    available = true;
                    break;
                }
            }
        }
        if !available && probes == 0 {
            return Vec::new();
        }
        if !available && probes == candidates.len() {
            missing.push(bundle_label(meta));
        }
    }
    missing
}

pub fn get_cache_dir() -> PathBuf {
    crate::storage::get_mods_storage_dir()
}

pub fn sha256_file_hex(path: &Path) -> Option<String> {
    let mut file = std::fs::File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        match std::io::Read::read(&mut file, &mut buffer) {
            Ok(0) => break,
            Ok(n) => hasher.update(&buffer[..n]),
            Err(_) => return None,
        }
    }
    Some(hasher.finalize().iter().map(|b| format!("{:02x}", b)).collect())
}

pub fn verify_file_sha256(path: &Path, expected_hex: &str) -> bool {
    sha256_file_hex(path).is_some_and(|hex| hex.eq_ignore_ascii_case(expected_hex))
}

pub fn is_mod_cached(filename: &str) -> bool {
    let Some(meta) = find_mod(filename) else {
        return false;
    };
    let path = get_cache_dir().join(filename);
    if !path.is_file() {
        return false;
    }
    if path.metadata().map(|m| m.len()).unwrap_or(0) != meta.size_bytes {
        let _ = std::fs::remove_file(&path);
        return false;
    }
    if !verify_file_sha256(&path, meta.sha256) {
        let _ = std::fs::remove_file(&path);
        return false;
    }
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModStatusDto {
    pub filename: String,
    pub display_name_fa: String,
    pub display_name_en: String,
    pub size_bytes: u64,
    pub is_cached: bool,
}

pub fn get_all_mod_statuses() -> Vec<ModStatusDto> {
    OFFICIAL_MODS
        .iter()
        .map(|m| ModStatusDto {
            filename: m.filename.to_string(),
            display_name_fa: m.display_name_fa.to_string(),
            display_name_en: m.display_name_en.to_string(),
            size_bytes: m.size_bytes,
            is_cached: is_mod_cached(m.filename),
        })
        .collect()
}

pub fn clear_mod_cache() -> Result<u64, String> {
    let dir = get_cache_dir();
    let mut freed_bytes: u64 = 0;
    if dir.is_dir() {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if let Ok(m) = std::fs::symlink_metadata(&p) {
                    if !m.file_type().is_symlink() && m.is_file() {
                        freed_bytes += m.len();
                        let _ = std::fs::remove_file(&p);
                    }
                }
            }
        }
    }
    Ok(freed_bytes)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDownloadProgressEvent {
    pub filename: String,
    pub display_name_fa: String,
    pub display_name_en: String,
    pub current_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub speed_kbps: u64,
    pub status: String,
}

fn emit_progress(
    app_handle: Option<&tauri::AppHandle>,
    meta: &ModMeta,
    current_bytes: u64,
    total_bytes: u64,
    percent: u8,
    speed_kbps: u64,
    status: &str,
) {
    if let Some(app) = app_handle {
        let _ = app.emit(
            "mod-download-progress",
            ModDownloadProgressEvent {
                filename: meta.filename.to_string(),
                display_name_fa: meta.display_name_fa.to_string(),
                display_name_en: meta.display_name_en.to_string(),
                current_bytes,
                total_bytes,
                percent,
                speed_kbps,
                status: status.to_string(),
            },
        );
    }
}

pub async fn download_single_mod(
    meta: &'static ModMeta,
    cache_dir: &Path,
    app_handle: Option<&tauri::AppHandle>,
) -> Result<(), String> {
    let target_path = cache_dir.join(meta.filename);
    let tmp_path = cache_dir.join(format!("{}.download.tmp", meta.filename));

    if tmp_path.is_file() {
        if let Ok(meta_file) = tmp_path.metadata() {
            let tmp_c = tmp_path.clone();
            let sha_c = meta.sha256;
            let pre_verified = meta_file.len() == meta.size_bytes
                && tokio::task::spawn_blocking(move || verify_file_sha256(&tmp_c, sha_c))
                    .await
                    .unwrap_or(false);
            if pre_verified {
                let _ = std::fs::remove_file(&target_path);
                std::fs::rename(&tmp_path, &target_path)
                    .map_err(|e| format!("Failed to move verified mod to {target_path:?}: {e}"))?;
                emit_progress(app_handle, meta, meta.size_bytes, meta.size_bytes, 100, 0, "completed");
                return Ok(());
            } else if meta_file.len() > meta.size_bytes {
                let _ = std::fs::remove_file(&tmp_path);
            }
        }
    }

    let client = crate::http_client();
    let total_bytes = meta.size_bytes;
    let candidates = crate::lan_vip::ordered_candidates();
    const MAX_RETRIES: usize = 6;
    let mut retry_count = 0;
    let mut last_error = String::new();
    let mut winning_base = None;
    let mut not_found_hosts = 0usize;

    use tokio::io::AsyncWriteExt;

    while retry_count < MAX_RETRIES {
        let current_base = &candidates[retry_count % candidates.len()];
        let url = format!("{}/api/mods/download/{}", current_base.trim_end_matches('/'), meta.filename);

        let mut existing_bytes: u64 = tmp_path.metadata().map(|m| m.len()).unwrap_or(0);
        if existing_bytes > total_bytes {
            let _ = std::fs::remove_file(&tmp_path);
            existing_bytes = 0;
        }
        if existing_bytes == total_bytes {
            winning_base = Some(current_base.clone());
            break;
        }

        let mut req_builder = client.get(&url);
        if existing_bytes > 0 {
            req_builder = req_builder.header(reqwest::header::RANGE, format!("bytes={existing_bytes}-"));
        }

        let response = match tokio::time::timeout(Duration::from_secs(20), req_builder.send()).await {
            Ok(Ok(resp)) => resp,
            Ok(Err(e)) => {
                last_error = format!("Connection error to {url}: {e}");
                retry_count += 1;
                tokio::time::sleep(Duration::from_millis(500 * retry_count as u64)).await;
                continue;
            }
            Err(_) => {
                last_error = format!("Connection timed out connecting to {url}");
                retry_count += 1;
                tokio::time::sleep(Duration::from_millis(500 * retry_count as u64)).await;
                continue;
            }
        };

        let status = response.status();
        if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
            let _ = std::fs::remove_file(&tmp_path);
            last_error = format!("Server rejected resume range for {url}");
            retry_count += 1;
            continue;
        }
        if status == reqwest::StatusCode::NOT_FOUND {
            not_found_hosts += 1;
            last_error = format!(
                "{BUNDLE_UNAVAILABLE_MARKER}|Mod bundle '{}' is not available on the server (HTTP 404)",
                bundle_label(meta)
            );
            if not_found_hosts >= candidates.len() {
                return Err(last_error);
            }
            retry_count += 1;
            continue;
        }
        if !status.is_success() {
            last_error = format!("Server returned HTTP {status} from {url}");
            retry_count += 1;
            tokio::time::sleep(Duration::from_millis(500 * retry_count as u64)).await;
            continue;
        }

        let is_partial = status == reqwest::StatusCode::PARTIAL_CONTENT;
        let expected_range_prefix = format!("bytes {existing_bytes}-");
        let range_matches = response
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.trim().to_ascii_lowercase().starts_with(&expected_range_prefix));
        let mut file = if is_partial && existing_bytes > 0 && range_matches {
            tokio::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&tmp_path)
                .await
                .map_err(|e| format!("Failed to open temporary file {tmp_path:?}: {e}"))?
        } else {
            existing_bytes = 0;
            tokio::fs::OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(&tmp_path)
                .await
                .map_err(|e| format!("Failed to create temporary file {tmp_path:?}: {e}"))?
        };

        let mut downloaded = existing_bytes;
        let mut response = response;
        let mut last_emit = Instant::now();
        let mut window_start = Instant::now();
        let mut window_bytes: u64 = 0;
        let mut speed_kbps: u64 = 0;
        let mut stream_interrupted = false;

        loop {
            match tokio::time::timeout(Duration::from_secs(35), response.chunk()).await {
                Ok(Ok(Some(chunk))) => {
                    let next_total = downloaded.saturating_add(chunk.len() as u64);
                    // Hard cap prevents unbounded disk-fill DoS on HTTP fallback.
                    if next_total > total_bytes {
                        drop(file);
                        let _ = std::fs::remove_file(&tmp_path);
                        return Err(format!("Download exceeded expected size for {}", meta.filename));
                    }
                    if let Err(e) = file.write_all(&chunk).await {
                        let _ = file.flush().await;
                        return Err(format!("Disk write error: {e}"));
                    }
                    downloaded = next_total;
                    window_bytes += chunk.len() as u64;

                    if last_emit.elapsed().as_millis() >= 150 || downloaded == total_bytes {
                        let window_elapsed = window_start.elapsed().as_secs_f64();
                        if window_elapsed >= 0.5 {
                            speed_kbps = ((window_bytes as f64 / 1024.0) / window_elapsed) as u64;
                            window_start = Instant::now();
                            window_bytes = 0;
                        }
                        last_emit = Instant::now();
                        let percent = ((downloaded as f64 / total_bytes as f64) * 100.0).min(100.0) as u8;
                        emit_progress(app_handle, meta, downloaded, total_bytes, percent, speed_kbps, "downloading");
                    }
                }
                Ok(Ok(None)) => break,
                Ok(Err(e)) => {
                    last_error = format!("Network read error: {e}");
                    stream_interrupted = true;
                    break;
                }
                Err(_) => {
                    last_error = "Network stream idle timeout (no data for 35s)".to_string();
                    stream_interrupted = true;
                    break;
                }
            }
        }

        let _ = file.flush().await;
        drop(file);

        if !stream_interrupted && downloaded == total_bytes {
            winning_base = Some(current_base.clone());
            break;
        }
        retry_count += 1;
        tokio::time::sleep(Duration::from_millis(1000 * retry_count as u64)).await;
    }

    if !tmp_path.is_file() {
        return Err(format!("Download failed after {MAX_RETRIES} attempts: {last_error}"));
    }
    let got_len = tmp_path.metadata().map(|m| m.len()).unwrap_or(0);
    if got_len != total_bytes {
        return Err(format!(
            "Download incomplete after {MAX_RETRIES} attempts ({got_len} of {total_bytes} bytes): {last_error}."
        ));
    }

    emit_progress(app_handle, meta, total_bytes, total_bytes, 100, 0, "verifying");
    let verify_path = tmp_path.clone();
    let expected_sha = meta.sha256;
    let verified = tokio::task::spawn_blocking(move || verify_file_sha256(&verify_path, expected_sha))
        .await
        .unwrap_or(false);
    if !verified {
        let _ = std::fs::remove_file(&tmp_path);
        emit_progress(app_handle, meta, total_bytes, total_bytes, 100, 0, "error");
        return Err(format!(
            "SHA-256 integrity verification failed for {}. Download was rejected.",
            meta.filename
        ));
    }

    if let Some(base) = winning_base {
        crate::lan_vip::mark_vip_api_success(&base);
    }
    let _ = std::fs::remove_file(&target_path);
    std::fs::rename(&tmp_path, &target_path)
        .map_err(|e| format!("Failed to move verified mod to {target_path:?}: {e}"))?;
    emit_progress(app_handle, meta, total_bytes, total_bytes, 100, 0, "completed");
    Ok(())
}

pub async fn ensure_mods_cached(
    required_filenames: &[&str],
    app_handle: Option<&tauri::AppHandle>,
) -> Result<PathBuf, String> {
    let _lock = MOD_DOWNLOAD_LOCK.lock().await;
    let cache_dir = get_cache_dir();

    let missing = find_unavailable_bundles(required_filenames).await;
    if !missing.is_empty() {
        return Err(format!(
            "{BUNDLE_UNAVAILABLE_MARKER}|Mod bundle not available on the server: {}.",
            missing.join(", ")
        ));
    }

    for &fname in required_filenames {
        let clean = fname.trim();
        if clean.is_empty() {
            continue;
        }
        let meta = find_mod(clean)
            .ok_or_else(|| format!("Unknown or unauthorized mod requested: '{clean}'"))?;
        let mod_name = meta.filename;
        let cached = tokio::task::spawn_blocking(move || is_mod_cached(mod_name))
            .await
            .unwrap_or(false);
        if !cached {
            download_single_mod(meta, &cache_dir, app_handle).await?;
        }
    }
    Ok(cache_dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_find_mod() {
        assert!(find_mod("pak01_dir.vpk").is_some());
        assert!(find_mod("PAK01_DIR.VPK").is_some());
        assert!(find_mod("pak99_dir.vpk").is_none());
        assert!(find_mod("../malicious.exe").is_none());
    }

    #[test]
    fn test_sha256_verification() {
        let tmp = std::env::temp_dir().join(format!("dlpb_sha256_test_{}.txt", std::process::id()));
        std::fs::write(&tmp, b"hello deadlock").unwrap();
        let valid_hash = "c333c6105fe4d642d5b5d08aa8e3d28a2cba57a37b686530191b6f527662e296";
        assert!(verify_file_sha256(&tmp, valid_hash));
        assert!(!verify_file_sha256(&tmp, "0000000000000000000000000000000000000000000000000000000000000000"));
        let _ = std::fs::remove_file(&tmp);
    }
}
