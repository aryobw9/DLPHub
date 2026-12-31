// DLPHub High-Speed In-House UDP Port Relay Module
// Zero-driver connection via Iranian VPS relay.

use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::UdpSocket;
use tokio::sync::{watch, RwLock};
use tokio::task::JoinHandle;

const MAGIC_RELAY_HOST: &[u8] = b"DLPH";
const MAGIC_RELAY_CLIENT: &[u8] = b"DLPC";
const MAGIC_RELAY_ACK: &[u8] = b"DLPA";
const MAGIC_RELAY_PONG: &[u8] = b"DLPO";
const MAGIC_RELAY_KICK: &[u8] = b"DLPKICK";

fn is_a2s_query(pkt: &[u8]) -> bool {
    pkt.len() >= 5 && &pkt[0..4] == b"\xff\xff\xff\xff" && pkt[4] == 0x54
}

fn is_a2s_response(pkt: &[u8]) -> bool {
    pkt.len() >= 5 && &pkt[0..4] == b"\xff\xff\xff\xff" && matches!(pkt[4], 0x41 | 0x49)
}

static RELAY_RUNNING: AtomicBool = AtomicBool::new(false);
static RELAY_STATE: std::sync::Mutex<Option<(watch::Sender<bool>, Vec<JoinHandle<()>>)>> =
    std::sync::Mutex::new(None);

pub fn stop_relay() {
    let taken = RELAY_STATE.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some((tx, handles)) = taken {
        let _ = tx.send(true);
        for h in handles {
            h.abort();
        }
    }
    RELAY_RUNNING.store(false, Ordering::SeqCst);
}

async fn reset_relay_async() -> watch::Receiver<bool> {
    let taken = RELAY_STATE.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some((tx, handles)) = taken {
        let _ = tx.send(true);
        for h in handles {
            let _ = tokio::time::timeout(Duration::from_millis(500), h).await;
        }
    }
    RELAY_RUNNING.store(false, Ordering::SeqCst);
    let (tx, rx) = watch::channel(false);
    *RELAY_STATE.lock().unwrap_or_else(|e| e.into_inner()) = Some((tx, Vec::new()));
    rx
}

fn register_handles(handles: Vec<JoinHandle<()>>) {
    if let Some((_, ref mut list)) = *RELAY_STATE.lock().unwrap_or_else(|e| e.into_inner()) {
        list.extend(handles);
    }
}

