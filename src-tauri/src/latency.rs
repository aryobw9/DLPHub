// DLPHub Deadlock Ping & Latency Enhancer Engine
// - Native Win32 TokenElevation check (no `net session`)
// - Native Win32 ICMP Echo probes via iphlpapi (locale-independent, zero child spawns)
// - Direct %SystemRoot%\System32\netsh.exe firewall rules (DLPHub_Block_*, no PowerShell injection)

use serde::{Deserialize, Serialize};
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::process::Command;
use std::sync::mpsc;
use std::thread;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn sys_netsh() -> PathBuf {
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
    PathBuf::from(root).join("System32").join("netsh.exe")
}

// ---------- Elevation / Admin Helper (Native Win32) ----------

pub fn is_elevated() -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
        use windows_sys::Win32::Security::{
            GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
        };
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
        unsafe {
            let mut token: HANDLE = std::ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return false;
            }
            let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
            let mut ret_len = 0u32;
            let ok = GetTokenInformation(
                token,
                TokenElevation,
                &mut elevation as *mut _ as *mut _,
                std::mem::size_of::<TOKEN_ELEVATION>() as u32,
                &mut ret_len,
            );
            CloseHandle(token);
            return ok != 0 && elevation.TokenIsElevated != 0;
        }
    }
    #[cfg(not(windows))]
    false
}

// ---------- Valve SDR Cluster Definitions ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ValveCluster {
    pub id: String,
    pub name: String,
    pub name_fa: String,
    pub region: String,
    pub region_name: String,
    pub region_name_fa: String,
    pub primary_ip: String,
    pub relay_ips: Vec<String>,
    pub ping_ms: Option<u32>,
    pub avg_ms: Option<u32>,
    pub jitter_ms: Option<u32>,
    pub loss_pct: f32,
    pub stability: Option<u8>,
    pub is_blocked: bool,
    pub is_top5: bool,
}

pub struct RawClusterDef {
    pub id: &'static str,
    pub name: &'static str,
    pub name_fa: &'static str,
    pub region: &'static str,
    pub region_name: &'static str,
    pub region_name_fa: &'static str,
    pub primary_ip: &'static str,
    pub relay_ips: &'static [&'static str],
}

