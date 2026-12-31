// DLPHub Deadlock UDP Loopback Identity Proxy
// Binds 0.0.0.0:<public_port> and maps each client to an isolated loopback socket
// so dedicated servers started with `+sv_lan 1 -insecure` see all peers on 127.0.0.1.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::UdpSocket;
use tokio::sync::{watch, RwLock};
use tokio::task::JoinHandle;

const MAX_SESSIONS: usize = 64;
const MAX_SESSIONS_PER_IP: usize = 4;

pub struct ProxyConfig {
    pub bind_ip: String,
    pub public_port: u16,
    pub internal_port: u16,
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            bind_ip: "0.0.0.0".to_string(),
            public_port: 27005,
            internal_port: 27006,
        }
    }
}

pub struct ProxyHandle {
    stop_tx: watch::Sender<bool>,
    task: Option<JoinHandle<()>>,
}

impl ProxyHandle {
    pub fn stop(&mut self) {
        let _ = self.stop_tx.send(true);
        if let Some(t) = self.task.take() {
            t.abort();
        }
    }
}

impl Drop for ProxyHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

struct ClientSession {
    relay_socket: Arc<UdpSocket>,
    last_active: Arc<AtomicU64>,
}

pub async fn start_udp_proxy(config: ProxyConfig) -> Result<ProxyHandle, String> {
    let bind_addr: SocketAddr = format!("{}:{}", config.bind_ip, config.public_port)
        .parse()
        .map_err(|e| format!("Invalid bind address: {e}"))?;

    let public_socket = Arc::new(
        UdpSocket::bind(bind_addr)
            .await
            .map_err(|e| format!("Failed to bind public proxy on {bind_addr}: {e}"))?,
    );

    let internal_addr = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, config.internal_port));
    let (stop_tx, mut stop_rx) = watch::channel(false);
    let sessions: Arc<RwLock<HashMap<SocketAddr, ClientSession>>> =
        Arc::new(RwLock::new(HashMap::new()));

    let public_sock_for_loop = Arc::clone(&public_socket);
    let sessions_for_loop = Arc::clone(&sessions);

    let task = tokio::spawn(async move {
        let mut buf = vec![0u8; 65535];
        let epoch = Instant::now();

        loop {
            let recv_res = tokio::select! {
                _ = stop_rx.changed() => break,
                r = public_sock_for_loop.recv_from(&mut buf) => r,
            };

            let Ok((len, client_addr)) = recv_res else {
                continue;
            };
            let now_secs = epoch.elapsed().as_secs();

            let session_opt = {
                let read_guard = sessions_for_loop.read().await;
                read_guard
                    .get(&client_addr)
                    .map(|s| (Arc::clone(&s.relay_socket), Arc::clone(&s.last_active)))
            };

            let relay_sock = match session_opt {
                Some((sock, last_act)) => {
                    last_act.store(now_secs, Ordering::Relaxed);
                    sock
                }
                None => {
                    let src_ip: IpAddr = client_addr.ip();
                    let (total, per_ip) = {
                        let guard = sessions_for_loop.read().await;
                        let count = guard.keys().filter(|a| a.ip() == src_ip).count();
                        (guard.len(), count)
                    };
                    if total >= MAX_SESSIONS || per_ip >= MAX_SESSIONS_PER_IP {
                        continue;
                    }
                    let Ok(new_sock) =
                        UdpSocket::bind(SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0)))
                            .await
                    else {
                        continue;
                    };
                    let new_sock_arc = Arc::new(new_sock);
                    let last_act = Arc::new(AtomicU64::new(now_secs));
                    let established = Arc::new(AtomicBool::new(false));

                    sessions_for_loop.write().await.insert(
                        client_addr,
                        ClientSession {
                            relay_socket: Arc::clone(&new_sock_arc),
                            last_active: Arc::clone(&last_act),
                        },
                    );

                    let sock_for_resp = Arc::clone(&new_sock_arc);
                    let pub_for_resp = Arc::clone(&public_sock_for_loop);
                    let mut resp_stop = stop_rx.clone();
                    let last_act_for_resp = Arc::clone(&last_act);
                    let est_for_resp = Arc::clone(&established);
                    let sessions_for_cleanup = Arc::clone(&sessions_for_loop);

                    tokio::spawn(async move {
                        let mut resp_buf = vec![0u8; 65535];
                        loop {
                            let ttl = if est_for_resp.load(Ordering::Relaxed) { 120 } else { 10 };
                            let resp_res = tokio::select! {
                                _ = resp_stop.changed() => break,
                                r = tokio::time::timeout(Duration::from_secs(ttl), sock_for_resp.recv_from(&mut resp_buf)) => r,
                            };

                            match resp_res {
                                Ok(Ok((rn, from))) if from == internal_addr => {
                                    est_for_resp.store(true, Ordering::Relaxed);
                                    last_act_for_resp.store(epoch.elapsed().as_secs(), Ordering::Relaxed);
                                    let _ = pub_for_resp.send_to(&resp_buf[..rn], client_addr).await;
                                }
                                Ok(Ok(_)) => {}
                                Ok(Err(_)) | Err(_) => {
                                    let idle = epoch
                                        .elapsed()
                                        .as_secs()
                                        .saturating_sub(last_act_for_resp.load(Ordering::Relaxed));
                                    if idle >= ttl {
                                        break;
                                    }
                                }
                            }
                        }
                        sessions_for_cleanup.write().await.remove(&client_addr);
                    });

                    new_sock_arc
                }
            };

            let _ = relay_sock.send_to(&buf[..len], internal_addr).await;
        }

        sessions_for_loop.write().await.clear();
    });

    Ok(ProxyHandle {
        stop_tx,
        task: Some(task),
    })
}
