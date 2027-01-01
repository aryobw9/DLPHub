// Single-UID Identity Manager (Ed25519 + Windows DPAPI) + Safe Offline TS3 Public UID Extractor.
//
// SECURITY GUARANTEES:
// - Uses OS CSPRNG (`getrandom`) exclusively — never falls back to weak entropy.
// - Voice challenge signatures use real Ed25519 (`ed25519-dalek`) with domain separation.
// - Sensitive buffers (TS3 raw/DER/SQLite DB/Ed25519 seed) use `Zeroizing` so LLVM cannot elide wipes.
// - `ed25519_seed_hex` and `website_token` are DPAPI-sealed on disk on Windows and never sent to JS.

use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fmt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use zeroize::Zeroizing;

const TS3_OBFUSCATE_KEY: &[u8; 100] =
    b"b9dfaa7bee6ac57ac7b65f1094a1c155e747327bc2fe5d51c512023fe54a280201004e90ad1daaae1075d53b7d571c30e063";
const MAX_TS3_DB_BYTES: u64 = 64 * 1024 * 1024;
const DPAPI_PREFIX: &str = "dpapi:";
const AUTH_DOMAIN: &str = "DLP-VOICE-AUTH-V1";

const RANK_SGIDS: [&str; 11] = [
    "56", "57", "58", "59", "60", "61", "62", "63", "64", "65", "66",
];

static IDENTITY_CACHE: Mutex<Option<VoiceIdentity>> = Mutex::new(None);
static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Serialize, Deserialize)]
pub struct VoiceIdentity {
    pub uid: String,
    pub source: String, // "ts3_synced" | "generated" | "imported"
    pub nickname: String,
    pub ts3_detected_uid: Option<String>,
    pub ts3_detected_nickname: Option<String>,
    #[serde(default)]
    pub ed25519_seed_hex: String,
    #[serde(default)]
    pub ed25519_pub_b64: String,
    #[serde(default)]
    pub signing_secret_hex: String, // legacy pre-Ed25519 field; migrated on load
    pub public_fingerprint: String,
    pub steam_id: Option<String>,
    pub website_linked: bool,
    pub website_token: Option<String>,
    pub website_friend_code: Option<String>,
    pub created_at: u64,
}

