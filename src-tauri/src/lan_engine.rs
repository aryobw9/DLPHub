// DLPHub Pure In-Process TUN Adapter & High-Speed UDP Packet Forwarder
// Connects to the Iranian VPS UDP Packet Multiplexer on 92.42.207.96:48000.
// Enforces a strict L4 allowlist on inbound packets (ICMP + game UDP 27005..=27020 only).

use std::net::{Ipv4Addr, SocketAddr, UdpSocket};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const WINTUN_DLL_BYTES: &[u8] = include_bytes!("../bin/x86_64-pc-windows-msvc/wintun.dll");
pub const DEFAULT_VPS_IP: &str = "92.42.207.96";
pub const DEFAULT_VPS_UDP: &str = "92.42.207.96:48000";

const MAGIC_BYTES: &[u8; 4] = b"DLP1";
const TYPE_HANDSHAKE: u8 = 0x01;
const TYPE_PACKET: u8 = 0x03;
const TYPE_LEAVE: u8 = 0x04;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn sys_netsh() -> PathBuf {
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
    PathBuf::from(root).join("System32").join("netsh.exe")
}

/// Strictly allow only ICMP echo/reply and UDP game ports 27005..=27020 targeting our room subnet.
pub(crate) fn is_allowed_inbound_ipv4(ip_pkt: &[u8], subnet_octets: [u8; 3]) -> bool {
    if ip_pkt.len() < 20 || (ip_pkt[0] >> 4) != 4 {
        return false;
    }
    let ihl = ((ip_pkt[0] & 0x0f) as usize) * 4;
    if ihl < 20 || ip_pkt.len() < ihl {
        return false;
    }
    // Check destination is inside our virtual LAN /24 (or limited broadcast for discovery)
    let dst = [ip_pkt[16], ip_pkt[17], ip_pkt[18], ip_pkt[19]];
    let in_subnet = dst[0..3] == subnet_octets || dst == [255, 255, 255, 255];
    if !in_subnet {
        return false;
    }
    match ip_pkt[9] {
        // ICMP Echo Request (8) or Echo Reply (0) only
        1 => ip_pkt.len() >= ihl + 4 && matches!(ip_pkt[ihl], 0 | 8),
        // UDP game ports 27005..=27020 (or reply back to ephemeral client port from game port)
        17 => {
            if ip_pkt.len() < ihl + 8 {
                return false;
            }
            let src_port = u16::from_be_bytes([ip_pkt[ihl], ip_pkt[ihl + 1]]);
            let dst_port = u16::from_be_bytes([ip_pkt[ihl + 2], ip_pkt[ihl + 3]]);
            (27005..=27020).contains(&src_port) || (27005..=27020).contains(&dst_port)
        }
        _ => false,
    }
}

fn mask_to_prefix_len(mask: Ipv4Addr) -> u8 {
    let bits = u32::from(mask);
    bits.leading_ones() as u8
}