pub const VALVE_CLUSTERS_RAW: &[RawClusterDef] = &[
    RawClusterDef {
        id: "fra",
        name: "Frankfurt",
        name_fa: "فرانکفورت (آلمان)",
        region: "europe",
        region_name: "Europe West",
        region_name_fa: "غرب اروپا",
        primary_ip: "155.133.226.68",
        relay_ips: &[
            "155.133.226.68", "155.133.226.70", "155.133.226.72", "155.133.226.77",
            "155.133.226.84", "155.133.226.85", "155.133.226.86", "155.133.226.87",
            "162.254.197.36", "162.254.197.37", "162.254.197.42", "162.254.197.43",
            "162.254.197.44", "162.254.197.52",
        ],
    },
    RawClusterDef {
        id: "dfra",
        name: "Frankfurt 2",
        name_fa: "فرانکفورت ۲ (دیتاپکت)",
        region: "europe",
        region_name: "Europe West",
        region_name_fa: "غرب اروپا",
        primary_ip: "89.222.108.161",
        relay_ips: &["89.222.108.161", "89.222.108.162"],
    },
    RawClusterDef {
        id: "vie",
        name: "Vienna",
        name_fa: "وین (اتریش)",
        region: "europe",
        region_name: "Europe Central",
        region_name_fa: "مرکز اروپا",
        primary_ip: "146.66.155.66",
        relay_ips: &[
            "146.66.155.66", "146.66.155.67", "146.66.155.68", "146.66.155.69",
            "146.66.155.70", "146.66.155.71",
        ],
    },
    RawClusterDef {
        id: "dvie",
        name: "Vienna 2",
        name_fa: "وین ۲ (دیتاپکت)",
        region: "europe",
        region_name: "Europe Central",
        region_name_fa: "مرکز اروپا",
        primary_ip: "152.233.52.97",
        relay_ips: &["152.233.52.97", "152.233.52.98"],
    },
    RawClusterDef {
        id: "dxb",
        name: "Dubai",
        name_fa: "دبی (امارات)",
        region: "middle_east",
        region_name: "Middle East",
        region_name_fa: "خاورمیانه",
        primary_ip: "185.25.183.163",
        relay_ips: &["185.25.183.163", "185.25.183.179"],
    },
    RawClusterDef {
        id: "sto",
        name: "Stockholm (Kista)",
        name_fa: "استکهلم - کیستا (سوئد)",
        region: "europe",
        region_name: "Europe North",
        region_name_fa: "شمال اروپا",
        primary_ip: "162.254.198.41",
        relay_ips: &[
            "162.254.198.41", "162.254.198.42", "162.254.198.43", "162.254.198.47",
            "162.254.198.48", "162.254.198.49", "162.254.198.50", "162.254.198.51",
            "162.254.198.52", "162.254.198.53", "162.254.198.54",
        ],
    },
    RawClusterDef {
        id: "sto2",
        name: "Stockholm (Bromma)",
        name_fa: "استکهلم - بروما (سوئد)",
        region: "europe",
        region_name: "Europe North",
        region_name_fa: "شمال اروپا",
        primary_ip: "155.133.252.37",
        relay_ips: &[
            "155.133.252.37", "155.133.252.38", "155.133.252.52", "155.133.252.53",
            "155.133.252.54", "155.133.252.55", "155.133.252.56", "155.133.252.57",
            "155.133.252.58", "155.133.252.59",
        ],
    },
    RawClusterDef {
        id: "waw",
        name: "Warsaw",
        name_fa: "ورشو (لهستان)",
        region: "europe",
        region_name: "Europe Central",
        region_name_fa: "مرکز اروپا",
        primary_ip: "155.133.230.98",
        relay_ips: &[
            "155.133.230.98", "155.133.230.99", "155.133.230.100", "155.133.230.101",
            "155.133.230.102", "155.133.230.103",
        ],
    },
    RawClusterDef {
        id: "ams",
        name: "Amsterdam",
        name_fa: "آمستردام (هلند)",
        region: "europe",
        region_name: "Europe West",
        region_name_fa: "غرب اروپا",
        primary_ip: "155.133.248.36",
        relay_ips: &[
            "155.133.248.36", "155.133.248.37", "155.133.248.40", "155.133.248.41",
        ],
    },
    RawClusterDef {
        id: "lhr",
        name: "London",
        name_fa: "لندن (انگلیس)",
        region: "europe",
        region_name: "Europe West",
        region_name_fa: "غرب اروپا",
        primary_ip: "162.254.196.66",
        relay_ips: &[
            "162.254.196.66", "162.254.196.70", "162.254.196.82", "162.254.196.85",
        ],
    },
    RawClusterDef {
        id: "par",
        name: "Paris",
        name_fa: "پاریس (فرانسه)",
        region: "europe",
        region_name: "Europe West",
        region_name_fa: "غرب اروپا",
        primary_ip: "185.25.182.18",
        relay_ips: &[
            "185.25.182.18", "185.25.182.19", "185.25.182.50", "185.25.182.51",
        ],
    },
    RawClusterDef {
        id: "mad",
        name: "Madrid",
        name_fa: "مادرید (اسپانیا)",
        region: "europe",
        region_name: "Europe South",
        region_name_fa: "جنوب اروپا",
        primary_ip: "155.133.246.34",
        relay_ips: &[
            "155.133.246.34", "155.133.246.39", "155.133.246.40", "155.133.246.50",
        ],
    },
    RawClusterDef {
        id: "fsn",
        name: "Falkenstein",
        name_fa: "فالکنشتاین (آلمان)",
        region: "europe",
        region_name: "Europe Central",
        region_name_fa: "مرکز اروپا",
        primary_ip: "213.133.98.98",
        relay_ips: &[
            "213.133.98.98", "213.133.99.99", "193.99.144.80",
        ],
    },
    RawClusterDef {
        id: "hel",
        name: "Helsinki",
        name_fa: "هلسینکی (فنلاند)",
        region: "europe",
        region_name: "Europe North",
        region_name_fa: "شمال اروپا",
        primary_ip: "193.99.144.87",
        relay_ips: &[
            "193.99.144.87", "193.99.144.88",
        ],
    },
    RawClusterDef {
        id: "dlhr",
        name: "London 2",
        name_fa: "لندن ۲ (دیتاپکت)",
        region: "europe",
        region_name: "Europe West",
        region_name_fa: "غرب اروپا",
        primary_ip: "185.94.190.1",
        relay_ips: &["185.94.190.1", "185.94.190.2"],
    },
    RawClusterDef {
        id: "dsto",
        name: "Stockholm 3",
        name_fa: "استکهلم ۳ (دیتاپکت)",
        region: "europe",
        region_name: "Europe North",
        region_name_fa: "شمال اروپا",
        primary_ip: "185.94.191.1",
        relay_ips: &["185.94.191.1", "185.94.191.2"],
    },
    RawClusterDef {
        id: "bom2",
        name: "Mumbai",
        name_fa: "بمبئی (هند)",
        region: "middle_east",
        region_name: "South Asia",
        region_name_fa: "جنوب آسیا",
        primary_ip: "155.133.224.20",
        relay_ips: &["155.133.224.20", "155.133.224.21"],
    },
    RawClusterDef {
        id: "maa2",
        name: "Chennai",
        name_fa: "چنای (هند)",
        region: "middle_east",
        region_name: "South Asia",
        region_name_fa: "جنوب آسیا",
        primary_ip: "155.133.225.18",
        relay_ips: &["155.133.225.18", "155.133.225.19"],
    },
    RawClusterDef {
        id: "hkg",
        name: "Hong Kong",
        name_fa: "هنگ کنگ",
        region: "asia",
        region_name: "East Asia",
        region_name_fa: "شرق آسیا",
        primary_ip: "103.28.54.163",
        relay_ips: &[
            "103.28.54.163", "103.28.54.164", "103.28.54.167", "103.28.54.172",
            "103.28.54.173", "103.28.54.174", "103.28.54.175", "103.28.54.176",
        ],
    },
    RawClusterDef {
        id: "sgp",
        name: "Singapore",
        name_fa: "سنگاپور",
        region: "asia",
        region_name: "Southeast Asia",
        region_name_fa: "جنوب شرق آسیا",
        primary_ip: "103.10.124.116",
        relay_ips: &[
            "103.10.124.116", "103.10.124.117", "103.10.124.118", "103.10.124.119",
        ],
    },
    RawClusterDef {
        id: "tyo",
        name: "Tokyo",
        name_fa: "توکیو (ژاپن)",
        region: "asia",
        region_name: "East Asia",
        region_name_fa: "شرق آسیا",
        primary_ip: "45.121.184.5",
        relay_ips: &[
            "45.121.184.5", "45.121.184.6", "45.121.184.24", "45.121.184.25",
        ],
    },
    RawClusterDef {
        id: "seo",
        name: "Seoul",
        name_fa: "سئول (کره جنوبی)",
        region: "asia",
        region_name: "East Asia",
        region_name_fa: "شرق آسیا",
        primary_ip: "146.66.152.36",
        relay_ips: &[
            "146.66.152.36", "146.66.152.37", "146.66.152.41", "146.66.152.42",
        ],
    },
    RawClusterDef {
        id: "iad",
        name: "US East (Virginia)",
        name_fa: "شرق آمریکا (ویرجینیا)",
        region: "north_america",
        region_name: "North America",
        region_name_fa: "آمریکای شمالی",
        primary_ip: "162.254.192.88",
        relay_ips: &[
            "162.254.192.88", "162.254.192.89", "162.254.192.102", "162.254.192.103",
        ],
    },
    RawClusterDef {
        id: "ord",
        name: "US Central (Chicago)",
        name_fa: "مرکز آمریکا (شیکاگو)",
        region: "north_america",
        region_name: "North America",
        region_name_fa: "آمریکای شمالی",
        primary_ip: "162.254.193.71",
        relay_ips: &[
            "162.254.193.71", "162.254.193.73", "162.254.193.98", "162.254.193.99",
        ],
    },
    RawClusterDef {
        id: "atl",
        name: "US Southeast (Atlanta)",
        name_fa: "جنوب شرق آمریکا (آتلانتا)",
        region: "north_america",
        region_name: "North America",
        region_name_fa: "آمریکای شمالی",
        primary_ip: "162.254.199.170",
        relay_ips: &[
            "162.254.199.170", "162.254.199.173", "162.254.199.178", "162.254.199.180",
        ],
    },
    RawClusterDef {
        id: "dfw",
        name: "US South (Dallas)",
        name_fa: "جنوب آمریکا (دالاس)",
        region: "north_america",
        region_name: "North America",
        region_name_fa: "آمریکای شمالی",
        primary_ip: "162.254.194.37",
        relay_ips: &[
            "162.254.194.37", "162.254.194.38", "162.254.194.53", "162.254.194.54",
        ],
    },
    RawClusterDef {
        id: "lax",
        name: "US West (Los Angeles)",
        name_fa: "غرب آمریکا (لس آنجلس)",
        region: "north_america",
        region_name: "North America",
        region_name_fa: "آمریکای شمالی",
        primary_ip: "162.254.195.52",
        relay_ips: &[
            "162.254.195.52", "162.254.195.53", "162.254.195.70", "162.254.195.72",
        ],
    },
    RawClusterDef {
        id: "sea",
        name: "US Northwest (Seattle)",
        name_fa: "شمال غرب آمریکا (سیاتل)",
        region: "north_america",
        region_name: "North America",
        region_name_fa: "آمریکای شمالی",
        primary_ip: "205.196.6.135",
        relay_ips: &["205.196.6.135", "205.196.6.149"],
    },
    RawClusterDef {
        id: "eat",
        name: "US Northwest (Wenatchee)",
        name_fa: "شمال غرب آمریکا (وناتچی)",
        region: "north_america",
        region_name: "North America",
        region_name_fa: "آمریکای شمالی",
        primary_ip: "198.144.176.1",
        relay_ips: &["198.144.176.1", "198.144.176.2"],
    },
    RawClusterDef {
        id: "gru",
        name: "Sao Paulo",
        name_fa: "سائوپائولو (برزیل)",
        region: "south_america",
        region_name: "South America",
        region_name_fa: "آمریکای جنوبی",
        primary_ip: "155.133.227.35",
        relay_ips: &[
            "155.133.227.35", "155.133.227.40", "155.133.227.41", "155.133.227.51",
        ],
    },
    RawClusterDef {
        id: "eze",
        name: "Buenos Aires",
        name_fa: "بوئنوس آیرس (آرژانتین)",
        region: "south_america",
        region_name: "South America",
        region_name_fa: "آمریکای جنوبی",
        primary_ip: "155.133.255.98",
        relay_ips: &[
            "155.133.255.98", "155.133.255.99", "155.133.255.162", "155.133.255.163",
        ],
    },
    RawClusterDef {
        id: "scl",
        name: "Santiago",
        name_fa: "سانتیاگو (شیلی)",
        region: "south_america",
        region_name: "South America",
        region_name_fa: "آمریکای جنوبی",
        primary_ip: "155.133.249.163",
        relay_ips: &["155.133.249.163", "155.133.249.179"],
    },
    RawClusterDef {
        id: "lim",
        name: "Lima",
        name_fa: "لیما (پرو)",
        region: "south_america",
        region_name: "South America",
        region_name_fa: "آمریکای جنوبی",
        primary_ip: "155.133.244.35",
        relay_ips: &[
            "155.133.244.35", "155.133.244.36", "155.133.244.51", "155.133.244.52",
        ],
    },
    RawClusterDef {
        id: "jnb",
        name: "Johannesburg",
        name_fa: "ژوهانسبورگ (آفریقای جنوبی)",
        region: "africa",
        region_name: "South Africa",
        region_name_fa: "آفریقای جنوبی",
        primary_ip: "155.133.238.178",
        relay_ips: &["155.133.238.178", "155.133.238.194"],
    },
    RawClusterDef {
        id: "syd",
        name: "Sydney",
        name_fa: "سیدنی (استرالیا)",
        region: "oceania",
        region_name: "Oceania",
        region_name_fa: "اقیانوسیه",
        primary_ip: "103.10.125.20",
        relay_ips: &[
            "103.10.125.20", "103.10.125.21", "103.10.125.40", "103.10.125.41",
        ],
    },
    RawClusterDef {
        id: "gum",
        name: "Guam",
        name_fa: "گوآم (اقیانوسیه)",
        region: "oceania",
        region_name: "Oceania / Pacific",
        region_name_fa: "اقیانوسیه / اقیانوس آرام",
        primary_ip: "185.25.180.18",
        relay_ips: &["185.25.180.18", "185.25.180.19"],
    },
];

