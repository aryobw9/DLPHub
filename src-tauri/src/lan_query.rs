// DLPHub Source 2 A2S Server Query Protocol Implementation
// Standard Valve A2S_INFO query over UDP with challenge, hostname resolution, and source validation.

use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::time::{Duration, Instant};
use tokio::net::UdpSocket;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct A2SServerInfo {
    pub server_name: String,
    pub map_name: String,
    pub game_folder: String,
    pub game_desc: String,
    pub players: u8,
    pub max_players: u8,
    pub bots: u8,
    pub ping_ms: u64,
    pub online: bool,
}

async fn recv_from_target(
    socket: &UdpSocket,
    buf: &mut [u8],
    target: SocketAddr,
    timeout_dur: Duration,
) -> Result<usize, String> {
    let deadline = Instant::now() + timeout_dur;
    loop {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            return Err("Server query timed out (server offline or port blocked)".into());
        };
        let (len, from) = tokio::time::timeout(remaining, socket.recv_from(buf))
            .await
            .map_err(|_| "Server query timed out (server offline or port blocked)".to_string())?
            .map_err(|e| format!("Failed to receive query response: {e}"))?;
        if from == target && len >= 5 && buf[0..4] == [0xFF, 0xFF, 0xFF, 0xFF] {
            return Ok(len);
        }
    }
}

pub async fn query_a2s_info(ip: &str, port: u16) -> Result<A2SServerInfo, String> {
    if !(27000..=29000).contains(&port) {
        return Err("Query port must be within 27000..=29000".to_string());
    }
    let clean_ip = ip.trim();
    let parsed_ip: std::net::IpAddr = if clean_ip.eq_ignore_ascii_case("localhost") {
        std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST)
    } else {
        clean_ip
            .parse::<std::net::IpAddr>()
            .map_err(|_| "Only direct IP addresses or localhost are allowed for LAN server queries".to_string())?
    };
    let allowed_ip = match parsed_ip {
        std::net::IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || (o[0] == 10 && o[1] == 10)
                || o == [92, 42, 207, 96]
        }
        std::net::IpAddr::V6(v6) => v6.is_loopback(),
    };
    if !allowed_ip {
        return Err("Target IP is not an allowed LAN or DLPHub server address".to_string());
    }
    let target_addr = SocketAddr::new(parsed_ip, port);

    let bind_addr = if target_addr.is_ipv6() { "[::]:0" } else { "0.0.0.0:0" };
    let socket = UdpSocket::bind(bind_addr)
        .await
        .map_err(|e| format!("Failed to bind query socket: {e}"))?;

    let mut query_packet = vec![
        0xFF, 0xFF, 0xFF, 0xFF, 0x54, 0x53, 0x6F, 0x75, 0x72, 0x63, 0x65, 0x20, 0x45, 0x6E, 0x67,
        0x69, 0x6E, 0x65, 0x20, 0x51, 0x75, 0x65, 0x72, 0x79, 0x00,
    ];

    let start = Instant::now();
    socket
        .send_to(&query_packet, target_addr)
        .await
        .map_err(|e| format!("Failed to send query packet: {e}"))?;

    let mut buf = vec![0u8; 2048];
    let mut len = recv_from_target(&socket, &mut buf, target_addr, Duration::from_millis(2500)).await?;
    let mut ping_ms = start.elapsed().as_millis() as u64;

    if len >= 9 && buf[4] == 0x41 {
        query_packet.extend_from_slice(&buf[5..9]);
        let retry_start = Instant::now();
        socket
            .send_to(&query_packet, target_addr)
            .await
            .map_err(|e| format!("Failed to resend query with challenge: {e}"))?;
        len = recv_from_target(&socket, &mut buf, target_addr, Duration::from_millis(2500)).await?;
        ping_ms = retry_start.elapsed().as_millis() as u64;
    }

    if len < 6 || buf[4] != 0x49 {
        return Err(format!(
            "Unexpected or truncated packet response from server (len: {len}, type: 0x{:02X})",
            if len > 4 { buf[4] } else { 0 }
        ));
    }

    let payload = &buf[5..len];
    let mut cursor = 1; // skip protocol byte

    let server_name = read_null_term_string(payload, &mut cursor);
    let map_name = read_null_term_string(payload, &mut cursor);
    let game_folder = read_null_term_string(payload, &mut cursor);
    let game_desc = read_null_term_string(payload, &mut cursor);

    cursor = (cursor + 2).min(payload.len());

    let players = payload.get(cursor).copied().unwrap_or(0);
    cursor += 1;
    let max_players = payload.get(cursor).copied().unwrap_or(12);
    cursor += 1;
    let bots = payload.get(cursor).copied().unwrap_or(0);

    Ok(A2SServerInfo {
        server_name,
        map_name,
        game_folder,
        game_desc,
        players,
        max_players,
        bots,
        ping_ms,
        online: true,
    })
}

fn read_null_term_string(data: &[u8], cursor: &mut usize) -> String {
    let mut bytes = Vec::new();
    while *cursor < data.len() {
        let b = data[*cursor];
        *cursor += 1;
        if b == 0 {
            break;
        }
        bytes.push(b);
    }
    String::from_utf8_lossy(&bytes).to_string()
}