impl fmt::Debug for VoiceIdentity {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("VoiceIdentity")
            .field("uid", &self.uid)
            .field("source", &self.source)
            .field("nickname", &self.nickname)
            .field("public_fingerprint", &self.public_fingerprint)
            .field("ed25519_seed_hex", &"<redacted>")
            .field("signing_secret_hex", &"<redacted>")
            .field("website_linked", &self.website_linked)
            .field("website_token", &self.website_token.as_ref().map(|_| "<redacted>"))
            .finish()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct VoiceIdentityPublic {
    pub uid: String,
    pub source: String,
    pub nickname: String,
    pub ts3_detected_uid: Option<String>,
    pub ts3_detected_nickname: Option<String>,
    pub public_key: String,
    pub public_fingerprint: String,
    pub hwid: String,
    pub steam_id: Option<String>,
    pub website_linked: bool,
    pub website_friend_code: Option<String>,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Ts3DetectedInfo {
    pub uid: String,
    pub nickname: String,
    pub profile_name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChallengeSignature {
    pub uid: String,
    pub hwid: String,
    pub public_key: String,
    pub public_fingerprint: String,
    pub signature: String,
}

#[derive(Clone, Serialize, Deserialize)]
struct IdentityBackup {
    format: String,
    uid: String,
    source: String,
    nickname: String,
    #[serde(default)]
    ed25519_seed_hex: String,
    #[serde(default)]
    ed25519_pub_b64: String,
    #[serde(default)]
    signing_secret_hex: String,
    public_fingerprint: String,
    steam_id: Option<String>,
    created_at: u64,
}

impl VoiceIdentity {
    fn to_public(&self) -> VoiceIdentityPublic {
        VoiceIdentityPublic {
            uid: self.uid.clone(),
            source: self.source.clone(),
            nickname: self.nickname.clone(),
            ts3_detected_uid: self.ts3_detected_uid.clone(),
            ts3_detected_nickname: self.ts3_detected_nickname.clone(),
            public_key: self.ed25519_pub_b64.clone(),
            public_fingerprint: self.public_fingerprint.clone(),
            hwid: crate::hwid::get_machine_hwid(),
            steam_id: self.steam_id.clone(),
            website_linked: self.website_linked,
            website_friend_code: self.website_friend_code.clone(),
            created_at: self.created_at,
        }
    }
}

fn identity_path() -> PathBuf {
    dlp_core::settings::data_dir().join("identity.json")
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn from_hex(s: &str) -> Option<Zeroizing<Vec<u8>>> {
    let s = s.trim();
    if s.is_empty() || s.len() % 2 != 0 {
        return None;
    }
    let mut out = Zeroizing::new(Vec::with_capacity(s.len() / 2));
    let bytes = s.as_bytes();
    let val = |c: u8| -> Option<u8> {
        match c {
            b'0'..=b'9' => Some(c - b'0'),
            b'a'..=b'f' => Some(c - b'a' + 10),
            b'A'..=b'F' => Some(c - b'A' + 10),
            _ => None,
        }
    };
    let mut i = 0;
    while i < bytes.len() {
        let hi = val(bytes[i])?;
        let lo = val(bytes[i + 1])?;
        out.push((hi << 4) | lo);
        i += 2;
    }
    Some(out)
}

fn random_seed32() -> Result<Zeroizing<[u8; 32]>, String> {
    let mut seed = Zeroizing::new([0u8; 32]);
    getrandom::getrandom(&mut seed[..]).map_err(|e| format!("OS CSPRNG failure: {e}"))?;
    Ok(seed)
}

fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(data);
    let out = h.finalize();
    let mut arr = [0u8; 32];
    arr.copy_from_slice(&out);
    arr
}

fn sha1_bytes(msg: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x6745_2301;
    let mut h1: u32 = 0xEFCD_AB89;
    let mut h2: u32 = 0x98BA_DCFE;
    let mut h3: u32 = 0x1032_5476;
    let mut h4: u32 = 0xC3D2_E1F0;

    let bit_len = (msg.len() as u64) * 8;
    let mut data = Vec::with_capacity(msg.len() + 72);
    data.extend_from_slice(msg);
    data.push(0x80);
    while (data.len() % 64) != 56 {
        data.push(0);
    }
    data.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in data.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDCu32),
                _ => (b ^ c ^ d, 0xCA62_C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

const B64_ENC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub(crate) fn b64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_ENC[((n >> 18) & 63) as usize] as char);
        out.push(B64_ENC[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            B64_ENC[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            B64_ENC[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn b64_decode(input: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let lut = |c: u8| -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let clean: Vec<u8> = input
        .iter()
        .copied()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.is_empty() || clean.len() % 4 != 0 {
        return None;
    }
    let mut out = Zeroizing::new(Vec::with_capacity((clean.len() / 4) * 3));
    let num_chunks = clean.len() / 4;
    for (idx, chunk) in clean.chunks_exact(4).enumerate() {
        let is_last = idx + 1 == num_chunks;
        let a = lut(chunk[0])? as u32;
        let b = lut(chunk[1])? as u32;
        let c_pad = chunk[2] == b'=';
        let d_pad = chunk[3] == b'=';
        if (c_pad || d_pad) && !is_last {
            return None;
        }
        if c_pad && !d_pad {
            return None;
        }
        let c = if c_pad { None } else { Some(lut(chunk[2])? as u32) };
        let d = if d_pad { None } else { Some(lut(chunk[3])? as u32) };
        let n = (a << 18) | (b << 12) | (c.unwrap_or(0) << 6) | d.unwrap_or(0);
        out.push(((n >> 16) & 0xff) as u8);
        if c.is_some() {
            out.push(((n >> 8) & 0xff) as u8);
        }
        if d.is_some() {
            out.push((n & 0xff) as u8);
        }
    }
    Some(out)
}

// ---------- Windows DPAPI Sealing ----------
#[cfg(windows)]
fn dpapi_protect(plain: &str) -> Result<String, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    if plain.is_empty() || plain.starts_with(DPAPI_PREFIX) {
        return Ok(plain.to_string());
    }
    let mut in_bytes = Zeroizing::new(plain.as_bytes().to_vec());
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: in_bytes.len() as u32,
        pbData: in_bytes.as_mut_ptr(),
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err("DPAPI CryptProtectData failed".into());
    }
    let cipher = unsafe {
        std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec()
    };
    unsafe { LocalFree(out_blob.pbData as _) };
    Ok(format!("{DPAPI_PREFIX}{}", b64_encode(&cipher)))
}

#[cfg(windows)]
fn dpapi_unprotect(stored: &str) -> Option<Zeroizing<String>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    if let Some(b64) = stored.strip_prefix(DPAPI_PREFIX) {
        let mut cipher = b64_decode(b64.as_bytes())?;
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: cipher.len() as u32,
            pbData: cipher.as_mut_ptr(),
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };
        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 || out_blob.pbData.is_null() {
            return None;
        }
        let plain_bytes = unsafe {
            let slice = std::slice::from_raw_parts_mut(out_blob.pbData, out_blob.cbData as usize);
            let copy = Zeroizing::new(slice.to_vec());
            // Zero DPAPI output buffer before returning it to the Windows heap.
            for b in slice.iter_mut() {
                std::ptr::write_volatile(b, 0);
            }
            copy
        };
        unsafe { LocalFree(out_blob.pbData as _) };
        String::from_utf8(plain_bytes.to_vec()).ok().map(Zeroizing::new)
    } else {
        Some(Zeroizing::new(stored.to_string()))
    }
}

#[cfg(not(windows))]
fn dpapi_protect(plain: &str) -> Result<String, String> {
    Ok(plain.to_string())
}

#[cfg(not(windows))]
fn dpapi_unprotect(stored: &str) -> Option<Zeroizing<String>> {
    Some(Zeroizing::new(stored.to_string()))
}

// ---------- Minimal Pure-Rust Protobuf Wire Parser ----------
fn read_pb_varint(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let mut res = 0u64;
    let mut shift = 0u32;
    while *pos < buf.len() && shift <= 63 {
        let byte = buf[*pos];
        *pos += 1;
        res |= ((byte & 0x7f) as u64) << shift;
        if (byte & 0x80) == 0 {
            return Some(res);
        }
        shift += 7;
    }
    None
}

fn parse_pb_bytes_fields(buf: &[u8]) -> Vec<(u64, &[u8])> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos < buf.len() {
        let Some(tag) = read_pb_varint(buf, &mut pos) else { break };
        let field = tag >> 3;
        let wt = tag & 7;
        match wt {
            0 => {
                if read_pb_varint(buf, &mut pos).is_none() {
                    break;
                }
            }
            2 => {
                let Some(len) = read_pb_varint(buf, &mut pos) else { break };
                let Some(len_usize) = usize::try_from(len).ok() else { break };
                let Some(end) = pos.checked_add(len_usize) else { break };
                if end > buf.len() {
                    break;
                }
                out.push((field, &buf[pos..end]));
                pos = end;
            }
            1 => {
                let Some(end) = pos.checked_add(8) else { break };
                if end > buf.len() { break; }
                pos = end;
            }
            5 => {
                let Some(end) = pos.checked_add(4) else { break };
                if end > buf.len() { break; }
                pos = end;
            }
            _ => break,
        }
    }
    out
}

fn push_der_len(buf: &mut Vec<u8>, len: usize) {
    if len < 0x80 {
        buf.push(len as u8);
    } else if len <= 0xff {
        buf.push(0x81);
        buf.push(len as u8);
    } else {
        let bytes = (len as u32).to_be_bytes();
        let start = bytes.iter().position(|&b| b != 0).unwrap_or(3);
        let nb = 4 - start;
        buf.push(0x80 | nb as u8);
        buf.extend_from_slice(&bytes[start..]);
    }
}

// ---------- TS3 Public UID Derivation (Private Scalar Zeroized via Zeroizing) ----------
fn derive_public_uid_from_ts3_identity(ident: &[u8]) -> Option<String> {
    let v_idx = ident.iter().position(|&b| b == b'V')?;
    if v_idx + 1 >= ident.len() {
        return None;
    }
    let mut raw = b64_decode(&ident[v_idx + 1..])?;
    if raw.len() < 24 {
        return None;
    }

    let h = sha1_bytes(&raw[20..]);
    for i in 0..20 {
        raw[i] ^= h[i];
    }
    for i in 0..raw.len().min(TS3_OBFUSCATE_KEY.len()) {
        raw[i] ^= TS3_OBFUSCATE_KEY[i];
    }

    let der = b64_decode(&raw)?;
    drop(raw);

    if der.len() < 6 || der[0] != 0x30 {
        return None;
    }
    let mut p = if der[1] < 0x80 {
        2usize
    } else {
        let nb = (der[1] & 0x7f) as usize;
        let end = 2usize.checked_add(nb)?;
        if end >= der.len() {
            return None;
        }
        end
    };

    let mut elems: Vec<(u8, Zeroizing<Vec<u8>>)> = Vec::new();
    while p.checked_add(2)? <= der.len() {
        let tag = der[p];
        p += 1;
        let len_byte = der[p];
        p += 1;
        let len = if len_byte < 0x80 {
            len_byte as usize
        } else {
            let nb = (len_byte & 0x7f) as usize;
            let len_end = p.checked_add(nb)?;
            if nb == 0 || nb > 4 || len_end > der.len() {
                return None;
            }
            let mut v = 0usize;
            for j in 0..nb {
                v = (v << 8) | (der[p + j] as usize);
            }
            p = len_end;
            v
        };
        let elem_end = p.checked_add(len)?;
        if elem_end > der.len() {
            return None;
        }
        elems.push((tag, Zeroizing::new(der[p..elem_end].to_vec())));
        p = elem_end;
        if elems.len() == 4 {
            break; // Never read private scalar (element 5)
        }
    }
    drop(der);

    if elems.len() < 4 || elems[0].0 != 0x03 || elems[0].1.len() < 2 {
        return None;
    }
    let pub_flags = [elems[0].1[0], elems[0].1[1] & 0x7f];
    let mut pub_body = Vec::new();
    for (tag, val) in [
        (0x03u8, pub_flags.as_slice()),
        (elems[1].0, elems[1].1.as_slice()),
        (elems[2].0, elems[2].1.as_slice()),
        (elems[3].0, elems[3].1.as_slice()),
    ] {
        pub_body.push(tag);
        push_der_len(&mut pub_body, val.len());
        pub_body.extend_from_slice(val);
    }

    let mut pub_der = Vec::with_capacity(pub_body.len() + 6);
    pub_der.push(0x30);
    push_der_len(&mut pub_der, pub_body.len());
    pub_der.extend_from_slice(&pub_body);

    let pub_b64 = b64_encode(&pub_der);
    Some(b64_encode(&sha1_bytes(pub_b64.as_bytes())))
}

// ---------- Safe Pure-Rust Read-Only SQLite3 B-tree Scanner ----------
fn read_sqlite_varint(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let mut res = 0u64;
    for i in 0..9 {
        if *pos >= buf.len() {
            return None;
        }
        let b = buf[*pos];
        *pos += 1;
        if i == 8 {
            res = (res << 8) | (b as u64);
            return Some(res);
        }
        res = (res << 7) | ((b & 0x7f) as u64);
        if (b & 0x80) == 0 {
            return Some(res);
        }
    }
    Some(res)
}

fn sqlite_page_slice(db: &[u8], page_no: u32, page_size: usize) -> Option<&[u8]> {
    if page_no == 0 {
        return None;
    }
    let start = (page_no as usize - 1).checked_mul(page_size)?;
    let end = start.checked_add(page_size)?;
    if end > db.len() {
        return None;
    }
    Some(&db[start..end])
}

fn sqlite_read_cell_payload(
    db: &[u8],
    page_size: usize,
    usable: usize,
    page: &[u8],
    mut off: usize,
    payload_len_u64: u64,
) -> Option<Zeroizing<Vec<u8>>> {
    let payload_len = usize::try_from(payload_len_u64).ok()?;
    if payload_len > db.len() {
        return None;
    }
    let max_local = usable.saturating_sub(35);
    let min_local = usable.saturating_sub(12).checked_mul(32)? / 255;
    let min_local = min_local.saturating_sub(23);
    let mod_base = usable.saturating_sub(4).max(1);
    let local = if payload_len <= max_local {
        payload_len
    } else {
        let m = min_local + ((payload_len.saturating_sub(min_local)) % mod_base);
        if m <= max_local { m } else { min_local }
    };

    let local_end = off.checked_add(local)?;
    if local_end > page.len() {
        return None;
    }
    let mut out_vec = Vec::new();
    out_vec.try_reserve(payload_len).ok()?;
    let mut out = Zeroizing::new(out_vec);
    out.extend_from_slice(&page[off..local_end]);
    off = local_end;

    let mut remaining = payload_len.saturating_sub(local);
    if remaining > 0 {
        let next_end = off.checked_add(4)?;
        if next_end > page.len() {
            return None;
        }
        let mut next_pg = u32::from_be_bytes([page[off], page[off + 1], page[off + 2], page[off + 3]]);
        let mut seen = HashSet::new();
        while remaining > 0 && next_pg != 0 && seen.len() < 1024 {
            if !seen.insert(next_pg) {
                return None;
            }
            let op = sqlite_page_slice(db, next_pg, page_size)?;
            if op.len() < 4 {
                return None;
            }
            next_pg = u32::from_be_bytes([op[0], op[1], op[2], op[3]]);
            let take = remaining.min(usable.saturating_sub(4));
            let take_end = 4usize.checked_add(take)?;
            if take_end > op.len() {
                return None;
            }
            out.extend_from_slice(&op[4..take_end]);
            remaining -= take;
        }
    }
    if out.len() != payload_len {
        return None;
    }
    Some(out)
}

enum SqlVal {
    Null,
    Int(u64),
    Float,
    Text(String),
    Blob(Zeroizing<Vec<u8>>),
}

fn parse_sqlite_record(payload: &[u8]) -> Option<Vec<SqlVal>> {
    let mut pos = 0usize;
    let hdr_len = usize::try_from(read_sqlite_varint(payload, &mut pos)?).ok()?;
    if hdr_len > payload.len() {
        return None;
    }
    let mut stypes = Vec::new();
    while pos < hdr_len {
        stypes.push(read_sqlite_varint(payload, &mut pos)?);
    }
    let mut cur = hdr_len;
    let mut cols = Vec::with_capacity(stypes.len().min(64));
    for st in stypes {
        match st {
            0 => cols.push(SqlVal::Null),
            8 => cols.push(SqlVal::Int(0)),
            9 => cols.push(SqlVal::Int(1)),
            1 | 2 | 3 | 4 | 5 | 6 => {
                let sz = match st { 1 => 1, 2 => 2, 3 => 3, 4 => 4, 5 => 6, _ => 8 };
                let end = cur.checked_add(sz)?;
                if end > payload.len() { return None; }
                let mut v = 0u64;
                for &b in &payload[cur..end] {
                    v = (v << 8) | (b as u64);
                }
                cols.push(SqlVal::Int(v));
                cur = end;
            }
            7 => {
                cur = cur.checked_add(8)?;
                if cur > payload.len() { return None; }
                cols.push(SqlVal::Float);
            }
            n if n >= 12 && n % 2 == 0 => {
                let blen = usize::try_from((n - 12) / 2).ok()?;
                let end = cur.checked_add(blen)?;
                if end > payload.len() { return None; }
                cols.push(SqlVal::Blob(Zeroizing::new(payload[cur..end].to_vec())));
                cur = end;
            }
            n if n >= 13 && n % 2 == 1 => {
                let tlen = usize::try_from((n - 13) / 2).ok()?;
                let end = cur.checked_add(tlen)?;
                if end > payload.len() { return None; }
                let s = String::from_utf8_lossy(&payload[cur..end]).to_string();
                cols.push(SqlVal::Text(s));
                cur = end;
            }
            _ => cols.push(SqlVal::Null),
        }
    }
    Some(cols)
}

fn collect_table_rows(
    db: &[u8],
    page_no: u32,
    page_size: usize,
    usable: usize,
    out: &mut Vec<Vec<SqlVal>>,
    visited: &mut HashSet<u32>,
    depth: u32,
) {
    if depth > 12 || out.len() > 10_000 || !visited.insert(page_no) {
        return;
    }
    let Some(page) = sqlite_page_slice(db, page_no, page_size) else { return };
    let hdr_off = if page_no == 1 { 100usize } else { 0usize };
    let Some(hdr_end) = hdr_off.checked_add(8) else { return };
    if hdr_end > page.len() {
        return;
    }
    let ptype = page[hdr_off];
    let cell_count = u16::from_be_bytes([page[hdr_off + 3], page[hdr_off + 4]]) as usize;
    let ptr_off = hdr_off + match ptype {
        0x0D => 8,
        0x05 => 12,
        _ => return,
    };
    let Some(ptrs_len) = cell_count.checked_mul(2) else { return };
    let Some(ptrs_end) = ptr_off.checked_add(ptrs_len) else { return };
    if ptrs_end > page.len() {
        return;
    }

    if ptype == 0x05 {
        for i in 0..cell_count {
            let co = u16::from_be_bytes([page[ptr_off + i * 2], page[ptr_off + i * 2 + 1]]) as usize;
            if let Some(end) = co.checked_add(4) {
                if end <= page.len() {
                    let child = u32::from_be_bytes([page[co], page[co + 1], page[co + 2], page[co + 3]]);
                    collect_table_rows(db, child, page_size, usable, out, visited, depth + 1);
                }
            }
        }
        let right_child = u32::from_be_bytes([
            page[hdr_off + 8],
            page[hdr_off + 9],
            page[hdr_off + 10],
            page[hdr_off + 11],
        ]);
        collect_table_rows(db, right_child, page_size, usable, out, visited, depth + 1);
    } else if ptype == 0x0D {
        for i in 0..cell_count {
            let co = u16::from_be_bytes([page[ptr_off + i * 2], page[ptr_off + i * 2 + 1]]) as usize;
            let mut pos = co;
            let Some(payload_len) = read_sqlite_varint(page, &mut pos) else { continue };
            if read_sqlite_varint(page, &mut pos).is_none() {
                continue;
            }
            if let Some(payload) =
                sqlite_read_cell_payload(db, page_size, usable, page, pos, payload_len)
            {
                if let Some(row) = parse_sqlite_record(&payload) {
                    out.push(row);
                    if out.len() > 10_000 {
                        break;
                    }
                }
            }
        }
    }
}

fn find_table_root_pages(db: &[u8]) -> Option<(usize, usize, Option<u32>, Option<u32>)> {
    if db.len() < 100 || &db[0..16] != b"SQLite format 3\0" {
        return None;
    }
    let raw_ps = u16::from_be_bytes([db[16], db[17]]) as usize;
    let page_size = if raw_ps == 1 { 65536 } else { raw_ps };
    let reserved = db[20] as usize;
    let usable = page_size.saturating_sub(reserved);
    if page_size < 512 || usable < 480 {
        return None;
    }
    let mut master_rows = Vec::new();
    let mut visited = HashSet::new();
    collect_table_rows(db, 1, page_size, usable, &mut master_rows, &mut visited, 0);
    let mut connecting_root = None;
    let mut protobuf_root = None;
    for r in master_rows {
        if r.len() < 4 {
            continue;
        }
        let kind = match &r[0] { SqlVal::Text(s) => s.as_str(), _ => "" };
        let name = match &r[1] { SqlVal::Text(s) => s.as_str(), _ => "" };
        let root = match &r[3] { SqlVal::Int(v) => u32::try_from(*v).ok().filter(|&x| x > 0), _ => None };
        if kind != "table" {
            continue;
        }
        if name == "Connecting" {
            connecting_root = root;
        } else if name == "ProtobufItems" {
            protobuf_root = root;
        }
    }
    Some((page_size, usable, connecting_root, protobuf_root))
}

pub fn detect_ts3_identity() -> Result<Option<Ts3DetectedInfo>, String> {
    let appdata = match std::env::var_os("APPDATA") {
        Some(v) => PathBuf::from(v),
        None => return Ok(None),
    };
    let db_path = appdata.join("TS3Client").join("settings.db");
    let Ok(meta) = std::fs::metadata(&db_path) else {
        return Ok(None);
    };
    if !meta.is_file() || meta.len() > MAX_TS3_DB_BYTES {
        return Ok(None);
    }
    let db_bytes = Zeroizing::new(
        std::fs::read(&db_path).map_err(|e| format!("Failed reading TS3 settings.db: {e}"))?,
    );
    let Some((page_size, usable, connecting_root, protobuf_root)) = find_table_root_pages(&db_bytes)
    else {
        return Ok(None);
    };
    let Some(pb_root) = protobuf_root else {
        return Ok(None);
    };

    let mut last_uuid: Option<String> = None;
    if let Some(c_root) = connecting_root {
        let mut rows = Vec::new();
        let mut visited = HashSet::new();
        collect_table_rows(&db_bytes, c_root, page_size, usable, &mut rows, &mut visited, 0);
        for r in rows {
            if r.len() >= 3 {
                if let (SqlVal::Text(k), SqlVal::Text(v)) = (&r[1], &r[2]) {
                    if k == "LastUsedServerIdentityUuid" && !v.trim().is_empty() {
                        last_uuid = Some(v.trim().to_string());
                        break;
                    }
                }
            }
        }
    }

    let mut pb_rows = Vec::new();
    let mut visited = HashSet::new();
    collect_table_rows(&db_bytes, pb_root, page_size, usable, &mut pb_rows, &mut visited, 0);
    let mut fallback: Option<Ts3DetectedInfo> = None;
    for r in pb_rows {
        if r.len() < 3 {
            continue;
        }
        let SqlVal::Blob(blob) = &r[2] else { continue };
        let top = parse_pb_bytes_fields(blob);
        let item_uuid = top
            .iter()
            .find(|(f, _)| *f == 2)
            .map(|(_, b)| String::from_utf8_lossy(b).to_string())
            .unwrap_or_default();
        let Some((_, inner_bytes)) = top.iter().find(|(f, _)| *f == 17) else { continue };
        let inner = parse_pb_bytes_fields(inner_bytes);
        let Some((_, ident_bytes)) = inner.iter().find(|(f, _)| *f == 1) else { continue };
        if ident_bytes.len() < 80 || !ident_bytes.iter().take(16).any(|&b| b == b'V') {
            continue;
        }
        let Some(uid) = derive_public_uid_from_ts3_identity(ident_bytes) else { continue };
        let profile_name = inner
            .iter()
            .find(|(f, _)| *f == 2)
            .map(|(_, b)| String::from_utf8_lossy(b).to_string())
            .unwrap_or_else(|| "Default".to_string());
        let nickname = inner
            .iter()
            .find(|(f, _)| *f == 3)
            .map(|(_, b)| String::from_utf8_lossy(b).to_string())
            .unwrap_or_else(|| "Player".to_string());

        let info = Ts3DetectedInfo { uid, nickname, profile_name };
        if let Some(ref want) = last_uuid {
            if &item_uuid == want {
                return Ok(Some(info));
            }
        }
        if fallback.is_none() {
            fallback = Some(info);
        }
    }
    Ok(fallback)
}

// ---------- Ed25519 Keypair, DPAPI Persistence & Single-UID Management ----------
fn make_ed25519_keypair() -> Result<(String, String, String), String> {
    let seed = random_seed32()?;
    let sk = SigningKey::from_bytes(&seed);
    let pub_bytes = sk.verifying_key().to_bytes();
    let seed_hex = to_hex(&seed[..]);
    let pub_b64 = b64_encode(&pub_bytes);
    let fp = to_hex(&sha256_bytes(&pub_bytes));
    Ok((seed_hex, pub_b64, fp))
}

fn keypair_from_seed_hex(seed_hex: &str) -> Result<(SigningKey, String, String), String> {
    let raw = from_hex(seed_hex).ok_or_else(|| "Invalid Ed25519 seed hex".to_string())?;
    if raw.len() != 32 {
        return Err("Ed25519 seed must be 32 bytes".into());
    }
    let mut seed = Zeroizing::new([0u8; 32]);
    seed.copy_from_slice(&raw);
    let sk = SigningKey::from_bytes(&seed);
    let pub_bytes = sk.verifying_key().to_bytes();
    Ok((sk, b64_encode(&pub_bytes), to_hex(&sha256_bytes(&pub_bytes))))
}

fn generate_uid_from_fp(fp_hex: &str) -> String {
    b64_encode(&sha1_bytes(fp_hex.as_bytes()))
}

fn save_identity(id: &VoiceIdentity) -> Result<(), String> {
    use std::io::Write;
    let path = identity_path();
    let Some(parent) = path.parent() else {
        return Err("Invalid identity path".into());
    };
    std::fs::create_dir_all(parent).map_err(|e| format!("Failed creating data dir: {e}"))?;

    let mut disk = id.clone();
    if !disk.ed25519_seed_hex.is_empty() {
        disk.ed25519_seed_hex = dpapi_protect(&disk.ed25519_seed_hex)?;
    }
    disk.signing_secret_hex.clear();
    if let Some(ref tok) = disk.website_token {
        disk.website_token = Some(dpapi_protect(tok)?);
    }

    let json = serde_json::to_string_pretty(&disk)
        .map_err(|e| format!("Failed serializing identity: {e}"))?;
    let tmp = parent.join(format!(
        "identity.{}.{}.tmp",
        std::process::id(),
        TMP_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|e| format!("Failed creating identity temp file: {e}"))?;
    let res = (|| -> std::io::Result<()> {
        f.write_all(json.as_bytes())?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, &path)
    })();
    if let Err(e) = res {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Failed writing identity.json: {e}"));
    }
    Ok(())
}

fn create_initial_identity() -> Result<VoiceIdentity, String> {
    let detected = detect_ts3_identity().ok().flatten();
    let (seed_hex, pub_b64, fp) = make_ed25519_keypair()?;
    let os_user = std::env::var("USERNAME").unwrap_or_else(|_| "Player".to_string());
    if let Some(ts) = detected {
        Ok(VoiceIdentity {
            uid: ts.uid.clone(),
            source: "ts3_synced".to_string(),
            nickname: if ts.nickname.trim().is_empty() {
                os_user
            } else {
                ts.nickname.clone()
            },
            ts3_detected_uid: Some(ts.uid),
            ts3_detected_nickname: Some(ts.nickname),
            ed25519_seed_hex: seed_hex,
            ed25519_pub_b64: pub_b64,
            signing_secret_hex: String::new(),
            public_fingerprint: fp,
            steam_id: None,
            website_linked: false,
            website_token: None,
            website_friend_code: None,
            created_at: now_unix(),
        })
    } else {
        Ok(VoiceIdentity {
            uid: generate_uid_from_fp(&fp),
            source: "generated".to_string(),
            nickname: os_user,
            ts3_detected_uid: None,
            ts3_detected_nickname: None,
            ed25519_seed_hex: seed_hex,
            ed25519_pub_b64: pub_b64,
            signing_secret_hex: String::new(),
            public_fingerprint: fp,
            steam_id: None,
            website_linked: false,
            website_token: None,
            website_friend_code: None,
            created_at: now_unix(),
        })
    }
}

fn load_or_create_locked(guard: &mut Option<VoiceIdentity>) -> Result<VoiceIdentity, String> {
    if let Some(ref existing) = *guard {
        return Ok(existing.clone());
    }
    let path = identity_path();
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<VoiceIdentity>(&raw) {
            let mut needs_resave = false;
            if !parsed.ed25519_seed_hex.is_empty() {
                if !parsed.ed25519_seed_hex.starts_with(DPAPI_PREFIX) {
                    needs_resave = true;
                }
                if let Some(unsealed) = dpapi_unprotect(&parsed.ed25519_seed_hex) {
                    parsed.ed25519_seed_hex = (*unsealed).clone();
                } else {
                    parsed.ed25519_seed_hex.clear();
                }
            }
            if let Some(ref tok) = parsed.website_token.clone() {
                if !tok.is_empty() && !tok.starts_with(DPAPI_PREFIX) {
                    needs_resave = true;
                }
                parsed.website_token = dpapi_unprotect(tok).map(|s| (*s).clone());
                parsed.website_linked = parsed.website_token.as_ref().is_some_and(|t| !t.is_empty());
            }

            if parsed.ed25519_seed_hex.is_empty() || keypair_from_seed_hex(&parsed.ed25519_seed_hex).is_err() {
                // Seamless upgrade from pre-Ed25519 HMAC identity files.
                let (seed_hex, pub_b64, fp) = make_ed25519_keypair()?;
                parsed.ed25519_seed_hex = seed_hex;
                parsed.ed25519_pub_b64 = pub_b64;
                parsed.public_fingerprint = fp;
                parsed.signing_secret_hex.clear();
                needs_resave = true;
            } else if parsed.ed25519_pub_b64.is_empty() {
                let (_, pub_b64, fp) = keypair_from_seed_hex(&parsed.ed25519_seed_hex)?;
                parsed.ed25519_pub_b64 = pub_b64;
                parsed.public_fingerprint = fp;
                needs_resave = true;
            }

            if !parsed.uid.trim().is_empty() {
                if parsed.ts3_detected_uid.is_none() {
                    if let Ok(Some(ts)) = detect_ts3_identity() {
                        parsed.ts3_detected_uid = Some(ts.uid);
                        parsed.ts3_detected_nickname = Some(ts.nickname);
                    }
                }
                if needs_resave {
                    let _ = save_identity(&parsed);
                }
                *guard = Some(parsed.clone());
                return Ok(parsed);
            }
        }
    }
    let created = create_initial_identity()?;
    let _ = save_identity(&created);
    *guard = Some(created.clone());
    Ok(created)
}

pub fn get_or_init_identity() -> Result<VoiceIdentityPublic, String> {
    let mut guard = IDENTITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    Ok(load_or_create_locked(&mut guard)?.to_public())
}

/// Rust-internal accessor for the coordinator session token; NEVER serialized to JS.
pub fn get_website_token() -> Option<String> {
    let mut guard = IDENTITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let id = load_or_create_locked(&mut guard).ok()?;
    id.website_token.filter(|t| !t.trim().is_empty())
}

pub fn adopt_ts3_uid() -> Result<VoiceIdentityPublic, String> {
    let ts = detect_ts3_identity()?
        .ok_or_else(|| "No local TeamSpeak 3 identity detected on this PC.".to_string())?;
    let mut guard = IDENTITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let mut id = load_or_create_locked(&mut guard)?;
    id.uid = ts.uid.clone();
    id.source = "ts3_synced".to_string();
    id.ts3_detected_uid = Some(ts.uid);
    id.ts3_detected_nickname = Some(ts.nickname.clone());
    if id.nickname.trim().is_empty() || id.nickname == "Player" {
        id.nickname = ts.nickname;
    }
    save_identity(&id)?;
    *guard = Some(id.clone());
    Ok(id.to_public())
}

pub fn sign_voice_challenge(nonce: &str) -> Result<ChallengeSignature, String> {
    sign_voice_challenge_for(nonce, None)
}

pub fn sign_voice_login(nonce: &str) -> Result<ChallengeSignature, String> {
    sign_voice_challenge_for(nonce, Some("LOGIN"))
}

fn sign_voice_challenge_for(
    nonce: &str,
    subject_override: Option<&str>,
) -> Result<ChallengeSignature, String> {
    let clean_nonce = nonce.trim();
    if !(16..=128).contains(&clean_nonce.len())
        || !clean_nonce
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'_' | b'-'))
    {
        return Err("Invalid challenge nonce.".into());
    }
    let mut guard = IDENTITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let id = load_or_create_locked(&mut guard)?;
    let (sk, pub_b64, fp) = keypair_from_seed_hex(&id.ed25519_seed_hex)?;
    let subject = subject_override.unwrap_or(&id.uid);
    let msg = format!("{AUTH_DOMAIN}\n{subject}\n{clean_nonce}");
    let sig = sk.sign(msg.as_bytes());
    Ok(ChallengeSignature {
        uid: id.uid,
        hwid: crate::hwid::get_machine_hwid(),
        public_key: pub_b64,
        public_fingerprint: fp,
        signature: b64_encode(&sig.to_bytes()),
    })
}