/// Host Relay: receives multiplexed client packets from VPS relay and forwards to local server.
pub async fn start_host_relay(
    host_token: u32,
    vps_addr_str: String,
    internal_server_port: u16,
) -> Result<(), String> {
    let stop_rx = reset_relay_async().await;

    let vps_addr: SocketAddr = vps_addr_str
        .parse()
        .map_err(|e| format!("Invalid VPS relay address '{vps_addr_str}': {e}"))?;

    let relay_sock = Arc::new(
        UdpSocket::bind("0.0.0.0:0")
            .await
            .map_err(|e| format!("Failed to bind local relay UDP socket: {e}"))?,
    );

    let configured_port = if internal_server_port == 0 { 27005 } else { internal_server_port };
    let target_dedicated = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, configured_port));
    let target_listen = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 27015));

    RELAY_RUNNING.store(true, Ordering::SeqCst);

    // 1. Host Keepalive task
    let mut ka_stop = stop_rx.clone();
    let ka_sock = relay_sock.clone();
    let ka_handle = tokio::spawn(async move {
        let mut msg = [0u8; 8];
        msg[0..4].copy_from_slice(MAGIC_RELAY_HOST);
        msg[4..8].copy_from_slice(&host_token.to_be_bytes());

        loop {
            if *ka_stop.borrow() {
                break;
            }
            let _ = ka_sock.send_to(&msg, vps_addr).await;
            tokio::select! {
                _ = ka_stop.changed() => break,
                _ = tokio::time::sleep(Duration::from_secs(3)) => {}
            }
        }
    });

    // 2. Incoming Demultiplexer task
    let mut demux_stop = stop_rx.clone();
    let demux_relay_sock = relay_sock.clone();
    let client_sockets: Arc<RwLock<HashMap<u16, Arc<UdpSocket>>>> =
        Arc::new(RwLock::new(HashMap::new()));

    let demux_handle = tokio::spawn(async move {
        let mut buf = vec![0u8; 65535];

        loop {
            let recv_res = tokio::select! {
                _ = demux_stop.changed() => break,
                r = demux_relay_sock.recv_from(&mut buf) => r,
            };

            let Ok((len, src)) = recv_res else { break };
            if src != vps_addr || len == 0 {
                continue;
            }
            // Drop VPS relay control packets before parsing the 2-byte client_id.
            if (len == 4 && (&buf[..4] == MAGIC_RELAY_ACK || &buf[..4] == MAGIC_RELAY_PONG))
                || (len >= MAGIC_RELAY_KICK.len() && &buf[..MAGIC_RELAY_KICK.len()] == MAGIC_RELAY_KICK)
            {
                continue;
            }
            if len <= 2 {
                continue;
            }

            let client_id = u16::from_be_bytes([buf[0], buf[1]]);
            let payload = &buf[2..len];

            let sock_opt = {
                let map = client_sockets.read().await;
                map.get(&client_id).cloned()
            };

            let virtual_sock = match sock_opt {
                Some(s) => s,
                None => {
                    if client_sockets.read().await.len() >= 64 {
                        continue;
                    }
                    let Ok(vs) = UdpSocket::bind("127.0.0.1:0").await else {
                        continue;
                    };
                    let vs_arc = Arc::new(vs);
                    client_sockets.write().await.insert(client_id, vs_arc.clone());

                    let vs_reader = vs_arc.clone();
                    let vs_relay = demux_relay_sock.clone();
                    let mut vs_stop = demux_stop.clone();
                    let vs_sockets = client_sockets.clone();
                    tokio::spawn(async move {
                        let mut r_buf = vec![0u8; 65537];
                        let id_bytes = client_id.to_be_bytes();
                        r_buf[0] = id_bytes[0];
                        r_buf[1] = id_bytes[1];
                        loop {
                            let r_res = tokio::select! {
                                _ = vs_stop.changed() => break,
                                r = tokio::time::timeout(Duration::from_secs(120), vs_reader.recv_from(&mut r_buf[2..])) => r,
                            };
                            match r_res {
                                Ok(Ok((r_len, from))) if from.ip().is_loopback() => {
                                    let _ = vs_relay.send_to(&r_buf[..r_len + 2], vps_addr).await;
                                }
                                Ok(Ok(_)) => {}
                                Ok(Err(_)) | Err(_) => break,
                            }
                        }
                        vs_sockets.write().await.remove(&client_id);
                    });
                    vs_arc
                }
            };

            let target = if crate::lan_supervisor::is_server_running() {
                target_dedicated
            } else {
                target_listen
            };
            let _ = virtual_sock.send_to(payload, target).await;
        }
    });

    register_handles(vec![ka_handle, demux_handle]);
    Ok(())
}

