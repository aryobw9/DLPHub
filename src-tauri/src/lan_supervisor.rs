// DLPHub Deadlock LAN Process Supervisor & Local Network Interface Helper
// - Native Win32 GetAdaptersAddresses (no PowerShell cold-start)
// - Native Win32 OpenProcess + GetExitCodeProcess (no `tasklist` substring bugs)
// - Generation-guarded crash watchdog + proper child.wait() + firewall rule cleanup

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::lan_proxy::{start_udp_proxy, ProxyConfig, ProxyHandle};

pub static IS_SERVER_RUNNING: AtomicBool = AtomicBool::new(false);
static SERVER_GEN: AtomicU64 = AtomicU64::new(0);

pub fn is_server_running() -> bool {
    IS_SERVER_RUNNING.load(Ordering::Relaxed)
}

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn sys_tool(name: &str) -> PathBuf {
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
    PathBuf::from(root).join("System32").join(name)
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalIpInfo {
    pub interface_name: String,
    pub ip: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanHostConfig {
    pub host_ip: String,
    pub public_port: u16,
    pub internal_port: u16,
    pub map_name: String,
    pub max_players: u8,
    #[serde(default)]
    pub enable_bots: bool,
    #[serde(default)]
    pub bot_count: u8,
    #[serde(default)]
    pub street_brawl: bool,
    #[serde(default)]
    pub enable_cheats: bool,
    #[serde(default)]
    pub server_mode: String,
    #[serde(default)]
    pub enable_sdr: bool,
    #[serde(default = "default_true")]
    pub offline_mode: bool,
    #[serde(default)]
    pub mod_auto_match: bool,
    #[serde(default, alias = "ability_brawl")]
    pub mod_ability_brawl: bool,
    #[serde(default, alias = "cursed_arena")]
    pub mod_cursed_arena: bool,
}

impl Default for LanHostConfig {
    fn default() -> Self {
        Self {
            host_ip: "0.0.0.0".to_string(),
            public_port: 27005,
            internal_port: 27006,
            map_name: "dl_midtown".to_string(),
            max_players: 12,
            enable_bots: false,
            bot_count: 0,
            street_brawl: false,
            enable_cheats: false,
            mod_auto_match: false,
            mod_ability_brawl: false,
            mod_cursed_arena: false,
            enable_sdr: false,
            offline_mode: false,
            server_mode: "vanilla".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanServerStatus {
    pub is_running: bool,
    pub pid: Option<u32>,
    pub host_ip: String,
    pub public_port: u16,
    pub map_name: String,
    #[serde(default)]
    pub crashed: bool,
    #[serde(default)]
    pub exit_code: Option<i32>,
}

struct ServerRuntime {
    child: Option<Child>,
    elevated_pid: Option<u32>,
    proxy: Option<ProxyHandle>,
    config: LanHostConfig,
    crashed: bool,
    last_exit_code: Option<i32>,
    user_stopped: bool,
    exe_name: String,
}

static SERVER_STATE: std::sync::OnceLock<Arc<Mutex<ServerRuntime>>> = std::sync::OnceLock::new();

fn get_server_state() -> &'static Arc<Mutex<ServerRuntime>> {
    SERVER_STATE.get_or_init(|| {
        Arc::new(Mutex::new(ServerRuntime {
            child: None,
            elevated_pid: None,
            proxy: None,
            config: LanHostConfig::default(),
            crashed: false,
            last_exit_code: None,
            user_stopped: false,
            exe_name: String::new(),
        }))
    })
}

#[cfg(windows)]
fn is_pid_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    const STILL_ACTIVE: u32 = 259;
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        let mut code: u32 = 0;
        let ok = GetExitCodeProcess(handle, &mut code);
        CloseHandle(handle);
        ok != 0 && code == STILL_ACTIVE
    }
}

#[cfg(not(windows))]
fn is_pid_alive(_pid: u32) -> bool {
    false
}

/// Enumerate active non-loopback IPv4 interfaces natively via Win32 GetAdaptersAddresses.
pub fn get_local_ipv4_addresses() -> Vec<LocalIpInfo> {
    let mut results = Vec::new();

    #[cfg(windows)]
    {
        use std::net::Ipv4Addr;
        use windows_sys::Win32::NetworkManagement::IpHelper::{
            GetAdaptersAddresses, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER,
            GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH,
        };
        use windows_sys::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};

        unsafe {
            let flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
            let mut size: u32 = 16 * 1024;
            let mut buf = vec![0u64; (size as usize).div_ceil(8)];
            let mut rc = GetAdaptersAddresses(
                AF_INET as u32,
                flags,
                std::ptr::null(),
                buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH,
                &mut size,
            );
            if rc == 111 {
                // ERROR_BUFFER_OVERFLOW
                buf.resize((size as usize).div_ceil(8), 0);
                rc = GetAdaptersAddresses(
                    AF_INET as u32,
                    flags,
                    std::ptr::null(),
                    buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH,
                    &mut size,
                );
            }
            if rc == 0 {
                let mut cur = buf.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
                while !cur.is_null() {
                    let adapter = &*cur;
                    // OperStatus == 1 (IfOperStatusUp)
                    if adapter.OperStatus == 1 {
                        let friendly = if !adapter.FriendlyName.is_null() {
                            let mut len = 0usize;
                            while *adapter.FriendlyName.add(len) != 0 && len < 256 {
                                len += 1;
                            }
                            String::from_utf16_lossy(std::slice::from_raw_parts(
                                adapter.FriendlyName,
                                len,
                            ))
                        } else {
                            "Adapter".to_string()
                        };
                        let mut ua = adapter.FirstUnicastAddress;
                        while !ua.is_null() {
                            let addr = (*ua).Address;
                            if !addr.lpSockaddr.is_null() && (*addr.lpSockaddr).sa_family == AF_INET {
                                let sin = &*(addr.lpSockaddr as *const SOCKADDR_IN);
                                let ip = Ipv4Addr::from(sin.sin_addr.S_un.S_addr.to_ne_bytes());
                                if !ip.is_loopback() && !ip.is_link_local() {
                                    results.push(LocalIpInfo {
                                        interface_name: friendly.clone(),
                                        ip: ip.to_string(),
                                    });
                                }
                            }
                            ua = (*ua).Next;
                        }
                    }
                    cur = adapter.Next;
                }
            }
        }
    }

    if results.is_empty() {
        results.push(LocalIpInfo {
            interface_name: "Localhost / All Interfaces".to_string(),
            ip: "0.0.0.0".to_string(),
        });
    }
    results
}

fn remove_lan_firewall_rules(exe_name: &str) {
    #[cfg(windows)]
    {
        let netsh = sys_tool("netsh.exe");
        let prog_udp = format!("DLPHub Server UDP ({exe_name})");
        let prog_tcp = format!("DLPHub Server TCP ({exe_name})");
        for rname in [
            "DLPHub LAN Game",
            "DLPHub Modded Server",
            "DLPHub LAN Game UDP",
            "DLPHub LAN Game TCP",
            prog_udp.as_str(),
            prog_tcp.as_str(),
        ] {
            let _ = Command::new(&netsh)
                .args(["advfirewall", "firewall", "delete", "rule", &format!("name={rname}")])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }
    }
    let _ = exe_name;
}

fn ensure_lan_firewall_rules(exe_path: &Path, public_port: u16, _internal_port: u16) {
    #[cfg(windows)]
    {
        let exe_name = exe_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("server");
        remove_lan_firewall_rules(exe_name);
        let netsh = sys_tool("netsh.exe");
        // internal_port stays loopback-only behind lan_proxy; only expose public UDP on private networks.
        let ports = format!("{public_port},27005-27020");
        let rule_prog_udp = format!("DLPHub Server UDP ({exe_name})");

        for args in [
            vec![
                "advfirewall", "firewall", "add", "rule",
                "name=DLPHub LAN Game UDP", "protocol=UDP",
                &format!("localport={ports}"), "dir=in", "action=allow", "profile=private",
            ],
            vec![
                "advfirewall", "firewall", "add", "rule",
                &format!("name={rule_prog_udp}"), "protocol=UDP",
                "dir=in", "action=allow", &format!("program={}", exe_path.display()), "profile=private",
            ],
        ] {
            let _ = Command::new(&netsh)
                .args(args)
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }
    }
    let _ = (exe_path, public_port, _internal_port);
}

/// Start Deadlock dedicated server with visible Windows console + UDP Loopback Proxy.
pub async fn start_dedicated_server(
    app: Option<&tauri::AppHandle>,
    config: LanHostConfig,
) -> Result<LanServerStatus, String> {
    // Take existing handles under lock, then terminate strictly outside lock.
    let (old_child, old_pid, old_proxy) = {
        let mut state = get_server_state().lock().map_err(|e| e.to_string())?;
        state.user_stopped = true;
        (state.child.take(), state.elevated_pid.take(), state.proxy.take())
    };
    drop(old_proxy);
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(mut c) = old_child {
            let _ = c.kill();
            let _ = c.wait();
        }
        kill_server_processes(old_pid);
    })
    .await
    .map_err(|e| e.to_string())?;

    let found = dlp_core::discovery::find_game()
        .ok_or_else(|| "Deadlock installation folder not found".to_string())?;
    let deadlock_root = PathBuf::from(&found.deadlock);

    let server_mode = if !config.server_mode.trim().is_empty() {
        config.server_mode.trim().to_lowercase()
    } else if config.mod_cursed_arena {
        "cursed_arena".to_string()
    } else if config.mod_ability_brawl {
        "ability_brawl".to_string()
    } else if config.mod_auto_match {
        "automatch".to_string()
    } else {
        "vanilla".to_string()
    };

    // Ensure Deadworks + required mode assets are downloaded & verified on fresh installs.
    if server_mode != "none" && server_mode != "direct" {
        crate::storage::ensure_server_loader_available(app).await?;
        crate::storage::ensure_client_bootstrap_available(app).await?;
        if server_mode == "ability_brawl" {
            crate::storage::ensure_client_addon_available("ability_brawl", app).await?;
        } else if server_mode == "cursed_arena" || server_mode == "cursedarena" {
            crate::storage::ensure_client_addon_available("cursed_arena", app).await?;
        }
        let root_c = deadlock_root.clone();
        let mode_c = server_mode.clone();
        tauri::async_runtime::spawn_blocking(move || {
            crate::storage::deploy_deadworks_to_game(&root_c, &mode_c)?;
            backup_and_patch_gameinfo(&root_c)?;
            Ok::<(), String>(())
        })
        .await
        .map_err(|e| e.to_string())??;
    }

    let win64_dir = deadlock_root.join("game").join("bin").join("win64");
    let deadworks_exe = win64_dir.join("deadworks.exe");
    let deadlock_exe = win64_dir.join("deadlock.exe");
    let exe_path = if server_mode != "none" && server_mode != "direct" && deadworks_exe.is_file() {
        deadworks_exe
    } else {
        deadlock_exe
    };
    if !exe_path.is_file() {
        return Err(format!("Server executable not found at {}", exe_path.display()));
    }
    let exe_name = exe_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("deadlock.exe")
        .to_string();

    let exe_fw = exe_path.clone();
    let (pub_p, int_p) = (config.public_port, config.internal_port);
    tauri::async_runtime::spawn_blocking(move || ensure_lan_firewall_rules(&exe_fw, pub_p, int_p))
        .await
        .map_err(|e| e.to_string())?;

    let is_cursed_arena =
        server_mode == "cursed_arena" || server_mode == "cursedarena" || config.mod_cursed_arena;

    let mut args: Vec<String> = vec![
        "-dedicated".into(),
        "-console".into(),
        "-condebug".into(),
        "-con_enable".into(), "1".into(),
        "-vconport".into(), "29000".into(),
        "-insecure".into(),
        "-allow_no_lobby_connect".into(),
    ];

    if is_cursed_arena {
        args.extend(
            [
                "+sv_cheats", "1",
                "+citadel_allow_purchasing_anywhere", "0",
                "+citadel_trooper_spawn_enabled", "0",
                "+citadel_neutral_spawn_enabled", "0",
                "+citadel_crate_spawn_enabled", "0",
                "+citadel_pickup_spawner_enabled", "0",
                "+citadel_powerup_spawn_enabled", "0",
                "+citadel_npc_spawn_enabled", "0",
                "+tv_citadel_auto_record", "0",
                "+spec_replay_enable", "0",
                "+tv_enable", "0",
                "+citadel_upload_replay_enabled", "0",
            ]
            .into_iter()
            .map(String::from),
        );
    }

    let map_to_use = if is_cursed_arena
        && (config.map_name.trim().is_empty() || config.map_name == "dl_streets")
    {
        "dl_midtown".to_string()
    } else {
        let m = config.map_name.trim();
        if m.is_empty() || m.len() > 64 || !m.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        {
            return Err("Invalid map_name: only letters, numbers, and underscores allowed".into());
        }
        m.to_string()
    };

    args.extend(vec![
        "-port".into(), config.internal_port.to_string(),
        "+hostport".into(), config.internal_port.to_string(),
        "+sv_hibernate_when_empty".into(), "0".into(),
        "+net_limit_sv_message_process_time_ms_drop_burst".into(), "60000".into(),
        "+net_limit_sv_message_process_time_ms_drop_rate".into(), "60000".into(),
        "+map".into(), map_to_use,
        "-maxplayers".into(), config.max_players.clamp(1, 16).to_string(),
        "+rate".into(), "786432".into(),
        "+sv_minrate".into(), "786432".into(),
        "+sv_maxrate".into(), "786432".into(),
        "+sv_minupdaterate".into(), "64".into(),
        "+sv_maxupdaterate".into(), "64".into(),
        "+sv_mincmdrate".into(), "64".into(),
        "+sv_maxcmdrate".into(), "64".into(),
        "+sv_client_cmdrate_difference".into(), "0".into(),
        "+net_splitpacket_maxrate".into(), "786432".into(),
        "+sv_clockcorrection_msecs".into(), "15".into(),
    ]);

    if config.offline_mode {
        args.extend(["+sv_lan", "1", "+sv_setsteamaccount", "0"].into_iter().map(String::from));
    }
    if config.enable_sdr {
        args.extend(["+net_p2p_listen_dedicated", "1"].into_iter().map(String::from));
    }
    if config.enable_cheats && !is_cursed_arena {
        args.extend(["+sv_cheats", "1"].into_iter().map(String::from));
    }
    if config.street_brawl && !is_cursed_arena {
        args.extend(["+citadel_gamemode_streetbrawl_enabled", "true"].into_iter().map(String::from));
    }
    if config.enable_bots && config.bot_count > 0 && !is_cursed_arena {
        args.extend([
            "+citadel_spawn_practice_bots".into(), "true".into(),
            "+citadel_spawn_practice_bots_count".into(), config.bot_count.to_string(),
        ]);
    }

    let mut cmd = Command::new(&exe_path);
    cmd.args(&args);
    cmd.current_dir(exe_path.parent().unwrap_or(&deadlock_root));
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NEW_CONSOLE);

    let child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch dedicated server console: {e}"))?;
    let pid_opt = Some(child.id());

    let proxy_cfg = ProxyConfig {
        bind_ip: if config.host_ip.trim().is_empty() {
            "0.0.0.0".to_string()
        } else {
            config.host_ip.clone()
        },
        public_port: config.public_port,
        internal_port: config.internal_port,
    };

    let proxy_handle = match start_udp_proxy(proxy_cfg).await {
        Ok(h) => h,
        Err(e) => {
            let mut c = child;
            let _ = c.kill();
            let _ = c.wait();
            return Err(format!("Server launched, but UDP proxy failed: {e}"));
        }
    };

    let my_gen = SERVER_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    {
        let mut state = get_server_state().lock().map_err(|e| e.to_string())?;
        state.child = Some(child);
        state.elevated_pid = pid_opt;
        state.proxy = Some(proxy_handle);
        state.config = config.clone();
        state.crashed = false;
        state.user_stopped = false;
        state.last_exit_code = None;
        state.exe_name = exe_name;
    }

    IS_SERVER_RUNNING.store(true, Ordering::Relaxed);

    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(1500)).await;
            if SERVER_GEN.load(Ordering::SeqCst) != my_gen {
                break;
            }
            let mut state = match get_server_state().lock() {
                Ok(s) => s,
                Err(_) => break,
            };
            if state.user_stopped || (state.child.is_none() && state.elevated_pid.is_none()) {
                break;
            }

            let mut process_dead = false;
            let mut exit_code = None;
            if let Some(child) = state.child.as_mut() {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        process_dead = true;
                        exit_code = status.code();
                    }
                    Ok(None) => {}
                    Err(_) => process_dead = true,
                }
            } else if let Some(pid) = state.elevated_pid {
                if !is_pid_alive(pid) {
                    process_dead = true;
                }
            }

            if process_dead {
                if !state.user_stopped {
                    state.crashed = true;
                    state.last_exit_code = exit_code;
                }
                state.child = None;
                state.elevated_pid = None;
                let proxy = state.proxy.take();
                let exe_name_cleanup = state.exe_name.clone();
                IS_SERVER_RUNNING.store(false, Ordering::Relaxed);
                drop(state);
                drop(proxy);
                remove_lan_firewall_rules(&exe_name_cleanup);
                if !is_deadlock_running() {
                    crate::storage::clean_all_mods_and_restore_vanilla(false);
                }
                break;
            }
        }
    });

    Ok(LanServerStatus {
        is_running: true,
        pid: pid_opt,
        host_ip: config.host_ip,
        public_port: config.public_port,
        map_name: config.map_name,
        crashed: false,
        exit_code: None,
    })
}