fn validate_uid(raw: &str) -> Result<String, String> {
    let clean = raw.trim();
    if !(12..=64).contains(&clean.len())
        || !clean
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'_' | b'-'))
    {
        return Err("Invalid account UID.".into());
    }
    Ok(clean.to_string())
}

pub fn bind_active_uid(uid: &str, nickname: Option<String>) -> Result<VoiceIdentityPublic, String> {
    let clean_uid = validate_uid(uid)?;
    let mut guard = IDENTITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let mut id = load_or_create_locked(&mut guard)?;
    id.uid = clean_uid.to_string();
    if let Some(n) = nickname {
        let trimmed = n.trim();
        if !trimmed.is_empty() {
            id.nickname = trimmed.chars().take(32).collect();
        }
    }
    save_identity(&id)?;
    *guard = Some(id.clone());
    Ok(id.to_public())
}

pub fn rotate_identity_uid() -> Result<VoiceIdentityPublic, String> {
    let mut guard = IDENTITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let mut id = load_or_create_locked(&mut guard)?;
    let (seed_hex, pub_b64, fp) = make_ed25519_keypair()?;
    id.uid = generate_uid_from_fp(&fp);
    id.source = "generated".to_string();
    id.ed25519_seed_hex = seed_hex;
    id.ed25519_pub_b64 = pub_b64;
    id.signing_secret_hex.clear();
    id.public_fingerprint = fp;
    id.created_at = now_unix();
    save_identity(&id)?;
    *guard = Some(id.clone());
    Ok(id.to_public())
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        let kh = sha256_bytes(key);
        k_block[..32].copy_from_slice(&kh);
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k_block[i];
        opad[i] ^= k_block[i];
    }
    let mut inner = Sha256::new();
    inner.update(&ipad);
    inner.update(data);
    let inner_hash = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(&opad);
    outer.update(&inner_hash);
    let out = outer.finalize();
    let mut res = [0u8; 32];
    res.copy_from_slice(&out);
    res
}

