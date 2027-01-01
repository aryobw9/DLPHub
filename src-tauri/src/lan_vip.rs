// DLPHub Pure In-House LAN VIP Module
// Connects to the Iranian VPS Coordinator REST API on https://deadlockpersian.com
// with domestic-internet HTTP fallback (http://92.42.207.96:48080) and periodic HTTPS retry.

use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;

use crate::hwid::get_machine_hwid;
use crate::lan_engine::{is_wintun_available, start_lan_engine, stop_lan_engine, DEFAULT_VPS_IP, DEFAULT_VPS_UDP};
use crate::lan_relay::{start_client_relay, start_host_relay, stop_relay};
use crate::lan_supervisor::stop_dedicated_server;

pub const DEFAULT_VIP_API: &str = "https://deadlockpersian.com";
pub const FALLBACK_VIP_API: &str = "http://92.42.207.96:48080";

static ACTIVE_API_INDEX: AtomicUsize = AtomicUsize::new(0);
static LAST_FALLBACK_TS: AtomicU64 = AtomicU64::new(0);
const HTTPS_RETRY_INTERVAL_SECS: u64 = 60;
static DLP_SESSION_CACHE: std::sync::Mutex<Option<(String, String)>> = std::sync::Mutex::new(None);

fn current_timestamp_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn mark_vip_api_success(api_base: &str) {
    let trimmed = api_base.trim_end_matches('/');
    if trimmed.eq_ignore_ascii_case(FALLBACK_VIP_API) {
        ACTIVE_API_INDEX.store(1, Ordering::Relaxed);
        LAST_FALLBACK_TS.store(current_timestamp_secs(), Ordering::Relaxed);
    } else if trimmed.eq_ignore_ascii_case(DEFAULT_VIP_API) {
        ACTIVE_API_INDEX.store(0, Ordering::Relaxed);
    }
}

pub fn get_active_vip_api() -> &'static str {
    if ACTIVE_API_INDEX.load(Ordering::Relaxed) == 1 {
        let last_fallback = LAST_FALLBACK_TS.load(Ordering::Relaxed);
        if current_timestamp_secs().saturating_sub(last_fallback) >= HTTPS_RETRY_INTERVAL_SECS {
            ACTIVE_API_INDEX.store(0, Ordering::Relaxed);
            DEFAULT_VIP_API
        } else {
            FALLBACK_VIP_API
        }
    } else {
        DEFAULT_VIP_API
    }
}

pub fn ordered_candidates() -> Vec<String> {
    let active = get_active_vip_api();
    let other = if active == DEFAULT_VIP_API { FALLBACK_VIP_API } else { DEFAULT_VIP_API };
    vec![active.to_string(), other.to_string()]
}

pub fn get_vip_api_candidates(custom_api_url: Option<&str>) -> Vec<String> {
    #[cfg(debug_assertions)]
    if let Some(custom) = custom_api_url.map(str::trim).filter(|s| !s.is_empty()) {
        let trimmed = custom.trim_end_matches('/');
        if trimmed.eq_ignore_ascii_case(DEFAULT_VIP_API) {
            return ordered_candidates();
        } else if trimmed.eq_ignore_ascii_case(FALLBACK_VIP_API) {
            return vec![FALLBACK_VIP_API.to_string(), DEFAULT_VIP_API.to_string()];
        } else {
            return vec![trimmed.to_string()];
        }
    }
    let _ = custom_api_url;
    ordered_candidates()
}

fn validate_path_segment(raw: &str, max_len: usize, label: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty()
        || s.len() > max_len
        || !s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(format!("Invalid {label}"));
    }
    Ok(s.to_string())
}

/// Prevent HTTP-fallback MITM from redirecting Wintun/relay traffic to an attacker host.
fn validate_vps_endpoint(raw: &str, fallback_port: u16) -> String {
    if let Ok(addr) = raw.trim().parse::<SocketAddr>() {
        if addr.ip().to_string() == DEFAULT_VPS_IP {
            return addr.to_string();
        }
    }
    format!("{DEFAULT_VPS_IP}:{fallback_port}")
}

fn clear_dlp_token_cache() {
    if let Ok(mut guard) = DLP_SESSION_CACHE.lock() {
        *guard = None;
    }
}