// ---------- Native Win32 ICMP Ping Probe (locale-independent) ----------

pub fn ping_single_ip_fast(ip: &str, timeout_ms: u32) -> Option<u32> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::NetworkManagement::IpHelper::{
            IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY,
        };
        let addr: Ipv4Addr = ip.trim().parse().ok()?;
        let dest_addr = u32::from_ne_bytes(addr.octets());
        let payload = [0x44u8; 32];
        let reply_size = std::mem::size_of::<ICMP_ECHO_REPLY>() + payload.len() + 8;
        let mut reply_buf = vec![0u64; reply_size.div_ceil(8)];

        unsafe {
            let handle = IcmpCreateFile();
            if handle == windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
                return None;
            }
            let count = IcmpSendEcho(
                handle,
                dest_addr,
                payload.as_ptr() as *const _,
                payload.len() as u16,
                std::ptr::null(),
                reply_buf.as_mut_ptr() as *mut _,
                reply_size as u32,
                timeout_ms,
            );
            IcmpCloseHandle(handle);
            if count == 0 {
                return None;
            }
            let reply = &*(reply_buf.as_ptr() as *const ICMP_ECHO_REPLY);
            if reply.Status == 0 {
                return Some(reply.RoundTripTime.max(1));
            }
            None
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (ip, timeout_ms);
        None
    }
}