fn pbkdf2_hmac_sha256(pass: &[u8], salt: &[u8], iters: u32) -> [u8; 64] {
    let mut out = [0u8; 64];
    for block_idx in 1u32..=2 {
        let mut msg = Vec::with_capacity(salt.len() + 4);
        msg.extend_from_slice(salt);
        msg.extend_from_slice(&block_idx.to_be_bytes());
        let mut u = hmac_sha256(pass, &msg);
        let mut t = u;
        for _ in 1..iters {
            u = hmac_sha256(pass, &u);
            for j in 0..32 {
                t[j] ^= u[j];
            }
        }
        let off = ((block_idx - 1) as usize) * 32;
        out[off..off + 32].copy_from_slice(&t);
    }
    out
}

fn xor_sha256_ctr(enc_key: &[u8; 32], nonce: &[u8; 16], data: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; data.len()];
    for (blk_i, chunk) in data.chunks(32).enumerate() {
        let mut h = Sha256::new();
        h.update(b"DLPID-V3-CTR");
        h.update(enc_key);
        h.update(nonce);
        h.update(&(blk_i as u32).to_be_bytes());
        let ks = h.finalize();
        for (j, &b) in chunk.iter().enumerate() {
            out[blk_i * 32 + j] = b ^ ks[j];
        }
    }
    out
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[derive(Serialize, Deserialize)]
struct EncryptedIdentityBackup {
    format: String,
    kdf: String,
    iters: u32,
    salt_hex: String,
    nonce_hex: String,
    ct_hex: String,
    mac_hex: String,
    uid: String,
    ed25519_pub_b64: String,
}