/// Client Relay: listens locally on 127.0.0.1:<local_port> and forwards UDP to VPS relay.
pub async fn start_client_relay(
    room_token: u32,
    nickname: String,
    vps_addr_str: String,
    local_port: u16,
) -> Result<(), String> {
    let stop_rx = reset_relay_async().await;

    let vps_addr: SocketAddr = vps_addr_str
        .parse()
        .map_err(|e| format!("Invalid VPS relay address '{vps_addr_str}': {e}"))?;

    let local_sock = Arc::new(
        UdpSocket::bind(SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, local_port)))
            .await
            .map_err(|e| format!("Failed to bind client local proxy on port {local_port}: {e}"))?,
    );

    let relay_sock = Arc::new(
        UdpSocket::bind("0.0.0.0:0")
            .await
            .map_err(|e| format!("Failed to bind client relay egress socket: {e}"))?,
    );

    RELAY_RUNNING.store(true, Ordering::SeqCst);

    // 1. Keepalive task
    let mut ka_stop = stop_rx.clone();
    let ka_sock = relay_sock.clone();
    let nick_bytes = nickname.into_bytes();
    let ka_handle = tokio::spawn(async move {
        let mut msg = Vec::with_capacity(8 + nick_bytes.len());
        msg.extend_from_slice(MAGIC_RELAY_CLIENT);
        msg.extend_from_slice(&room_token.to_be_bytes());
        msg.extend_from_slice(&nick_bytes);

        loop {
            if *ka_stop.borrow() {
                break;
            }
            let _ = ka_sock.send_to(&msg, vps_addr).await;
            tokio::select! {
                _ = ka_stop.changed() => break,
                _ = tokio::time::sleep(Duration::from_secs(3)) => {}
            }
        }
    });

    let client_target_addr: Arc<RwLock<Option<SocketAddr>>> = Arc::new(RwLock::new(None));
    let a2s_target_addr: Arc<RwLock<Option<SocketAddr>>> = Arc::new(RwLock::new(None));

    // 2. Deadlock -> Relay (Ingress)
    let mut ing_stop = stop_rx.clone();
    let ing_local = local_sock.clone();
    let ing_relay = relay_sock.clone();
    let ing_target = client_target_addr.clone();
    let ing_a2s = a2s_target_addr.clone();
    let ing_handle = tokio::spawn(async move {
        let mut buf = vec![0u8; 65535];
        loop {
            let recv_res = tokio::select! {
                _ = ing_stop.changed() => break,
                r = ing_local.recv_from(&mut buf) => r,
            };
            let Ok((len, src)) = recv_res else { break };
            // Keep A2S_INFO ping probes isolated so periodic UI polling never steals Deadlock's UDP stream.
            if is_a2s_query(&buf[..len]) {
                *ing_a2s.write().await = Some(src);
            } else {
                *ing_target.write().await = Some(src);
            }
            let _ = ing_relay.send_to(&buf[..len], vps_addr).await;
        }
    });

    // 3. Relay -> Deadlock (Egress)
    let mut eg_stop = stop_rx.clone();
    let eg_local = local_sock.clone();
    let eg_relay = relay_sock.clone();
    let eg_target = client_target_addr.clone();
    let eg_a2s = a2s_target_addr.clone();
    let eg_handle = tokio::spawn(async move {
        let mut buf = vec![0u8; 65535];
        loop {
            let recv_res = tokio::select! {
                _ = eg_stop.changed() => break,
                r = eg_relay.recv_from(&mut buf) => r,
            };
            let Ok((len, src)) = recv_res else { break };
            if src != vps_addr || len == 0 {
                continue;
            }
            if len == 4 && (&buf[..4] == MAGIC_RELAY_PONG || &buf[..4] == MAGIC_RELAY_ACK) {
                continue;
            }
            if len >= MAGIC_RELAY_KICK.len() && &buf[..MAGIC_RELAY_KICK.len()] == MAGIC_RELAY_KICK {
                dlp_core::logger::log(
                    &dlp_core::settings::data_dir(),
                    "WARN",
                    "[lan-relay] Kicked or rejected by VPS relay",
                );
                stop_relay();
                break;
            }
            let dest = if is_a2s_response(&buf[..len]) {
                (*eg_a2s.read().await).or(*eg_target.read().await)
            } else {
                *eg_target.read().await
            };
            if let Some(target) = dest {
                let _ = eg_local.send_to(&buf[..len], target).await;
            }
        }
    });

    register_handles(vec![ka_handle, ing_handle, eg_handle]);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn control_packet_filters_distinguish_game_data() {
        assert_eq!(MAGIC_RELAY_ACK, b"DLPA");
        assert_eq!(MAGIC_RELAY_PONG, b"DLPO");
        assert_eq!(MAGIC_RELAY_KICK, b"DLPKICK");
        assert!(is_a2s_query(b"\xff\xff\xff\xffTSource Engine Query\0"));
        assert!(!is_a2s_query(b"\x01\x02\x03\x04\x54game"));
        assert!(is_a2s_response(b"\xff\xff\xff\xffA1234"));
        assert!(is_a2s_response(b"\xff\xff\xff\xffI\x11srv\0"));
        assert!(!is_a2s_response(b"\xff\xff\xff\xffTSource"));
    }
}