// ---------- High-Speed Parallel Cluster Pinger (<4s) ----------

pub fn benchmark_clusters_parallel() -> Vec<ValveCluster> {
    let blocked_set = get_firewall_blocked_clusters_raw();
    let (tx, rx) = mpsc::channel();
    let mut handles = Vec::new();

    const PROBE_COUNT: usize = 6;
    const PROBE_TIMEOUT_MS: u32 = 650;
    const PROBE_INTERVAL_MS: u64 = 30;

    for def in VALVE_CLUSTERS_RAW {
        let tx = tx.clone();
        let id = def.id.to_string();
        let name = def.name.to_string();
        let name_fa = def.name_fa.to_string();
        let region = def.region.to_string();
        let region_name = def.region_name.to_string();
        let region_name_fa = def.region_name_fa.to_string();
        let primary_ip = def.primary_ip.to_string();
        let relay_ips = def.relay_ips.iter().map(|s| s.to_string()).collect();
        let is_blocked = blocked_set.contains(&id);

        handles.push(thread::spawn(move || {
            let mut probes = Vec::with_capacity(PROBE_COUNT);
            let mut genuine_losses = 0;
            for i in 0..PROBE_COUNT {
                if let Some(ms) = ping_single_ip_fast(&primary_ip, PROBE_TIMEOUT_MS) {
                    probes.push(ms);
                } else {
                    // Transient retry to prevent single-socket / ARP / queue delay from falsely reporting 25% packet loss
                    if let Some(ms) = ping_single_ip_fast(&primary_ip, 400) {
                        probes.push(ms);
                    } else {
                        genuine_losses += 1;
                    }
                }
                if i + 1 < PROBE_COUNT {
                    thread::sleep(std::time::Duration::from_millis(PROBE_INTERVAL_MS));
                }
            }

            let total_attempts = probes.len() + genuine_losses;
            let loss_pct = if total_attempts > 0 {
                ((genuine_losses as f32 / total_attempts as f32) * 100.0).round()
            } else {
                100.0
            };

            let (ping_ms, avg_ms, jitter_ms, stability) = if !probes.is_empty() {
                let min_ping = probes.iter().min().copied();

                // Outlier-resistant trimmed mean: discard highest spike (e.g. cold start ARP / transient hitch)
                let mut sorted = probes.clone();
                sorted.sort();

                let sample_slice = if sorted.len() >= 4 {
                    &sorted[..sorted.len() - 1]
                } else {
                    &sorted[..]
                };

                let avg = sample_slice.iter().sum::<u32>() as f32 / sample_slice.len() as f32;

                // RFC 3550 Packet Delay Variation (PDV): mean consecutive difference
                let jitter = if probes.len() >= 2 {
                    let diffs_sum: f32 = probes
                        .windows(2)
                        .map(|w| (w[1] as f32 - w[0] as f32).abs())
                        .sum();
                    diffs_sum / (probes.len() - 1) as f32
                } else {
                    0.0
                };

                let score = (100.0 - (loss_pct * 1.0) - (jitter * 0.3)).round().clamp(0.0, 100.0);
                (min_ping, Some(avg.round() as u32), Some(jitter.round() as u32), Some(score as u8))
            } else {
                (None, None, None, None)
            };

            let cluster = ValveCluster {
                id,
                name,
                name_fa,
                region,
                region_name,
                region_name_fa,
                primary_ip,
                relay_ips,
                ping_ms,
                avg_ms,
                jitter_ms,
                loss_pct,
                stability,
                is_blocked,
                is_top5: false,
            };
            let _ = tx.send(cluster);
        }));
    }
    drop(tx);

    let mut results = Vec::new();
    for c in rx {
        results.push(c);
    }
    for h in handles {
        let _ = h.join();
    }

    // Sort by latency (lowest ping first)
    results.sort_by_key(|c| c.ping_ms.unwrap_or(9999));

    // Mark optimal online servers with regional metro cohesion
    mark_optimal_clusters(&mut results);

    results
}