fn from_hex_bytes(hex: &str) -> Result<Vec<u8>, String> {
    let h = hex.trim();
    if h.len() % 2 != 0 {
        return Err("Invalid hex length".into());
    }
    let mut out = Vec::with_capacity(h.len() / 2);
    for i in (0..h.len()).step_by(2) {
        let b = u8::from_str_radix(&h[i..i + 2], 16).map_err(|_| "Invalid hex byte".to_string())?;
        out.push(b);
    }
    Ok(out)
}

pub fn export_identity_backup(passphrase: Option<&str>) -> Result<String, String> {
    let pass = passphrase.map(str::trim).unwrap_or("");
    if pass.len() < 8 {
        return Err("PASSPHRASE_REQUIRED: enter a passphrase of at least 8 characters to encrypt your identity backup.".to_string());
    }
    let mut guard = IDENTITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let id = load_or_create_locked(&mut guard)?;
    let bak = IdentityBackup {
        format: "DLPID-V2".to_string(),
        uid: id.uid.clone(),
        source: id.source,
        nickname: id.nickname,
        ed25519_seed_hex: id.ed25519_seed_hex,
        ed25519_pub_b64: id.ed25519_pub_b64.clone(),
        signing_secret_hex: String::new(),
        public_fingerprint: id.public_fingerprint,
        steam_id: id.steam_id,
        created_at: id.created_at,
    };
    let plaintext = serde_json::to_vec(&bak).map_err(|e| format!("Export failed: {e}"))?;
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 16];
    getrandom::getrandom(&mut salt).map_err(|e| format!("RNG error: {e}"))?;
    getrandom::getrandom(&mut nonce).map_err(|e| format!("RNG error: {e}"))?;
    let iters = 100_000u32;
    let derived = pbkdf2_hmac_sha256(pass.as_bytes(), &salt, iters);
    let mut enc_key = [0u8; 32];
    let mut mac_key = [0u8; 32];
    enc_key.copy_from_slice(&derived[..32]);
    mac_key.copy_from_slice(&derived[32..64]);
    let ct = xor_sha256_ctr(&enc_key, &nonce, &plaintext);
    let mut mac_input = Vec::with_capacity(16 + 16 + ct.len() + 12);
    mac_input.extend_from_slice(b"DLPID-V3-ENC");
    mac_input.extend_from_slice(&salt);
    mac_input.extend_from_slice(&nonce);
    mac_input.extend_from_slice(&ct);
    let mac = hmac_sha256(&mac_key, &mac_input);
    let enc_bak = EncryptedIdentityBackup {
        format: "DLPID-V3-ENC".to_string(),
        kdf: "PBKDF2-HMAC-SHA256".to_string(),
        iters,
        salt_hex: to_hex(&salt),
        nonce_hex: to_hex(&nonce),
        ct_hex: to_hex(&ct),
        mac_hex: to_hex(&mac),
        uid: id.uid,
        ed25519_pub_b64: id.ed25519_pub_b64,
    };
    serde_json::to_string_pretty(&enc_bak).map_err(|e| format!("Export failed: {e}"))
}