async fn exchange_dlp_ed25519_token(candidates: &[String]) -> Result<(String, String), String> {
    let id = crate::identity::get_or_init_identity()?;
    let ch_resp = execute_vip_request(
        candidates,
        reqwest::Method::POST,
        "/api/auth/dlp/challenge",
        None,
        None,
        false,
        6,
    )
    .await?;
    if !ch_resp.status().is_success() {
        return Err(format!("Auth challenge failed (HTTP {})", ch_resp.status()));
    }
    let ch_data: serde_json::Value = ch_resp.json().await.map_err(|e| e.to_string())?;
    let nonce = ch_data["nonce"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Coordinator did not return an auth nonce".to_string())?
        .to_string();

    let sig = crate::identity::sign_voice_challenge(&nonce)?;
    let verify_body = serde_json::json!({
        "uid": sig.uid,
        "public_key": sig.public_key,
        "signature": sig.signature,
        "nonce": nonce,
        "nickname": id.nickname,
    });
    let v_resp = execute_vip_request(
        candidates,
        reqwest::Method::POST,
        "/api/auth/dlp/verify",
        Some(&verify_body),
        None,
        false,
        8,
    )
    .await?;
    let v_status = v_resp.status();
    let v_data: serde_json::Value = v_resp.json().await.unwrap_or_default();
    if !v_status.is_success() || !v_data["success"].as_bool().unwrap_or(false) {
        let msg = v_data["detail"]
            .as_str()
            .or_else(|| v_data["error"].as_str())
            .unwrap_or("SIGN_IN_REQUIRED: sign in with your DLP account");
        return Err(msg.to_string());
    }
    let tok = v_data["session_token"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Coordinator did not return a session token".to_string())?
        .to_string();
    Ok((sig.uid, tok))
}

async fn resolve_dlp_token(candidates: &[String], explicit: Option<String>) -> Option<String> {
    if let Some(t) = explicit.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        return Some(t);
    }
    let current_uid = crate::identity::get_or_init_identity().ok().map(|id| id.uid);
    if let Some(ref uid) = current_uid {
        if let Ok(guard) = DLP_SESSION_CACHE.lock() {
            if let Some((ref cached_uid, ref tok)) = *guard {
                if cached_uid == uid && !tok.is_empty() {
                    return Some(tok.clone());
                }
            }
        }
    }
    if let Ok((uid, tok)) = exchange_dlp_ed25519_token(candidates).await {
        if let Ok(mut guard) = DLP_SESSION_CACHE.lock() {
            *guard = Some((uid, tok.clone()));
        }
        return Some(tok);
    }
    crate::identity::get_website_token()
}

async fn require_dlp_token(candidates: &[String], explicit: Option<String>) -> Result<String, String> {
    if let Some(t) = explicit.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        return Ok(t);
    }
    let current_uid = crate::identity::get_or_init_identity().ok().map(|id| id.uid);
    if let Some(ref uid) = current_uid {
        if let Ok(guard) = DLP_SESSION_CACHE.lock() {
            if let Some((ref cached_uid, ref tok)) = *guard {
                if cached_uid == uid && !tok.is_empty() {
                    return Ok(tok.clone());
                }
            }
        }
    }
    match exchange_dlp_ed25519_token(candidates).await {
        Ok((uid, tok)) => {
            if let Ok(mut guard) = DLP_SESSION_CACHE.lock() {
                *guard = Some((uid, tok.clone()));
            }
            Ok(tok)
        }
        Err(err) => {
            if let Some(fallback) = crate::identity::get_website_token() {
                return Ok(fallback);
            }
            Err(err)
        }
    }
}

fn account_header(token: Option<&str>) -> Option<Vec<(String, String)>> {
    token
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(|t| vec![("X-User-Token".to_string(), t.to_string())])
}

async fn execute_authed_vip_request(
    candidates: &[String],
    method: reqwest::Method,
    path: &str,
    body: Option<&serde_json::Value>,
    explicit_token: Option<String>,
    is_idempotent: bool,
    timeout_secs: u64,
) -> Result<reqwest::Response, String> {
    let had_explicit = explicit_token.as_deref().is_some_and(|t| !t.trim().is_empty());
    let token = require_dlp_token(candidates, explicit_token).await?;
    let headers = account_header(Some(token.as_str()));
    let resp = execute_vip_request(
        candidates,
        method.clone(),
        path,
        body,
        headers.as_deref(),
        is_idempotent,
        timeout_secs,
    )
    .await?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED && !had_explicit {
        clear_dlp_token_cache();
        if let Ok((uid, fresh)) = exchange_dlp_ed25519_token(candidates).await {
            if let Ok(mut guard) = DLP_SESSION_CACHE.lock() {
                *guard = Some((uid, fresh.clone()));
            }
            let retry_headers = account_header(Some(fresh.as_str()));
            return execute_vip_request(
                candidates,
                method,
                path,
                body,
                retry_headers.as_deref(),
                is_idempotent,
                timeout_secs,
            )
            .await;
        }
    }
    Ok(resp)
}