pub const METRO_GROUPS: &[&[&str]] = &[
    &["sto", "sto2", "dsto"],      // Stockholm, Sweden
    &["fra", "dfra", "fsn"],       // Frankfurt & Falkenstein, Germany
    &["vie", "dvie"],              // Vienna, Austria
    &["lhr", "dlhr"],              // London, UK
    &["bom2", "maa2"],             // India
];

pub fn get_metro_siblings(id: &str) -> Vec<String> {
    for group in METRO_GROUPS {
        if group.contains(&id) {
            return group.iter().map(|&s| s.to_string()).collect();
        }
    }
    vec![id.to_string()]
}

pub fn mark_optimal_clusters(results: &mut [ValveCluster]) {
    let min_ping = results
        .iter()
        .filter_map(|c| c.ping_ms)
        .filter(|&p| p > 0)
        .min();

    let Some(min_p) = min_ping else {
        return;
    };

    // Servers with ping within 15ms (or 15% delta) and packet loss <= 3% are good
    let max_allowed = (min_p + 15).max((min_p * 115) / 100);

    let mut optimal_ids: std::collections::HashSet<String> = std::collections::HashSet::new();

    for c in results.iter() {
        if let Some(p) = c.ping_ms {
            if p <= max_allowed && c.loss_pct <= 3.0 {
                for sib in get_metro_siblings(&c.id) {
                    optimal_ids.insert(sib);
                }
            }
        }
    }

    // Safety fallback: if none met condition, take the absolute best server's entire metro group
    if optimal_ids.is_empty() {
        if let Some(best) = results.iter().find(|c| c.ping_ms == Some(min_p)) {
            for sib in get_metro_siblings(&best.id) {
                optimal_ids.insert(sib);
            }
        }
    }

    for c in results.iter_mut() {
        c.is_top5 = optimal_ids.contains(&c.id);
    }
}