pub fn import_identity_backup(payload: &str, passphrase: Option<&str>) -> Result<VoiceIdentityPublic, String> {
    let trimmed = payload.trim();
    let val: serde_json::Value = serde_json::from_str(trimmed)
        .map_err(|e| format!("Invalid identity backup JSON: {e}"))?;
    let bak: IdentityBackup = if val.get("format").and_then(|v| v.as_str()) == Some("DLPID-V3-ENC") {
        let enc: EncryptedIdentityBackup = serde_json::from_value(val)
            .map_err(|e| format!("Invalid encrypted backup: {e}"))?;
        let pass = passphrase.map(str::trim).unwrap_or("");
        if pass.is_empty() {
            return Err("PASSPHRASE_REQUIRED: enter the backup passphrase to decrypt this identity.".to_string());
        }
        let salt = from_hex_bytes(&enc.salt_hex)?;
        let nonce_vec = from_hex_bytes(&enc.nonce_hex)?;
        let ct = from_hex_bytes(&enc.ct_hex)?;
        let mac = from_hex_bytes(&enc.mac_hex)?;
        if salt.len() != 16 || nonce_vec.len() != 16 || mac.len() != 32 || enc.iters < 10_000 || enc.iters > 1_000_000 {
            return Err("Malformed encrypted identity backup parameters.".to_string());
        }
        let mut nonce = [0u8; 16];
        nonce.copy_from_slice(&nonce_vec);
        let derived = pbkdf2_hmac_sha256(pass.as_bytes(), &salt, enc.iters);
        let mut enc_key = [0u8; 32];
        let mut mac_key = [0u8; 32];
        enc_key.copy_from_slice(&derived[..32]);
        mac_key.copy_from_slice(&derived[32..64]);
        let mut mac_input = Vec::with_capacity(16 + 16 + ct.len() + 12);
        mac_input.extend_from_slice(b"DLPID-V3-ENC");
        mac_input.extend_from_slice(&salt);
        mac_input.extend_from_slice(&nonce);
        mac_input.extend_from_slice(&ct);
        let expected_mac = hmac_sha256(&mac_key, &mac_input);
        if !ct_eq(&mac, &expected_mac) {
            return Err("Incorrect passphrase or corrupted identity backup.".to_string());
        }
        let plaintext = xor_sha256_ctr(&enc_key, &nonce, &ct);
        serde_json::from_slice(&plaintext).map_err(|_| "Corrupted decrypted identity payload.".to_string())?
    } else {
        serde_json::from_value(val).map_err(|e| format!("Invalid identity backup JSON: {e}"))?
    };
    let clean_uid = validate_uid(&bak.uid)
        .map_err(|_| "Invalid identity backup: malformed UID.".to_string())?;
    let (seed_hex, pub_b64, fp) = if bak.format == "DLPID-V2" {
        let (_, expected_pub, expected_fp) = keypair_from_seed_hex(&bak.ed25519_seed_hex)?;
        if (!bak.public_fingerprint.is_empty() && bak.public_fingerprint != expected_fp)
            || (!bak.ed25519_pub_b64.is_empty() && bak.ed25519_pub_b64 != expected_pub)
        {
            return Err("Identity backup fingerprint mismatch.".to_string());
        }
        (bak.ed25519_seed_hex, expected_pub, expected_fp)
    } else if bak.format == "DLPID-V1" && bak.signing_secret_hex.len() >= 32 {
        let expected_fp = to_hex(&sha256_bytes(bak.signing_secret_hex.as_bytes()));
        if expected_fp != bak.public_fingerprint {
            return Err("Legacy identity backup fingerprint mismatch.".to_string());
        }
        make_ed25519_keypair()?
    } else {
        return Err("Unsupported identity backup format.".to_string());
    };

    let mut guard = IDENTITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let existing = load_or_create_locked(&mut guard)?;
    let id = VoiceIdentity {
        uid: clean_uid,
        source: "imported".to_string(),
        nickname: if bak.nickname.trim().is_empty() {
            existing.nickname
        } else {
            bak.nickname.trim().to_string()
        },
        ts3_detected_uid: existing.ts3_detected_uid,
        ts3_detected_nickname: existing.ts3_detected_nickname,
        ed25519_seed_hex: seed_hex,
        ed25519_pub_b64: pub_b64,
        signing_secret_hex: String::new(),
        public_fingerprint: fp,
        steam_id: bak.steam_id.or(existing.steam_id),
        website_linked: existing.website_linked,
        website_token: existing.website_token,
        website_friend_code: existing.website_friend_code,
        created_at: bak.created_at,
    };
    save_identity(&id)?;
    *guard = Some(id.clone());
    Ok(id.to_public())
}