async fn execute_vip_request(
    candidates: &[String],
    method: reqwest::Method,
    path: &str,
    body: Option<&serde_json::Value>,
    headers: Option<&[(String, String)]>,
    is_idempotent: bool,
    timeout_secs: u64,
) -> Result<reqwest::Response, String> {
    let client = crate::http_client();
    let mut last_error = String::new();
    for (idx, api_base) in candidates.iter().enumerate() {
        let url = format!("{}/{}", api_base.trim_end_matches('/'), path.trim_start_matches('/'));
        let mut req = client
            .request(method.clone(), &url)
            .timeout(Duration::from_secs(timeout_secs));
        if let Some(h_list) = headers {
            for (k, v) in h_list {
                req = req.header(k.as_str(), v.as_str());
            }
        }
        if let Some(b) = body {
            req = req.json(b);
        }

        let resp = match req.send().await {
            Ok(r) => {
                let status = r.status();
                if (status.is_server_error() || status == reqwest::StatusCode::GATEWAY_TIMEOUT)
                    && idx + 1 < candidates.len()
                {
                    last_error = format!("HTTP {status} from {url}");
                    continue;
                }
                r
            }
            Err(e) => {
                last_error = format!("Failed to reach coordinator at {url}: {e}");
                if (e.is_connect() || is_idempotent) && idx + 1 < candidates.len() {
                    continue;
                }
                return Err(last_error);
            }
        };

        mark_vip_api_success(api_base);
        return Ok(resp);
    }
    Err(last_error)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VipSession {
    pub vip_until: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VipRedeemResponse {
    pub success: bool,
    pub days_remaining: Option<f64>,
    pub vip_until: Option<f64>,
    pub message: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VipDevice {
    pub hwid: String,
    pub label: Option<String>,
    pub first_seen: Option<f64>,
    pub last_seen: Option<f64>,
    pub is_current: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VipStatusResponse {
    pub is_vip: bool,
    #[serde(default)]
    pub has_plus: bool,
    pub days_remaining: Option<f64>,
    pub vip_until: Option<f64>,
    pub hwid: String,
    #[serde(default)]
    pub devices: Vec<VipDevice>,
    pub device_cap: Option<usize>,
    pub unbind_available_at: Option<f64>,
    #[serde(default)]
    pub sign_in_required: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VipCreateResponse {
    pub success: bool,
    pub room_code: Option<String>,
    pub room_name: Option<String>,
    pub has_password: Option<bool>,
    pub is_hidden: Option<bool>,
    pub max_players: Option<usize>,
    pub connection_mode: Option<String>,
    pub host_ip: Option<String>,
    pub relay_port: Option<u16>,
    pub connect_cmd: Option<String>,
    pub client_connect_cmd: Option<String>,
    pub is_modded: Option<bool>,
    pub mod_mode: Option<String>,
    pub enable_sdr: Option<bool>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VipJoinResponse {
    pub success: bool,
    pub room_code: Option<String>,
    pub room_name: Option<String>,
    pub has_password: Option<bool>,
    pub is_hidden: Option<bool>,
    pub max_players: Option<usize>,
    pub connection_mode: Option<String>,
    pub host_ip: Option<String>,
    pub connect_cmd: Option<String>,
    pub is_modded: Option<bool>,
    pub mod_mode: Option<String>,
    pub enable_sdr: Option<bool>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VipPeer {
    pub name: String,
    pub ip: String,
    pub online: bool,
    pub is_host: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VipRoomStatus {
    pub success: Option<bool>,
    pub room_code: Option<String>,
    pub room_name: Option<String>,
    pub has_password: Option<bool>,
    pub is_hidden: Option<bool>,
    pub max_players: Option<usize>,
    pub connection_mode: Option<String>,
    pub relay_port: Option<u16>,
    pub host_ip: Option<String>,
    pub is_modded: Option<bool>,
    pub mod_mode: Option<String>,
    pub enable_sdr: Option<bool>,
    pub peers: Option<Vec<VipPeer>>,
    pub error: Option<String>,
}

pub fn resolve_vps_udp(data: &serde_json::Value) -> String {
    if let Some(s) = data["udp_server"].as_str() {
        let s = s.trim();
        if !s.is_empty() {
            return validate_vps_endpoint(s, 48000);
        }
    }
    if let Some(ip) = data["vps_ip"].as_str() {
        let port = data["vps_udp_port"].as_u64().unwrap_or(48000) as u16;
        if ip.trim() == DEFAULT_VPS_IP {
            return format!("{DEFAULT_VPS_IP}:{port}");
        }
    }
    DEFAULT_VPS_UDP.to_string()
}

fn get_session_file() -> std::path::PathBuf {
    dlp_core::settings::data_dir().join("vip_session.json")
}

pub fn save_vip_session(sess: &VipSession) {
    let path = get_session_file();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(data) = serde_json::to_string_pretty(sess) {
        let _ = std::fs::write(&path, data);
    }
}

pub fn check_vip_binaries_installed() -> bool {
    is_wintun_available()
}

// ---------- TeamSpeak OTP Account Sign-In (keeps session token in Rust) ----------

pub async fn request_ts_otp() -> Result<serde_json::Value, String> {
    let candidates = ordered_candidates();
    let body = serde_json::json!({ "hwid": get_machine_hwid() });
    let resp = execute_vip_request(
        &candidates,
        reqwest::Method::POST,
        "/api/auth/ts/request-code",
        Some(&body),
        None,
        false,
        8,
    )
    .await?;
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(data)
}

pub async fn check_ts_otp(code: String) -> Result<serde_json::Value, String> {
    let clean = validate_path_segment(&code, 32, "OTP code")?;
    let candidates = ordered_candidates();
    let path = format!("/api/auth/ts/check-status/{clean}");
    let resp = execute_vip_request(&candidates, reqwest::Method::GET, &path, None, None, true, 6).await?;
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(data)
}

pub async fn poke_ts_otp(code: String, nickname: String) -> Result<serde_json::Value, String> {
    let clean_code = validate_path_segment(&code, 32, "OTP code")?;
    let candidates = ordered_candidates();
    let body = serde_json::json!({
        "code": clean_code,
        "nickname": nickname.trim(),
    });
    let resp = execute_vip_request(
        &candidates,
        reqwest::Method::POST,
        "/api/auth/ts/poke-otp",
        Some(&body),
        None,
        false,
        10,
    )
    .await?;
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(data)
}

pub async fn verify_ts_otp(code: String, otp: String) -> Result<serde_json::Value, String> {
    let clean_code = validate_path_segment(&code, 32, "OTP code")?;
    let candidates = ordered_candidates();
    let body = serde_json::json!({
        "code": clean_code,
        "otp": otp.trim(),
    });
    let resp = execute_vip_request(
        &candidates,
        reqwest::Method::POST,
        "/api/auth/ts/verify-otp",
        Some(&body),
        None,
        false,
        10,
    )
    .await?;
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if !data["success"].as_bool().unwrap_or(false) {
        let msg = data["message"]
            .as_str()
            .or_else(|| data["detail"].as_str())
            .unwrap_or("OTP verification failed");
        return Err(msg.to_string());
    }
    Ok(data)
}

// ---------- VIP Entitlement & Rooms ----------

pub async fn redeem_vip_license(
    custom_api_url: Option<String>,
    license_key: String,
    nickname: Option<String>,
    account_token: Option<String>,
) -> Result<VipRedeemResponse, String> {
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());

    let hwid = get_machine_hwid();
    let clean_key = license_key.trim().to_uppercase();
    let nick = nickname.unwrap_or_else(|| "Player".to_string());
    let body = serde_json::json!({
        "license_key": clean_key,
        "hwid": hwid,
        "nickname": nick
    });

    let resp = execute_authed_vip_request(
        &candidates,
        reqwest::Method::POST,
        "/api/vip/redeem",
        Some(&body),
        account_token,
        false,
        8,
    )
    .await?;
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if !data["success"].as_bool().unwrap_or(false) {
        let err_msg = data["detail"]
            .as_str()
            .or_else(|| data["error"].as_str())
            .unwrap_or("Failed to redeem VIP key");
        return Err(err_msg.to_string());
    }

    let vip_until = data["vip_until"].as_f64();
    let days_remaining = data["days_remaining"].as_f64();
    let message = data["message"].as_str().map(str::to_string);
    save_vip_session(&VipSession { vip_until });

    Ok(VipRedeemResponse {
        success: true,
        days_remaining,
        vip_until,
        message,
        error: None,
    })
}

pub async fn check_vip_license_status(
    custom_api_url: Option<String>,
    account_token: Option<String>,
) -> Result<VipStatusResponse, String> {
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());
    let hwid = get_machine_hwid();
    let resolved_token = match require_dlp_token(&candidates, account_token).await {
        Ok(tok) => tok,
        Err(err) => {
            let needs_sign_in = err.contains("SIGN_IN_REQUIRED");
            return Ok(VipStatusResponse {
                is_vip: false,
                has_plus: false,
                days_remaining: None,
                vip_until: None,
                hwid,
                devices: Vec::new(),
                device_cap: None,
                unbind_available_at: None,
                sign_in_required: needs_sign_in,
                error: Some(err),
            });
        }
    };
    let headers = account_header(Some(resolved_token.as_str()));
    let body = serde_json::json!({ "hwid": hwid });

    let resp = match execute_vip_request(
        &candidates,
        reqwest::Method::POST,
        "/api/vip/check",
        Some(&body),
        headers.as_deref(),
        true,
        5,
    )
    .await
    {
        Ok(r) => r,
        Err(_) => {
            return Ok(VipStatusResponse {
                is_vip: false,
                has_plus: false,
                days_remaining: None,
                vip_until: None,
                hwid,
                devices: Vec::new(),
                device_cap: None,
                unbind_available_at: None,
                sign_in_required: false,
                error: Some("Unable to reach verification server".to_string()),
            });
        }
    };

    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let is_vip = data["is_vip"].as_bool().unwrap_or(false);
    let has_plus = data["has_plus"].as_bool().unwrap_or(is_vip);
    let days_remaining = data["days_remaining"].as_f64();
    let vip_until = data["vip_until"].as_f64();

    let devices: Vec<VipDevice> = data["devices"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value::<VipDevice>(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    let device_cap = data["device_cap"].as_u64().map(|n| n as usize);
    let unbind_available_at = data["unbind_available_at"].as_f64();
    let sign_in_required = data["reason"].as_str() == Some("SIGN_IN_REQUIRED");

    if is_vip {
        save_vip_session(&VipSession { vip_until });
    }

    Ok(VipStatusResponse {
        is_vip,
        has_plus,
        days_remaining,
        vip_until,
        hwid,
        devices,
        device_cap,
        unbind_available_at,
        sign_in_required,
        error: None,
    })
}

pub async fn create_vip_room(
    custom_api_url: Option<String>,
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
    let hwid = get_machine_hwid();
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());

    let clean_nick = if nickname.trim().is_empty() { "Host" } else { nickname.trim() };
    let clean_mode = mode.as_deref().unwrap_or("relay").trim().to_lowercase();
    let clean_is_modded = is_modded.unwrap_or(true);
    let clean_mod_mode = mod_mode.unwrap_or_else(|| "vanilla".to_string());
    let clean_enable_sdr = enable_sdr.unwrap_or(false);
    let clean_max_players = max_players.unwrap_or(12);

    let mut body = serde_json::json!({
        "host_nickname": clean_nick,
        "mode": clean_mode,
        "is_modded": clean_is_modded,
        "mod_mode": clean_mod_mode,
        "enable_sdr": clean_enable_sdr,
        "is_hidden": is_hidden.unwrap_or(false),
        "friends_only": friends_only.unwrap_or(false),
        "max_players": clean_max_players,
        "hwid": hwid
    });
    if let Some(rn) = room_name.filter(|s| !s.trim().is_empty()) {
        body["room_name"] = serde_json::Value::String(rn);
    }
    if let Some(pwd) = password.filter(|p| !p.trim().is_empty()) {
        body["password"] = serde_json::Value::String(pwd);
    }

    let resp = execute_authed_vip_request(
        &candidates,
        reqwest::Method::POST,
        "/api/room/create",
        Some(&body),
        account_token,
        false,
        8,
    )
    .await?;
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if !data["success"].as_bool().unwrap_or(false) {
        let err_msg = data["detail"]
            .as_str()
            .or_else(|| data["error"].as_str())
            .unwrap_or("Failed to create room");
        return Err(err_msg.to_string());
    }

    let room_code = data["room_code"].as_str().unwrap_or_default().to_string();
    let room_token = data["room_token"].as_u64().unwrap_or_default() as u32;
    let host_token = data["host_token"].as_u64().map(|t| t as u32).unwrap_or(room_token);
    let actual_mode = data["connection_mode"]
        .as_str()
        .or_else(|| data["mode"].as_str())
        .unwrap_or(&clean_mode)
        .to_string();
    let vip = data["virtual_ip"]
        .as_str()
        .or_else(|| data["vip"].as_str())
        .unwrap_or("10.10.1.1")
        .to_string();
    let mask = data["subnet_mask"]
        .as_str()
        .or_else(|| data["netmask"].as_str())
        .unwrap_or("255.255.255.0")
        .to_string();
    let relay_port = data["relay_port"].as_u64().unwrap_or(28001) as u16;
    let raw_relay = data["relay_target"]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| format!("{DEFAULT_VPS_IP}:{relay_port}"));
    let relay_target = validate_vps_endpoint(&raw_relay, relay_port);
    let udp_server = resolve_vps_udp(&data);

    let (host_connect_cmd, client_connect_cmd) = if actual_mode == "relay" {
        start_host_relay(host_token, relay_target, 27005).await?;
        ("connect localhost:27005".to_string(), "connect localhost:27016".to_string())
    } else {
        let vip_c = vip.clone();
        tauri::async_runtime::spawn_blocking(move || {
            start_lan_engine(room_token, &vip_c, &mask, &udp_server)
        })
        .await
        .map_err(|e| e.to_string())??;
        (format!("connect {vip}:27005"), format!("connect {vip}:27005"))
    };

    Ok(VipCreateResponse {
        success: true,
        room_code: Some(room_code),
        room_name: data["room_name"].as_str().map(str::to_string),
        has_password: data["has_password"].as_bool(),
        is_hidden: data["is_hidden"].as_bool(),
        max_players: data["max_players"].as_u64().map(|n| n as usize),
        connection_mode: Some(actual_mode),
        host_ip: Some(vip),
        relay_port: Some(relay_port),
        connect_cmd: Some(host_connect_cmd),
        client_connect_cmd: Some(client_connect_cmd),
        is_modded: Some(clean_is_modded),
        mod_mode: Some(clean_mod_mode),
        enable_sdr: Some(clean_enable_sdr),
        error: None,
    })
}

pub async fn join_vip_room(
    custom_api_url: Option<String>,
    room_code: String,
    nickname: String,
    password: Option<String>,
    account_token: Option<String>,
) -> Result<VipJoinResponse, String> {
    let hwid = get_machine_hwid();
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());

    let clean_code = validate_path_segment(&room_code, 32, "room code")?;
    let clean_nick = if nickname.trim().is_empty() { "Player" } else { nickname.trim() };
    let mut body = serde_json::json!({
        "room_code": clean_code,
        "nickname": clean_nick,
        "hwid": hwid
    });
    if let Some(pwd) = password.filter(|p| !p.trim().is_empty()) {
        body["password"] = serde_json::Value::String(pwd);
    }

    let resp = execute_authed_vip_request(
        &candidates,
        reqwest::Method::POST,
        "/api/room/join",
        Some(&body),
        account_token,
        false,
        8,
    )
    .await?;
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if !data["success"].as_bool().unwrap_or(false) {
        let err_msg = data["detail"]
            .as_str()
            .or_else(|| data["error"].as_str())
            .unwrap_or("Failed to join room");
        return Err(err_msg.to_string());
    }

    let room_token = data["room_token"].as_u64().unwrap_or_default() as u32;
    let actual_mode = data["connection_mode"]
        .as_str()
        .or_else(|| data["mode"].as_str())
        .unwrap_or("relay")
        .to_string();
    let vip = data["virtual_ip"]
        .as_str()
        .or_else(|| data["vip"].as_str())
        .unwrap_or("10.10.1.2")
        .to_string();
    let mask = data["subnet_mask"]
        .as_str()
        .or_else(|| data["netmask"].as_str())
        .unwrap_or("255.255.255.0")
        .to_string();
    let host_vip = data["host_vip"]
        .as_str()
        .or_else(|| data["host_ip"].as_str())
        .unwrap_or("10.10.1.1")
        .to_string();
    let relay_port = data["relay_port"].as_u64().unwrap_or(28001) as u16;
    let raw_relay = data["relay_target"]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| format!("{DEFAULT_VPS_IP}:{relay_port}"));
    let relay_target = validate_vps_endpoint(&raw_relay, relay_port);
    let udp_server = resolve_vps_udp(&data);
    let is_modded = data["is_modded"].as_bool().unwrap_or(false);
    let mod_mode = data["mod_mode"].as_str().unwrap_or("vanilla").to_string();
    let enable_sdr = data["enable_sdr"].as_bool().unwrap_or(false);

    let client_connect_cmd = if actual_mode == "relay" {
        start_client_relay(room_token, clean_nick.to_string(), relay_target, 27016).await?;
        "connect localhost:27016".to_string()
    } else {
        // Strictly validate coordinator-supplied virtual IPs & subnet mask (defense against HTTP fallback MITM)
        let is_valid_lan_ip = |s: &str| {
            s.parse::<std::net::Ipv4Addr>()
                .map(|a| a.octets()[0] == 10 && a.octets()[1] == 10 && a.octets()[3] != 0 && a.octets()[3] != 255)
                .unwrap_or(false)
        };
        if !is_valid_lan_ip(&vip) || !is_valid_lan_ip(&host_vip) || mask != "255.255.255.0" {
            return Err("Invalid virtual network parameters from coordinator".to_string());
        }
        tauri::async_runtime::spawn_blocking(move || {
            start_lan_engine(room_token, &vip, &mask, &udp_server)
        })
        .await
        .map_err(|e| e.to_string())??;
        format!("connect {host_vip}:27005")
    };

    let _ = crate::lan_supervisor::prepare_modded_client(&mod_mode).await;

    Ok(VipJoinResponse {
        success: true,
        room_code: Some(clean_code),
        room_name: data["room_name"].as_str().map(str::to_string),
        has_password: data["has_password"].as_bool(),
        is_hidden: data["is_hidden"].as_bool(),
        max_players: data["max_players"].as_u64().map(|n| n as usize),
        connection_mode: Some(actual_mode),
        host_ip: Some(host_vip),
        connect_cmd: Some(client_connect_cmd),
        is_modded: Some(is_modded),
        mod_mode: Some(mod_mode),
        enable_sdr: Some(enable_sdr),
        error: None,
    })
}

pub async fn get_vip_room_status(
    custom_api_url: Option<String>,
    room_code: String,
    account_token: Option<String>,
) -> Result<VipRoomStatus, String> {
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());
    let clean = validate_path_segment(&room_code, 32, "room code")?;
    let path = format!("/api/room/status/{clean}");
    let tok = resolve_dlp_token(&candidates, account_token).await;
    let headers = account_header(tok.as_deref());
    let resp = execute_vip_request(
        &candidates,
        reqwest::Method::GET,
        &path,
        None,
        headers.as_deref(),
        true,
        5,
    )
    .await?;
    resp.json::<VipRoomStatus>().await.map_err(|e| e.to_string())
}

pub async fn leave_vip_room(
    custom_api_url: Option<String>,
    room_code: String,
    account_token: Option<String>,
) -> Result<(), String> {
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());
    let clean = validate_path_segment(&room_code, 32, "room code")?;
    let path = format!("/api/room/{clean}");
    let _ = execute_authed_vip_request(
        &candidates,
        reqwest::Method::DELETE,
        &path,
        None,
        account_token,
        true,
        5,
    )
    .await;

    stop_relay();
    stop_lan_engine();
    let _ = stop_dedicated_server();

    if let Some(found) = dlp_core::discovery::find_game() {
        let _ = crate::lan_supervisor::restore_gameinfo_vanilla(std::path::Path::new(&found.deadlock));
    }

    Ok(())
}

async fn room_moderation_action(
    custom_api_url: Option<String>,
    room_code: String,
    peer_name: String,
    action: &str,
    account_token: Option<String>,
) -> Result<(), String> {
    let clean_code = validate_path_segment(&room_code, 32, "room code")?;
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());
    let path = format!("/api/room/{clean_code}/{action}");
    let body = serde_json::json!({ "target_nickname": peer_name.trim() });
    let resp = execute_authed_vip_request(
        &candidates,
        reqwest::Method::POST,
        &path,
        Some(&body),
        account_token,
        false,
        5,
    )
    .await?;
    if !resp.status().is_success() {
        return Err(format!("{action} failed with status {}", resp.status()));
    }
    let data: serde_json::Value = resp.json().await.unwrap_or_default();
    if data["success"].as_bool() == Some(false) {
        return Err(data["message"].as_str().unwrap_or("Moderation action failed").to_string());
    }
    Ok(())
}

pub async fn kick_vip_peer(
    custom_api_url: Option<String>,
    room_code: String,
    peer_name: String,
    account_token: Option<String>,
) -> Result<(), String> {
    room_moderation_action(custom_api_url, room_code, peer_name, "kick", account_token).await
}

pub async fn ban_vip_peer(
    custom_api_url: Option<String>,
    room_code: String,
    peer_name: String,
    account_token: Option<String>,
) -> Result<(), String> {
    room_moderation_action(custom_api_url, room_code, peer_name, "ban", account_token).await
}

pub async fn unban_vip_peer(
    custom_api_url: Option<String>,
    room_code: String,
    peer_name: String,
    account_token: Option<String>,
) -> Result<(), String> {
    room_moderation_action(custom_api_url, room_code, peer_name, "unban", account_token).await
}

pub async fn list_vip_devices(
    custom_api_url: Option<String>,
    account_token: Option<String>,
) -> Result<Vec<VipDevice>, String> {
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());
    let resp = execute_authed_vip_request(
        &candidates,
        reqwest::Method::GET,
        "/api/account/devices",
        None,
        account_token,
        true,
        5,
    )
    .await?;
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(data["devices"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value::<VipDevice>(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default())
}

pub async fn unbind_vip_device(
    custom_api_url: Option<String>,
    hwid: String,
    account_token: Option<String>,
) -> Result<(), String> {
    let clean_hwid = validate_path_segment(&hwid, 128, "device HWID")?;
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());
    let path = format!("/api/account/devices/{clean_hwid}/unbind");
    let resp = execute_authed_vip_request(
        &candidates,
        reqwest::Method::POST,
        &path,
        None,
        account_token,
        false,
        5,
    )
    .await?;
    if !resp.status().is_success() {
        let data: serde_json::Value = resp.json().await.unwrap_or_default();
        return Err(data["detail"]
            .as_str()
            .unwrap_or("Failed to unbind device")
            .to_string());
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VipRoomSummary {
    pub room_code: String,
    pub room_name: Option<String>,
    pub host_nickname: Option<String>,
    pub mode: Option<String>,
    pub is_modded: Option<bool>,
    pub mod_mode: Option<String>,
    pub enable_sdr: Option<bool>,
    pub has_password: Option<bool>,
    pub is_hidden: Option<bool>,
    pub peer_count: Option<usize>,
    pub max_players: Option<usize>,
}

pub async fn list_vip_rooms(
    custom_api_url: Option<String>,
) -> Result<Vec<VipRoomSummary>, String> {
    let candidates = get_vip_api_candidates(custom_api_url.as_deref());
    let resp = match execute_vip_request(
        &candidates,
        reqwest::Method::GET,
        "/api/room/list",
        None,
        None,
        true,
        4,
    )
    .await
    {
        Ok(r) => r,
        Err(_) => return Ok(Vec::new()),
    };

    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(data["rooms"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|r| serde_json::from_value::<VipRoomSummary>(r.clone()).ok())
                .collect()
        })
        .unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_candidate_ordering_and_path_validation() {
        mark_vip_api_success(DEFAULT_VIP_API);
        assert_eq!(get_active_vip_api(), DEFAULT_VIP_API);
        let list1 = get_vip_api_candidates(None);
        assert_eq!(list1[0], DEFAULT_VIP_API);
        assert_eq!(list1[1], FALLBACK_VIP_API);

        mark_vip_api_success(FALLBACK_VIP_API);
        assert_eq!(get_active_vip_api(), FALLBACK_VIP_API);
        mark_vip_api_success(DEFAULT_VIP_API);

        assert!(validate_path_segment("../evil", 32, "room code").is_err());
        assert!(validate_path_segment("abc?x=1", 32, "room code").is_err());
        assert!(validate_path_segment("482910", 32, "room code").is_ok());

        // Endpoint MITM rejected -> defaults back to DEFAULT_VPS_IP
        assert_eq!(validate_vps_endpoint("1.2.3.4:28001", 28001), format!("{DEFAULT_VPS_IP}:28001"));
        assert_eq!(validate_vps_endpoint("92.42.207.96:28005", 28001), "92.42.207.96:28005");
    }
}