#[cfg(windows)]
fn remove_wintun_firewall_rules() {
    let netsh = sys_netsh();
    for name in ["DLPHub LAN ICMP", "DLPHub LAN Game"] {
        let _ = std::process::Command::new(&netsh)
            .args(["advfirewall", "firewall", "delete", "rule", &format!("name={name}")])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
}

pub struct LanEngineHandle {
    stop_flag: Arc<AtomicBool>,
    socket: Arc<UdpSocket>,
    server_addr: SocketAddr,
    session: Arc<wintun::Session>,
    _adapter: Arc<wintun::Adapter>,
    _wintun: Arc<wintun::Wintun>,
    threads: Vec<thread::JoinHandle<()>>,
    room_token: u32,
    virtual_ip: Ipv4Addr,
}

impl LanEngineHandle {
    pub fn stop(&mut self) {
        if self.stop_flag.swap(true, Ordering::SeqCst) {
            return;
        }
        let _ = self.session.shutdown();

        let mut leave = [0u8; 13];
        leave[0..4].copy_from_slice(MAGIC_BYTES);
        leave[4..8].copy_from_slice(&self.room_token.to_be_bytes());
        leave[8] = TYPE_LEAVE;
        leave[9..13].copy_from_slice(&self.virtual_ip.octets());
        let _ = self.socket.send_to(&leave, self.server_addr);

        for h in self.threads.drain(..) {
            let _ = h.join();
        }
        #[cfg(windows)]
        remove_wintun_firewall_rules();
    }
}

impl Drop for LanEngineHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

static CURRENT_HANDLE: std::sync::Mutex<Option<LanEngineHandle>> = std::sync::Mutex::new(None);

/// Extract `wintun.dll` into `%APPDATA%\DLPHub\wintun.dll` and verify exact byte identity
/// before returning the path so untrusted DLLs next to the executable are never loaded.
pub fn ensure_wintun_dll() -> Result<PathBuf, String> {
    let local_dir = dlp_core::settings::data_dir();
    std::fs::create_dir_all(&local_dir).map_err(|e| e.to_string())?;
    let dll_path = local_dir.join("wintun.dll");
    let matches = std::fs::read(&dll_path).ok().as_deref() == Some(WINTUN_DLL_BYTES);
    if !matches {
        std::fs::write(&dll_path, WINTUN_DLL_BYTES).map_err(|e| e.to_string())?;
        if std::fs::read(&dll_path).ok().as_deref() != Some(WINTUN_DLL_BYTES) {
            return Err("Failed to verify extracted wintun.dll".into());
        }
    }
    Ok(dll_path)
}

pub fn is_wintun_available() -> bool {
    ensure_wintun_dll().is_ok()
}

pub fn start_lan_engine(
    room_token: u32,
    virtual_ip: &str,
    subnet_mask: &str,
    udp_server: &str,
) -> Result<(), String> {
    stop_lan_engine();

    let server_addr: SocketAddr = udp_server
        .trim()
        .parse()
        .map_err(|e| format!("Invalid VPS UDP endpoint '{udp_server}': {e}"))?;

    let vip: Ipv4Addr = virtual_ip
        .trim()
        .parse()
        .map_err(|e| format!("Invalid virtual IP '{virtual_ip}': {e}"))?;
    let mask: Ipv4Addr = subnet_mask
        .trim()
        .parse()
        .map_err(|e| format!("Invalid subnet mask '{subnet_mask}': {e}"))?;
    let _prefix_len = mask_to_prefix_len(mask);
    let vip_octets = vip.octets();
    let subnet_octets = [vip_octets[0], vip_octets[1], vip_octets[2]];

    let dll_path = ensure_wintun_dll()?;
    let wintun = Arc::new(
        unsafe { wintun::load_from_path(&dll_path) }
            .map_err(|e| format!("Failed to load wintun.dll: {e}"))?,
    );

    let adapter = match wintun::Adapter::create(&wintun, "DLPHub LAN", "DLPHub Virtual Network", None) {
        Ok(a) => a,
        Err(create_err) => match wintun::Adapter::open(&wintun, "DLPHub LAN") {
            Ok(a) => a,
            Err(open_err) => {
                return Err(format!(
                    "Wintun adapter error (create: {create_err}, open: {open_err}). Administrator privileges are required to create virtual network interfaces."
                ));
            }
        },
    };

    let adapter_idx = adapter.get_adapter_index().unwrap_or(0);
    let adapter_name = adapter.get_name().unwrap_or_else(|_| "DLPHub LAN".to_string());
    let netsh = sys_netsh();

    let mut configured = false;
    for _attempt in 1..=10 {
        thread::sleep(Duration::from_millis(300));
        if adapter_idx > 0 {
            let mut cmd = std::process::Command::new(&netsh);
            cmd.args([
                "interface",
                "ipv4",
                "set",
                "address",
                &adapter_idx.to_string(),
                "source=static",
                &format!("address={vip}"),
                &format!("mask={mask}"),
            ]);
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            if cmd.output().is_ok_and(|o| o.status.success()) {
                configured = true;
                break;
            }
        }
        let mut cmd = std::process::Command::new(&netsh);
        cmd.args([
            "interface",
            "ipv4",
            "set",
            "address",
            &format!("name={adapter_name}"),
            "source=static",
            &format!("address={vip}"),
            &format!("mask={mask}"),
        ]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        if cmd.output().is_ok_and(|o| o.status.success()) {
            configured = true;
            break;
        }
    }

    if !configured {
        return Err(format!(
            "Failed to assign virtual IP {vip}/{mask} to adapter #{adapter_idx} ({adapter_name})."
        ));
    }

    #[cfg(windows)]
    {
        remove_wintun_firewall_rules();
        let _ = std::process::Command::new(&netsh)
            .args([
                "advfirewall", "firewall", "add", "rule",
                "name=DLPHub LAN ICMP",
                "protocol=icmpv4:8,any",
                "dir=in",
                "action=allow",
                "localip=10.10.0.0/16",
                "profile=any",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        let _ = std::process::Command::new(&netsh)
            .args([
                "advfirewall", "firewall", "add", "rule",
                "name=DLPHub LAN Game",
                "protocol=UDP",
                "localport=27005-27020",
                "dir=in",
                "action=allow",
                "localip=10.10.0.0/16",
                "profile=any",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }

    let session = Arc::new(
        adapter
            .start_session(wintun::MAX_RING_CAPACITY)
            .map_err(|e| format!("Failed to start Wintun session: {e}"))?,
    );

    let socket = Arc::new(
        UdpSocket::bind("0.0.0.0:0").map_err(|e| format!("Failed to bind UDP socket: {e}"))?,
    );
    socket.set_read_timeout(Some(Duration::from_millis(500))).ok();

    let stop_flag = Arc::new(AtomicBool::new(false));
    let token_bytes = room_token.to_be_bytes();

    // 1. Wintun -> VPS UDP (reuses single pre-allocated buffer)
    let tx_handle = {
        let session_recv = session.clone();
        let socket_send = socket.clone();
        let stop_clone = stop_flag.clone();
        thread::Builder::new()
            .name("dlp-lan-tx".to_string())
            .spawn(move || {
                let mut datagram = vec![0u8; 65535];
                datagram[0..4].copy_from_slice(MAGIC_BYTES);
                datagram[4..8].copy_from_slice(&token_bytes);
                datagram[8] = TYPE_PACKET;

                while !stop_clone.load(Ordering::Relaxed) {
                    match session_recv.receive_blocking() {
                        Ok(packet) => {
                            let bytes = packet.bytes();
                            let total = 9 + bytes.len();
                            if total <= datagram.len() {
                                datagram[9..total].copy_from_slice(bytes);
                                let _ = socket_send.send_to(&datagram[..total], server_addr);
                            }
                        }
                        Err(_) => {
                            if stop_clone.load(Ordering::Relaxed) {
                                break;
                            }
                            thread::sleep(Duration::from_millis(1));
                        }
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn TX thread: {e}"))?
    };

    // 2. VPS UDP -> Wintun (strict L4 allowlist)
    let rx_handle = {
        let session_send = session.clone();
        let socket_recv = socket.clone();
        let stop_clone = stop_flag.clone();
        thread::Builder::new()
            .name("dlp-lan-rx".to_string())
            .spawn(move || {
                let mut buf = [0u8; 65535];
                while !stop_clone.load(Ordering::Relaxed) {
                    if let Ok((n, from_addr)) = socket_recv.recv_from(&mut buf) {
                        if from_addr == server_addr
                            && n >= 29
                            && &buf[0..4] == MAGIC_BYTES
                            && &buf[4..8] == &token_bytes
                            && buf[8] == TYPE_PACKET
                        {
                            let ip_payload = &buf[9..n];
                            if is_allowed_inbound_ipv4(ip_payload, subnet_octets) {
                                if let Ok(mut pkt) =
                                    session_send.allocate_send_packet(ip_payload.len() as u16)
                                {
                                    pkt.bytes_mut().copy_from_slice(ip_payload);
                                    session_send.send_packet(pkt);
                                }
                            }
                        }
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn RX thread: {e}"))?
    };

    // 3. Handshake & Keepalive
    let ping_handle = {
        let socket_ping = socket.clone();
        let stop_clone = stop_flag.clone();
        thread::Builder::new()
            .name("dlp-lan-keepalive".to_string())
            .spawn(move || {
                let mut hs = [0u8; 13];
                hs[0..4].copy_from_slice(MAGIC_BYTES);
                hs[4..8].copy_from_slice(&token_bytes);
                hs[8] = TYPE_HANDSHAKE;
                hs[9..13].copy_from_slice(&vip_octets);

                for _ in 0..3 {
                    if stop_clone.load(Ordering::Relaxed) {
                        return;
                    }
                    let _ = socket_ping.send_to(&hs, server_addr);
                    thread::sleep(Duration::from_millis(100));
                }

                while !stop_clone.load(Ordering::Relaxed) {
                    let _ = socket_ping.send_to(&hs, server_addr);
                    for _ in 0..100 {
                        if stop_clone.load(Ordering::Relaxed) {
                            break;
                        }
                        thread::sleep(Duration::from_millis(100));
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn Keepalive thread: {e}"))?
    };

    let old = CURRENT_HANDLE.lock().unwrap_or_else(|e| e.into_inner()).replace(LanEngineHandle {
        stop_flag,
        socket,
        server_addr,
        session,
        _adapter: adapter,
        _wintun: wintun,
        threads: vec![tx_handle, rx_handle, ping_handle],
        room_token,
        virtual_ip: vip,
    });
    // Drop any previous handle strictly outside the mutex lock.
    drop(old);
    Ok(())
}

pub fn stop_lan_engine() {
    let old = CURRENT_HANDLE.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(mut handle) = old {
        handle.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_ipv4(proto: u8, dst: [u8; 4], l4: &[u8]) -> Vec<u8> {
        let mut p = vec![0u8; 20 + l4.len()];
        p[0] = 0x45; // v4, ihl=20
        p[9] = proto;
        p[16..20].copy_from_slice(&dst);
        p[20..].copy_from_slice(l4);
        p
    }

    #[test]
    fn inbound_filter_blocks_tcp_and_non_game_udp() {
        let subnet = [10, 10, 5];
        // Allow game UDP 27005
        assert!(is_allowed_inbound_ipv4(
            &fake_ipv4(17, [10, 10, 5, 2], &27005u16.to_be_bytes().into_iter().chain(50000u16.to_be_bytes()).chain([0, 8, 0, 0]).collect::<Vec<_>>()),
            subnet
        ));
        // Block TCP SMB 445
        assert!(!is_allowed_inbound_ipv4(&fake_ipv4(6, [10, 10, 5, 2], &[0u8; 20]), subnet));
        // Block UDP 5353
        assert!(!is_allowed_inbound_ipv4(
            &fake_ipv4(17, [10, 10, 5, 2], &5353u16.to_be_bytes().into_iter().chain(5353u16.to_be_bytes()).chain([0, 8, 0, 0]).collect::<Vec<_>>()),
            subnet
        ));
        // Allow ICMP echo
        assert!(is_allowed_inbound_ipv4(&fake_ipv4(1, [10, 10, 5, 2], &[8, 0, 0, 0]), subnet));
        // Block ICMP to foreign subnet
        assert!(!is_allowed_inbound_ipv4(&fake_ipv4(1, [192, 168, 1, 1], &[8, 0, 0, 0]), subnet));
    }
}