pub fn update_identity_links(
    nickname: Option<String>,
    steam_id: Option<String>,
    website_token: Option<String>,
    website_friend_code: Option<String>,
) -> Result<VoiceIdentityPublic, String> {
    let mut guard = IDENTITY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let mut id = load_or_create_locked(&mut guard)?;
    if let Some(n) = nickname {
        let trimmed = n.trim();
        if !trimmed.is_empty() {
            id.nickname = trimmed.chars().take(32).collect();
        }
    }
    if let Some(s) = steam_id {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            id.steam_id = None;
        } else if trimmed.len() <= 24 && trimmed.bytes().all(|b| b.is_ascii_digit()) {
            id.steam_id = Some(trimmed.to_string());
        } else {
            return Err("Invalid SteamID (digits only, max 24).".into());
        }
    }
    if let Some(tok) = website_token {
        let trimmed = tok.trim();
        if trimmed.is_empty() {
            id.website_token = None;
            id.website_linked = false;
        } else if trimmed.len() <= 4096 && !trimmed.chars().any(|c| c.is_control()) {
            id.website_token = Some(trimmed.to_string());
            id.website_linked = true;
        } else {
            return Err("Invalid session token format or length.".into());
        }
    }
    if let Some(fc) = website_friend_code {
        let trimmed = fc.trim();
        if trimmed.is_empty() {
            id.website_friend_code = None;
        } else if trimmed.len() <= 64 && !trimmed.chars().any(|c| c.is_control()) {
            id.website_friend_code = Some(trimmed.to_string());
        } else {
            return Err("Invalid friend code format or length.".into());
        }
    }
    save_identity(&id)?;
    *guard = Some(id.clone());
    Ok(id.to_public())
}