// ---------- Multi-Probe Deep Benchmark Engine (30s Continuous Pinger) ----------

pub fn run_multi_ping(
    ip: &str,
    count: u32,
    timeout_ms: u32,
) -> (Vec<u32>, f32, Option<u32>, Option<u32>, Option<u32>, Option<u8>) {
    let mut times = Vec::with_capacity(count as usize);
    for i in 0..count {
        if let Some(ms) = ping_single_ip_fast(ip, timeout_ms) {
            times.push(ms);
        }
        if i + 1 < count {
            thread::sleep(std::time::Duration::from_millis(250));
        }
    }

    let received = times.len() as u32;
    let loss_pct = if count > 0 {
        (((count.saturating_sub(received)) as f32) / (count as f32)) * 100.0
    } else {
        100.0
    };

    if times.is_empty() {
        return (times, loss_pct, None, None, None, None);
    }

    let min_ping = times.iter().min().copied();

    // Outlier-Resistant Robust Mean (Trimmed Core Average):
    // Discards the highest 15% spike anomalies (e.g. an isolated 190ms spike in a 30s session of 75-80ms pings)
    // so the reported average is true to actual in-game round-trip latency.
    let mut sorted = times.clone();
    sorted.sort();

    let core_slice = if sorted.len() >= 4 {
        let trim_count = ((sorted.len() as f32) * 0.15).ceil() as usize;
        let end_idx = sorted.len().saturating_sub(trim_count);
        &sorted[..end_idx.max(1)]
    } else {
        &sorted[..]
    };

    let sum: u32 = core_slice.iter().sum();
    let avg = (sum as f32) / (core_slice.len() as f32);

    let jitter = if times.len() >= 2 {
        let diffs_sum: f32 = times.windows(2).map(|w| (w[1] as f32 - w[0] as f32).abs()).sum();
        (diffs_sum / (times.len() - 1) as f32).round() as u32
    } else {
        0
    };

    let score = (100.0 - (loss_pct * 1.0) - ((jitter as f32) * 0.3)).round().clamp(0.0, 100.0) as u8;

    (times, loss_pct, min_ping, Some(avg.round() as u32), Some(jitter), Some(score))
}