pub fn kill_server_processes(specific_pid: Option<u32>) {
    #[cfg(windows)]
    {
        let taskkill = sys_tool("taskkill.exe");
        if let Some(pid) = specific_pid {
            let _ = Command::new(&taskkill)
                .args(["/F", "/PID", &pid.to_string(), "/T"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }
        let _ = Command::new(&taskkill)
            .args(["/F", "/IM", "deadworks.exe", "/T"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    let _ = specific_pid;
}

pub fn close_deadlock_game() {
    #[cfg(windows)]
    {
        let _ = Command::new(sys_tool("taskkill.exe"))
            .args(["/F", "/IM", "deadlock.exe", "/T"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
}

pub fn stop_dedicated_server() -> Result<(), String> {
    SERVER_GEN.fetch_add(1, Ordering::SeqCst);
    let (proxy, elevated_pid, child, exe_name) = {
        let mut state = get_server_state().lock().map_err(|e| e.to_string())?;
        state.user_stopped = true;
        state.crashed = false;
        (
            state.proxy.take(),
            state.elevated_pid.take(),
            state.child.take(),
            state.exe_name.clone(),
        )
    };
    drop(proxy);
    if let Some(mut c) = child {
        let _ = c.kill();
        let _ = c.wait();
    }
    kill_server_processes(elevated_pid);
    if !exe_name.is_empty() {
        remove_lan_firewall_rules(&exe_name);
    }
    if let Some(found) = dlp_core::discovery::find_game() {
        if !is_deadlock_running() {
            crate::storage::clean_all_mods_and_restore_vanilla(false);
        } else {
            let _ = restore_gameinfo_vanilla(Path::new(&found.deadlock));
        }
    }
    IS_SERVER_RUNNING.store(false, Ordering::Relaxed);
    Ok(())
}

pub fn get_server_status() -> LanServerStatus {
    let status = (|| {
        let Ok(mut state) = get_server_state().lock() else {
            return LanServerStatus {
                is_running: false,
                pid: None,
                host_ip: String::new(),
                public_port: 27005,
                map_name: String::new(),
                crashed: false,
                exit_code: None,
            };
        };
        if let Some(child) = state.child.as_mut() {
            match child.try_wait() {
                Ok(None) => {
                    return LanServerStatus {
                        is_running: true,
                        pid: Some(child.id()),
                        host_ip: state.config.host_ip.clone(),
                        public_port: state.config.public_port,
                        map_name: state.config.map_name.clone(),
                        crashed: false,
                        exit_code: None,
                    };
                }
                Ok(Some(status)) => {
                    if !state.user_stopped {
                        state.crashed = true;
                        state.last_exit_code = status.code();
                    }
                    state.child = None;
                    state.elevated_pid = None;
                    state.proxy.take();
                }
                Err(_) => {
                    if !state.user_stopped {
                        state.crashed = true;
                    }
                    state.child = None;
                    state.elevated_pid = None;
                    state.proxy.take();
                }
            }
        } else if state.proxy.is_some() {
            if state.elevated_pid.is_some_and(is_pid_alive) {
                return LanServerStatus {
                    is_running: true,
                    pid: state.elevated_pid,
                    host_ip: state.config.host_ip.clone(),
                    public_port: state.config.public_port,
                    map_name: state.config.map_name.clone(),
                    crashed: false,
                    exit_code: None,
                };
            }
            if !state.user_stopped {
                state.crashed = true;
            }
            state.elevated_pid = None;
            state.proxy.take();
        }
        LanServerStatus {
            is_running: false,
            pid: None,
            host_ip: String::new(),
            public_port: state.config.public_port,
            map_name: state.config.map_name.clone(),
            crashed: state.crashed,
            exit_code: state.last_exit_code,
        }
    })();
    IS_SERVER_RUNNING.store(status.is_running, Ordering::Relaxed);
    status
}

pub fn launch_deadlock_client(ip: &str, port: u16) -> Result<(), String> {
    let clean_ip = ip.trim();
    if clean_ip.is_empty()
        || clean_ip.len() > 128
        || !clean_ip
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
    {
        return Err(format!("Invalid IP or hostname format: '{clean_ip}'"));
    }

    let found = dlp_core::discovery::find_game()
        .ok_or_else(|| "Deadlock installation folder not found".to_string())?;
    let exe_path = Path::new(&found.deadlock)
        .join("game")
        .join("bin")
        .join("win64")
        .join("deadlock.exe");
    if !exe_path.is_file() {
        return Err(format!("deadlock.exe not found at {}", exe_path.display()));
    }

    let connect_arg = format!("+connect {clean_ip}:{port}");
    let args = [
        "-dev", "-insecure", "-novid", "+closecaption", "1", "-allow_no_lobby_connect",
        "+rate", "786432", "+cl_updaterate", "64", "+cl_interp_ratio", "1",
        "+cl_interp", "0.015625", &connect_arg,
    ];

    Command::new(&exe_path)
        .args(args)
        .current_dir(exe_path.parent().unwrap_or_else(|| Path::new(&found.deadlock)))
        .spawn()
        .map_err(|e| format!("Failed to launch Deadlock client: {e}"))?;
    Ok(())
}

pub fn is_deadlock_running() -> bool {
    !dlp_core::guard::game_running().is_empty()
}

pub fn activate_deadlock_window() {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE,
        };
        unsafe {
            let title: Vec<u16> = "Deadlock\0".encode_utf16().collect();
            let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
            if !hwnd.is_null() {
                ShowWindow(hwnd, SW_RESTORE);
                SetForegroundWindow(hwnd);
            }
        }
    }
}

pub fn is_mod_environment_ready(deadlock_dir: &Path, mode: &str) -> bool {
    let clean_mode = mode.trim().to_lowercase();
    if clean_mode == "none" || clean_mode.is_empty() {
        return true;
    }
    let citadel_dir = deadlock_dir.join("game").join("citadel");
    let Ok(content) = std::fs::read_to_string(citadel_dir.join("gameinfo.gi")) else {
        return false;
    };
    let has_active_dw = content.lines().any(|l| {
        let t = l.trim();
        !t.starts_with("//") && t.contains("citadel/deadworks_mods")
    });
    if !has_active_dw || !citadel_dir.join("deadworks_mods").join("pak01_dir.vpk").is_file() {
        return false;
    }
    if clean_mode == "ability_brawl" {
        return citadel_dir.join("addons").join("pak45_dir.vpk").is_file();
    }
    if clean_mode == "cursed_arena" || clean_mode == "cursedarena" {
        return citadel_dir.join("addons").join("pak84_dir.vpk").is_file();
    }
    true
}

pub fn launch_deadlock_target(target: &str) -> Result<(), String> {
    let mut raw = target.trim();
    if raw.to_ascii_lowercase().starts_with("connect ") {
        raw = raw[8..].trim();
    }
    let clean = raw.trim_matches(|c| matches!(c, '"' | '\'' | ';' | ' '));
    if clean.is_empty()
        || !clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == ':' || c == '-')
    {
        return Err("Invalid connect target format".into());
    }
    let parts: Vec<&str> = clean.split(':').collect();
    if parts.len() > 2 {
        return Err("Invalid connect target format".into());
    }
    let mut ip = parts.first().copied().unwrap_or("127.0.0.1");
    if ip.eq_ignore_ascii_case("localhost") {
        ip = "127.0.0.1";
    }
    let port: u16 = if parts.len() == 2 {
        parts[1].parse().map_err(|_| "Invalid port number in target".to_string())?
    } else {
        27005
    };

    if is_deadlock_running() {
        #[cfg(windows)]
        {
            let _ = open::that(format!("steam://connect/{ip}:{port}"));
            activate_deadlock_window();
        }
        return Ok(());
    }
    launch_deadlock_client(ip, port)
}

pub const SEARCHPATH_BLOCK_START: &str = "// Deadworks Launcher - Start";
pub const SEARCHPATH_BLOCK_END: &str = "// Deadworks Launcher - End";
pub const DLP_OFF_TAG: &str = "// #DLP_OFF# ";

fn strip_deadworks_block(content: &str) -> String {
    let Some(start_idx) = content.find(SEARCHPATH_BLOCK_START) else {
        return content.to_string();
    };
    let after_start = start_idx + SEARCHPATH_BLOCK_START.len();
    let Some(rel_end) = content[after_start..].find(SEARCHPATH_BLOCK_END) else {
        return content.to_string();
    };
    let end_exclusive = after_start + rel_end + SEARCHPATH_BLOCK_END.len();
    format!("{}{}", &content[..start_idx], &content[end_exclusive..])
}

/// Unifies on the single permanent vanilla snapshot `gameinfo.gi.dlp.bak` and skips `//` comments.
pub fn backup_and_patch_gameinfo(deadlock_dir: &Path) -> Result<(), String> {
    let citadel_dir = deadlock_dir.join("game").join("citadel");
    let gameinfo_path = citadel_dir.join("gameinfo.gi");
    let backup_path = citadel_dir.join("gameinfo.gi.dlp.bak");

    let content = std::fs::read_to_string(&gameinfo_path)
        .map_err(|e| format!("Failed to read gameinfo.gi: {e}"))?;

    if !backup_path.is_file() {
        let clean_snapshot = strip_deadworks_block(&content);
        let _ = std::fs::write(&backup_path, clean_snapshot);
    }

    if content.contains(SEARCHPATH_BLOCK_START) {
        if content.contains(DLP_OFF_TAG) {
            let uncommented = content.replace(DLP_OFF_TAG, "");
            std::fs::write(&gameinfo_path, uncommented)
                .map_err(|e| format!("Failed to uncomment SearchPaths in gameinfo.gi: {e}"))?;
        }
        return Ok(());
    }

    let patch_block = "\r\n\t\t\t// Deadworks Launcher - Start\r\n\t\t\tGame_LowViolence\tcitadel/custom\r\n\t\t\tGame\t\t\t\tcitadel/custom\r\n\t\t\tMod\t\t\t\t\tcitadel/custom\r\n\t\t\tAddon\t\t\t\tcitadel/custom\r\n\t\t\tGame_LowViolence\tcitadel/deadworks_mods\r\n\t\t\tGame\t\t\t\tcitadel/deadworks_mods\r\n\t\t\tMod\t\t\t\t\tcitadel/deadworks_mods\r\n\t\t\tAddon\t\t\t\tcitadel/deadworks_mods\r\n\t\t\tGame_LowViolence\tcitadel/addons\r\n\t\t\tGame\t\t\t\tcitadel/addons\r\n\t\t\tMod\t\t\t\t\tcitadel/addons\r\n\t\t\tAddon\t\t\t\tcitadel/addons\r\n\t\t\t// Deadworks Launcher - End";

    // Line-by-line scan skipping comments so `// SearchPaths` is never matched.
    let mut byte_offset = 0usize;
    let mut awaiting_brace = false;
    for line in content.split_inclusive('\n') {
        let t = line.trim();
        if !t.starts_with("//") {
            let lower = t.to_ascii_lowercase();
            if !awaiting_brace
                && (lower == "searchpaths"
                    || lower == "\"searchpaths\""
                    || lower.starts_with("searchpaths {")
                    || lower.starts_with("searchpaths{")
                    || lower.starts_with("\"searchpaths\" {")
                    || lower.starts_with("\"searchpaths\"{"))
            {
                if let Some(rel) = line.find('{') {
                    let insert_at = byte_offset + rel + 1;
                    let mut patched = content.clone();
                    patched.insert_str(insert_at, patch_block);
                    std::fs::write(&gameinfo_path, patched)
                        .map_err(|e| format!("Failed to write patched gameinfo.gi: {e}"))?;
                    return Ok(());
                }
                awaiting_brace = true;
            } else if awaiting_brace {
                if let Some(rel) = line.find('{') {
                    let insert_at = byte_offset + rel + 1;
                    let mut patched = content.clone();
                    patched.insert_str(insert_at, patch_block);
                    std::fs::write(&gameinfo_path, patched)
                        .map_err(|e| format!("Failed to write patched gameinfo.gi: {e}"))?;
                    return Ok(());
                }
            }
        }
        byte_offset += line.len();
    }

    Err("Could not find SearchPaths block in gameinfo.gi to patch".into())
}

pub fn restore_gameinfo_vanilla(deadlock_dir: &Path) -> Result<(), String> {
    let citadel_dir = deadlock_dir.join("game").join("citadel");
    let gameinfo_path = citadel_dir.join("gameinfo.gi");
    let backup_path = citadel_dir.join("gameinfo.gi.dlp.bak");

    if backup_path.is_file() {
        if std::fs::copy(&backup_path, &gameinfo_path).is_ok() {
            let _ = std::fs::remove_file(&backup_path);
            return Ok(());
        }
    }

    if let Ok(content) = std::fs::read_to_string(&gameinfo_path) {
        if content.contains(SEARCHPATH_BLOCK_START) {
            let stripped = strip_deadworks_block(&content);
            std::fs::write(&gameinfo_path, stripped)
                .map_err(|e| format!("Failed to restore vanilla gameinfo.gi: {e}"))?;
        }
    }
    Ok(())
}

pub async fn prepare_modded_client(mode: &str) -> Result<(), String> {
    let requested = mode.trim().to_lowercase();
    if requested.is_empty() || requested == "none" {
        return Ok(());
    }

    let found = dlp_core::discovery::find_game()
        .ok_or_else(|| "Deadlock installation folder not found".to_string())?;
    let deadlock_root = PathBuf::from(&found.deadlock);
    if is_mod_environment_ready(&deadlock_root, &requested) {
        return Ok(());
    }

    if is_deadlock_running() {
        let msg = format!(
            "To join the '{requested}' game mode, Deadlock must be restarted with custom mod files.\n\nClose Deadlock now?"
        );
        if !crate::storage::prompt_user_to_close_deadlock_custom(
            &msg,
            "DLPHub - Restart Deadlock for Mod Mode?",
        ) {
            return Err("Operation cancelled: Deadlock was kept running.".into());
        }
        close_deadlock_game();
        tokio::time::sleep(Duration::from_millis(300)).await;
    }

    crate::storage::ensure_client_bootstrap_available(None).await?;
    if requested == "ability_brawl" {
        crate::storage::ensure_client_addon_available("ability_brawl", None).await?;
    } else if requested == "cursed_arena" || requested == "cursedarena" {
        crate::storage::ensure_client_addon_available("cursed_arena", None).await?;
    }

    tauri::async_runtime::spawn_blocking(move || {
        crate::storage::deploy_client_modded_assets(&deadlock_root, &requested)?;
        backup_and_patch_gameinfo(&deadlock_root)?;
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn setup_host_server_environment(mode: &str) -> Result<(), String> {
    let found = dlp_core::discovery::find_game()
        .ok_or_else(|| "Deadlock installation folder not found".to_string())?;
    let deadlock_root = PathBuf::from(&found.deadlock);
    let clean_mode = mode.trim().to_lowercase();
    let server_mode = match clean_mode.as_str() {
        "cursed_arena" | "cursedarena" => "cursed_arena",
        "ability_brawl" => "ability_brawl",
        "automatch" => "automatch",
        _ => "vanilla",
    }
    .to_string();

    crate::storage::ensure_server_loader_available(None).await?;
    crate::storage::ensure_client_bootstrap_available(None).await?;
    if server_mode == "ability_brawl" || server_mode == "cursed_arena" {
        crate::storage::ensure_client_addon_available(&server_mode, None).await?;
    }

    tauri::async_runtime::spawn_blocking(move || {
        crate::storage::deploy_deadworks_to_game(&deadlock_root, &server_mode)?;
        crate::storage::deploy_client_modded_assets(&deadlock_root, &server_mode)?;
        backup_and_patch_gameinfo(&deadlock_root)?;
        let win64 = deadlock_root.join("game").join("bin").join("win64");
        for name in ["deadworks.exe", "deadlock.exe"] {
            let p = win64.join(name);
            if p.is_file() {
                ensure_lan_firewall_rules(&p, 27005, 27006);
            }
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn get_all_lan_matches_dirs() -> Vec<PathBuf> {
    let mut raw_dirs = vec![crate::storage::get_lan_matches_dir()];
    if let Some(found) = dlp_core::discovery::find_game() {
        let root = Path::new(&found.deadlock);
        raw_dirs.push(root.join("game").join("bin").join("win64").join("lan_matches"));
        raw_dirs.push(root.join("game").join("citadel").join("lan_matches"));
    }
    let mut dirs = Vec::new();
    for d in raw_dirs {
        let s = d.to_string_lossy().to_lowercase();
        if !s.contains("src-tauri") && !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    dirs
}

pub fn send_server_command(command: &str) -> Result<(), String> {
    use std::io::Write;
    use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream};

    let clean = command.trim();
    if clean.is_empty() {
        return Ok(());
    }
    if clean
        .chars()
        .any(|c| matches!(c, '|' | '&' | ';' | '>' | '<' | '$' | '\n' | '\r'))
    {
        return Err("Command contains disallowed shell characters".to_string());
    }
    if clean.len() > 4096 {
        return Err("Command too long".to_string());
    }

    // Build Source 2 VConsole2 CMND packet: "CMND" + version(u32 BE) + total_len(u16 BE) + handle(u16 BE) + cmd + '\0'
    let total_len = 12usize + clean.len() + 1;
    let mut pkt = Vec::with_capacity(total_len);
    pkt.extend_from_slice(b"CMND");
    pkt.extend_from_slice(&0x00D3_0000u32.to_be_bytes());
    pkt.extend_from_slice(&(total_len as u16).to_be_bytes());
    pkt.extend_from_slice(&0u16.to_be_bytes());
    pkt.extend_from_slice(clean.as_bytes());
    pkt.push(0);

    let addr = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 29000));
    let tcp_res = TcpStream::connect_timeout(&addr, Duration::from_millis(800)).and_then(|mut s| {
        let _ = s.set_write_timeout(Some(Duration::from_millis(1000)));
        s.write_all(&pkt)?;
        s.flush()
    });

    // Also mirror to lan_matches/server_cmd.txt for DeadWorks plugin compatibility.
    for dir in get_all_lan_matches_dirs() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join("server_cmd.txt"), clean);
    }

    match tcp_res {
        Ok(()) => Ok(()),
        Err(e) => Err(format!("VConsole2 (127.0.0.1:29000) unreachable: {e}")),
    }
}