pub fn clear_website_token() -> Result<VoiceIdentityPublic, String> {
    update_identity_links(None, None, Some(String::new()), Some(String::new()))
}

pub async fn sync_steam_rank(steam_id: &str) -> Result<serde_json::Value, String> {
    let clean: String = steam_id
        .trim()
        .chars()
        .filter(|c| c.is_ascii_digit())
        .collect();
    if !(6..=24).contains(&clean.len()) {
        return Err("Enter a valid numeric SteamID64 or Steam3 Account ID.".to_string());
    }
    let client = crate::http_client();
    let urls = [
        format!("https://deadlockpersian.com/v1/players/{clean}/rank"),
        format!("https://api.deadlock-api.com/v1/players/{clean}/rank"),
    ];

    let mut payload: Option<serde_json::Value> = None;
    let mut last_err = String::new();
    for url in urls {
        match client
            .get(&url)
            .timeout(std::time::Duration::from_secs(8))
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    payload = Some(json);
                    break;
                }
            }
            Ok(resp) => last_err = format!("HTTP {}", resp.status()),
            Err(e) => last_err = e.to_string(),
        }
    }

    let Some(data) = payload else {
        return Err(format!("Could not fetch Deadlock rank ({last_err})."));
    };

    let raw_badge = data
        .get("rank")
        .or_else(|| data.get("badge_level"))
        .or_else(|| data.get("tier"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let tier = if raw_badge >= 11 {
        ((raw_badge / 10).saturating_sub(1)).min(10) as usize
    } else {
        raw_badge.min(10) as usize
    };
    let sgid = RANK_SGIDS[tier];
    let badge_name = data
        .get("badge_name")
        .or_else(|| data.get("rank_name"))
        .and_then(|v| v.as_str())
        .unwrap_or_else(|| match tier {
            0 => "Initiate", 1 => "Seeker", 2 => "Acolyte", 3 => "Sentinel",
            4 => "Mystic", 5 => "Ritualist", 6 => "Emissary", 7 => "Oracle",
            8 => "Phantom", 9 => "Ascendant", _ => "Eternus",
        });

    let _ = update_identity_links(None, Some(clean.clone()), None, None);

    Ok(serde_json::json!({
        "ok": true,
        "steam_id": clean,
        "tier": tier,
        "sgid": sgid,
        "badge_name": badge_name,
        "raw": data
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signature, Verifier};

    #[test]
    fn detects_local_ts3_uid_when_installed() {
        if let Ok(Some(info)) = detect_ts3_identity() {
            assert_eq!(info.uid.len(), 28, "TS3 UID should be 28-char Base64");
            assert!(info.uid.ends_with('='));
        }
    }

    #[test]
    fn ed25519_roundtrip_and_malformed_sqlite_safe() {
        let (seed_hex, _pub_b64, fp) = make_ed25519_keypair().unwrap();
        let (sk, pub_b64, fp2) = keypair_from_seed_hex(&seed_hex).unwrap();
        assert_eq!(fp, fp2);
        let msg = b"DLP-VOICE-AUTH-V1\nuid1234567890\nabcdef0123456789";
        let sig = sk.sign(msg);
        let pub_raw = b64_decode(pub_b64.as_bytes()).unwrap();
        let vk = ed25519_dalek::VerifyingKey::from_bytes(pub_raw[..].try_into().unwrap()).unwrap();
        vk.verify(msg, &Signature::from_bytes(&sig.to_bytes())).unwrap();

        // Malformed Base64 padding rejected
        assert!(b64_decode(b"=A==").is_none());
        assert!(b64_decode(b"AA==AAAA").is_none());

        // Malformed SQLite varint / huge payload does not panic
        let mut fake_db = vec![0u8; 512];
        fake_db[0..16].copy_from_slice(b"SQLite format 3\0");
        fake_db[16..18].copy_from_slice(&512u16.to_be_bytes());
        assert!(sqlite_read_cell_payload(&fake_db, 512, 512, &fake_db, 120, u64::MAX).is_none());
    }

    #[test]
    fn import_identity_backup_rejects_newline_and_malformed_uid() {
        let (seed_hex, pub_b64, fp) = make_ed25519_keypair().unwrap();
        for bad_uid in ["LOGIN\nabcdef123456", "short", "bad uid with spaces", "a\r\nb123456789012"] {
            let payload = serde_json::json!({
                "format": "DLPID-V2",
                "uid": bad_uid,
                "source": "generated",
                "nickname": "Tester",
                "ed25519_seed_hex": seed_hex,
                "ed25519_pub_b64": pub_b64,
                "public_fingerprint": fp,
                "created_at": 1
            })
            .to_string();
            assert!(import_identity_backup(&payload, None).is_err(), "must reject uid={bad_uid:?}");
        }
    }
}