pub fn deep_benchmark_clusters(duration_secs: u32) -> Vec<ValveCluster> {
    let blocked_set = get_firewall_blocked_clusters_raw();
    let count = duration_secs.clamp(10, 60);
    let (tx, rx) = mpsc::channel();
    let mut handles = Vec::new();

    for def in VALVE_CLUSTERS_RAW {
        let tx = tx.clone();
        let id = def.id.to_string();
        let name = def.name.to_string();
        let name_fa = def.name_fa.to_string();
        let region = def.region.to_string();
        let region_name = def.region_name.to_string();
        let region_name_fa = def.region_name_fa.to_string();
        let primary_ip = def.primary_ip.to_string();
        let relay_ips = def.relay_ips.iter().map(|s| s.to_string()).collect();
        let is_blocked = blocked_set.contains(&id);

        handles.push(thread::spawn(move || {
            let (_times, loss_pct, min_ping, avg_ms, jitter_ms, stability) =
                run_multi_ping(&primary_ip, count, 1000);

            let cluster = ValveCluster {
                id,
                name,
                name_fa,
                region,
                region_name,
                region_name_fa,
                primary_ip,
                relay_ips,
                ping_ms: min_ping,
                avg_ms,
                jitter_ms,
                loss_pct,
                stability,
                is_blocked,
                is_top5: false,
            };
            let _ = tx.send(cluster);
        }));
    }
    drop(tx);

    let mut results = Vec::new();
    for c in rx {
        results.push(c);
    }
    for h in handles {
        let _ = h.join();
    }

    results.sort_by_key(|c| c.ping_ms.unwrap_or(9999));

    // Mark optimal online servers with regional metro cohesion
    mark_optimal_clusters(&mut results);

    results
}

// ---------- Windows Firewall Relay Manager (DLPHub_Block_*) ----------

pub fn get_firewall_blocked_clusters_raw() -> std::collections::HashSet<String> {
    let mut blocked = std::collections::HashSet::new();
    #[cfg(windows)]
    {
        let mut cmd = Command::new(sys_netsh());
        cmd.args(["advfirewall", "firewall", "show", "rule", "name=all"]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        if let Ok(out) = cmd.output() {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                if let Some(idx) = line.find("DLPHub_Block_") {
                    let name = line[idx + 13..].trim();
                    let cluster_id = name.split_whitespace().next().unwrap_or(name);
                    blocked.insert(cluster_id.to_string());
                }
            }
        }
    }
    blocked
}

pub fn resolve_deadlock_exe() -> Option<String> {
    if let Some(p) = dlp_core::settings::load().last_path {
        let exe = std::path::Path::new(&p).join("game").join("bin").join("win64").join("deadlock.exe");
        if exe.is_file() {
            return Some(exe.to_string_lossy().into_owned());
        }
        let exe_direct = std::path::Path::new(&p).join("deadlock.exe");
        if exe_direct.is_file() {
            return Some(exe_direct.to_string_lossy().into_owned());
        }
    }
    if let Some(found) = dlp_core::discovery::find_game() {
        let exe = std::path::Path::new(&found.deadlock).join("game").join("bin").join("win64").join("deadlock.exe");
        if exe.is_file() {
            return Some(exe.to_string_lossy().into_owned());
        }
    }
    None
}

fn is_valid_cluster_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

#[cfg(windows)]
fn netsh_rule_exists(rule_name: &str) -> bool {
    let mut cmd = Command::new(sys_netsh());
    cmd.args(["advfirewall", "firewall", "show", "rule", &format!("name={rule_name}")])
        .creation_flags(CREATE_NO_WINDOW);
    cmd.output().is_ok_and(|out| out.status.success())
}

#[cfg(windows)]
fn netsh_delete_rule(rule_name: &str) -> Result<(), String> {
    if !netsh_rule_exists(rule_name) {
        return Ok(());
    }
    let mut cmd = Command::new(sys_netsh());
    cmd.args(["advfirewall", "firewall", "delete", "rule", &format!("name={rule_name}")])
        .creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().map_err(|e| format!("failed to exec netsh: {e}"))?;
    if !out.status.success() {
        // Re-check existence instead of matching English stdout (safe on localized Windows).
        if !netsh_rule_exists(rule_name) {
            return Ok(());
        }
        let stdout = String::from_utf8_lossy(&out.stdout);
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("netsh delete failed: {} {}", stdout.trim(), stderr.trim()));
    }
    Ok(())
}

pub fn block_cluster_relay(cluster_id: &str, ips: &[String]) -> Result<(), String> {
    if !is_valid_cluster_id(cluster_id) {
        return Err(format!("Invalid cluster ID format: '{cluster_id}'"));
    }
    if ips.is_empty() {
        return Ok(());
    }
    for ip in ips {
        if !ip.chars().all(|c| c.is_ascii_digit() || c == '.' || c == ':' || c == '/') {
            return Err(format!("Invalid IP address format: '{ip}'"));
        }
    }
    if !is_elevated() {
        return Err("Administrator privileges required to modify firewall rules".into());
    }
    let ips_csv = ips.join(",");
    let exe = resolve_deadlock_exe();
    let rule_name = format!("DLPHub_Block_{cluster_id}");

    #[cfg(windows)]
    {
        let _ = netsh_delete_rule(&rule_name);

        let mut add = Command::new(sys_netsh());
        add.args([
            "advfirewall", "firewall", "add", "rule",
            &format!("name={rule_name}"),
            "dir=out",
            "action=block",
        ]);
        if let Some(ref exe_path) = exe {
            if !exe_path.starts_with("\\\\") && !exe_path.starts_with("//") {
                add.arg(format!("program={exe_path}"));
            }
        }
        add.args([
            &format!("remoteip={ips_csv}"),
            "protocol=ANY",
            "enable=yes",
        ])
        .creation_flags(CREATE_NO_WINDOW);
        let out = add.output().map_err(|e| format!("failed to exec netsh: {e}"))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let stdout = String::from_utf8_lossy(&out.stdout);
            return Err(format!("netsh failed: {} {}", stdout.trim(), stderr.trim()));
        }
    }
    Ok(())
}

pub fn unblock_cluster_relay(cluster_id: &str) -> Result<(), String> {
    if !is_valid_cluster_id(cluster_id) {
        return Err(format!("Invalid cluster ID format: '{cluster_id}'"));
    }
    if !is_elevated() {
        return Err("Administrator privileges required to modify firewall rules".into());
    }
    #[cfg(windows)]
    netsh_delete_rule(&format!("DLPHub_Block_{cluster_id}"))?;
    Ok(())
}

pub fn unblock_all_clusters_relays() -> Result<(), String> {
    if !is_elevated() {
        return Err("Administrator privileges required to modify firewall rules".into());
    }
    #[cfg(windows)]
    {
        let mut errors = Vec::new();
        for def in VALVE_CLUSTERS_RAW {
            if let Err(e) = netsh_delete_rule(&format!("DLPHub_Block_{}", def.id)) {
                errors.push(e);
            }
        }
        if !errors.is_empty() {
            return Err(errors.join("; "));
        }
    }
    Ok(())
}

pub fn apply_top5_firewall_rules(top5_ids: &[String]) -> Result<(), String> {
    unblock_all_clusters_relays()?;
    let top5_set: std::collections::HashSet<&str> = top5_ids.iter().map(|s| s.as_str()).collect();
    for def in VALVE_CLUSTERS_RAW {
        if !top5_set.contains(def.id) && !def.relay_ips.is_empty() {
            let ips: Vec<String> = def.relay_ips.iter().map(|s| s.to_string()).collect();
            block_cluster_relay(def.id, &ips)?;
        }
    }
    Ok(())
}

pub fn apply_cluster_preset_rules(blocked_ids: &[String]) -> Result<(), String> {
    unblock_all_clusters_relays()?;
    let blocked_set: std::collections::HashSet<&str> = blocked_ids.iter().map(|s| s.as_str()).collect();
    for def in VALVE_CLUSTERS_RAW {
        if blocked_set.contains(def.id) && !def.relay_ips.is_empty() {
            let ips: Vec<String> = def.relay_ips.iter().map(|s| s.to_string()).collect();
            block_cluster_relay(def.id, &ips)?;
        }
    }
    Ok(())
}
