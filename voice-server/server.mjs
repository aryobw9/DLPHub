// DeadlockPersian Self-Hosted Voice, Chat & Admin Server
// Zero external dependencies — Node.js v24 (node:http, node:crypto, node:sqlite).
// Serves:
//   - WebSocket /ws (Ed25519 challenge-response single-UID auth, WebRTC Opus signaling,
//     multi-tab chat, per-channel pins, reactions, friends/requests, pokes, admin)
//   - HTTP /api/health, /api/steam/rank, /api/invite/:code, /api/upload, /uploads/*
//   - Explicit allowlisted UI assets & Minimal standalone Web Client at /

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { attachWebSocket, encodeFrame } from './ws-frame.mjs';
import { createVoiceDb } from './db.mjs';
import { createBotEngine } from './bot-engine.mjs';
import { RANK_TIER_TO_SGID, TS3_BOTS, HIDDEN_GLOBAL_ROLE_IDS, GLOBAL_ROLE_IDS, SERVER_ROLE_ALLOWED_PERMS } from './lib/ts3-catalog.mjs';
import { createHostTelemetrySampler, createShedController } from './lib/sfu-shed.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.DLP_VOICE_PORT || 48100);
const HOST = process.env.DLP_VOICE_HOST || '0.0.0.0';
const DB_PATH = process.env.DLP_VOICE_DB || path.join(__dirname, 'data', 'dlp_voice.db');
const DATA_DIR = path.dirname(DB_PATH);
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const BOT_AUDIO_DIR = path.join(DATA_DIR, 'bot-audio');
const BOT_AUDIO_RE = /^[a-z0-9_-]+\.(mp3|ogg|opus|m4a|wav|mp4|webm)$/i;
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const WEB_DIR = path.join(__dirname, 'web');
const SIBLING_UI_DIR = path.resolve(__dirname, '..', 'ui');
const WEB_ASSETS_DIR = process.env.DLP_WEB_ASSETS
  ? path.resolve(process.env.DLP_WEB_ASSETS)
  : (fs.existsSync(path.join(SIBLING_UI_DIR, 'fluxer.css')) ? SIBLING_UI_DIR : path.resolve(__dirname, 'dist-web'));

const UPLOAD_SECRET = (process.env.DLP_UPLOAD_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const OWNER_BOOTSTRAP_TOKEN = (process.env.DLP_OWNER_BOOTSTRAP_TOKEN || '').trim();
let ownerBootstrapUsed = false;
const TRUSTED_PROXIES = new Set(
  (process.env.DLP_TRUSTED_PROXIES || '127.0.0.1,::1').split(',').map((s) => s.trim()).filter(Boolean)
);
const ALLOWED_CORS_ORIGINS = new Set(
  (process.env.DLP_CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean)
);
const MAX_SOCKETS_PER_IP = 15;
const PRE_AUTH_MAX_PAYLOAD = 16 * 1024;
const POST_AUTH_MAX_PAYLOAD = 64 * 1024;
const AUTH_TIMEOUT_MS = 15_000;
const UPLOAD_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

const SFU_URL = (process.env.DLP_SFU_URL || '').trim() || null;
const LK_API_KEY = (process.env.DLP_LIVEKIT_API_KEY || '').trim();
const LK_API_SECRET = (process.env.DLP_LIVEKIT_API_SECRET || '').trim();
const SFU_ENABLED = Boolean(SFU_URL && LK_API_KEY && LK_API_SECRET);
const SFU_SHED_THRESHOLD = Math.max(8, Number(process.env.DLP_SFU_SHED_THRESHOLD || 140));
const SFU_SHED_RESUME = Math.max(4, Number(process.env.DLP_SFU_SHED_RESUME || Math.floor(SFU_SHED_THRESHOLD * 0.8)));
const SFU_SCREEN_THRESHOLD = Math.max(2, Number(process.env.DLP_SFU_SCREEN_THRESHOLD || 3));
const readHostMetrics = createHostTelemetrySampler({ iface: process.env.DLP_NET_IFACE || '' });
const shedController = createShedController({
  enterCpuPct: Number(process.env.DLP_SHED_CPU_PCT || 82),
  exitCpuPct: Number(process.env.DLP_SHED_CPU_RESUME_PCT || 62),
  enterTxMbps: Number(process.env.DLP_SHED_TX_MBPS || 80),
  exitTxMbps: Number(process.env.DLP_SHED_TX_RESUME_MBPS || 55),
  enterMemMb: Number(process.env.DLP_SHED_MEM_MIN_MB || 350),
  exitMemMb: Number(process.env.DLP_SHED_MEM_RESUME_MB || 600),
  enterUsers: SFU_SHED_THRESHOLD,
  exitUsers: SFU_SHED_RESUME,
  enterStrikes: 3,
  exitStrikes: 6,
  screenThreshold: SFU_SCREEN_THRESHOLD,
  maxRoomsPerWave: 2,
});
let sfuShedActive = false;
const shedChannels = new Set(); // rooms gradually moved to P2P during overload; cleared on <=1 user, 5+ users, or 3+ screen share
const soloSfuTimers = new Map(); // channelId -> timer keeping last solo user on SFU for 20s grace period
const SOLO_SFU_GRACE_MS = 20_000;
let lastShedWaveAt = 0;
let shuttingDown = false;
const LK_DEFAULT_TTL_SEC = 600;

function lkHttpBaseUrl() {
  return SFU_URL.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/+$/, '');
}

function mintLiveKitAdminJwt(room) {
  const now = Math.floor(Date.now() / 1000);
  const b64u = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const header = b64u({ alg: 'HS256', typ: 'JWT' });
  const payload = b64u({ iss: LK_API_KEY, nbf: now - 5, exp: now + 60, video: { room, roomAdmin: true } });
  const sig = crypto.createHmac('sha256', LK_API_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

async function lkRoomServiceCall(method, body, { retries = 2 } = {}) {
  if (!SFU_ENABLED) return false;
  const url = `${lkHttpBaseUrl()}/twirp/livekit.RoomService/${method}`;
  const room = String(body?.room || '');
  const payloadStr = JSON.stringify(body);
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 3000);
    t.unref?.();
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mintLiveKitAdminJwt(room)}`,
        },
        body: payloadStr,
        signal: ac.signal,
      });
      clearTimeout(t);
      if (res.ok) return true;
      // Do not retry 4xx (e.g. participant already left / 404).
      if (res.status >= 400 && res.status < 500) {
        if (res.status !== 404) {
          console.warn(`[LiveKit ${method}] HTTP ${res.status} room=${room} id=${body?.identity || ''}`);
        }
        return false;
      }
      if (attempt === retries) {
        console.warn(`[LiveKit ${method}] HTTP ${res.status} after ${retries + 1} attempts room=${room} id=${body?.identity || ''}`);
        return false;
      }
    } catch (err) {
      clearTimeout(t);
      if (attempt === retries) {
        console.warn(`[LiveKit ${method}] failed after ${retries + 1} attempts room=${room} id=${body?.identity || ''}: ${err?.message || err}`);
        return false;
      }
    }
    await new Promise((r) => { const wt = setTimeout(r, 150 * (attempt + 1)); wt.unref?.(); });
  }
  return false;
}

function removeLiveKitParticipant(channelId, uid) {
  if (!SFU_ENABLED || !channelId || !uid) return;
  const room = `ch_${String(channelId)}`;
  lkRoomServiceCall('RemoveParticipant', { room, identity: String(uid) }, { retries: 2 });
}

export function mintLiveKitToken({ userId, displayName, roomId, canPublish = true, canSubscribe = true, ttlSec = LK_DEFAULT_TTL_SEC }) {
  if (!SFU_ENABLED) return null;
  const now = Math.floor(Date.now() / 1000);
  const b64u = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const header = b64u({ alg: 'HS256', typ: 'JWT' });
  const payload = b64u({
    iss: LK_API_KEY,
    sub: String(userId),
    name: String(displayName || userId),
    nbf: now - 5,
    exp: now + ttlSec,
    video: {
      room: String(roomId),
      roomJoin: true,
      canPublish: Boolean(canPublish),
      canSubscribe: Boolean(canSubscribe),
      canPublishData: false,
    },
  });
  const sig = crypto.createHmac('sha256', LK_API_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function syncLiveKitParticipantPublish(target) {
  if (!SFU_ENABLED || !target?.channelId || target.roomTopology !== 'sfu') return;
  const room = `ch_${String(target.channelId)}`;
  const canPublish = canClientPublishInChannel(target, target.channelId);
  const canSubscribe = !target.serverDeafened;
  lkRoomServiceCall('UpdateParticipant', {
    room,
    identity: String(target.uid),
    permission: { canPublish, canSubscribe, canPublishData: false },
  }, { retries: 2 });
}

function syncLiveKitForVoiceUsers(filterFn = null) {
  if (!SFU_ENABLED) return;
  for (const c of clients.values()) {
    if (!c.channelId || c.roomTopology !== 'sfu') continue;
    if (filterFn && !filterFn(c)) continue;
    syncLiveKitParticipantPublish(c);
  }
}
const UID_RE = /^[A-Za-z0-9+/=_-]{12,64}$/;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const ALLOWLISTED_WEB_ASSETS = new Set([
  'fluxer.css',
  'ts3-catalog.js',
  'divider-styles.js',
  'banner-fx.js',
  'ed25519.js',
  'voice-engine.js',
  'draw-engine.js',
  'ui-motion.js',
  'studio-voice.js',
  'dsp-worklet.js',
  'loopback-worklet.js',
  'vad-gate-worklet.js',
  'rnnoise-worklet.js',
  'vendor/rnnoise.wasm',
  'deepfilter-worklet.js',
  'vendor/deepfilter/df_bg.wasm',
  'vendor/deepfilter/DeepFilterNet3_onnx.tar.gz',
  'vendor/livekit-client.umd.min.js',
  'assets/logo.png',
  'assets/ts3-icons.json',
]);
const ALLOWED_FONT_ASSET_RE = /^fonts\/[A-Za-z0-9._[\]-]+\.woff2$/;
const ALLOWED_BANNER_ART_RE = /^assets\/banners\/[a-z0-9-]+\.webp$/;
const ALLOWED_WINTER_ART_RE = /^assets\/winter\/[a-z0-9-]+\.webp$/;

function isInsideDir(baseDir, targetPath) {
  const base = path.resolve(baseDir);
  const full = path.resolve(targetPath);
  const rel = path.relative(base, full);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function issueUploadToken(uid) {
  const exp = Date.now() + UPLOAD_TOKEN_TTL_MS;
  const uidB64 = Buffer.from(String(uid), 'utf8').toString('base64url');
  const payload = `${uidB64}.${exp}`;
  const sig = crypto.createHmac('sha256', UPLOAD_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyUploadToken(token) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3) return null;
  const [uidB64, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  const expected = crypto.createHmac('sha256', UPLOAD_SECRET).update(`${uidB64}.${expStr}`).digest('base64url');
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const uid = Buffer.from(uidB64, 'base64url').toString('utf8');
    return UID_RE.test(uid) ? uid : null;
  } catch {
    return null;
  }
}

function verifyEd25519Auth(uid, nonce, pubKeyB64, sigB64, { isLogin = false } = {}) {
  if ((!isLogin && !UID_RE.test(uid)) || !nonce) return null;
  let pubRaw;
  let sigRaw;
  try {
    pubRaw = Buffer.from(String(pubKeyB64 || ''), 'base64');
    sigRaw = Buffer.from(String(sigB64 || ''), 'base64');
  } catch {
    return null;
  }
  if (pubRaw.length !== 32 || sigRaw.length !== 64) return null;
  try {
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, pubRaw]);
    const keyObj = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
    const subject = isLogin ? 'LOGIN' : uid;
    const msg = Buffer.from(`DLP-VOICE-AUTH-V1\n${subject}\n${nonce}`, 'utf8');
    if (!crypto.verify(null, msg, keyObj, sigRaw)) return null;
    const fingerprint = crypto.createHash('sha256').update(pubRaw).digest('hex');
    return { publicKey: pubRaw.toString('base64'), fingerprint };
  } catch {
    return null;
  }
}

function isOriginAllowed(origin, req) {
  if (!origin) return true;
  if (ALLOWED_CORS_ORIGINS.has(origin)) return true;
  if (/^https?:\/\/(tauri\.localhost|localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  if (origin === 'tauri://localhost') return true;
  const host = String(req?.headers?.host || '').trim();
  if (host) {
    try {
      const o = new URL(origin);
      if (o.host === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function corsHeadersFor(req) {
  const origin = req.headers.origin;
  const base = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://deadlockpersian.com https://deadlockpersian.ir http://92.42.207.96:48100 http://92.42.207.96:48080; media-src 'self' data: blob: https://deadlockpersian.com https://deadlockpersian.ir http://92.42.207.96:48100 http://92.42.207.96:48080; connect-src 'self' https://deadlockpersian.com wss://deadlockpersian.com https://sfu.deadlockpersian.com wss://sfu.deadlockpersian.com http://92.42.207.96:48100 ws://92.42.207.96:48100 http://92.42.207.96:48080 ws: wss:; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  };
  if (origin && isOriginAllowed(origin, req)) {
    base['Access-Control-Allow-Origin'] = origin;
    base['Vary'] = 'Origin';
    base['Access-Control-Allow-Headers'] = 'Content-Type, X-Upload-Token, X-Server-Id, X-Temp-Voice, X-Original-Name';
    base['Access-Control-Allow-Methods'] = 'GET, POST, HEAD, OPTIONS';
  }
  return base;
}

function parseRequestUrl(req) {
  const host = req.headers?.host;
  if (host !== undefined) {
    if (typeof host !== 'string' || !host || /[\s/\\@?#]/.test(host)) return null;
    try {
      return new URL(req.url || '/', `http://${host}`);
    } catch {
      return null;
    }
  }
  try {
    return new URL(req.url || '/', 'http://localhost');
  } catch {
    return null;
  }
}

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

// Apply any staged backup restore before opening SQLite
const STAGED_RESTORE_PATH = `${DB_PATH}.restore_tmp`;
if (fs.existsSync(STAGED_RESTORE_PATH)) {
  try {
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(`${DB_PATH}${suffix}`)) fs.unlinkSync(`${DB_PATH}${suffix}`);
    }
    fs.renameSync(STAGED_RESTORE_PATH, DB_PATH);
    console.log('[DLP Voice Server] Applied staged SQLite backup restore.');
  } catch (e) {
    console.error('[DLP Voice Server] Failed to apply staged restore:', e?.message || e);
  }
}

const store = createVoiceDb(DB_PATH);
const startedAt = Date.now();

// Bounded in-memory rate-limit & spam-guard maps (pruned every 5 minutes)
const uploadRateMap = new Map();
const steamRankRateMap = new Map();
const inviteRateMap = new Map();
const chatRateMap = new Map();
const chatDupMap = new Map();
const channelSlowmodeMap = new Map();
const typingRateMap = new Map();
const reportRateMap = new Map();
const soundCooldownMap = new Map();
const recoveryRateMap = new Map();
const recoveryGlobalRateMap = new Map();
const loginRateMap = new Map();
const pwChangeRateMap = new Map();
const registerRateMap = new Map();
const registerPenaltyMap = new Map();
const voiceJoinRateMap = new Map();
const voiceStateRateMap = new Map();
const presenceRateMap = new Map();
const sfuRefreshRateMap = new Map();
const rtcSignalRateMap = new Map();
const screenSignalRateMap = new Map();
const iceRefreshRateMap = new Map();
const whisperStartRateMap = new Map();
const screenStartRateMap = new Map();
const ssReactRateMap = new Map();
const ssDrawRateMap = new Map();
const profileRateMap = new Map();
const friendReqRateMap = new Map();
const pokeRateMap = new Map();
const lfgRateMap = new Map();
const uploadTokRateMap = new Map();
const supportAlertRateMap = new Map();
const feedbackRateMap = new Map();

const USER_UPLOAD_QUOTA_BYTES = 32 * 1024 * 1024;
const LARGE_UPLOAD_MAX_BYTES = 200 * 1024 * 1024;
const BOT_AUDIO_QUOTA_BYTES = 32 * 1024 * 1024;
const TEMP_UPLOAD_TTL_MS = 2 * 60 * 60 * 1000;
const TEMP_UPLOAD_MIN_GRACE_MS = 5 * 60 * 1000;
const LEGACY_BOT_AUDIO_OWNER = {
  'doormans-servant.mp3': 'door',
  'rems-jukebox.mp3': 'rem',
};

function checkRegisterBackoff(ip) {
  const key = `ip:${ip}`;
  const now = Date.now();
  const pen = registerPenaltyMap.get(key);
  if (pen && pen.until > now) {
    const mins = Math.max(1, Math.ceil((pen.until - now) / 60_000));
    return { allowed: false, message: `Too many new accounts from this IP. Try again in ${mins}m.` };
  }
  const ok = checkSlidingRateLimit(registerRateMap, key, 3, 10 * 60_000);
  if (!ok) {
    const strikes = Math.min(9, (pen?.strikes || 0) + 1);
    const lockMs = Math.min(24 * 60 * 60_000, 5 * 60_000 * (2 ** (strikes - 1)));
    registerPenaltyMap.set(key, { strikes, until: now + lockMs, ts: now });
    const mins = Math.ceil(lockMs / 60_000);
    return { allowed: false, message: `Account creation limit hit. Wait ${mins}m before creating another account.` };
  }
  return { allowed: true };
}

function botAudioOwnerOf(filename) {
  if (LEGACY_BOT_AUDIO_OWNER[filename]) return LEGACY_BOT_AUDIO_OWNER[filename];
  const m = /^bot-([a-z0-9_-]{2,24})-[a-f0-9]+\./i.exec(String(filename || ''));
  return m ? m[1].toLowerCase() : '';
}

function listBotAudioFilesOnDisk(botId) {
  const cleanId = String(botId || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!fs.existsSync(BOT_AUDIO_DIR)) return { files: [], totalBytes: 0, quotaBytes: BOT_AUDIO_QUOTA_BYTES };
  const files = [];
  let totalBytes = 0;
  for (const name of fs.readdirSync(BOT_AUDIO_DIR)) {
    if (!BOT_AUDIO_RE.test(name)) continue;
    const owner = botAudioOwnerOf(name);
    if (cleanId && owner !== cleanId) continue;
    const full = path.join(BOT_AUDIO_DIR, name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      totalBytes += st.size;
      files.push({ filename: name, url: `bot-audio/${name}`, size: st.size, bot_id: owner, mtime: st.mtimeMs });
    } catch {}
  }
  files.sort((a, b) => b.mtime - a.mtime);
  return { files, totalBytes, quotaBytes: BOT_AUDIO_QUOTA_BYTES };
}

function cleanupExpiredTempUploads() {
  try {
    const expired = store.listExpiredTempUploads(Date.now(), TEMP_UPLOAD_MIN_GRACE_MS);
    for (const filename of expired) {
      if (UPLOAD_FILE_RE.test(filename)) {
        const full = path.join(UPLOADS_DIR, filename);
        if (isInsideDir(UPLOADS_DIR, full)) {
          try { fs.unlinkSync(full); } catch {}
        }
      }
      store.deleteUploadMeta(filename);
    }
  } catch {}
}
cleanupExpiredTempUploads();
setInterval(cleanupExpiredTempUploads, 2 * 60_000).unref?.();

function pruneRateMap(map, maxAgeMs) {
  const cutoff = Date.now() - maxAgeMs;
  for (const [k, v] of map.entries()) {
    if (Array.isArray(v)) {
      const kept = v.filter((t) => t > cutoff);
      if (kept.length === 0) map.delete(k);
      else map.set(k, kept);
    } else if (v && typeof v === 'object') {
      if ((v.ts || 0) < cutoff) map.delete(k);
    } else if (Number(v) < cutoff) {
      map.delete(k);
    }
  }
}

setInterval(() => {
  pruneRateMap(uploadRateMap, 120_000);
  pruneRateMap(steamRankRateMap, 120_000);
  pruneRateMap(inviteRateMap, 120_000);
  pruneRateMap(chatRateMap, 180_000);
  pruneRateMap(chatDupMap, 60_000);
  pruneRateMap(channelSlowmodeMap, 3_600_000);
  pruneRateMap(typingRateMap, 30_000);
  pruneRateMap(reportRateMap, 600_000);
  pruneRateMap(soundCooldownMap, 180_000);
  pruneRateMap(recoveryRateMap, 600_000);
  pruneRateMap(recoveryGlobalRateMap, 60_000);
  pruneRateMap(loginRateMap, 600_000);
  pruneRateMap(pwChangeRateMap, 600_000);
  pruneRateMap(registerRateMap, 10 * 60_000);
  pruneRateMap(registerPenaltyMap, 24 * 60 * 60_000);
  pruneRateMap(voiceJoinRateMap, 30_000);
  pruneRateMap(voiceStateRateMap, 10_000);
  pruneRateMap(presenceRateMap, 10_000);
  pruneRateMap(sfuRefreshRateMap, 60_000);
  pruneRateMap(ssReactRateMap, 10_000);
  pruneRateMap(ssDrawRateMap, 5_000);
  pruneRateMap(profileRateMap, 60_000);
  pruneRateMap(friendReqRateMap, 120_000);
  pruneRateMap(pokeRateMap, 30_000);
  pruneRateMap(lfgRateMap, 120_000);
  pruneRateMap(uploadTokRateMap, 120_000);
  pruneRateMap(feedbackRateMap, 3_600_000);
  pruneRateMap(rtcSignalRateMap, 30_000);
  pruneRateMap(screenSignalRateMap, 30_000);
  pruneRateMap(iceRefreshRateMap, 60_000);
  pruneRateMap(whisperStartRateMap, 30_000);
  pruneRateMap(screenStartRateMap, 30_000);
  pruneRateMap(supportAlertRateMap, 30_000);
}, 5 * 60_000).unref?.();

function checkSlidingRateLimit(map, key, maxHits, windowMs) {
  const now = Date.now();
  const cutoff = now - windowMs;
  const arr = (map.get(key) || []).filter((t) => t > cutoff);
  if (arr.length >= maxHits) {
    map.set(key, arr);
    return false;
  }
  arr.push(now);
  map.set(key, arr);
  return true;
}

const FALLBACK_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function buildIceServers(uid) {
  const host = (process.env.DLP_TURN_HOST || '').trim();
  const port = (process.env.DLP_TURN_PORT || '3478').trim();
  const turnsPort = (process.env.DLP_TURNS_PORT || '443').trim();
  const secret = (process.env.DLP_TURN_SECRET || '').trim();
  if (host && secret) {
    const expiry = Math.floor(Date.now() / 1000) + 86400;
    const username = `${expiry}:${String(uid || 'anon').slice(0, 8)}`;
    const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
    return [
      { urls: `stun:${host}:${port}` },
      {
        urls: [
          `turn:${host}:${port}?transport=udp`,
          `turn:${host}:${port}?transport=tcp`,
          `turns:${host}:${turnsPort}?transport=tcp`,
        ],
        username,
        credential,
      },
    ];
  }
  return FALLBACK_ICE_SERVERS;
}

// Active authenticated connections: Map<uid, ClientSession>
const clients = new Map();
// Additional online device sessions for the same UID (chat/DMs/presence stay live; 1 voice session at a time)
const extraSessions = new Map();
const MAX_DEVICES_PER_UID = 5;
// Active P2P screen shares: Map<uid, StreamSession> (zero video bytes touch Node.js)
const activeStreams = new Map();
// All sockets (including pre-auth) for heartbeat
const allSockets = new Set();
const socketsByIp = new Map();
let botEngine = null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
};

const UPLOAD_FILE_RE = /^[a-f0-9-]{8,64}\.(png|jpg|jpeg|webp|gif|mp4|webm|ogg|mp3|wav|pdf|txt|zip|7z|rar)$/i;
const CHAT_ATTACHMENT_RE = /^\.\/uploads\/[a-f0-9-]{8,64}\.(png|jpg|jpeg|webp|gif|mp4|webm|ogg|mp3|wav|pdf|txt|zip|7z|rar)$/i;
const INLINE_SAFE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm', '.ogg', '.mp3', '.wav']);

function normalizeUploadUrl(raw) {
  const s = String(typeof raw === 'string' ? raw : (raw?.url || '')).trim();
  if (!s) return '';
  if (CHAT_ATTACHMENT_RE.test(s)) return s;
  const rel = s.match(/^(?:https?:\/\/[^/\s]+)?(?:\/voice)?\/uploads\/([a-f0-9-]{8,64}\.(?:png|jpg|jpeg|webp|gif|mp4|webm|ogg|mp3|wav|pdf|txt|zip|7z|rar))$/i);
  if (rel) return `./uploads/${rel[1]}`;
  return '';
}

function normalizeChatAttachment(raw) {
  const url = normalizeUploadUrl(raw);
  if (!url) return null;
  const filename = url.slice('./uploads/'.length);
  const ext = path.extname(filename).toLowerCase();
  const meta = store.getUploadMeta(filename);
  const isImg = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext);
  const isVid = ['.mp4', '.webm'].includes(ext);
  const isAud = ['.ogg', '.mp3', '.wav'].includes(ext);
  const kind = isImg ? 'image' : isVid ? 'video' : isAud ? 'audio' : 'file';
  const obj = typeof raw === 'object' && raw ? raw : {};
  const size = Math.max(0, Math.round(Number(meta?.size_bytes ?? obj.size ?? 0)));
  const name = String(obj.name || filename).replace(/[\r\n\t<>"]/g, '').trim().slice(0, 120) || filename;
  const mime = MIME[ext] || String(obj.mime || 'application/octet-stream').slice(0, 80);
  const expires_at = meta?.is_temp && meta?.expires_at ? Number(meta.expires_at) : (Number(obj.expires_at) || 0);
  if (!obj.name && !size && !expires_at && isImg) return url;
  return { url, name, size, mime, kind, ...(expires_at ? { expires_at } : {}) };
}

const UPLOAD_KIND_CAPS = {
  avatar: 2 * 1024 * 1024,
  banner: 3 * 1024 * 1024,
  chat: 4 * 1024 * 1024,
  file: 16 * 1024 * 1024,
  channel_banner: 6 * 1024 * 1024,
  emoji: 256 * 1024,
  sticker: 512 * 1024,
  soundboard: 400 * 1024,
  bot_audio: 16 * 1024 * 1024,
};

function detectMediaMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
    return { ext: 'png', mime: 'image/png', group: 'image' };
  }
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
    return { ext: 'jpg', mime: 'image/jpeg', group: 'image' };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp', group: 'image' };
  }
  if (buf.length >= 6) {
    const hdr6 = buf.subarray(0, 6).toString('ascii');
    if (hdr6 === 'GIF87a' || hdr6 === 'GIF89a') {
      return { ext: 'gif', mime: 'image/gif', group: 'image' };
    }
  }
  if (buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return { ext: 'mp4', mime: 'video/mp4', group: 'av' };
  }
  if (buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3) {
    return { ext: 'webm', mime: 'video/webm', group: 'av' };
  }
  if (buf.subarray(0, 4).toString('ascii') === 'OggS') {
    return { ext: 'ogg', mime: 'audio/ogg', group: 'audio' };
  }
  if (buf.subarray(0, 3).toString('ascii') === 'ID3' || (buf[0] === 0xFF && (buf[1] === 0xFB || buf[1] === 0xF3 || buf[1] === 0xF2))) {
    return { ext: 'mp3', mime: 'audio/mpeg', group: 'audio' };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE') {
    return { ext: 'wav', mime: 'audio/wav', group: 'audio' };
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { ext: 'pdf', mime: 'application/pdf', group: 'file' };
  }
  if (buf[0] === 0x50 && buf[1] === 0x4B && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)) {
    return { ext: 'zip', mime: 'application/zip', group: 'file' };
  }
  if (buf.length >= 6 && buf[0] === 0x37 && buf[1] === 0x7A && buf[2] === 0xBC && buf[3] === 0xAF && buf[4] === 0x27 && buf[5] === 0x1C) {
    return { ext: '7z', mime: 'application/x-7z-compressed', group: 'file' };
  }
  if (buf.length >= 6 && buf[0] === 0x52 && buf[1] === 0x61 && buf[2] === 0x72 && buf[3] === 0x21 && buf[4] === 0x1A && buf[5] === 0x07) {
    return { ext: 'rar', mime: 'application/vnd.rar', group: 'file' };
  }
  return null;
}

function isMostlyTextBuffer(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return false;
  const sample = buf.subarray(0, Math.min(buf.length, 512));
  let bad = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0D && b < 0x20)) bad++;
  }
  return bad === 0;
}

function getUploadsTotalBytes() {
  if (!fs.existsSync(UPLOADS_DIR)) return 0;
  let total = 0;
  for (const name of fs.readdirSync(UPLOADS_DIR)) {
    const full = path.join(UPLOADS_DIR, name);
    try {
      const st = fs.statSync(full);
      if (st.isFile()) total += st.size;
    } catch {}
  }
  return total;
}

async function enforceUploadsQuota(maxMb) {
  const maxBytes = Math.max(10, Number(maxMb) || 250) * 1024 * 1024;
  let names;
  try {
    names = await fs.promises.readdir(UPLOADS_DIR);
  } catch {
    return;
  }
  const entries = [];
  let total = 0;
  for (const name of names) {
    if (!UPLOAD_FILE_RE.test(name)) continue;
    const full = path.join(UPLOADS_DIR, name);
    try {
      const st = await fs.promises.stat(full);
      if (st.isFile()) {
        entries.push({ full, size: st.size, mtimeMs: st.mtimeMs });
        total += st.size;
      }
    } catch {}
  }
  if (total <= maxBytes) return;
  entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const f of entries) {
    if (total <= maxBytes) break;
    try {
      await fs.promises.unlink(f.full);
      store.deleteUploadMeta(f.name);
      total -= f.size;
    } catch {}
  }
}

function getClientIp(req) {
  const raw = req.socket?.remoteAddress?.replace(/^::ffff:/, '') || 'unknown';
  if (TRUSTED_PROXIES.has(raw)) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
      const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }
  return raw;
}

function addExtraSession(client) {
  let set = extraSessions.get(client.uid);
  if (!set) { set = new Set(); extraSessions.set(client.uid, set); }
  while (set.size >= MAX_DEVICES_PER_UID - 1) {
    const oldest = set.values().next().value;
    if (!oldest) break;
    set.delete(oldest);
    oldest.conn.sendJson({ type: 'auth:replaced', message: 'Device session limit reached.' });
    oldest.conn.close(4009, 'Session limit');
  }
  set.add(client);
}

function removeExtraSession(client) {
  const set = extraSessions.get(client.uid);
  if (!set) return false;
  const had = set.delete(client);
  if (set.size === 0) extraSessions.delete(client.uid);
  return had;
}

function promoteVoiceSession(client) {
  const prev = clients.get(client.uid);
  if (!prev || prev === client) return;
  removeExtraSession(client);
  if (prev.channelId || activeStreams.has(prev.uid)) {
    clearWhisperTargets(prev);
    handleVoiceLeave(prev, true);
    prev.conn.sendJson({ type: 'voice:left', reason: 'moved_device', message: 'Voice moved to another device.' });
  }
  addExtraSession(prev);
  clients.set(client.uid, client);
}

function allUserSessions(uid) {
  const out = [];
  const primary = clients.get(uid);
  if (primary) out.push(primary);
  const extras = extraSessions.get(uid);
  if (extras) {
    for (const s of extras) out.push(s);
  }
  return out;
}

function invalidatePowerCache(uid) {
  for (const s of allUserSessions(uid)) {
    s._powerProfile = null;
  }
}

function invalidateAllPowerCaches() {
  for (const s of clients.values()) s._powerProfile = null;
  for (const set of extraSessions.values()) {
    for (const s of set) s._powerProfile = null;
  }
}

function getCachedPowerProfile(clientOrUid) {
  if (clientOrUid && typeof clientOrUid === 'object' && clientOrUid.uid) {
    if (!clientOrUid._powerProfile) {
      clientOrUid._powerProfile = store.getUserPowerProfile(clientOrUid.uid);
    }
    return clientOrUid._powerProfile;
  }
  return store.getUserPowerProfile(clientOrUid);
}

let _presenceTimer = null;
function encodeJsonFrame(obj) {
  return encodeFrame(0x01, Buffer.from(JSON.stringify(obj), 'utf8'));
}

function flushPresenceBroadcast() {
  if (_presenceTimer) {
    clearTimeout(_presenceTimer);
    _presenceTimer = null;
  }
  if (shuttingDown) return;
  const full = presenceSnapshot();
  const fullFrame = encodeJsonFrame({ type: 'presence:update', online: full });
  const viewCache = new Map();
  const canView = (uid, chId) => {
    if (!chId || chId === 'all' || chId === '9') return true;
    const k = `${uid}\0${chId}`;
    let v = viewCache.get(k);
    if (v === undefined) {
      const srvId = store.getChannelServerId(chId);
      if (srvId !== 'main' && !store.isGlobalAdmin(uid) && (!store.isServerMember(srvId, uid) || store.isServerBanned(srvId, uid))) {
        v = false;
      } else {
        v = store.evaluateChannelPerm(uid, chId, 'view') !== 'deny';
      }
      viewCache.set(k, v);
    }
    return v;
  };
  const sendTo = (c) => {
    let needsFilter = false;
    for (const item of full) {
      if (item.channel_id && !canView(c.uid, item.channel_id)) {
        needsFilter = true;
        break;
      }
    }
    if (!needsFilter) {
      c.conn.sendEncoded(fullFrame);
    } else {
      const online = full.map((item) => (item.channel_id && !canView(c.uid, item.channel_id) ? { ...item, channel_id: null } : item));
      c.conn.sendJson({ type: 'presence:update', online });
    }
  };
  for (const c of clients.values()) sendTo(c);
  for (const set of extraSessions.values()) {
    for (const c of set) sendTo(c);
  }
}

function broadcastPresenceSoon() {
  if (shuttingDown) return;
  if (_presenceTimer) return;
  _presenceTimer = setTimeout(() => {
    _presenceTimer = null;
    try { flushPresenceBroadcast(); } catch {}
  }, 50);
  _presenceTimer.unref?.();
}

function broadcast(msg, filterFn) {
  if (shuttingDown) return;
  if (msg && msg.type === 'presence:update' && !filterFn) {
    broadcastPresenceSoon();
    return;
  }
  const frameBuf = encodeJsonFrame(msg);
  for (const c of clients.values()) {
    if (!filterFn || filterFn(c)) c.conn.sendEncoded(frameBuf);
  }
  for (const set of extraSessions.values()) {
    for (const c of set) {
      if (!filterFn || filterFn(c)) c.conn.sendEncoded(frameBuf);
    }
  }
}

function serverAllChatKey(serverId = 'main') {
  const sid = String(serverId || 'main').trim() || 'main';
  return sid === 'main' ? 'all' : `all:${sid}`;
}

function serverIdFromAllChatKey(chId) {
  const s = String(chId || '');
  if (s === 'all') return 'main';
  if (s.startsWith('all:')) return s.slice(4) || 'main';
  return '';
}

function resolveIncomingChatChannelId(client, rawChId) {
  const s = String(rawChId || 'all');
  if (s === 'all') return serverAllChatKey(getClientViewingServerId(client));
  return s;
}

function toClientChatChannelId(dbChId) {
  const s = String(dbChId || '');
  return s.startsWith('all:') ? 'all' : s;
}

function broadcastChannel(channelId, msg, extraFilter) {
  const chId = String(channelId || '');
  if (chId.startsWith('dm:')) {
    const parts = parseDmChannel(chId);
    if (!parts) return;
    const [a, b] = parts;
    broadcast(msg, (c) => (c.uid === a || c.uid === b) && (!extraFilter || extraFilter(c)));
    return;
  }
  const allSid = serverIdFromAllChatKey(chId);
  if (allSid) {
    const clientMsg = allSid === 'main' ? msg : {
      ...msg,
      ...(msg.channel_id ? { channel_id: 'all' } : {}),
      ...(msg.message ? { message: { ...msg.message, channel_id: 'all' } } : {}),
    };
    broadcast(clientMsg, (c) => getClientViewingServerId(c) === allSid && (!extraFilter || extraFilter(c)));
    return;
  }
  broadcast(msg, (c) => canAccessChannelChat(c, chId) && (!extraFilter || extraFilter(c)));
}

function presenceSnapshot(viewerUid = '') {
  const now = Date.now();
  const list = [];
  for (const c of clients.values()) {
    const perms = getCachedPowerProfile(c);
    const rolePriority = Boolean(perms.prioritySpeaker || perms.owner);
    const hasPriority = Boolean((rolePriority && !c.priorityRevoked) || c.priorityGranted);
    const timedOut = Number(c.timeoutUntil || 0) > now;
    const enforcedMuted = Boolean(c.muted || c.serverMuted || c.serverDeafened || timedOut);
    const enforcedDeafened = Boolean(c.deafened || c.serverDeafened);
    if (c._storedLifetimeSec === undefined) {
      c._storedLifetimeSec = store.getUserLifetimeSeconds ? store.getUserLifetimeSeconds(c.uid) : 0;
    }
    const storedLife = c._storedLifetimeSec;
    const sessionSec = Math.max(0, Math.floor((now - Number(c.connectedAt || now)) / 1000));
    const visChannel = (viewerUid && c.channelId && c.channelId !== 'all' && c.channelId !== '9' &&
      store.evaluateChannelPerm(viewerUid, c.channelId, 'view') === 'deny')
      ? null
      : c.channelId;
    list.push({
      uid: c.uid,
      channel_id: visChannel,
      muted: enforcedMuted,
      deafened: enforcedDeafened,
      has_mic: c.hasMic !== false,
      afk: c.afk,
      speaking: enforcedMuted ? false : c.speaking,
      client_type: c.clientType,
      connected_at: c.connectedAt,
      last_active_at: c.lastActivityAt || c.connectedAt,
      lifetime_connected_sec: storedLife + sessionSec,
      priority_speaker: hasPriority,
      priority_active: Boolean(hasPriority && c.priorityActive),
      server_muted: Boolean(c.serverMuted),
      server_deafened: Boolean(c.serverDeafened),
      timeout_until: Number(c.timeoutUntil || 0),
      status_mode: c.statusMode || 'online',
      activity: c.activity || {},
      is_streaming: activeStreams.has(c.uid),
    });
  }
  if (botEngine) {
    for (const botEntry of botEngine.getPresenceEntries()) {
      list.push(botEntry);
    }
  }
  // Show seeded test users (test_seed_*) as online without scanning the full users table.
  const seenUids = new Set(list.map((x) => x.uid));
  const seedUids = store.listSeedTestUsers ? store.listSeedTestUsers() : [];
  for (const sUid of seedUids) {
    if (seenUids.has(sUid)) continue;
    list.push({
      uid: sUid,
      channel_id: null,
      muted: false,
      deafened: false,
      has_mic: true,
      afk: sUid === 'test_seed_08' || sUid === 'test_seed_17',
      speaking: false,
      client_type: 'desktop',
      connected_at: now,
      last_active_at: now,
      lifetime_connected_sec: 0,
      priority_speaker: false,
      priority_active: false,
      server_muted: false,
      server_deafened: false,
      timeout_until: 0,
      status_mode: (sUid === 'test_seed_08' || sUid === 'test_seed_17') ? 'afk' : (sUid === 'test_seed_03' ? 'dnd' : 'online'),
      activity: {},
      is_streaming: false,
    });
  }
  return list;
}

function serializeStreams(viewerUid = '') {
  const viewerCh = viewerUid ? (clients.get(viewerUid)?.channelId || '') : '';
  if (!viewerCh) return [];
  const out = [];
  for (const s of activeStreams.values()) {
    if (String(s.channelId) !== String(viewerCh)) continue;
    if (s.channelId !== 'all' && s.channelId !== '9' &&
        store.evaluateChannelPerm(viewerUid, s.channelId, 'view') === 'deny') {
      continue;
    }
    out.push({
      uid: s.uid,
      nickname: s.nickname,
      channel_id: s.channelId,
      width: s.width,
      height: s.height,
      fps: s.fps,
      has_audio: Boolean(s.hasAudio),
      voice_muted_for_viewers: Boolean(s.voiceMutedForViewers),
      started_at: s.startedAt,
      watcher_count: s.watchers.size,
    });
  }
  return out;
}

function broadcastScreenState(channelId = null) {
  const filterCh = channelId ? String(channelId) : null;
  for (const c of clients.values()) {
    if (filterCh && String(c.channelId || '') !== filterCh) continue;
    c.conn.sendJson({ type: 'screen:state', streams: serializeStreams(c.uid) });
  }
  for (const set of extraSessions.values()) {
    for (const c of set) {
      if (filterCh && String(c.channelId || '') !== filterCh) continue;
      c.conn.sendJson({ type: 'screen:state', streams: serializeStreams(c.uid) });
    }
  }
}

function stopScreenShare(uid, { reason = 'stopped', broadcastState = true } = {}) {
  const stream = activeStreams.get(uid);
  if (!stream) return false;
  const chId = stream.channelId;
  activeStreams.delete(uid);
  for (const watcherUid of stream.watchers) {
    const w = clients.get(watcherUid);
    if (w) {
      w.conn.sendJson({ type: 'screen:stopped', streamer_uid: uid, reason });
    }
  }
  stream.watchers.clear();
  if (broadcastState) {
    broadcastScreenState(chId);
    if (chId) {
      const remaining = [...clients.values()].filter((c) => c.channelId === chId);
      reconcileShedState(chId, remaining.length, channelHasScreenShare(chId));
      broadcastRoomTopology(chId);
    }
  }
  return true;
}

function removeWatcherFromAllStreams(watcherUid) {
  const touchedChannels = new Set();
  for (const stream of activeStreams.values()) {
    if (stream.watchers.delete(watcherUid)) {
      touchedChannels.add(stream.channelId);
      const streamer = clients.get(stream.uid);
      if (streamer) {
        streamer.conn.sendJson({ type: 'screen:watcher_left', watcher_uid: watcherUid });
      }
    }
  }
  for (const chId of touchedChannels) broadcastScreenState(chId);
}

function flushClientTelemetry(client) {
  if (!client) return;
  const p = client._pendingPing;
  const t = client._pendingTelemetry;
  if (!p && !t) return;
  client._pendingPing = null;
  client._pendingTelemetry = null;
  try {
    if (t && t.voiceSessionId) {
      store.updateVoiceSessionTelemetry(t.voiceSessionId, t.payload);
    }
    if (p && p.userSessionId) {
      store.updateUserSessionPing(p.userSessionId, p.payload);
    }
  } catch {}
}

function flushAllPendingTelemetry() {
  const batch = [];
  const collect = (c) => {
    if (c._pendingPing || c._pendingTelemetry) {
      batch.push({ ping: c._pendingPing, telemetry: c._pendingTelemetry });
      c._pendingPing = null;
      c._pendingTelemetry = null;
    }
  };
  for (const c of clients.values()) collect(c);
  for (const set of extraSessions.values()) {
    for (const c of set) collect(c);
  }
  if (!batch.length) return;
  try {
    store.db.exec('BEGIN');
    for (const item of batch) {
      if (item.telemetry && item.telemetry.voiceSessionId) {
        store.updateVoiceSessionTelemetry(item.telemetry.voiceSessionId, item.telemetry.payload);
      }
      if (item.ping && item.ping.userSessionId) {
        store.updateUserSessionPing(item.ping.userSessionId, item.ping.payload);
      }
    }
    store.db.exec('COMMIT');
  } catch {
    try { store.db.exec('ROLLBACK'); } catch {}
  }
}

function syncEffectiveVoiceMod(client, serverId = null) {
  if (!client?.uid) return { changed: false };
  const prevMuted = Boolean(client.serverMuted);
  const prevDeaf = Boolean(client.serverDeafened);
  const prevTimeout = Number(client.timeoutUntil || 0);
  const now = Date.now();
  const prevTimeoutActive = prevTimeout > now;

  const globalUser = store.getUser(client.uid);
  if (globalUser) {
    client.websiteLinked = Boolean(globalUser.website_linked);
  }
  const member = (serverId && typeof store.getServerMember === 'function')
    ? store.getServerMember(serverId, client.uid)
    : null;

  const nextMuted = Boolean(globalUser?.server_muted || member?.server_muted);
  const nextDeaf = Boolean(globalUser?.server_deafened || member?.server_deafened);
  const nextTimeout = Math.max(Number(globalUser?.timeout_until || 0), Number(member?.timeout_until || 0));

  client.serverMuted = nextMuted;
  client.serverDeafened = nextDeaf;
  client.timeoutUntil = nextTimeout;
  const nextTimeoutActive = nextTimeout > now;

  if (nextDeaf) {
    client.deafened = true;
    client.muted = true;
    client.speaking = false;
  } else if (nextMuted || nextTimeoutActive) {
    client.muted = true;
    client.speaking = false;
  }
  if (nextMuted || nextDeaf || nextTimeoutActive) {
    clearWhisperTargets(client);
  }

  const changed = (
    prevMuted !== nextMuted ||
    prevDeaf !== nextDeaf ||
    prevTimeout !== nextTimeout ||
    prevTimeoutActive !== nextTimeoutActive
  );
  return {
    changed,
    serverMuted: nextMuted,
    serverDeafened: nextDeaf,
    timeoutUntil: nextTimeout,
    prevTimeoutActive,
    nextTimeoutActive,
  };
}

function cancelSoloSfuTimer(channelId) {
  const key = String(channelId || '');
  const timer = soloSfuTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    soloSfuTimers.delete(key);
  }
}

function reconcileShedState(channelId, memberCount, hasShare = false) {
  if (!channelId) return;
  const mustUseSfuForShare = hasShare && memberCount >= SFU_SCREEN_THRESHOLD;
  if (memberCount <= 1 || memberCount >= 5 || mustUseSfuForShare) {
    shedChannels.delete(channelId);
  } else if (sfuShedActive && memberCount >= 2 && memberCount <= 4 && !mustUseSfuForShare) {
    shedChannels.add(channelId);
  }
}

function enterVoiceChannel(client, chId, opts = {}) {
  if (!client || !chId) return false;
  const targetChId = String(chId);
  const chServerId = opts.serverId || getChannelServerId(targetChId);
  cancelSoloSfuTimer(targetChId);

  handleVoiceLeave(client, true, {
    skipReconcile: true,
    skipPresence: true,
    skipModReset: true,
    disconnectReason: opts.leaveReason,
  });

  client.channelId = targetChId;
  client.voiceServerId = chServerId;
  client.speaking = false;
  if (opts.afk) client.afk = true;

  const mod = syncEffectiveVoiceMod(client, chServerId);
  if (mod.changed) {
    client.conn.sendJson({
      type: 'voice:mod_enforced',
      server_muted: mod.serverMuted,
      server_deafened: mod.serverDeafened,
      timeout_until: mod.timeoutUntil,
      by_name: opts.modByName || 'Server',
    });
  }

  const peers = [...clients.values()].filter((c) => c.channelId === targetChId && c.uid !== client.uid);
  const members = [client, ...peers];
  reconcileShedState(targetChId, members.length, channelHasScreenShare(targetChId));
  const useSfu = computeRoomTopology(members.length, targetChId, members).topology === 'sfu';
  try {
    client.voiceSessionId = store.openVoiceSession({
      uid: client.uid,
      server_id: chServerId,
      channel_id: targetChId,
      transport: useSfu ? 'sfu' : 'p2p',
    });
  } catch {}

  sendVoiceJoinAndTopology(client, targetChId, peers);
  if (opts.toastMsg) client.conn.sendJson({ type: 'toast', message: opts.toastMsg });
  if (opts.autoAfkPayload) client.conn.sendJson(opts.autoAfkPayload);
  if (!opts.skipPresence) broadcastPresenceSoon();
  botEngine?.onUserVoiceChanged(client.uid, targetChId);
  if (!opts.skipReconcile) reconcileAutoLobbies();
  return true;
}

function moveHumanToChannel(target, chId, toastMsg = '') {
  if (!target || target.channelId === chId) return false;
  return enterVoiceChannel(target, chId, { toastMsg, leaveReason: 'server_switch' });
}

function clearWhisperTargets(client) {
  if (!client.whisperTargets || client.whisperTargets.size === 0) return;
  for (const targetUid of client.whisperTargets) {
    const target = clients.get(targetUid);
    if (target) {
      target.conn.sendJson({ type: 'whisper:ended', from_uid: client.uid });
    }
  }
  client.whisperTargets.clear();
}

function channelHasScreenShare(channelId) {
  if (!channelId) return false;
  for (const s of activeStreams.values()) {
    if (s.channelId === channelId) return true;
  }
  return false;
}

function getActiveSfuUserCount() {
  let count = 0;
  for (const c of clients.values()) {
    if (c.channelId && c.roomTopology === 'sfu') count++;
  }
  return count;
}

function runSfuShedWave(limit = 2) {
  const roomMap = new Map();
  for (const c of clients.values()) {
    if (!c.channelId) continue;
    let list = roomMap.get(c.channelId);
    if (!list) { list = []; roomMap.set(c.channelId, list); }
    list.push(c);
  }
  const candidates = [];
  for (const [id, members] of roomMap.entries()) {
    if (members.length <= 1) {
      shedChannels.delete(id);
      continue;
    }
    candidates.push({
      id,
      memberCount: members.length,
      allSfuCapable: members.every((m) => Boolean(m.sfuCapable)),
      hasShare: channelHasScreenShare(id),
      topology: members.some((m) => m.roomTopology === 'sfu') ? 'sfu' : 'mesh',
    });
  }
  const picked = shedController.pickRoomsToShed(candidates, limit);
  if (!picked.length) return 0;
  for (const chId of picked) {
    const prevSfuMembers = (roomMap.get(chId) || []).filter((m) => m.roomTopology === 'sfu');
    shedChannels.add(chId);
    broadcastRoomTopology(chId);
    for (const m of prevSfuMembers) {
      if (m.roomTopology !== 'sfu') removeLiveKitParticipant(chId, m.uid);
    }
  }
  console.log(`[SFU shed] Shed ${picked.length} room(s) to P2P: ${picked.join(', ')} (${shedController.getState().reason})`);
  return picked.length;
}

function sampleSfuHealth({ allowWave = true } = {}) {
  const metrics = { ...readHostMetrics(), sfuUsers: getActiveSfuUserCount() };
  const res = shedController.sample(metrics);
  const prev = sfuShedActive;
  sfuShedActive = res.active;
  if (prev !== sfuShedActive) {
    console.log(`[SFU shed] ${sfuShedActive ? 'ACTIVATED' : 'CLEARED'} (${res.reason || 'healthy'}) cpu=${metrics.cpuPct}% tx=${metrics.txMbps}Mbps mem=${metrics.memAvailMb}MB sfuUsers=${metrics.sfuUsers}`);
  }
  const now = Date.now();
  if (allowWave && res.shouldShedWave && now - lastShedWaveAt >= 10_000) {
    lastShedWaveAt = now;
    runSfuShedWave(2);
  }
  return res;
}

function canClientPublishInChannel(client, channelId) {
  if (!client || !channelId) return false;
  if (client.serverMuted || client.serverDeafened) return false;
  if (Number(client.timeoutUntil || 0) > Date.now()) return false;
  return store.evaluateChannelPerm(client.uid, channelId, 'speak') !== 'deny';
}

function topologyForClient(baseTopology, client, channelId) {
  if (baseTopology.topology !== 'sfu' || !SFU_ENABLED || !client?.uid) {
    if (client) client.roomTopology = 'mesh';
    return baseTopology;
  }
  client.roomTopology = 'sfu';
  const sfuRoom = `ch_${String(channelId)}`;
  return {
    ...baseTopology,
    sfu_room: sfuRoom,
    ttl_sec: LK_DEFAULT_TTL_SEC,
    sfu_token: mintLiveKitToken({
      userId: client.uid,
      displayName: client.nickname,
      roomId: sfuRoom,
      canPublish: canClientPublishInChannel(client, channelId),
      canSubscribe: !client.serverDeafened,
      ttlSec: LK_DEFAULT_TTL_SEC,
    }),
  };
}

function computeRoomTopology(memberCount, channelId = null, members = null) {
  const ch = channelId ? store.getChannelById(channelId) : null;
  const isMusic = Boolean(ch && /music/i.test(String(ch.name || '')));
  const defaultBps = Number(store.getServerConfig().default_bitrate_bps) || 48000;
  const baseBitrate = Number(ch?.bitrate || (isMusic ? 96000 : defaultBps)) || defaultBps;
  const roomMembers = Array.isArray(members)
    ? members
    : (channelId ? [...clients.values()].filter((c) => c.channelId === channelId) : []);
  const allSfuCapable = roomMembers.length >= 2 && roomMembers.every((m) => Boolean(m.sfuCapable));
  const hasShare = channelHasScreenShare(channelId);
  const mustUseSfuForShare = hasShare && memberCount >= SFU_SCREEN_THRESHOLD;
  // Prevent a single sfu_capable:false client from downgrading a large (5+) or screen-sharing room to mesh.
  const protectSfuRoom = memberCount >= 5 || hasShare;

  // Pure function: read shedChannels without mutating it (reconcileShedState owns mutations).
  const isShedRoom = Boolean(channelId && shedChannels.has(channelId));
  const stayOnMeshDueToLoad = (isShedRoom || sfuShedActive) && memberCount <= 4 && !mustUseSfuForShare;
  const wantSfu = SFU_ENABLED && (allSfuCapable || protectSfuRoom) && !stayOnMeshDueToLoad;
  return {
    topology: wantSfu ? 'sfu' : 'mesh',
    peer_count: memberCount,
    recommended_bitrate_bps: isMusic
      ? Math.max(baseBitrate, 96000)
      : (wantSfu
        ? baseBitrate
        : (memberCount <= 6 ? baseBitrate : memberCount <= 10 ? Math.min(baseBitrate, 48000) : memberCount <= 16 ? Math.min(baseBitrate, 40000) : Math.min(baseBitrate, 32000))),
    sfu_threshold: sfuShedActive ? 5 : 2,
    sfu_shed_active: sfuShedActive,
    sfu_shed_reason: sfuShedActive ? shedController.getState().reason : '',
    sfu_screen_threshold: SFU_SCREEN_THRESHOLD,
    sfu_url: SFU_ENABLED ? SFU_URL : null,
    is_music: isMusic,
  };
}

function sendVoiceJoinAndTopology(joiningClient, channelId, peers) {
  const members = [joiningClient, ...peers];
  const baseTopology = computeRoomTopology(members.length, channelId, members);
  const allPeerUids = members.map((m) => m.uid);
  const chRow = store.getChannelById(channelId);
  const chServerId = chRow?.server_id || 'main';
  const srvRow = store.getServer(chServerId);
  joiningClient.conn.sendJson({
    type: 'voice:joined',
    channel_id: channelId,
    channel_name: chRow?.name || '',
    divider_style: chRow?.divider_style || '',
    server_id: chServerId,
    server_name: srvRow?.name || chServerId,
    voice_session_id: joiningClient.voiceSessionId || '',
    peers: peers.map((p) => p.uid),
    topology: topologyForClient(baseTopology, joiningClient, channelId),
  });
  joiningClient.conn.sendJson({ type: 'screen:state', streams: serializeStreams(joiningClient.uid) });
  for (const peer of peers) {
    peer.conn.sendJson({
      type: 'voice:peer_joined',
      channel_id: channelId,
      uid: joiningClient.uid,
      initiator: baseTopology.topology === 'sfu' ? false : peer.uid < joiningClient.uid,
    });
    peer.conn.sendJson({
      type: 'voice:topology',
      channel_id: channelId,
      peers: allPeerUids.filter((u) => u !== peer.uid),
      topology: topologyForClient(baseTopology, peer, channelId),
    });
  }
}

function broadcastRoomTopology(channelId, excludeUid = null) {
  const members = [...clients.values()].filter((c) => c.channelId === channelId);
  if (members.length === 0) {
    shedChannels.delete(channelId);
    return;
  }
  const baseTopology = computeRoomTopology(members.length, channelId, members);
  const allPeerUids = members.map((m) => m.uid);
  for (const m of members) {
    if (excludeUid && m.uid === excludeUid) continue;
    m.conn.sendJson({
      type: 'voice:topology',
      channel_id: channelId,
      peers: allPeerUids.filter((u) => u !== m.uid),
      topology: topologyForClient(baseTopology, m, channelId),
    });
  }
}

const HIDDEN_GLOBAL_ROLE_SET = new Set(HIDDEN_GLOBAL_ROLE_IDS);
const GLOBAL_ROLE_SET = new Set(GLOBAL_ROLE_IDS);
const SERVER_OVERVIEW_ALLOWED_KEYS = new Set(['server_name', 'name', 'welcome_message', 'community_rules', 'auto_afk_mins', 'auto_afk_channel_id', 'icon_url', 'name_style']);

function filterHiddenRolesForViewer(userObj, viewerIsGlobalAdmin) {
  if (!userObj || viewerIsGlobalAdmin || !Array.isArray(userObj.roles)) return userObj;
  const filtered = userObj.roles.filter((r) => !HIDDEN_GLOBAL_ROLE_SET.has(String(r)));
  if (filtered.length === userObj.roles.length) return userObj;
  return { ...userObj, roles: filtered };
}

function getClientViewingServerId(client) {
  return String(client?.viewingServerId || 'main').trim() || 'main';
}

function getChannelServerId(chId) {
  const id = String(chId || '').trim();
  if (!id) return 'main';
  const ch = store.getChannelById(id);
  return ch?.server_id ? String(ch.server_id) : 'main';
}

function broadcastToServer(serverId, msg, filterFn) {
  const sid = String(serverId || 'main').trim() || 'main';
  broadcast(msg, (c) => getClientViewingServerId(c) === sid && (!filterFn || filterFn(c)));
}

function buildServerPayload(client, serverId = 'main') {
  const uid = client.uid;
  const sid = String(serverId || 'main').trim() || 'main';
  const isGlobalAdmin = store.isGlobalAdmin(uid);
  const srv = store.getServer(sid);
  const rawUsers = sid === 'main'
    ? store.listUsers({ includePrivate: client.clientType === 'desktop' && isGlobalAdmin && canViewPrivateInfo(uid) })
    : store.listServerMembers(sid);
  const users = isGlobalAdmin ? rawUsers : rawUsers.map((u) => filterHiddenRolesForViewer(u, false));
  const memberUidSet = sid === 'main' ? null : new Set(rawUsers.map((u) => u.uid));
  const online = presenceSnapshot(uid).filter((entry) => {
    if (entry.uid === uid) return true;
    if (sid === 'main') return true;
    return Boolean(memberUidSet?.has(entry.uid));
  });
  const voiceServerId = client.voiceServerId || null;
  const messagesByCh = buildInitialMessages(client, sid);
  const pinsByCh = buildServerPins(client, sid);
  return {
    active_server_id: sid,
    voice_server_id: voiceServerId,
    voice_channel_server_name: (voiceServerId && voiceServerId !== sid)
      ? (store.getServer(voiceServerId)?.name || '')
      : '',
    server: srv,
    servers: store.listUserServers(uid),
    server_perms: store.getServerPermissions(uid, sid),
    channels: store.listChannels(sid),
    roles: store.listRoles(sid, { includeHiddenGlobal: isGlobalAdmin }),
    custom_emojis: store.listCustomEmojis(sid),
    messages_by_channel: messagesByCh,
    pins_by_channel: pinsByCh,
    users,
    online,
  };
}

function requireGlobalAdmin(client) {
  if (client.clientType !== 'desktop') {
    client.conn.sendJson({ type: 'error', error: 'Admin tools are desktop-only.', message: 'Admin tools are desktop-only.' });
    return false;
  }
  if (!store.isGlobalAdmin(client.uid)) {
    client.conn.sendJson({ type: 'error', error: 'Global admin permission required.', message: 'Global admin permission required.' });
    return false;
  }
  return true;
}

function requireServerPerm(client, permKey, serverId = null) {
  if (client.clientType !== 'desktop') {
    client.conn.sendJson({ type: 'error', error: 'Admin tools are desktop-only.', message: 'Admin tools are desktop-only.' });
    return false;
  }
  const sid = serverId || getClientViewingServerId(client);
  if (store.isGlobalAdmin(client.uid)) return true;
  const keys = Array.isArray(permKey) ? permKey : [permKey];
  if (keys.some((k) => k && store.hasServerPerm(client.uid, sid, k))) return true;
  client.conn.sendJson({ type: 'error', error: 'You do not have permission for that action.', message: 'You do not have permission for that action.' });
  return false;
}

function requireBotAccess(client, serverId = null) {
  if (client.clientType !== 'desktop') {
    client.conn.sendJson({ type: 'error', error: 'Admin tools are desktop-only.', message: 'Admin tools are desktop-only.' });
    return false;
  }
  // Global bot engine is shared on main; restrict mutations/control to Global Admins
  if (store.isGlobalAdmin(client.uid)) return true;
  client.conn.sendJson({ type: 'error', error: 'Global admin permission required for bot controls.', message: 'Global admin permission required for bot controls.' });
  return false;
}

function canViewPrivateInfo(uid) {
  const p = store.getUserPowerProfile(uid);
  return Boolean(p.owner || p.admin || p.manageServer || p.manageBans);
}

function validateRolePermGrant(actor, perms) {
  if (actor.owner || !perms || typeof perms !== 'object') return { ok: true };
  if (perms.owner) {
    return { ok: false, error: 'Only the Server Owner can grant owner permission.' };
  }
  const actorPow = Number(actor.power_level || 0);
  if (perms.power_level !== undefined && Number(perms.power_level || 0) >= actorPow) {
    return { ok: false, error: 'Cannot grant power_level >= your own.' };
  }
  const powerKeys = ['join_power', 'modify_power', 'kick_power', 'ban_power'];
  for (const k of powerKeys) {
    if (perms[k] !== undefined && Number(perms[k] || 0) > Number(actor[k] || 0)) {
      return { ok: false, error: `Cannot grant ${k} higher than your own.` };
    }
  }
  const metaSkip = new Set(['power_level', ...powerKeys, 'owner']);
  for (const [k, v] of Object.entries(perms)) {
    if (metaSkip.has(k)) continue;
    if (v && !actor[k]) {
      return { ok: false, error: `Cannot grant permission "${k}" that you do not hold.` };
    }
    if (k === 'kickBan' && v && !(actor.kick && actor.manageBans && actor.serverMute && actor.serverDeafen && actor.timeout && actor.warn && actor.purgeChat)) {
      return { ok: false, error: 'Cannot grant legacy kickBan alias without all expanded moderation permissions.' };
    }
  }
  return { ok: true };
}

function canAssignRoleDelta(actorUid, targetUid, nextRoleIds, srvId = 'main') {
  if (store.isGlobalAdmin(actorUid)) return true;
  const sid = String(srvId || 'main');
  const actor = store.getUserPowerProfile(actorUid);
  const actorIsOwner = sid === 'main' ? Boolean(actor.owner) : store.isServerOwner(actorUid, sid);
  const actorPow = Number(actor.power_level || 0);
  const serverRoles = store.listRoles(sid, { includeHiddenGlobal: false });
  const roleById = new Map(serverRoles.map((r) => [r.id, r]));
  const current = new Set((targetUid ? store.getUserRoles(targetUid) : []).filter((id) => roleById.has(id)));
  const next = new Set(nextRoleIds.map(String));
  // Reject adding any role that does not belong to this server
  for (const id of next) {
    if (!current.has(id) && !roleById.has(id)) return false;
  }
  for (const id of new Set([...current, ...next])) {
    if (current.has(id) === next.has(id)) continue;
    const role = roleById.get(id);
    if (!role) return false;
    if (id === '72' || id === `${sid}_owner` || role.scope === 'global' || role.permissions?.owner) {
      return false;
    }
    if (sid === 'main' && !actorIsOwner && Number(role.permissions?.power_level || 0) >= actorPow) {
      return false;
    }
    if (sid !== 'main' && !actorIsOwner && role.permissions?.manage_roles) {
      return false;
    }
  }
  return true;
}

function isSupportStaff(uid) {
  const roles = store.getUserRoles(uid);
  if (roles.some((r) => ['72', '15', '113', '112', '111', '106'].includes(String(r)))) return true;
  const p = store.getUserPowerProfile(uid);
  return Boolean(p.owner || p.admin || p.manageServer || p.move || p.kick);
}

function notifySupportStaff({ actorUid, actorName, reason, message }) {
  if (isSupportStaff(actorUid)) return;
  const rKey = `${actorUid}:${reason}`;
  if (!checkSlidingRateLimit(supportAlertRateMap, rKey, 1, 10_000)) return;
  const payload = {
    type: 'support:alert',
    from_uid: actorUid,
    from_name: actorName || 'User',
    reason,
    message: String(message || '').slice(0, 180),
    channel_id: '9',
    timestamp: Date.now(),
  };
  broadcast(payload, (c) => c.uid !== actorUid && isSupportStaff(c.uid));
}

function isAdminUser(uid) {
  const p = store.getUserPowerProfile(uid);
  return Boolean(
    p.owner || p.admin || p.manageServer || p.manageRoles || p.manageChannels ||
    p.manageBans || p.kick || p.move || p.manageInvites || p.manageBanners ||
    p.kickBan || p.moveUsers
  );
}

function broadcastAuditUpdate() {
  broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && store.isGlobalAdmin(c.uid));
}

function requireDesktopAdmin(client, permKey) {
  if (client.clientType !== 'desktop') {
    client.conn.sendJson({ type: 'error', message: 'Admin tools are desktop-only.' });
    return false;
  }
  const perms = store.getUserPowerProfile(client.uid);
  let allowed = Boolean(perms.owner || perms.admin);
  if (!allowed) {
    if (Array.isArray(permKey)) {
      allowed = permKey.some((k) => Boolean(perms[k]));
    } else if (permKey) {
      allowed = Boolean(perms[permKey]);
    } else {
      allowed = isAdminUser(client.uid);
    }
  }
  if (!allowed) {
    client.conn.sendJson({ type: 'error', message: 'Insufficient server permissions.' });
    return false;
  }
  return true;
}

function checkPowerHierarchy(client, targetUid, powerKey) {
  const actor = store.getUserPowerProfile(client.uid);
  if (actor.owner) return true;
  if (!targetUid || targetUid === client.uid) return true;
  const target = store.getUserPowerProfile(targetUid);
  if (target.owner) {
    client.conn.sendJson({ type: 'error', message: 'You cannot moderate the Server Owner.' });
    return false;
  }
  const actorPow = Number(actor[powerKey] || 0);
  const targetPow = Number(target.power_level || 0);
  if (actorPow < targetPow) {
    client.conn.sendJson({ type: 'error', message: `Insufficient ${powerKey} (${actorPow} < target power ${targetPow}).` });
    return false;
  }
  return true;
}

function buildInitialMessages(client, serverId = 'main') {
  const sid = String(serverId || 'main').trim() || 'main';
  const out = {};
  const allKey = serverAllChatKey(sid);
  if (canAccessChannelChat(client, allKey)) {
    out.all = store.getChannelMessages(allKey, 60).map((m) => (allKey === 'all' ? m : { ...m, channel_id: 'all' }));
  }
  const chs = store.listChannels(sid);
  for (const ch of chs) {
    if (ch.kind === 'divider' || ch.kind === 'voice' || ch.is_temp || ch.is_temp_generator) continue;
    if (!canAccessChannelChat(client, ch.id)) continue;
    out[ch.id] = store.getChannelMessages(ch.id, 60);
  }
  if (sid === 'main' && canAccessChannelChat(client, '9') && !out['9']) {
    out['9'] = store.getChannelMessages('9', 60);
  }
  return out;
}

function buildServerPins(client, serverId = 'main') {
  const sid = String(serverId || 'main').trim() || 'main';
  const out = {};
  const allKey = serverAllChatKey(sid);
  if (canAccessChannelChat(client, allKey)) {
    out.all = store.getChannelPins(allKey).map((p) => (allKey === 'all' ? p : { ...p, channel_id: 'all' }));
  }
  const chs = store.listChannels(sid);
  for (const ch of chs) {
    if (ch.kind === 'divider' || ch.kind === 'voice' || ch.is_temp || ch.is_temp_generator) continue;
    if (!canAccessChannelChat(client, ch.id)) continue;
    const p = store.getChannelPins(ch.id);
    if (p.length) out[ch.id] = p;
  }
  if (sid === 'main' && canAccessChannelChat(client, '9')) {
    const p9 = store.getChannelPins('9');
    if (p9.length) out['9'] = p9;
  }
  return out;
}

function dmChannelKey(a, b) {
  return a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`;
}

function parseDmChannel(channelId) {
  const s = String(channelId || '');
  if (!s.startsWith('dm:')) return null;
  const tokens = s.slice(3).match(/bot:[^:]+|[^:]+/g);
  return tokens && tokens.length === 2 ? tokens : null;
}

function isVoiceChannelId(channelId) {
  const chId = String(channelId || '');
  if (!chId || chId === 'all' || chId.startsWith('all:') || chId === '9' || chId.startsWith('dm:')) return false;
  const ch = store.getChannelById(chId);
  return Boolean(ch && ch.kind === 'voice');
}

function canAccessChannelChat(client, channelId) {
  if (!channelId) return false;
  const chId = String(channelId);
  const allSid = serverIdFromAllChatKey(chId);
  if (allSid) {
    if (allSid === 'main') return true;
    return store.isServerMember(allSid, client.uid) || store.isGlobalAdmin(client.uid);
  }
  if (chId === '9') return true;
  if (chId.startsWith('dm:')) {
    const parts = parseDmChannel(chId);
    return Boolean(parts && (parts[0] === client.uid || parts[1] === client.uid));
  }
  if (isVoiceChannelId(chId)) {
    return client.channelId === chId;
  }
  const chSrv = getChannelServerId(chId);
  if (chSrv !== 'main' && !store.isServerMember(chSrv, client.uid) && !store.isGlobalAdmin(client.uid)) {
    return false;
  }
  return store.evaluateChannelPerm(client.uid, chId, 'view') !== 'deny';
}

function sendBodyJson(req, res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...corsHeadersFor(req),
  });
  res.end(body);
}

function serveStaticFile(req, res, baseDir, relPath, cacheControl) {
  const cleanRel = String(relPath || '').replace(/^\/+/, '');
  const full = path.resolve(baseDir, cleanRel);
  if (!isInsideDir(baseDir, full) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    return false;
  }
  const ext = path.extname(full).toLowerCase();
  const cc = cacheControl || (ext === '.wasm' || ext === '.gz' || ext === '.woff2' || ext === '.json' ? 'public, max-age=86400' : 'no-cache');
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': cc,
    ...corsHeadersFor(req),
  });
  fs.createReadStream(full).pipe(res);
  return true;
}

async function fetchSteamRank(steamId) {
  const clean = String(steamId || '').replace(/\D/g, '');
  if (clean.length < 6) return { ok: false, error: 'Enter a valid numeric SteamID.' };
  const urls = [
    `https://deadlockpersian.com/v1/players/${clean}/rank`,
    `https://api.deadlock-api.com/v1/players/${clean}/rank`,
  ];
  let data = null;
  let lastErr = '';
  for (const url of urls) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'DLPHub-VoiceServer/1.0' } });
      clearTimeout(timer);
      if (r.ok) {
        data = await r.json();
        break;
      }
      lastErr = `HTTP ${r.status}`;
    } catch (e) {
      lastErr = e.message;
    }
  }
  if (!data) return { ok: false, error: `Rank lookup failed (${lastErr}).` };
  const raw = Number(data.rank ?? data.badge_level ?? data.tier ?? 0);
  const tier = raw >= 11 ? Math.min(10, Math.max(0, Math.floor(raw / 10) - 1)) : Math.min(10, Math.max(0, raw));
  const names = ['Initiate', 'Seeker', 'Acolyte', 'Sentinel', 'Mystic', 'Ritualist', 'Emissary', 'Oracle', 'Phantom', 'Ascendant', 'Eternus'];
  return {
    ok: true,
    steam_id: clean,
    tier,
    sgid: RANK_TIER_TO_SGID[tier] || '56',
    badge_name: data.badge_name || data.rank_name || names[tier],
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = parseRequestUrl(req);
    if (!url) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeadersFor(req));
      res.end();
      return;
    }

    const ip = getClientIp(req);

    if (url.pathname === '/api/health') {
      const rooms = new Set();
      for (const c of clients.values()) if (c.channelId) rooms.add(c.channelId);
      const shed = shedController.getState();
      return sendBodyJson(req, res, 200, {
        ok: true,
        version: '1.0.0',
        uptime_s: Math.floor((Date.now() - startedAt) / 1000),
        online_users: clients.size,
        voice_rooms: rooms.size,
        memory_mb: Math.round((process.memoryUsage().rss / 1048576) * 10) / 10,
        sfu_enabled: SFU_ENABLED,
        sfu_users: getActiveSfuUserCount(),
        sfu_shed_active: shed.active,
        sfu_shed_reason: shed.reason || null,
        shed_rooms: shedChannels.size,
        host_cpu_pct: shed.metrics.cpuPct,
        host_tx_mbps: shed.metrics.txMbps,
        host_mem_avail_mb: shed.metrics.memAvailMb,
      });
    }

    if (url.pathname === '/api/steam/rank' && req.method === 'POST') {
      if (!checkSlidingRateLimit(steamRankRateMap, `ip:${ip}`, 10, 60_000)) {
        return sendBodyJson(req, res, 429, { ok: false, error: 'Too many rank lookups. Please wait a minute.' });
      }
      const chunks = [];
      let received = 0;
      for await (const chunk of req) {
        received += chunk.length;
        if (received > 4096) {
          return sendBodyJson(req, res, 413, { ok: false, error: 'Request body too large.' });
        }
        chunks.push(chunk);
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const result = await fetchSteamRank(parsed.steam_id);
        return sendBodyJson(req, res, result.ok ? 200 : 400, result);
      } catch {
        return sendBodyJson(req, res, 400, { ok: false, error: 'Invalid JSON' });
      }
    }

    // Explicit allowlist of shared UI/worklet assets (never serves server libs or catalog.json)
    let relPath = url.pathname.replace(/^\/+/, '');
    try {
      relPath = decodeURIComponent(relPath);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json', ...corsHeadersFor(req) });
      res.end(JSON.stringify({ ok: false, error: 'Invalid URL encoding' }));
      return;
    }
    if (ALLOWLISTED_WEB_ASSETS.has(relPath) || ALLOWED_FONT_ASSET_RE.test(relPath) || ALLOWED_BANNER_ART_RE.test(relPath) || ALLOWED_WINTER_ART_RE.test(relPath)) {
      const cc = relPath.startsWith('fonts/') || relPath.startsWith('assets/banners/') || relPath.startsWith('assets/winter/') ? 'public, max-age=31536000, immutable' : (relPath.endsWith('.wasm') || relPath.endsWith('.gz') || relPath.endsWith('.json') ? 'public, max-age=86400' : 'no-cache');
      if (serveStaticFile(req, res, WEB_ASSETS_DIR, relPath, cc)) return;
    }

    // Safe bot ambient music serving (Range / 206 support for 24/7 synced looping)
    if (url.pathname.startsWith('/bot-audio/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const filename = url.pathname.slice('/bot-audio/'.length);
      if (!BOT_AUDIO_RE.test(filename)) {
        res.writeHead(400);
        res.end('Invalid filename');
        return;
      }
      const full = path.join(BOT_AUDIO_DIR, filename);
      if (!isInsideDir(BOT_AUDIO_DIR, full) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const stat = fs.statSync(full);
      const total = stat.size;
      const ext = path.extname(full).toLowerCase();
      const baseHeaders = {
        'Content-Type': MIME[ext] || 'audio/mpeg',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=86400',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        ...corsHeadersFor(req),
      };
      const range = req.headers.range;
      if (range && /^bytes=\d*-\d*$/i.test(range)) {
        const [rawStart, rawEnd] = range.replace(/^bytes=/i, '').split('-');
        let start = rawStart === '' ? 0 : parseInt(rawStart, 10);
        let end = rawEnd === '' ? total - 1 : parseInt(rawEnd, 10);
        if (rawStart === '' && rawEnd !== '') {
          start = Math.max(0, total - end);
          end = total - 1;
        }
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
          res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
          res.end();
          return;
        }
        end = Math.min(end, total - 1);
        res.writeHead(206, {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': end - start + 1,
        });
        if (req.method === 'HEAD') res.end();
        else fs.createReadStream(full, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, { ...baseHeaders, 'Content-Length': total });
      if (req.method === 'HEAD') res.end();
      else fs.createReadStream(full).pipe(res);
      return;
    }

    // Safe uploaded media serving (strict regex, path.relative guard, sandbox CSP, nosniff)
    if (url.pathname.startsWith('/uploads/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const filename = url.pathname.slice('/uploads/'.length);
      if (!UPLOAD_FILE_RE.test(filename)) {
        res.writeHead(400);
        res.end('Invalid filename');
        return;
      }
      const full = path.join(UPLOADS_DIR, filename);
      if (!isInsideDir(UPLOADS_DIR, full)) {
        res.writeHead(400);
        res.end('Invalid filename');
        return;
      }
      let st;
      try {
        st = await fs.promises.stat(full);
      } catch {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      if (!st.isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      const wantDownload = url.searchParams.get('download') === '1';
      const rawDlName = String(url.searchParams.get('name') || '').trim();
      const safeDlName = rawDlName
        .replace(/[^a-zA-Z0-9._ -]/g, '_')
        .replace(/^\.+/, '')
        .slice(0, 100) || filename;
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=604800',
        ...corsHeadersFor(req),
      };
      if (wantDownload || !INLINE_SAFE_EXTS.has(ext)) {
        headers['Content-Disposition'] = `attachment; filename="${safeDlName}"`;
      }
      const rangeHdr = req.headers.range;
      if (typeof rangeHdr === 'string' && /^bytes=\d*-\d*$/i.test(rangeHdr.trim()) && st.size > 0) {
        const [startStr, endStr] = rangeHdr.trim().slice(6).split('-');
        let start = startStr ? parseInt(startStr, 10) : Math.max(0, st.size - parseInt(endStr || '0', 10));
        let end = endStr ? parseInt(endStr, 10) : (st.size - 1);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= st.size || end < start) {
          res.writeHead(416, { 'Content-Range': `bytes */${st.size}`, ...headers });
          res.end();
          return;
        }
        end = Math.min(end, st.size - 1);
        headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
        headers['Content-Length'] = String(end - start + 1);
        res.writeHead(206, headers);
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(full, { start, end }).pipe(res);
        return;
      }
      headers['Content-Length'] = String(st.size);
      res.writeHead(200, headers);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(full).pipe(res);
      return;
    }

    // Public invite preview (guarded decodeURIComponent + rate limited)
    if (url.pathname.startsWith('/api/invite/') && req.method === 'GET') {
      if (!checkSlidingRateLimit(inviteRateMap, `ip:${ip}`, 30, 60_000)) {
        return sendBodyJson(req, res, 429, { valid: false, error: 'Too many requests.' });
      }
      let code;
      try {
        code = decodeURIComponent(url.pathname.slice('/api/invite/'.length)).trim();
      } catch {
        return sendBodyJson(req, res, 400, { valid: false, error: 'Malformed invite code.' });
      }
      const inv = store.getInvite(code);
      const cfg = store.getServerConfig();
      if (!inv) {
        return sendBodyJson(req, res, 404, { valid: false, code, error: 'Invite not found.' });
      }
      const ch = inv.channel_id ? store.getChannelById(inv.channel_id) : null;
      return sendBodyJson(req, res, 200, {
        valid: inv.valid,
        code: inv.code,
        serverName: cfg.server_name,
        channelName: ch ? ch.name : '',
        uses: inv.uses,
        maxUses: inv.max_uses,
        expiresAt: inv.expires_at,
      });
    }

    // Authenticated upload endpoint with HMAC upload token, magic-byte validation, dual rate limits & async I/O
    if (url.pathname === '/api/upload' && req.method === 'POST') {
      const tokenUid = verifyUploadToken(req.headers['x-upload-token']);
      if (!tokenUid) {
        return sendBodyJson(req, res, 401, { ok: false, error: 'Valid upload token required.' });
      }
      if (!store.hasUserRecord(tokenUid) || store.checkBan({ uid: tokenUid, ip })) {
        return sendBodyJson(req, res, 403, { ok: false, error: 'Account is not authorized to upload.' });
      }
      if (!checkSlidingRateLimit(uploadRateMap, `u:${tokenUid}`, 12, 60_000) ||
          !checkSlidingRateLimit(uploadRateMap, `ip:${ip}`, 20, 60_000)) {
        return sendBodyJson(req, res, 429, { ok: false, error: 'Upload rate limit exceeded.' });
      }
      const maxBodyBytes = 24 * 1024 * 1024;
      const chunks = [];
      let received = 0;
      try {
        for await (const chunk of req) {
          received += chunk.length;
          if (received > maxBodyBytes) {
            return sendBodyJson(req, res, 413, { ok: false, error: 'Upload body exceeds 24 MB limit.' });
          }
          chunks.push(chunk);
        }
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const kind = String(parsed.kind || 'chat').trim();
        const rawB64 = String(parsed.dataBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
        if (!rawB64) {
          return sendBodyJson(req, res, 400, { ok: false, error: 'Missing dataBase64 payload.' });
        }
        const cap = UPLOAD_KIND_CAPS[kind] || UPLOAD_KIND_CAPS.chat;
        const buf = Buffer.from(rawB64, 'base64');
        if (!buf.length) {
          return sendBodyJson(req, res, 400, { ok: false, error: 'Empty upload.' });
        }
        if (buf.length > cap) {
          return sendBodyJson(req, res, 413, { ok: false, error: `File exceeds ${Math.round(cap / 1024)} KB cap for '${kind}'.` });
        }
        const detected = detectMediaMagic(buf);
        if (!detected) {
          return sendBodyJson(req, res, 415, { ok: false, error: 'Unsupported or disallowed file signature.' });
        }
        if (kind === 'soundboard') {
          const perms = store.getUserPowerProfile(tokenUid);
          if (!perms.owner && !perms.admin && !perms.manageServer) {
            return sendBodyJson(req, res, 403, { ok: false, error: 'Server admin permission required for soundboard uploads.' });
          }
          if (detected.group !== 'audio' && detected.group !== 'av') {
            return sendBodyJson(req, res, 415, { ok: false, error: 'Soundboard clips must be OGG, MP3, WEBM, or MP4.' });
          }
        } else if (kind === 'bot_audio') {
          const perms = store.getUserPowerProfile(tokenUid);
          if (!perms.owner && !perms.admin && !perms.manageServer) {
            return sendBodyJson(req, res, 403, { ok: false, error: 'Server admin permission required for bot audio uploads.' });
          }
          if (detected.group !== 'audio' && detected.group !== 'av') {
            return sendBodyJson(req, res, 415, { ok: false, error: 'Bot music must be MP3, OGG, WAV, WEBM, or MP4.' });
          }
          const botId = String(parsed.botId || parsed.bot_id || 'dlp').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'dlp';
          const info = listBotAudioFilesOnDisk(botId);
          if (info.totalBytes + buf.length > BOT_AUDIO_QUOTA_BYTES) {
            const usedMb = (info.totalBytes / 1048576).toFixed(1);
            return sendBodyJson(req, res, 413, { ok: false, error: `Bot audio quota exceeded (${usedMb}/32 MB). Delete an old track first.` });
          }
          await fs.promises.mkdir(BOT_AUDIO_DIR, { recursive: true });
          const filename = `bot-${botId}-${crypto.randomUUID().slice(0, 8)}.${detected.ext}`;
          await fs.promises.writeFile(path.join(BOT_AUDIO_DIR, filename), buf);
          store.recordUploadMeta({ filename, owner_uid: tokenUid, size_bytes: buf.length, is_temp: 0, expires_at: 0, bot_id: botId });
          return sendBodyJson(req, res, 200, {
            ok: true,
            url: `bot-audio/${filename}`,
            filename,
            size: buf.length,
            mime: detected.mime,
            bot_id: botId,
            bot_bytes: info.totalBytes + buf.length,
            bot_quota_bytes: BOT_AUDIO_QUOTA_BYTES,
          });
        } else if (kind === 'emoji' || kind === 'sticker') {
          const perms = store.getUserPowerProfile(tokenUid);
          if (!perms.owner && !perms.admin && !perms.manageServer) {
            return sendBodyJson(req, res, 403, { ok: false, error: 'Server admin permission required for emojis and stickers.' });
          }
          if (detected.group !== 'image') {
            return sendBodyJson(req, res, 415, { ok: false, error: 'Only PNG, JPEG, WEBP, or GIF images are allowed.' });
          }
        } else if (kind === 'avatar' || kind === 'banner' || kind === 'chat' || kind === 'channel_banner') {
          if (detected.group !== 'image') {
            return sendBodyJson(req, res, 415, { ok: false, error: 'Only PNG, JPEG, WEBP, or GIF images are allowed.' });
          }
        } else if (kind === 'file') {
          const uUpload = store.getUser(tokenUid);
          const uRoles = Array.isArray(uUpload?.roles) ? uUpload.roles.map(String) : [];
          const canSendFiles = store.isGlobalAdmin(tokenUid) || Boolean(uUpload?.is_vip || uUpload?.is_vip_plus || uRoles.includes('320') || uRoles.includes('324'));
          if (!canSendFiles) {
            return sendBodyJson(req, res, 403, { ok: false, error: 'VIP membership is required to send files.' });
          }
        } else {
          return sendBodyJson(req, res, 400, { ok: false, error: 'Unknown upload kind.' });
        }
        const serverId = String(req.headers['x-server-id'] || url.searchParams.get('server_id') || parsed.server_id || 'main').trim() || 'main';
        const targetServer = store.getServer(serverId);
        if (!targetServer) {
          return sendBodyJson(req, res, 404, { ok: false, error: 'Server not found.' });
        }
        if (serverId !== 'main' && !store.isGlobalAdmin(tokenUid) && (!store.isServerMember(serverId, tokenUid) || store.isServerBanned(serverId, tokenUid))) {
          return sendBodyJson(req, res, 403, { ok: false, error: 'You are not a member of the target server.' });
        }
        const serverUsedBytes = store.getServerUploadUsageBytes(serverId);
        const serverQuotaBytes = Math.max(1, Number(targetServer.max_upload_mb || 50)) * 1024 * 1024;
        if (serverUsedBytes + buf.length > serverQuotaBytes) {
          return sendBodyJson(req, res, 413, { ok: false, error: 'Server upload quota exceeded.' });
        }
        const isTempVoice = Boolean(
          parsed.ephemeral ||
          String(req.headers['x-temp-voice'] || '') === '1' ||
          String(parsed.channel_kind || '') === 'voice'
        );
        const expiresAt = isTempVoice ? (Date.now() + TEMP_UPLOAD_TTL_MS) : 0;
        const userUsedBytes = store.getUserUploadBytes(tokenUid);
        if (!isTempVoice && userUsedBytes + buf.length > USER_UPLOAD_QUOTA_BYTES) {
          const leftMb = Math.max(0, (USER_UPLOAD_QUOTA_BYTES - userUsedBytes) / 1048576).toFixed(1);
          return sendBodyJson(req, res, 413, { ok: false, error: `Your 32 MB upload quota is full (${leftMb} MB left). Files over 32 MB use temporary 2h upload (up to 200 MB).` });
        }
        const origFileName = String(parsed.name || parsed.originalName || '').replace(/[\r\n\t<>"]/g, '').trim().slice(0, 120);
        const filename = `${crypto.randomUUID()}.${detected.ext}`;
        const fullPath = path.join(UPLOADS_DIR, filename);
        await fs.promises.writeFile(fullPath, buf);
        store.recordUploadMeta({ filename, owner_uid: tokenUid, size_bytes: buf.length, is_temp: isTempVoice ? 1 : 0, expires_at: expiresAt, bot_id: '', server_id: serverId, original_name: origFileName || filename, mime_type: detected.mime });
        enforceUploadsQuota(store.getServerConfig().uploads_max_mb).catch(() => {});
        return sendBodyJson(req, res, 200, {
          ok: true,
          url: `./uploads/${filename}`,
          filename,
          name: origFileName || filename,
          size: buf.length,
          mime: detected.mime,
          kind: detected.group === 'image' ? 'image' : detected.group === 'av' ? 'video' : detected.group === 'audio' ? 'audio' : 'file',
          temporary: isTempVoice,
          expires_at: expiresAt,
          used_bytes: isTempVoice ? userUsedBytes : (userUsedBytes + buf.length),
          quota_bytes: USER_UPLOAD_QUOTA_BYTES,
          server_id: serverId,
          server_used_bytes: serverUsedBytes + buf.length,
          server_quota_bytes: serverQuotaBytes,
        });
      } catch {
        return sendBodyJson(req, res, 400, { ok: false, error: 'Invalid upload JSON.' });
      }
    }

    // Streaming temporary large upload (up to 200 MB, auto-deleted in 1 hour, zero full-body RAM buffering)
    if (url.pathname === '/api/upload-large' && req.method === 'POST') {
      const tokenUid = verifyUploadToken(req.headers['x-upload-token']);
      if (!tokenUid) {
        return sendBodyJson(req, res, 401, { ok: false, error: 'Valid upload token required.' });
      }
      if (!store.hasUserRecord(tokenUid) || store.checkBan({ uid: tokenUid, ip })) {
        return sendBodyJson(req, res, 403, { ok: false, error: 'Account is not authorized to upload.' });
      }
      const uLarge = store.getUser(tokenUid);
      const uLargeRoles = Array.isArray(uLarge?.roles) ? uLarge.roles.map(String) : [];
      const isVipUploader = store.isGlobalAdmin(tokenUid) || Boolean(uLarge?.is_vip || uLarge?.is_vip_plus || uLargeRoles.includes('320') || uLargeRoles.includes('324'));
      const serverIdPre = String(req.headers['x-server-id'] || 'main').trim() || 'main';
      const targetSrvPre = store.getServer(serverIdPre);
      if (!targetSrvPre) {
        return sendBodyJson(req, res, 404, { ok: false, error: 'Server not found.' });
      }
      if (serverIdPre !== 'main' && !store.isGlobalAdmin(tokenUid) && (!store.isServerMember(serverIdPre, tokenUid) || store.isServerBanned(serverIdPre, tokenUid))) {
        return sendBodyJson(req, res, 403, { ok: false, error: 'You are not a member of the target server.' });
      }
      if (!checkSlidingRateLimit(uploadRateMap, `lg:${tokenUid}`, 4, 60_000) ||
          !checkSlidingRateLimit(uploadRateMap, `ip:${ip}`, 20, 60_000)) {
        return sendBodyJson(req, res, 429, { ok: false, error: 'Upload rate limit exceeded.' });
      }
      const maxTotalBytes = Math.max(250, Number(store.getServerConfig().uploads_max_mb) || 250) * 1024 * 1024;
      if (getUploadsTotalBytes() >= maxTotalBytes) {
        return sendBodyJson(req, res, 507, { ok: false, error: 'Server upload storage quota reached.' });
      }
      try { req.setTimeout(300_000); } catch {}
      const tmpName = `${crypto.randomUUID()}.bin`;
      const tmpPath = path.join(UPLOADS_DIR, tmpName);
      let ws = null;
      let written = 0;
      let headBuf = Buffer.alloc(0);
      let aborted = false;
      let writeErr = null;
      try {
        await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });
        ws = fs.createWriteStream(tmpPath);
        ws.on('error', (err) => { writeErr = err; });
        for await (const chunk of req) {
          if (writeErr) throw writeErr;
          if (headBuf.length < 16) headBuf = Buffer.concat([headBuf, chunk.subarray(0, 16 - headBuf.length)]);
          written += chunk.length;
          if (written > LARGE_UPLOAD_MAX_BYTES) {
            aborted = true;
            break;
          }
          if (!ws.write(chunk)) {
            await new Promise((resolve) => {
              const done = () => resolve();
              ws.once('drain', done);
              ws.once('error', done);
            });
          }
        }
        await new Promise((resolve) => ws.end(resolve));
        if (writeErr) throw writeErr;
        if (aborted || written === 0) {
          try { fs.unlinkSync(tmpPath); } catch {}
          return sendBodyJson(req, res, aborted ? 413 : 400, { ok: false, error: aborted ? 'File exceeds 200 MB temporary upload limit.' : 'Empty upload.' });
        }
        const origNameRaw = String(req.headers['x-original-name'] || '').trim();
        let origName = '';
        try { origName = decodeURIComponent(origNameRaw); } catch { origName = origNameRaw; }
        origName = origName.replace(/[\r\n\t<>"]/g, '').trim().slice(0, 120);
        let detected = detectMediaMagic(headBuf);
        if (!detected && /\.txt$/i.test(origName) && isMostlyTextBuffer(headBuf)) {
          detected = { ext: 'txt', mime: 'text/plain; charset=utf-8', group: 'file' };
        }
        if (!detected) {
          try { fs.unlinkSync(tmpPath); } catch {}
          return sendBodyJson(req, res, 415, { ok: false, error: 'Unsupported file type.' });
        }
        if (detected.group !== 'image' && !isVipUploader) {
          try { fs.unlinkSync(tmpPath); } catch {}
          return sendBodyJson(req, res, 403, { ok: false, error: 'VIP membership is required to send files, videos, or audio.' });
        }
        const serverId = serverIdPre;
        const srvQuotaBytes = Math.max(1, Number(targetSrvPre.max_upload_mb || 50)) * 1024 * 1024;
        const srvUsedBytes = store.getServerUploadUsageBytes(serverId);
        // /api/upload-large is strictly temporary (TTL-bounded) unless VIP and within server quota
        const wantPermanent = String(req.headers['x-temp-voice'] || '1') === '0' && isVipUploader && written <= USER_UPLOAD_QUOTA_BYTES && (srvUsedBytes + written <= srvQuotaBytes);
        const isTempVoice = !wantPermanent;
        const filename = `${crypto.randomUUID()}.${detected.ext}`;
        const finalPath = path.join(UPLOADS_DIR, filename);
        await fs.promises.rename(tmpPath, finalPath);
        const expiresAt = isTempVoice ? (Date.now() + TEMP_UPLOAD_TTL_MS) : 0;
        store.recordUploadMeta({ filename, owner_uid: tokenUid, size_bytes: written, is_temp: isTempVoice ? 1 : 0, expires_at: expiresAt, bot_id: '', server_id: serverId, original_name: origName || filename, mime_type: detected.mime });
        enforceUploadsQuota(store.getServerConfig().uploads_max_mb).catch(() => {});
        return sendBodyJson(req, res, 200, {
          ok: true,
          url: `./uploads/${filename}`,
          filename,
          name: origName || filename,
          size: written,
          mime: detected.mime,
          kind: detected.group === 'image' ? 'image' : detected.group === 'av' ? 'video' : detected.group === 'audio' ? 'audio' : 'file',
          temporary: isTempVoice,
          expires_at: expiresAt,
        });
      } catch {
        try { ws?.destroy(); } catch {}
        try { fs.unlinkSync(tmpPath); } catch {}
        return sendBodyJson(req, res, 500, { ok: false, error: 'Large upload failed.' });
      }
    }

    if (url.pathname === '/favicon.ico' && req.method === 'GET') {
      res.writeHead(204, corsHeadersFor(req));
      res.end();
      return;
    }

    // Serve Minimal Web Client
    if (url.pathname === '/' || url.pathname === '/index.html') {
      if (serveStaticFile(req, res, WEB_DIR, 'index.html', 'no-cache')) return;
    }

    res.writeHead(404, corsHeadersFor(req));
    res.end('Not found');
  } catch (err) {
    console.error('[HTTP error]', err?.message || err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Internal Server Error');
  }
});
server.headersTimeout = 10_000;
server.requestTimeout = 20_000;
server.maxConnections = 500;

// Ephemeral per-temp-room access & ban lists (cleared automatically when room deletes)
const tempRoomAccess = new Map(); // chId -> 'everyone' | 'friends'
const tempRoomBans = new Map(); // chId -> Set<uid>

function autoExpandDividerStyle(rawStyle, nextNum) {
  const s = String(rawStyle || '').trim();
  if (!s) return '';
  const atIdx = s.indexOf('@');
  const base = atIdx >= 0 ? s.slice(0, atIdx) : s;
  const colSuffix = atIdx >= 0 ? s.slice(atIdx) : '';
  const hashIdx = base.indexOf('#');
  const id = (hashIdx >= 0 ? base.slice(0, hashIdx) : base).trim();
  const mod = hashIdx >= 0 ? base.slice(hashIdx + 1).trim() : '';
  // Only Broadcast (C01-C30) styles have a number badge; preserve #none if hidden
  if (/^C(?:0[1-9]|[12]\d|30)$/.test(id) && mod !== 'none') {
    const padded = String(Math.max(1, Number(nextNum) || 1)).padStart(2, '0').slice(0, 4);
    return `${id}#${padded}${colSuffix}`;
  }
  return s;
}

function deriveAutoExpandTemplate(rawName) {
  const s = String(rawName || '').trim();
  if (!s) return 'Room {n}';
  if (s.includes('{n}')) return s;
  const m = /^(.*?)(\d+)(\D*)$/.exec(s);
  if (m) return `${m[1]}{n}${m[3]}`;
  return `${s} {n}`;
}

function compileAutoExpandRegex(tpl) {
  const raw = String(tpl || '');
  const idx = raw.indexOf('{n}');
  if (idx === -1) return new RegExp(`^${raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  const head = raw.slice(0, idx).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tail = raw.slice(idx + 3).replace(/\{n\}/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${head}(\\d{1,6})${tail}$`, 'i');
}

function reconcileAutoLobbies() {
  const servers = typeof store.listServers === 'function' ? store.listServers() : [{ id: 'main' }];
  const occ = (chId) => {
    let c = 0;
    for (const cl of clients.values()) if (cl.channelId === chId) c++;
    return c;
  };
  for (const srv of servers) {
    const srvId = srv.id || 'main';
    const all = store.listChannels(srvId);
    const handledIds = new Set();
    let changed = false;

    // 1. Explicit per-channel Auto-Expand groups
    const groups = new Map();
    for (const ch of all) {
      if (ch.kind !== 'voice' || ch.is_temp || ch.is_temp_generator || !ch.auto_expand) continue;
      const tpl = (ch.auto_expand_template && ch.auto_expand_template.includes('{n}'))
        ? ch.auto_expand_template.trim()
        : deriveAutoExpandTemplate(ch.name);
      const key = `${ch.parent_id || ''}|${tpl.toLowerCase()}`;
      if (!groups.has(key)) groups.set(key, { tpl, re: compileAutoExpandRegex(tpl), seed: ch });
    }
    for (const g of groups.values()) {
      const baseUnnumbered = g.tpl.replace(/\s*\{n\}\s*/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      const matches = [];
      for (const ch of all) {
        if (ch.kind !== 'voice' || ch.is_temp || ch.is_temp_generator) continue;
        if ((ch.parent_id || '') !== (g.seed.parent_id || '')) continue;
        const nm = String(ch.name || '').trim();
        const m = g.re.exec(nm);
        if (m) {
          matches.push({ ch, num: Number(m[1]) });
          handledIds.add(ch.id);
        } else if (nm.toLowerCase() === baseUnnumbered && ch.auto_expand) {
          matches.push({ ch, num: 1 });
          handledIds.add(ch.id);
        }
      }
      matches.sort((a, b) => a.num - b.num);
      if (!matches.length) continue;
      const minRooms = Math.max(1, Math.min(25, Number(g.seed.auto_expand_min || 1)));
      if (matches.every((x) => occ(x.ch.id) > 0)) {
        const last = matches[matches.length - 1];
        const nextNum = last.num + 1;
        if (nextNum <= 25) {
          store.createAutoExpandChannel(last.ch.id, {
            name: g.tpl.replace(/\{n\}/g, String(nextNum)),
            divider_style: autoExpandDividerStyle(last.ch.divider_style, nextNum),
          });
          changed = true;
        }
      }
      while (
        matches.length > minRooms &&
        occ(matches[matches.length - 1].ch.id) === 0 &&
        occ(matches[matches.length - 2].ch.id) === 0
      ) {
        const tail = matches.pop();
        store.deleteChannel(tail.ch.id);
        changed = true;
      }
    }

    if (changed) {
      broadcastToServer(srvId, { type: 'channels:update', channels: store.listChannels(srvId) });
    }
  }
}

function handleVoiceLeave(client, notify = true, opts = {}) {
  clearWhisperTargets(client);
  stopScreenShare(client.uid, { reason: 'left_channel', broadcastState: notify });
  removeWatcherFromAllStreams(client.uid);
  flushClientTelemetry(client);
  const prev = client.channelId;
  if (!prev) return;
  const prevTopology = client.roomTopology;
  const prevServerId = client.voiceServerId || getChannelServerId(prev);
  if (client.voiceSessionId) {
    const reason = opts.disconnectReason || (shuttingDown ? 'server_restart' : (opts.skipReconcile ? 'server_switch' : 'leave'));
    try { store.closeVoiceSession(client.voiceSessionId, { disconnect_reason: reason }); } catch {}
    client.voiceSessionId = null;
  }
  client.channelId = null;
  client.voiceServerId = null;
  client.roomTopology = 'mesh';
  client.speaking = false;
  if (prevTopology === 'sfu') {
    removeLiveKitParticipant(prev, client.uid);
  }
  // Reset moderation flags back to global-only after leaving a server's voice channel.
  if (!opts.skipModReset) {
    const mod = syncEffectiveVoiceMod(client, null);
    if (notify && mod.changed && !shuttingDown) {
      client.conn.sendJson({
        type: 'voice:mod_enforced',
        server_muted: mod.serverMuted,
        server_deafened: mod.serverDeafened,
        timeout_until: mod.timeoutUntil,
        by_name: 'Server',
      });
    }
  }
  const remainingMembers = [...clients.values()].filter((c) => c.channelId === prev);
  const remaining = remainingMembers.length;
  const deletedTemp = remaining === 0 ? store.deleteTempChannel(prev) : false;
  if (remaining === 0 || deletedTemp) {
    cancelSoloSfuTimer(prev);
    shedChannels.delete(prev);
  } else {
    reconcileShedState(prev, remaining, channelHasScreenShare(prev));
  }
  if (!shuttingDown) {
    botEngine?.onUserVoiceChanged(client.uid, null);
  }
  if (notify && !shuttingDown) {
    broadcast({ type: 'voice:peer_left', uid: client.uid, channel_id: prev }, (c) => c.channelId === prev);
    if (!deletedTemp) {
      // Solo-user SFU grace period: keep remaining solo user on SFU for 20s to avoid 1<->2 thrashing.
      if (remaining === 1 && prevTopology === 'sfu' && remainingMembers[0].roomTopology === 'sfu') {
        cancelSoloSfuTimer(prev);
        const timer = setTimeout(() => {
          soloSfuTimers.delete(prev);
          const cur = [...clients.values()].filter((c) => c.channelId === prev);
          if (cur.length <= 1) {
            const wasSfu = cur.filter((c) => c.roomTopology === 'sfu');
            broadcastRoomTopology(prev);
            for (const m of wasSfu) {
              if (m.roomTopology !== 'sfu') removeLiveKitParticipant(prev, m.uid);
            }
          }
        }, SOLO_SFU_GRACE_MS);
        timer.unref?.();
        soloSfuTimers.set(prev, timer);
      } else {
        broadcastRoomTopology(prev);
      }
    }
    if (!opts.skipPresence) broadcastPresenceSoon();
  }
  if (deletedTemp) {
    tempRoomAccess.delete(prev);
    tempRoomBans.delete(prev);
    if (!shuttingDown) {
      broadcastToServer(prevServerId, { type: 'channels:update', channels: store.listChannels(prevServerId) });
    }
  }
  if (!opts.skipReconcile && !shuttingDown) reconcileAutoLobbies();
}

function handleClientMessage(client, rawText) {
  let msg;
  try {
    msg = JSON.parse(rawText);
  } catch {
    client.conn.sendJson({ type: 'error', message: 'Invalid JSON message.' });
    return;
  }
  if (!msg || typeof msg.type !== 'string') return;

  // -------- Pre-auth handshake --------
  if (!client.authed) {
    // Allow rate-limited account recovery lookup before auth
    if (msg.type === 'auth:recover_uid') {
      if (!checkSlidingRateLimit(recoveryRateMap, `ip:${client.ip}`, 5, 600_000) ||
          !checkSlidingRateLimit(recoveryGlobalRateMap, 'global', 20, 60_000)) {
        client.conn.sendJson({ type: 'error', message: 'Too many recovery attempts. Please wait a few minutes.' });
        return;
      }
      const found = store.findUserByRecoveryCode(msg.recoveryCode || msg.recovery_code || '');
      if (!found) {
        client.conn.sendJson({ type: 'error', message: 'Invalid recovery code.' });
        return;
      }
      client.conn.sendJson({ type: 'auth:recovered', uid: found.uid, nickname: found.nickname });
      return;
    }

    const completeAuth = ({ uid, userObj, hwid, client_type, publicKey, inviteCode, sfuCapable }) => {
      if (client.authTimer) {
        clearTimeout(client.authTimer);
        client.authTimer = null;
      }
      const cfg = store.getServerConfig();
      const isAdm = isAdminUser(uid);
      if (cfg.maintenance_mode && !isAdm) {
        client.conn.sendJson({
          type: 'auth:error',
          message: cfg.maintenance_message || 'Server maintenance in progress.',
        });
        client.conn.close(4010, 'Maintenance');
        return;
      }
      if (clients.size >= cfg.max_slots && !isAdm && !clients.has(uid)) {
        client.conn.sendJson({
          type: 'auth:error',
          message: 'Server is full.',
        });
        client.conn.close(4011, 'Server full');
        return;
      }

      client.authed = true;
      client.uid = uid;
      client.publicKey = publicKey;
      client.nickname = userObj.nickname;
      client.hwid = hwid;
      client.clientType = client_type;
      client.connectedAt = Date.now();
      client.lastActivityAt = Date.now();
      client.statusMode = userObj.status_mode || 'online';
      client.activity = userObj.activity || {};
      client.websiteLinked = Boolean(userObj.website_linked);
      client.hasMic = true;
      client.serverMuted = Boolean(userObj.server_muted);
      client.serverDeafened = Boolean(userObj.server_deafened);
      client.timeoutUntil = Number(userObj.timeout_until || 0);
      syncEffectiveVoiceMod(client, null);
      const isTimedOut = client.timeoutUntil > Date.now();
      client.priorityActive = true;
      client.whisperTargets = new Set();
      client.sfuCapable = Boolean(sfuCapable);
      client.roomTopology = 'mesh';
      client.viewingServerId = 'main';
      client.voiceServerId = null;
      try {
        client.userSessionId = store.openUserSession({
          uid,
          server_id: client.viewingServerId || 'main',
          client_type: client.clientType || 'desktop',
        });
      } catch {}
      // Multi-device online: keep existing device connected instead of kicking it offline.
      if (clients.has(uid) && clients.get(uid) !== client) {
        addExtraSession(client);
      } else {
        clients.set(uid, client);
      }

      const adminDesktop = client_type === 'desktop' && isAdminUser(uid);

      if (inviteCode) {
        const inv = store.consumeInvite(String(inviteCode));
        if (inv && inv.role_id && String(inv.role_id) !== '72') {
          const roleObj = store.listRoles().find((r) => r.id === String(inv.role_id));
          if (roleObj && !roleObj.permissions?.owner && roleObj.category !== 'power') {
            const curRoles = store.getUserRoles(uid);
            if (!curRoles.includes(roleObj.id)) {
              store.validateAndSetRoles(uid, [...curRoles, roleObj.id]);
              invalidatePowerCache(uid);
            }
          }
        }
      }

      const initServerPayload = buildServerPayload(client, 'main');
      client.conn.sendJson({
        type: 'state:init',
        self: store.getUser(uid, { includePrivate: true }),
        auth_public_key: publicKey,
        server_config: store.getServerConfig(),
        ...initServerPayload,
        bots: botEngine ? botEngine.listBots() : TS3_BOTS,
        active_streams: serializeStreams(uid),
        messages_by_channel: buildInitialMessages(client),
        pins_by_channel: store.getAllPinsByChannel(uid),
        banner_cards: Object.fromEntries([
          ['all', store.getChannelBannerCard('all')],
          ['support', store.getChannelBannerCard('support')],
          ['announcements', store.getChannelBannerCard('announcements')],
          ...store.listChannels('main').filter((c) => c.banner_card).map((c) => [c.id, c.banner_card]),
        ].filter(([, v]) => Boolean(v))),
        widget_states: store.getAllWidgetStates(),
        friends: store.listFriends(uid),
        friend_requests: store.listFriendRequests(uid),
        blocked_uids: store.listBlockedUids(uid),
        friend_notes: store.listFriendNotes(uid),
        soundboard: store.listSoundboardClips(),
        events: store.listEvents(),
        lfg_posts: store.listLfgPosts(),
        bans: adminDesktop && store.isGlobalAdmin(uid) ? store.listBans() : [],
        audit_log: adminDesktop && store.isGlobalAdmin(uid) ? store.listAudit(60) : [],
        ice_servers: buildIceServers(uid),
        upload_token: issueUploadToken(uid),
      });

      if (client.serverMuted || client.serverDeafened || isTimedOut) {
        client.conn.sendJson({
          type: 'voice:mod_enforced',
          server_muted: client.serverMuted,
          server_deafened: client.serverDeafened,
          timeout_until: client.timeoutUntil,
          by_name: 'Server',
        });
      }

      broadcast({ type: 'user:updated', user: store.getUser(uid) }, (c) => c.uid !== uid);
      broadcastPresenceSoon();
      botEngine?.onUserConnected(client);
    };

    if (msg.type === 'auth:login') {
      if (!checkSlidingRateLimit(loginRateMap, `ip:${client.ip}`, 10, 300_000)) {
        client.conn.sendJson({ type: 'auth:error', message: 'Too many login attempts. Please wait a few minutes.' });
        client.conn.close(4029, 'Rate limited');
        return;
      }
      const nonce = client.authNonce;
      client.authNonce = null; // single-use nonce
      if (!nonce) {
        client.conn.sendJson({ type: 'auth:error', message: 'Missing or expired challenge nonce.' });
        client.conn.close(4001, 'Nonce expired');
        return;
      }
      const verified = verifyEd25519Auth('', nonce, msg.public_key, msg.signature, { isLogin: true });
      if (!verified) {
        client.conn.sendJson({ type: 'auth:error', message: 'Invalid device Ed25519 signature.' });
        client.conn.close(4001, 'Invalid signature');
        return;
      }
      const loginRes = store.verifyUserLogin(msg.nickname, msg.password);
      if (!loginRes.ok) {
        client.conn.sendJson({ type: 'auth:error', message: loginRes.error });
        client.conn.close(4002, loginRes.error);
        return;
      }
      const hwid = String(msg.hwid || '').trim().slice(0, 128);
      const client_type = msg.client_type === 'desktop' ? 'desktop' : 'web';
      const uid = loginRes.user.uid;
      const ban = store.checkBan({ uid, hwid, ip: client.ip });
      if (ban) {
        client.conn.sendJson({ type: 'auth:banned', scope: ban.scope, reason: ban.reason, expires_at: ban.expires_at });
        client.conn.close(4003, 'Banned');
        return;
      }
      const keyLabel = String(msg.device_label || (client_type === 'desktop' ? 'Desktop App' : 'Web Browser')).trim().slice(0, 48);
      store.addUserKey(uid, verified.publicKey, verified.fingerprint, keyLabel);
      store.logAudit(uid, loginRes.user.nickname, 'DEVICE_LINKED', uid, `Linked new ${client_type} key`);
      completeAuth({
        uid,
        userObj: store.getUser(uid, { includePrivate: true }),
        hwid,
        client_type,
        publicKey: verified.publicKey,
        inviteCode: msg.invite_code,
        sfuCapable: Boolean(msg.sfu_capable),
      });
      return;
    }

    if (msg.type !== 'auth:hello') {
      client.conn.sendJson({ type: 'error', message: 'Authentication required.' });
      return;
    }
    const uid = String(msg.uid || '').trim();
    const nickname = String(msg.nickname || 'Player').trim().slice(0, 32) || 'Player';
    const hwid = String(msg.hwid || '').trim().slice(0, 128);
    const client_type = msg.client_type === 'desktop' ? 'desktop' : 'web';

    if (!UID_RE.test(uid)) {
      client.conn.sendJson({ type: 'auth:error', message: 'Invalid UID.' });
      client.conn.close(4001, 'Invalid UID');
      return;
    }

    const nonce = client.authNonce;
    client.authNonce = null; // single-use nonce
    if (!nonce) {
      client.conn.sendJson({ type: 'auth:error', message: 'Missing or expired challenge nonce.' });
      client.conn.close(4001, 'Nonce expired');
      return;
    }
    const verified = verifyEd25519Auth(uid, nonce, msg.public_key, msg.signature);
    if (!verified) {
      client.conn.sendJson({ type: 'auth:error', message: 'Invalid Ed25519 challenge signature.' });
      client.conn.close(4001, 'Invalid signature');
      return;
    }

    // Check active bans across UID / UID+HWID / UID+HWID+IP
    const ban = store.checkBan({ uid, hwid, ip: client.ip });
    if (ban) {
      client.conn.sendJson({
        type: 'auth:banned',
        scope: ban.scope,
        reason: ban.reason,
        expires_at: ban.expires_at,
      });
      client.conn.close(4003, 'Banned');
      return;
    }

    let isOwnerBootstrap = false;
    if (OWNER_BOOTSTRAP_TOKEN && !ownerBootstrapUsed && msg.owner_bootstrap_token) {
      if (timingSafeEqualStr(msg.owner_bootstrap_token, OWNER_BOOTSTRAP_TOKEN)) {
        isOwnerBootstrap = true;
      }
    }

    const keyLabel = String(msg.device_label || (client_type === 'desktop' ? 'Desktop App' : 'Web Browser')).trim().slice(0, 48);
    const isBrandNew = !store.hasUserRecord(uid);
    if (isBrandNew) {
      const regCheck = checkRegisterBackoff(client.ip);
      if (!regCheck.allowed) {
        client.conn.sendJson({ type: 'auth:error', message: regCheck.message });
        client.conn.close(4029, 'Rate limited');
        return;
      }
    }
    const res = store.upsertUserOnAuth({
      uid,
      nickname,
      public_key: verified.publicKey,
      public_fingerprint: verified.fingerprint,
      hwid,
      ip: client.ip,
      isOwnerBootstrap,
      autoUniqueNick: Boolean(msg.create_random_name),
      keyLabel,
    });
    if (!res.ok) {
      client.conn.sendJson({ type: 'auth:error', message: res.error });
      client.conn.close(4002, res.error);
      return;
    }
    if (isOwnerBootstrap) ownerBootstrapUsed = true;

    completeAuth({
      uid,
      userObj: res.user,
      hwid,
      client_type,
      publicKey: verified.publicKey,
      inviteCode: msg.invite_code,
      sfuCapable: Boolean(msg.sfu_capable),
    });
    return;
  }

  // -------- Multi-Server & Global Role Handlers --------
  switch (msg.type) {
    case 'server:list': {
      client.conn.sendJson({
        type: 'server:list_res',
        joined: store.listUserServers(client.uid),
        directory: store.listPublicServers(client.uid),
        ...(store.isGlobalAdmin(client.uid) ? { all: store.listServers() } : {}),
      });
      return;
    }

    case 'server:switch': {
      const targetId = String(msg.server_id || '').trim() || 'main';
      const srv = store.getServer(targetId);
      if (!srv) {
        client.conn.sendJson({ type: 'error', error: 'Server not found.', message: 'Server not found.' });
        return;
      }
      if (store.isServerBanned(targetId, client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'You are banned from this server.', message: 'You are banned from this server.' });
        return;
      }
      if (!store.isServerMember(targetId, client.uid) && !store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'You are not a member of this server.', message: 'You are not a member of this server.' });
        return;
      }
      client.viewingServerId = targetId;
      client.conn.sendJson({
        type: 'server:switched',
        ...buildServerPayload(client, targetId),
      });
      return;
    }

    case 'server:join': {
      const inviteCode = String(msg.invite_code || '').trim();
      if (inviteCode) {
        const inv = store.getInvite(inviteCode);
        if (!inv) {
          client.conn.sendJson({ type: 'error', error: 'Invite not found.', message: 'Invite not found.' });
          return;
        }
        if (inv.expires_at && inv.expires_at < Date.now()) {
          client.conn.sendJson({ type: 'error', error: 'Invite has expired.', message: 'Invite has expired.' });
          return;
        }
        if (inv.max_uses > 0 && inv.uses >= inv.max_uses) {
          client.conn.sendJson({ type: 'error', error: 'Invite has reached max uses.', message: 'Invite has reached max uses.' });
          return;
        }
        const targetId = String(inv.server_id || 'main').trim() || 'main';
        if (store.isServerBanned(targetId, client.uid)) {
          client.conn.sendJson({ type: 'error', error: 'You are banned from this server.', message: 'You are banned from this server.' });
          return;
        }
        const joinRes = store.joinServer(targetId, client.uid);
        if (!joinRes.ok) {
          client.conn.sendJson({ type: 'error', error: joinRes.error, message: joinRes.error });
          return;
        }
        store.consumeInvite(inviteCode);
        client.viewingServerId = targetId;
        client.conn.sendJson({
          type: 'server:switched',
          target_channel_id: inv.channel_id || '',
          ...buildServerPayload(client, targetId),
        });
        return;
      }
      const targetId = String(msg.server_id || '').trim();
      const srv = store.getServer(targetId);
      if (!srv) {
        client.conn.sendJson({ type: 'error', error: 'Server not found.', message: 'Server not found.' });
        return;
      }
      if (srv.visibility !== 'public' && !store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'This server is invite-only.', message: 'This server is invite-only.' });
        return;
      }
      if (store.isServerBanned(targetId, client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'You are banned from this server.', message: 'You are banned from this server.' });
        return;
      }
      const joinRes = store.joinServer(targetId, client.uid);
      if (!joinRes.ok) {
        client.conn.sendJson({ type: 'error', error: joinRes.error, message: joinRes.error });
        return;
      }
      client.viewingServerId = targetId;
      client.conn.sendJson({
        type: 'server:switched',
        ...buildServerPayload(client, targetId),
      });
      return;
    }

    case 'server:leave': {
      const targetId = String(msg.server_id || '').trim();
      if (!targetId || targetId === 'main') {
        client.conn.sendJson({ type: 'error', error: 'Cannot leave the main server.', message: 'Cannot leave the main server.' });
        return;
      }
      if (client.voiceServerId === targetId) {
        handleVoiceLeave(client, true);
        client.voiceServerId = null;
        client.conn.sendJson({ type: 'voice:left' });
      }
      const res = store.leaveServer(targetId, client.uid);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', error: res.error, message: res.error });
        return;
      }
      invalidatePowerCache(client.uid);
      client.viewingServerId = 'main';
      client.conn.sendJson({
        type: 'server:switched',
        ...buildServerPayload(client, 'main'),
      });
      return;
    }

    case 'server:create': {
      if (!store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Global admin permission required.', message: 'Global admin permission required.' });
        return;
      }
      const created = store.createServer({
        name: msg.name,
        slug: msg.slug,
        visibility: msg.visibility,
        owner_uid: msg.owner_uid || client.uid,
        description: msg.description,
        max_upload_mb: msg.max_upload_mb,
        bot_access_enabled: msg.bot_access_enabled,
        icon_url: msg.icon_url,
      });
      if (!created || created.ok === false) {
        const err = created?.error || 'Could not create server.';
        client.conn.sendJson({ type: 'error', error: err, message: err });
        return;
      }
      store.joinServer(created.id, client.uid);
      store.logAudit(client.uid, client.nickname, 'SERVER_CREATE', created.name, created.id);
      client.conn.sendJson({
        type: 'server:created',
        server: store.getServer(created.id),
        joined: store.listUserServers(client.uid),
        all: store.listServers(),
      });
      broadcastAuditUpdate();
      return;
    }

    case 'server:update_global': {
      if (!store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Global admin permission required.', message: 'Global admin permission required.' });
        return;
      }
      const targetId = String(msg.server_id || '').trim();
      const patch = msg.patch || msg;
      const updated = store.updateServerGlobal(targetId, patch);
      if (!updated) {
        client.conn.sendJson({ type: 'error', error: 'Server not found.', message: 'Server not found.' });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'SERVER_UPDATE_GLOBAL', updated.name, updated.id);
      client.conn.sendJson({
        type: 'server:updated',
        server: updated,
        all: store.listServers(),
      });
      broadcastToServer(targetId, { type: 'server:updated', server: updated });
      broadcastAuditUpdate();
      return;
    }

    case 'server:delete': {
      if (!store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Global admin permission required.', message: 'Global admin permission required.' });
        return;
      }
      const targetId = String(msg.server_id || '').trim();
      if (!targetId || targetId === 'main') {
        client.conn.sendJson({ type: 'error', error: 'Cannot delete the default main server.', message: 'Cannot delete the default main server.' });
        return;
      }
      const res = store.deleteServer(targetId);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', error: res.error, message: res.error });
        return;
      }
      // Move any clients viewing or in voice on deleted server back to 'main'
      for (const s of [...clients.values(), ...[...extraSessions.values()].flatMap((set) => [...set])]) {
        if (s.voiceServerId === targetId) {
          handleVoiceLeave(s, true);
          s.voiceServerId = null;
          s.conn.sendJson({ type: 'voice:left' });
        }
        if (getClientViewingServerId(s) === targetId) {
          s.viewingServerId = 'main';
          s.conn.sendJson({ type: 'server:switched', ...buildServerPayload(s, 'main') });
        }
      }
      invalidateAllPowerCaches();
      store.logAudit(client.uid, client.nickname, 'SERVER_DELETE', targetId, 'Deleted server');
      client.conn.sendJson({
        type: 'server:deleted',
        server_id: targetId,
        all: store.listServers(),
      });
      broadcastAuditUpdate();
      return;
    }

    case 'global_role:assign': {
      if (!store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Global admin permission required.', message: 'Global admin permission required.' });
        return;
      }
      const targetUid = String(msg.uid || msg.target_uid || '').trim();
      const roleId = String(msg.role_id || '').trim();
      const assign = Boolean(msg.assign);
      const durationDays = Number(msg.duration_days) || 0;
      if (roleId === 'global_owner' && !store.isGlobalOwner(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Only Global Owner can assign or revoke global_owner.', message: 'Only Global Owner can assign or revoke global_owner.' });
        return;
      }
      const res = store.setGlobalRole(targetUid, roleId, assign, durationDays);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', error: res.error, message: res.error });
        return;
      }
      invalidatePowerCache(targetUid);
      const auditDetail = durationDays > 0 && assign ? `${roleId} (${durationDays}d)` : roleId;
      store.logAudit(client.uid, client.nickname, assign ? 'GLOBAL_ROLE_ADD' : 'GLOBAL_ROLE_REMOVE', targetUid, auditDetail);
      const rawUpdated = store.getUser(targetUid);
      if (rawUpdated) {
        broadcast({ type: 'user:updated', user: rawUpdated }, (c) => store.isGlobalAdmin(c.uid));
        broadcast({ type: 'user:updated', user: filterHiddenRolesForViewer(rawUpdated, false) }, (c) => !store.isGlobalAdmin(c.uid));
      }
      client.conn.sendJson({ type: 'admin:ok', action: 'global_role:assign' });
      broadcastAuditUpdate();
      return;
    }

    case 'server:kick': {
      const srvId = getClientViewingServerId(client);
      if (!store.hasServerPerm(client.uid, srvId, 'kick_members')) {
        client.conn.sendJson({ type: 'error', error: 'You do not have permission to kick members.', message: 'You do not have permission to kick members.' });
        return;
      }
      const targetUid = String(msg.target_uid || msg.uid || '').trim();
      if (!targetUid) return;
      if (!store.isGlobalAdmin(client.uid) && (store.isGlobalAdmin(targetUid) || store.isServerOwner(targetUid, srvId))) {
        client.conn.sendJson({ type: 'error', error: 'Cannot kick a server owner or global admin.', message: 'Cannot kick a server owner or global admin.' });
        return;
      }
      const targetUser = store.getUser(targetUid);
      const targetName = targetUser?.nickname || targetUid;
      for (const s of allUserSessions(targetUid)) {
        if (s.voiceServerId === srvId) {
          handleVoiceLeave(s, true, { disconnectReason: 'kicked' });
          s.voiceServerId = null;
          s.conn.sendJson({ type: 'voice:left' });
        }
        if (srvId !== 'main' && getClientViewingServerId(s) === srvId) {
          s.viewingServerId = 'main';
          s.conn.sendJson({ type: 'server:switched', ...buildServerPayload(s, 'main') });
        }
        s.conn.sendJson({ type: 'toast', message: msg.reason || `You were kicked from ${store.getServer(srvId)?.name || srvId}.` });
      }
      store.createModerationCase({
        server_id: srvId,
        case_type: 'kick_channel',
        target_uid: targetUid,
        target_name: targetName,
        actor_uid: client.uid,
        actor_name: client.nickname,
        reason: msg.reason || '',
        duration_mins: 0,
      });
      store.logAudit(client.uid, client.nickname, 'SERVER_KICK', targetName, `${srvId} · ${msg.reason || ''}`);
      client.conn.sendJson({ type: 'admin:ok', action: 'server:kick' });
      broadcastAuditUpdate();
      return;
    }

    case 'server:voice_mod': {
      const srvId = getClientViewingServerId(client);
      const needsMute = msg.server_muted !== undefined || msg.server_deafened !== undefined;
      const needsTimeout = msg.timeout_minutes !== undefined || msg.timeout_until !== undefined;
      const hasPerm = (!needsMute || store.hasServerPerm(client.uid, srvId, 'mute_members'))
        && (!needsTimeout || store.hasServerPerm(client.uid, srvId, 'timeout_members'));
      if (!hasPerm) {
        client.conn.sendJson({ type: 'error', error: 'You do not have permission for server voice moderation.', message: 'You do not have permission for server voice moderation.' });
        return;
      }
      const targetUid = String(msg.target_uid || msg.uid || '').trim();
      if (!targetUid) return;
      const isGlobalActor = store.isGlobalAdmin(client.uid);
      if (!isGlobalActor && (store.isGlobalAdmin(targetUid) || store.isServerOwner(targetUid, srvId))) {
        client.conn.sendJson({ type: 'error', error: 'Cannot moderate a server owner or global admin.', message: 'Cannot moderate a server owner or global admin.' });
        return;
      }
      if (!isGlobalActor && srvId === 'main' && !checkPowerHierarchy(client, targetUid, 'modify_power')) return;
      const patch = {};
      if (typeof msg.server_muted === 'boolean') patch.server_muted = msg.server_muted;
      if (typeof msg.server_deafened === 'boolean') patch.server_deafened = msg.server_deafened;
      if (msg.timeout_until !== undefined) {
        patch.timeout_until = Math.max(0, Number(msg.timeout_until) || 0);
      } else if (msg.timeout_minutes !== undefined) {
        const rawMins = Number(msg.timeout_minutes);
        patch.timeout_until = (!Number.isFinite(rawMins) || rawMins <= 0) ? 0 : Date.now() + Math.round(Math.min(rawMins, 10080) * 60_000);
      }
      const updated = store.setServerMemberVoiceMod(srvId, targetUid, patch);
      if (!updated) {
        client.conn.sendJson({ type: 'error', error: 'Server member not found.', message: 'Server member not found.' });
        return;
      }
      let presenceChanged = false;
      for (const s of allUserSessions(targetUid)) {
        if (s.voiceServerId === srvId) {
          const mod = syncEffectiveVoiceMod(s, srvId);
          if (mod.serverMuted || mod.serverDeafened || mod.nextTimeoutActive) {
            clearWhisperTargets(s);
          }
          s.conn.sendJson({
            type: 'voice:mod_enforced',
            server_muted: mod.serverMuted,
            server_deafened: mod.serverDeafened,
            timeout_until: mod.timeoutUntil,
            by_name: client.nickname,
          });
          syncLiveKitParticipantPublish(s);
          presenceChanged = true;
        }
      }
      if (presenceChanged) broadcastPresenceSoon();
      store.logAudit(client.uid, client.nickname, 'SERVER_VOICE_MOD', targetUid, srvId);
      client.conn.sendJson({ type: 'admin:ok', action: 'server:voice_mod', result: updated });
      broadcastAuditUpdate();
      return;
    }

    case 'server:ban_create': {
      const srvId = getClientViewingServerId(client);
      if (!store.hasServerPerm(client.uid, srvId, 'ban_members')) {
        client.conn.sendJson({ type: 'error', error: 'You do not have permission to ban members.', message: 'You do not have permission to ban members.' });
        return;
      }
      const targetUid = String(msg.target_uid || msg.uid || '').trim();
      if (!targetUid) {
        client.conn.sendJson({ type: 'error', error: 'Target user is required.', message: 'Target user is required.' });
        return;
      }
      if (!store.isGlobalAdmin(client.uid) && (store.isGlobalAdmin(targetUid) || store.isServerOwner(targetUid, srvId))) {
        client.conn.sendJson({ type: 'error', error: 'Cannot ban a server owner or global admin.', message: 'Cannot ban a server owner or global admin.' });
        return;
      }
      let durationMins = 0;
      if (msg.duration_mins !== undefined) {
        durationMins = Number(msg.duration_mins) || 0;
      } else if (msg.expires_at) {
        const ms = Number(msg.expires_at) - Date.now();
        durationMins = ms > 0 ? Math.ceil(ms / 60_000) : 0;
      }
      const ban = store.createServerBan({
        server_id: srvId,
        target_uid: targetUid,
        target_name: msg.target_name || '',
        reason: msg.reason || 'Banned from server',
        banned_by: client.uid,
        duration_mins: durationMins,
      });
      if (!ban) {
        client.conn.sendJson({ type: 'error', error: 'Could not create server ban.', message: 'Could not create server ban.' });
        return;
      }
      // Kick target from server voice & view
      for (const s of allUserSessions(targetUid)) {
        if (s.voiceServerId === srvId) {
          handleVoiceLeave(s, true, { disconnectReason: 'kicked' });
          s.voiceServerId = null;
          s.conn.sendJson({ type: 'voice:left' });
        }
        if (srvId !== 'main' && getClientViewingServerId(s) === srvId) {
          s.viewingServerId = 'main';
          s.conn.sendJson({ type: 'server:switched', ...buildServerPayload(s, 'main') });
        }
        s.conn.sendJson({ type: 'toast', message: `You were banned from ${store.getServer(srvId)?.name || srvId}: ${ban.reason}` });
      }
      store.createModerationCase({
        server_id: srvId,
        case_type: 'ban',
        target_uid: targetUid,
        target_name: ban.target_name,
        actor_uid: client.uid,
        actor_name: client.nickname,
        reason: ban.reason,
        duration_mins: Math.max(0, Math.round(durationMins)),
      });
      store.logAudit(client.uid, client.nickname, 'SERVER_BAN_CREATE', ban.target_name, `${srvId} · ${ban.reason}`);
      client.conn.sendJson({ type: 'server:bans_list', server_id: srvId, bans: store.listServerBans(srvId) });
      broadcastAuditUpdate();
      return;
    }

    case 'server:ban_remove': {
      const srvId = getClientViewingServerId(client);
      if (!store.hasServerPerm(client.uid, srvId, 'ban_members')) {
        client.conn.sendJson({ type: 'error', error: 'You do not have permission to manage bans.', message: 'You do not have permission to manage bans.' });
        return;
      }
      const banId = String(msg.ban_id || msg.id || '').trim();
      store.unbanServerBan(srvId, banId);
      store.logAudit(client.uid, client.nickname, 'SERVER_BAN_REMOVE', banId, srvId);
      client.conn.sendJson({ type: 'server:bans_list', server_id: srvId, bans: store.listServerBans(srvId) });
      broadcastAuditUpdate();
      return;
    }

    case 'server:bans_get': {
      const srvId = getClientViewingServerId(client);
      if (!store.hasServerPerm(client.uid, srvId, 'ban_members') && !store.hasServerPerm(client.uid, srvId, 'manage_reports')) {
        client.conn.sendJson({ type: 'error', error: 'You do not have permission to view server bans.', message: 'You do not have permission to view server bans.' });
        return;
      }
      client.conn.sendJson({ type: 'server:bans_list', server_id: srvId, bans: store.listServerBans(srvId) });
      return;
    }

    case 'voice:join': {
      if (!checkSlidingRateLimit(voiceJoinRateMap, client.uid, 12, 10_000)) {
        client.conn.sendJson({ type: 'error', message: 'Slow down switching channels.' });
        return;
      }
      const cfg = store.getServerConfig();
      if (cfg.lockdown_enabled && !isAdminUser(client.uid)) {
        client.conn.sendJson({ type: 'error', message: 'Server is currently in lockdown.' });
        return;
      }
      const chId = String(msg.channel_id || '');
      const ch = store.getChannelById(chId);
      if (!ch || ch.kind !== 'voice') {
        client.conn.sendJson({ type: 'error', message: 'Voice channel not found.' });
        return;
      }
      const chServerId = ch.server_id || 'main';
      if (store.isServerBanned(chServerId, client.uid)) {
        client.conn.sendJson({ type: 'error', message: 'You are banned from this server.' });
        return;
      }
      if (!store.isServerMember(chServerId, client.uid) && !store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', message: 'Join this server before entering its voice channels.' });
        return;
      }
      if (store.evaluateChannelPerm(client.uid, chId, 'join') === 'deny') {
        client.conn.sendJson({ type: 'error', message: 'You do not have permission to join this channel.' });
        return;
      }
      const perms = store.getUserPowerProfile(client.uid);
      const canBypassCap = Boolean(perms.bypassChannelCap || perms.joinLocked || perms.owner || store.evaluateChannelPerm(client.uid, chId, 'bypass_cap') === 'allow');
      if (ch.needed_join_power > 0 && !canBypassCap && Number(perms.join_power || 0) < Number(ch.needed_join_power)) {
        client.conn.sendJson({ type: 'error', message: `Insufficient join power (${perms.join_power || 0} < ${ch.needed_join_power}).` });
        return;
      }
      if (ch.is_locked && !perms.joinLocked && !perms.bypassChannelCap && !perms.owner) {
        client.conn.sendJson({ type: 'error', message: 'Channel is locked.' });
        return;
      }
      if (ch.has_password && !perms.joinLocked && !perms.bypassChannelCap && !perms.owner) {
        if (!store.verifyChannelPassword(chId, msg.password || '')) {
          client.conn.sendJson({ type: 'voice:password_required', channel_id: chId, error: msg.password ? 'Wrong channel password.' : '' });
          return;
        }
      }
      if (ch.is_temp && !canBypassCap && ch.temp_owner_uid && ch.temp_owner_uid !== client.uid) {
        if (store.isBlocked(ch.temp_owner_uid, client.uid)) {
          client.conn.sendJson({ type: 'error', message: 'You cannot join this temporary room.' });
          return;
        }
        if (tempRoomBans.get(chId)?.has(client.uid)) {
          client.conn.sendJson({ type: 'error', message: 'You are banned from this temporary room.' });
          return;
        }
        if (tempRoomAccess.get(chId) === 'friends' && !store.areFriends(ch.temp_owner_uid, client.uid)) {
          client.conn.sendJson({ type: 'error', message: 'Only friends of the room owner can join.' });
          return;
        }
      }
      client.lastActivityAt = Date.now();
      if (typeof msg.sfu_capable === 'boolean') client.sfuCapable = msg.sfu_capable;
      if (!ch.is_temp_generator) {
        const existingMembers = [...clients.values()].filter((c) => c.channelId === chId && c.uid !== client.uid);
        if (ch.max_users > 0 && existingMembers.length >= ch.max_users && !canBypassCap) {
          client.conn.sendJson({ type: 'error', message: 'Channel is full.' });
          return;
        }
        // Prevent legacy / spoofed sfu_capable:false clients from joining or downgrading SFU or 4+ member rooms.
        if (SFU_ENABLED && !client.sfuCapable && (existingMembers.length >= 4 || existingMembers.some((m) => m.roomTopology === 'sfu'))) {
          client.conn.sendJson({ type: 'error', message: 'Please update or refresh your client to join this voice channel.' });
          return;
        }
      }

      // Single active voice session per account: joining here moves voice off any other open device.
      promoteVoiceSession(client);

      let targetChId = chId;
      if (ch.is_temp_generator) {
        const tempCh = store.createTempChannel(ch, store.getUser(client.uid));
        if (!tempCh) {
          client.conn.sendJson({ type: 'error', message: 'Could not create temporary room.' });
          return;
        }
        targetChId = tempCh.id;
        broadcastToServer(chServerId, { type: 'channels:update', channels: store.listChannels(chServerId) });
      }

      enterVoiceChannel(client, targetChId, { serverId: chServerId });
      if (String(targetChId) === '9') {
        notifySupportStaff({
          actorUid: client.uid,
          actorName: client.nickname,
          reason: 'voice',
          message: `${client.nickname} joined Support voice`,
        });
      }
      return;
    }

    case 'sfu:refresh_token': {
      if (!SFU_ENABLED || !client.channelId || client.roomTopology !== 'sfu') {
        client.conn.sendJson({
          type: 'sfu:token_unavailable',
          channel_id: client.channelId || null,
          topology: client.roomTopology || 'mesh',
        });
        return;
      }
      if (!checkSlidingRateLimit(sfuRefreshRateMap, client.uid, 6, 60_000)) return;
      const sfuRoom = `ch_${String(client.channelId)}`;
      const sfuToken = mintLiveKitToken({
        userId: client.uid,
        displayName: client.nickname,
        roomId: sfuRoom,
        canPublish: canClientPublishInChannel(client, client.channelId),
        canSubscribe: !client.serverDeafened,
        ttlSec: LK_DEFAULT_TTL_SEC,
      });
      client.conn.sendJson({
        type: 'sfu:token',
        channel_id: client.channelId,
        sfu_url: SFU_URL,
        sfu_room: sfuRoom,
        sfu_token: sfuToken,
        ttl_sec: LK_DEFAULT_TTL_SEC,
      });
      return;
    }

    case 'voice:leave': {
      if (clients.get(client.uid) === client) {
        handleVoiceLeave(client, true);
      }
      client.conn.sendJson({ type: 'voice:left' });
      client.conn.sendJson({ type: 'screen:state', streams: [] });
      return;
    }

    case 'voice:state': {
      if (clients.get(client.uid) !== client) return;
      if (!checkSlidingRateLimit(voiceStateRateMap, client.uid, 15, 1_000)) return;
      const now = Date.now();
      const prevTimeout = Number(client.timeoutUntil || 0);
      const isTimedOut = prevTimeout > now;
      if (prevTimeout > 0 && !isTimedOut) {
        client.timeoutUntil = 0;
        syncLiveKitParticipantPublish(client);
      }
      const forceMuted = Boolean(client.serverMuted || client.serverDeafened || isTimedOut);
      const forceDeaf = Boolean(client.serverDeafened);
      const speakDenied = Boolean(client.channelId && store.evaluateChannelPerm(client.uid, client.channelId, 'speak') === 'deny');
      if (typeof msg.muted === 'boolean') client.muted = forceMuted ? true : msg.muted;
      if (typeof msg.deafened === 'boolean') client.deafened = forceDeaf ? true : msg.deafened;
      if (typeof msg.has_mic === 'boolean') client.hasMic = msg.has_mic;
      if (forceMuted) client.muted = true;
      if (forceDeaf) client.deafened = true;
      if (typeof msg.afk === 'boolean') client.afk = msg.afk;
      if (typeof msg.speaking === 'boolean') {
        client.speaking = !forceMuted && !speakDenied && !client.muted && msg.speaking;
        if (client.speaking) client.lastActivityAt = now;
      }
      if (typeof msg.muted === 'boolean' || typeof msg.deafened === 'boolean') {
        client.lastActivityAt = now;
      }
      if (forceMuted || speakDenied) client.speaking = false;
      if (typeof msg.priority_active === 'boolean') {
        const perms = store.getUserPermissions(client.uid);
        if (perms.prioritySpeaker || perms.owner || perms.admin || client.priorityGranted) {
          client.priorityActive = msg.priority_active;
          client.priorityRevoked = !msg.priority_active;
        }
      }
      broadcastPresenceSoon();
      return;
    }

    case 'voice:set_priority': {
      const perms = store.getUserPermissions(client.uid);
      if (!perms.prioritySpeaker && !perms.owner && !perms.admin) {
        client.conn.sendJson({ type: 'error', message: 'You do not have Priority Speaker permission.' });
        return;
      }
      const targetUid = String(msg.target_uid || client.uid);
      const target = clients.get(targetUid);
      if (!target) {
        client.conn.sendJson({ type: 'error', message: 'User is not online.' });
        return;
      }
      const enabled = Boolean(msg.enabled);
      target.priorityGranted = enabled;
      target.priorityActive = enabled;
      target.priorityRevoked = !enabled;
      broadcastPresenceSoon();
      return;
    }

    case 'ice:refresh': {
      if (!checkSlidingRateLimit(iceRefreshRateMap, client.uid, 6, 60_000)) return;
      client.conn.sendJson({ type: 'ice:refresh', ice_servers: buildIceServers(client.uid) });
      return;
    }

    case 'conn:ping': {
      const rttRaw = msg.rtt_ms;
      if (client.userSessionId && typeof rttRaw === 'number' && Number.isFinite(rttRaw) && rttRaw >= 0 && rttRaw <= 10000) {
        client._pendingPing = {
          userSessionId: client.userSessionId,
          payload: {
            ping_ms: rttRaw,
            server_id: client.viewingServerId || 'main',
            had_lag_spike: rttRaw >= 180,
          },
        };
      }
      client.conn.sendJson({ type: 'conn:pong', ts: Number(msg.ts) || 0 });
      return;
    }

    case 'voice:telemetry': {
      const now = Date.now();
      if (client.lastTelemetryAt && (now - client.lastTelemetryAt) < 15_000) return;
      client.lastTelemetryAt = now;
      const clamp = (v, lo, hi) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null;
      };
      const rttMs = clamp(msg.rtt_ms, 0, 10000);
      const lossPct = clamp(msg.loss_pct, 0, 100);
      const jitterMs = clamp(msg.jitter_ms, 0, 5000);
      if (client.voiceSessionId) {
        client._pendingTelemetry = {
          voiceSessionId: client.voiceSessionId,
          payload: {
            ...(rttMs !== null ? { rtt_ms: rttMs } : {}),
            ...(lossPct !== null ? { loss_pct: lossPct } : {}),
            ...(jitterMs !== null ? { jitter_ms: jitterMs } : {}),
            ...(msg.transport ? { transport: String(msg.transport) } : {}),
          },
        };
      }
      if (client.userSessionId && rttMs !== null && rttMs > 0) {
        client._pendingPing = {
          userSessionId: client.userSessionId,
          payload: {
            ping_ms: rttMs,
            server_id: client.viewingServerId || 'main',
            had_lag_spike: rttMs >= 180,
          },
        };
      }
      return;
    }

    case 'voice:feedback': {
      if (!checkSlidingRateLimit(feedbackRateMap, client.uid, 3, 3_600_000)) {
        client.conn.sendJson({ type: 'error', message: 'Feedback rate limit reached (max 3 per hour).' });
        return;
      }
      const res = store.addServerFeedback({
        uid: client.uid,
        server_id: String(msg.server_id || client.viewingServerId || 'main'),
        voice_session_id: String(msg.voice_session_id || ''),
        rating: Number(msg.rating),
        tags: Array.isArray(msg.tags) ? msg.tags : [],
        comment: String(msg.comment || ''),
      });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error || 'Invalid feedback.' });
        return;
      }
      client.conn.sendJson({ type: 'voice:feedback_ok', ok: true });
      return;
    }

    case 'auth:refresh_upload_token': {
      if (!checkSlidingRateLimit(uploadTokRateMap, client.uid, 10, 60_000)) return;
      client.conn.sendJson({ type: 'auth:upload_token', upload_token: issueUploadToken(client.uid) });
      return;
    }

    case 'whisper:start': {
      if (clients.get(client.uid) !== client) return;
      if (!checkSlidingRateLimit(whisperStartRateMap, client.uid, 10, 10_000)) {
        client.conn.sendJson({ type: 'error', message: 'Slow down starting whispers.' });
        return;
      }
      if (!client.channelId) {
        client.conn.sendJson({ type: 'error', message: 'Join a voice channel to whisper.' });
        return;
      }
      if (store.getServerConfig().lockdown_enabled && !isAdminUser(client.uid)) {
        client.conn.sendJson({ type: 'error', message: 'Server is currently in lockdown.' });
        return;
      }
      const isTimedOut = Number(client.timeoutUntil || 0) > Date.now();
      if (client.serverMuted || client.serverDeafened || isTimedOut) {
        client.conn.sendJson({ type: 'error', message: 'You cannot whisper while muted or timed out.' });
        return;
      }
      const mySrvId = client.voiceServerId || getChannelServerId(client.channelId);
      const targetType = msg.target_type;
      const targetIds = Array.isArray(msg.target_ids) ? msg.target_ids.slice(0, 20).map(String) : [];
      const canWhisperTo = (target) => {
        if (!target || target.uid === client.uid) return false;
        if (!target.channelId) return false;
        const targetSrvId = target.voiceServerId || getChannelServerId(target.channelId);
        if (targetSrvId !== mySrvId) return false;
        if (store.isBlocked(target.uid, client.uid) || store.isBlocked(client.uid, target.uid)) return false;
        if (store.evaluateChannelPerm(client.uid, target.channelId, 'view') === 'deny') return false;
        return true;
      };
      const resolvedSet = new Set();
      if (targetType === 'users') {
        for (const id of targetIds) {
          const t = clients.get(id);
          if (canWhisperTo(t)) resolvedSet.add(id);
        }
      } else if (targetType === 'channels') {
        const chSet = new Set(targetIds);
        for (const c of clients.values()) {
          if (c.channelId && chSet.has(c.channelId) && canWhisperTo(c)) {
            resolvedSet.add(c.uid);
          }
        }
      } else if (targetType === 'admins') {
        for (const c of clients.values()) {
          if (isAdminUser(c.uid) && canWhisperTo(c)) {
            resolvedSet.add(c.uid);
          }
        }
      } else {
        client.conn.sendJson({ type: 'error', message: 'Invalid whisper target type.' });
        return;
      }

      if (client.whisperTargets) {
        for (const oldUid of client.whisperTargets) {
          if (!resolvedSet.has(oldUid)) {
            const oldTarget = clients.get(oldUid);
            if (oldTarget) {
              oldTarget.conn.sendJson({ type: 'whisper:ended', from_uid: client.uid });
            }
          }
        }
      }

      const resolved = [...resolvedSet];
      client.whisperTargets = resolvedSet;
      client.conn.sendJson({ type: 'whisper:started', target_type: targetType, targets: resolved });
      for (const tid of resolved) {
        const target = clients.get(tid);
        if (target) {
          target.conn.sendJson({
            type: 'whisper:incoming',
            from_uid: client.uid,
            from_name: client.nickname,
            target_type: targetType,
          });
        }
      }
      return;
    }

    case 'whisper:stop': {
      if (clients.get(client.uid) !== client) return;
      clearWhisperTargets(client);
      client.conn.sendJson({ type: 'whisper:stopped' });
      return;
    }

    case 'rtc:offer':
    case 'rtc:answer':
    case 'rtc:ice': {
      if (clients.get(client.uid) !== client) return;
      if (!checkSlidingRateLimit(rtcSignalRateMap, client.uid, 200, 5_000)) return;
      const target = clients.get(String(msg.target_uid || ''));
      if (!target) return;
      if (msg.whisper === true) {
        const allowed = Boolean(
          client.whisperTargets?.has(target.uid) || target.whisperTargets?.has(client.uid)
        );
        if (!allowed) return;
        target.conn.sendJson({
          type: msg.type,
          from_uid: client.uid,
          sdp: msg.sdp,
          candidate: msg.candidate,
          whisper: true,
        });
        return;
      }
      if (!client.channelId || target.channelId !== client.channelId) return;
      target.conn.sendJson({
        type: msg.type,
        from_uid: client.uid,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      return;
    }

    // -------- Multi-tab Chat --------
    case 'chat:history': {
      const rawChId = String(msg.channel_id || 'all');
      const chId = resolveIncomingChatChannelId(client, rawChId);
      if (!canAccessChannelChat(client, chId)) return;
      if (isVoiceChannelId(chId)) {
        client.conn.sendJson({
          type: 'chat:history',
          channel_id: rawChId,
          messages: [],
          pins: [],
          ephemeral: true,
        });
        return;
      }
      client.conn.sendJson({
        type: 'chat:history',
        channel_id: rawChId,
        messages: store.getChannelMessages(chId, 80).map((m) => (m.channel_id === chId && rawChId === 'all' ? { ...m, channel_id: 'all' } : m)),
        pins: store.getChannelPins(chId).map((p) => (p.channel_id === chId && rawChId === 'all' ? { ...p, channel_id: 'all' } : p)),
      });
      return;
    }

    case 'chat:send': {
      const cfg = store.getServerConfig();
      const powerProfile = store.getUserPowerProfile(client.uid);
      const bypassAutomod = Boolean(powerProfile.owner || powerProfile.bypassAutomod);
      if (cfg.lockdown_enabled && !isAdminUser(client.uid)) {
        client.conn.sendJson({ type: 'error', message: 'Server is currently in lockdown.' });
        return;
      }
      if (Number(client.timeoutUntil || 0) > Date.now()) {
        client.conn.sendJson({ type: 'error', message: 'You are timed out.' });
        return;
      }
      const rawChId = String(msg.channel_id || 'all');
      const chId = resolveIncomingChatChannelId(client, rawChId);
      if (!canAccessChannelChat(client, chId)) return;
      if (chId.startsWith('dm:')) {
        const parts = parseDmChannel(chId);
        if (!parts) return;
        const [a, b] = parts;
        const otherUid = a === client.uid ? b : a;
        if (store.isBlocked(client.uid, otherUid)) {
          client.conn.sendJson({ type: 'error', message: 'Cannot send DM — one of you has blocked the other.' });
          return;
        }
      } else if (chId !== 'all' && store.evaluateChannelPerm(client.uid, chId, 'send_message') === 'deny') {
        client.conn.sendJson({ type: 'error', message: 'You do not have permission to send messages here.' });
        return;
      }

      // DM recipient privacy enforcement
      if (chId.startsWith('dm:')) {
        const parts = parseDmChannel(chId);
        const otherUid = parts ? (parts[0] === client.uid ? parts[1] : parts[0]) : '';
        if (otherUid && !isAdminUser(client.uid)) {
          const otherUser = store.getUser(otherUid);
          const dmMode = otherUser?.privacy?.dm || 'everyone';
          if (dmMode === 'none') {
            client.conn.sendJson({ type: 'error', message: 'This user has disabled direct messages.' });
            return;
          }
          if (dmMode === 'friends' && !store.areFriends(client.uid, otherUid)) {
            client.conn.sendJson({ type: 'error', message: 'This user only accepts DMs from friends.' });
            return;
          }
        }
      }

      // Validate attachments (max 4 safe uploaded images/videos/files — accepts URL string or metadata object)
      const rawAtt = Array.isArray(msg.attachments) ? msg.attachments : [];
      const attachments = rawAtt
        .map((a) => normalizeChatAttachment(a))
        .filter(Boolean)
        .slice(0, 4);
      const clientNonce = typeof msg.client_nonce === 'string' ? msg.client_nonce.slice(0, 48) : '';
      if (attachments.length > 0 && !chId.startsWith('dm:') && !serverIdFromAllChatKey(chId) && store.evaluateChannelPerm(client.uid, chId, 'upload_media') === 'deny') {
        client.conn.sendJson({ type: 'error', message: 'You do not have permission to upload media in this channel.' });
        return;
      }

      const rawTextContent = String(msg.content || '').trim();
      const now = Date.now();

      // Intercept native DLP Bot commands (!cmd / /cmd) before dup-guard/auto-mod/persistence
      if (botEngine && rawTextContent && (rawTextContent[0] === '!' || rawTextContent[0] === '/')) {
        const cmdRes = botEngine.handleChatCommand(client, chId, rawTextContent);
        if (cmdRes?.handled) {
          client.lastActivityAt = now;
          return;
        }
      }

      // Auto-Mod & Slowmode checks
      if (!bypassAutomod) {
        const maxMsgs = Math.max(1, Number(cfg.automod_rate_msgs) || 8);
        const winMs = Math.max(1, Number(cfg.automod_rate_window_sec) || 10) * 1000;
        if (!checkSlidingRateLimit(chatRateMap, client.uid, maxMsgs, winMs)) {
          client.conn.sendJson({ type: 'error', message: `Slow down! Rate limit: ${maxMsgs} messages per ${Math.round(winMs / 1000)}s.` });
          return;
        }
        if (!chId.startsWith('dm:')) {
          const chObj = store.getChannelById(chId);
          const slowSec = Number(chObj?.slowmode_sec || 0);
          if (slowSec > 0) {
            const smKey = `${client.uid}:${chId}`;
            const lastAt = Number(channelSlowmodeMap.get(smKey) || 0);
            if (now - lastAt < slowSec * 1000) {
              const waitS = Math.ceil((slowSec * 1000 - (now - lastAt)) / 1000);
              client.conn.sendJson({ type: 'error', message: `Channel slowmode active. Wait ${waitS}s.` });
              return;
            }
            channelSlowmodeMap.set(smKey, now);
          }
        }
        if (cfg.automod_dup_guard && rawTextContent) {
          const prev = chatDupMap.get(client.uid);
          if (prev && prev.text === rawTextContent.toLowerCase() && (now - prev.ts) < 15_000) {
            client.conn.sendJson({ type: 'error', message: 'Duplicate message blocked (anti-spam).' });
            return;
          }
          chatDupMap.set(client.uid, { text: rawTextContent.toLowerCase(), ts: now });
        }
        if (cfg.automod_bad_words && rawTextContent) {
          const lower = rawTextContent.toLowerCase();
          const words = cfg.automod_bad_words.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
          if (words.some((w) => lower.includes(w))) {
            client.conn.sendJson({ type: 'error', message: 'Message blocked by server word filter.' });
            return;
          }
        }
        if (cfg.automod_block_links && /https?:\/\//i.test(rawTextContent)) {
          client.conn.sendJson({ type: 'error', message: 'Links are currently disabled by Auto-Mod.' });
          return;
        }
        if (rawTextContent) {
          const maxMentions = Math.max(1, Number(cfg.automod_max_mentions) || 5);
          const mentionCount = (rawTextContent.match(/@[a-zA-Z0-9_.-]+/g) || []).length;
          if (mentionCount > maxMentions) {
            client.conn.sendJson({ type: 'error', message: `Too many mentions (max ${maxMentions}).` });
            return;
          }
        }
      }

      client.lastActivityAt = now;
      if (isVoiceChannelId(chId)) {
        const clean = rawTextContent.slice(0, 2000);
        if (!clean && attachments.length === 0) {
          client.conn.sendJson({ type: 'error', message: 'Attachment was invalid — please try again.', client_nonce: clientNonce || undefined });
          return;
        }
        // Voice channel media lives in temporary server cache (5 min grace, max 2 hours TTL).
        const maxExp = now + TEMP_UPLOAD_TTL_MS;
        const normalizedVoiceAtts = attachments.map((a) => {
          const url = typeof a === 'string' ? a : a.url;
          const filename = url.startsWith('./uploads/') ? url.slice('./uploads/'.length) : '';
          if (filename && UPLOAD_FILE_RE.test(filename)) {
            const cur = store.getUploadMeta(filename);
            if (!cur || !cur.is_temp || !cur.expires_at || cur.expires_at > maxExp || cur.expires_at < now + TEMP_UPLOAD_MIN_GRACE_MS) {
              store.ensureUploadTempExpiry(filename, maxExp);
            }
          }
          return typeof a === 'string' ? { url, kind: 'image', expires_at: maxExp } : { ...a, expires_at: Math.min(maxExp, Math.max(now + TEMP_UPLOAD_MIN_GRACE_MS, Number(a.expires_at) || maxExp)) };
        });
        const ephMsg = {
          id: 'vc-' + crypto.randomUUID().slice(0, 12),
          channel_id: chId,
          sender_uid: client.uid,
          content: clean,
          reply_to_id: msg.reply_to_id || null,
          attachments: normalizedVoiceAtts,
          edited_at: null,
          created_at: now,
          reactions: {},
          ephemeral: true,
        };
        broadcastChannel(chId, { type: 'chat:message', message: ephMsg, client_nonce: clientNonce || undefined });
        return;
      }
      if (!rawTextContent && attachments.length === 0) {
        client.conn.sendJson({ type: 'error', message: 'Image attachment was invalid — please try again.', client_nonce: clientNonce || undefined });
        return;
      }
      const saved = store.addMessage({
        channel_id: chId,
        sender_uid: client.uid,
        content: rawTextContent,
        reply_to_id: msg.reply_to_id || null,
        attachments,
      });
      if (!saved) return;
      broadcastChannel(chId, { type: 'chat:message', message: saved, client_nonce: clientNonce || undefined });
      if (chId.startsWith('dm:')) botEngine?.handleDmMessage(client, chId, rawTextContent);
      if (String(chId) === '9') {
        const snippet = rawTextContent ? `: ${rawTextContent.slice(0, 120)}` : ' sent a message';
        notifySupportStaff({
          actorUid: client.uid,
          actorName: client.nickname,
          reason: 'chat',
          message: `${client.nickname}${snippet}`,
        });
      }
      return;
    }

    case 'chat:typing': {
      const chId = resolveIncomingChatChannelId(client, msg.channel_id || 'all');
      if (!canAccessChannelChat(client, chId)) return;
      const tKey = `${client.uid}:${chId}`;
      const now = Date.now();
      if (now - Number(typingRateMap.get(tKey) || 0) < 1200) return;
      typingRateMap.set(tKey, now);
      const payload = {
        type: 'chat:typing',
        channel_id: chId,
        uid: client.uid,
        nickname: client.nickname,
        typing: Boolean(msg.typing !== false),
      };
      if (chId.startsWith('dm:')) {
        const parts = parseDmChannel(chId);
        if (!parts) return;
        const [a, b] = parts;
        const otherUid = a === client.uid ? b : a;
        if (store.isBlocked(client.uid, otherUid)) return;
        broadcast(payload, (c) => c.uid === otherUid);
      } else {
        broadcastChannel(chId, payload, (c) => c.uid !== client.uid);
      }
      return;
    }

    case 'chat:search': {
      const results = store.searchMessages({
        q: msg.q,
        channelId: msg.channelId || msg.channel_id || '',
        senderUid: msg.senderUid || msg.sender_uid || '',
        pinnedOnly: Boolean(msg.pinnedOnly || msg.pinned_only),
        limit: msg.limit || 40,
        requesterUid: client.uid,
      });
      client.conn.sendJson({ type: 'chat:search_results', results });
      return;
    }

    case 'chat:edit': {
      const res = store.editMessage(String(msg.message_id || ''), client.uid, msg.content);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      broadcastChannel(res.channel_id, { type: 'chat:edited', ...res });
      return;
    }

    case 'chat:delete': {
      const targetMsg = store.getMessageById(String(msg.message_id || ''));
      if (!targetMsg || !canAccessChannelChat(client, targetMsg.channel_id)) {
        client.conn.sendJson({ type: 'error', message: 'Message not found or access denied.' });
        return;
      }
      const isOwn = targetMsg.sender_uid === client.uid;
      let canPurge = false;
      if (!isOwn && !String(targetMsg.channel_id).startsWith('dm:')) {
        const msgSrvId = String(targetMsg.channel_id).startsWith('all:')
          ? String(targetMsg.channel_id).slice(4)
          : store.getChannelServerId(targetMsg.channel_id);
        const perms = store.getUserPowerProfile(client.uid);
        canPurge = store.isGlobalAdmin(client.uid)
          || store.hasServerPerm(client.uid, msgSrvId, 'delete_messages')
          || (msgSrvId === 'main' && Boolean(perms.owner || perms.admin || perms.purgeChat || perms.kickBan));
      }
      const res = store.deleteMessage(String(msg.message_id || ''), client.uid, canPurge);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      broadcastChannel(res.channel_id, { type: 'chat:deleted', ...res });
      return;
    }

    case 'chat:react': {
      const targetMsg = store.getMessageById(String(msg.message_id || ''));
      if (!targetMsg || !canAccessChannelChat(client, targetMsg.channel_id)) return;
      const res = store.toggleReaction(targetMsg.id, String(msg.emoji || '').slice(0, 8), client.uid);
      if (!res) return;
      broadcastChannel(res.channel_id, { type: 'chat:reactions', ...res });
      return;
    }

    case 'chat:pin': {
      const chId = resolveIncomingChatChannelId(client, msg.channel_id || '');
      if (!canAccessChannelChat(client, chId)) return;
      if (isVoiceChannelId(chId)) {
        client.conn.sendJson({ type: 'error', message: 'Voice channel chat is ephemeral and cannot be pinned.' });
        return;
      }
      if (!chId.startsWith('dm:')) {
        const chSrvId = chId.startsWith('all:') ? chId.slice(4) : store.getChannelServerId(chId);
        const perms = store.getUserPowerProfile(client.uid);
        const canPin = store.isGlobalAdmin(client.uid)
          || store.hasServerPerm(client.uid, chSrvId, 'pin_messages')
          || (chSrvId === 'main' && Boolean(perms.owner || perms.admin || perms.pinMessages));
        if (!canPin) {
          client.conn.sendJson({ type: 'error', message: 'You need Pin Messages permission.' });
          return;
        }
      }
      const res = store.togglePin(chId, String(msg.message_id || ''), client.uid);
      if (!res) return;
      broadcastChannel(chId, { type: 'chat:pins', ...res });
      return;
    }

    // -------- Profile & Hero Roles --------
    case 'profile:update': {
      if (!checkSlidingRateLimit(profileRateMap, client.uid, 15, 30_000)) {
        client.conn.sendJson({ type: 'error', message: 'Updating profile too fast.' });
        return;
      }
      const updated = store.updateProfile(client.uid, msg.patch || {});
      if (!updated) return;
      if (updated.error) {
        client.conn.sendJson({ type: 'error', message: updated.error });
        client.conn.sendJson({ type: 'profile:error', message: updated.error });
        return;
      }
      client.nickname = updated.nickname;
      broadcast({ type: 'user:updated', user: updated });
      return;
    }

    case 'profile:set_heroes': {
      const res = store.validateAndSetRoles(client.uid, Array.isArray(msg.role_ids) ? msg.role_ids : [], { heroesOnly: true });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      broadcast({ type: 'user:updated', user: res.user });
      return;
    }

    // -------- Friends & Friends-Only Poke --------
    case 'friend:request': {
      if (!checkSlidingRateLimit(friendReqRateMap, client.uid, 15, 60_000)) {
        client.conn.sendJson({ type: 'error', message: 'Too many friend requests. Try again shortly.' });
        return;
      }
      const res = store.createFriendRequest(client.uid, msg.target);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      client.conn.sendJson({ type: 'friend:request_created', request: res.request });
      const target = clients.get(res.request.to_uid);
      if (target) {
        target.conn.sendJson({ type: 'friend:request_created', request: res.request });
      }
      return;
    }

    case 'friend:respond': {
      const res = store.respondFriendRequest(String(msg.request_id || ''), client.uid, Boolean(msg.accept));
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      for (const uid of [res.request.from_uid, res.request.to_uid]) {
        const peer = clients.get(uid);
        if (peer) {
          peer.conn.sendJson({
            type: 'friends:sync',
            friends: store.listFriends(uid),
            friend_requests: store.listFriendRequests(uid),
          });
        }
      }
      return;
    }

    case 'friend:remove': {
      const otherUid = String(msg.target_uid || '');
      store.removeFriend(client.uid, otherUid);
      for (const uid of [client.uid, otherUid]) {
        const peer = clients.get(uid);
        if (peer) {
          peer.conn.sendJson({
            type: 'friends:sync',
            friends: store.listFriends(uid),
            friend_requests: store.listFriendRequests(uid),
          });
        }
      }
      return;
    }

    case 'user:poke': {
      if (!checkSlidingRateLimit(pokeRateMap, client.uid, 10, 15_000)) {
        client.conn.sendJson({ type: 'error', message: 'Slow down poking.' });
        return;
      }
      const targetUid = String(msg.target_uid || '');
      if (store.isBlocked(client.uid, targetUid)) {
        client.conn.sendJson({ type: 'error', message: 'Cannot poke this user.' });
        return;
      }
      const targetUser = store.getUser(targetUid);
      const pokeMode = targetUser?.privacy?.poke || 'friends';
      if (pokeMode === 'none' && !isAdminUser(client.uid)) {
        client.conn.sendJson({ type: 'error', message: 'This user has disabled pokes.' });
        return;
      }
      if (pokeMode === 'friends' && !store.areFriends(client.uid, targetUid) && !isAdminUser(client.uid)) {
        client.conn.sendJson({ type: 'error', message: 'This user only accepts pokes from friends.' });
        return;
      }
      const target = clients.get(targetUid);
      if (!target) {
        client.conn.sendJson({ type: 'error', message: 'User is offline.' });
        return;
      }
      const sender = store.getUser(client.uid);
      target.conn.sendJson({
        type: 'user:poked',
        from_uid: client.uid,
        from_name: sender?.nickname || client.nickname,
        from_avatar_kind: sender?.avatar_kind || 'hero',
        from_avatar_value: sender?.avatar_value || '47',
        message: String(msg.message || 'Hey!').trim().slice(0, 140),
        timestamp: Date.now(),
      });
      client.conn.sendJson({ type: 'toast', message: `Poke sent to ${target.nickname}.` });
      return;
    }

    // -------- Temp Room Owner Controls --------
    case 'temp:update': {
      const chId = String(msg.channel_id || '');
      const ch = store.getChannelById(chId);
      if (!ch || !ch.is_temp) {
        client.conn.sendJson({ type: 'error', message: 'Temporary room not found.' });
        return;
      }
      const perms = store.getUserPermissions(client.uid);
      const isOwner = ch.temp_owner_uid === client.uid;
      const isDesktopMod = client.clientType === 'desktop' && Boolean(perms.manageChannels || perms.owner);
      if (!isOwner && !isDesktopMod) {
        client.conn.sendJson({ type: 'error', message: 'Only the room owner or a desktop admin can update this room.' });
        return;
      }
      const patch = {};
      if (msg.name !== undefined) patch.name = String(msg.name).trim().slice(0, 48) || ch.name;
      if (msg.max_users !== undefined) patch.max_users = Math.min(200, Math.max(0, Number(msg.max_users) || 0));
      if (msg.is_locked !== undefined) patch.is_locked = Boolean(msg.is_locked);
      if (msg.password !== undefined) patch.password = msg.password ? String(msg.password) : null;
      store.updateChannel(chId, patch);
      const chSrv = ch.server_id || 'main';
      broadcastToServer(chSrv, { type: 'channels:update', channels: store.listChannels(chSrv) });
      return;
    }

    case 'temp:kick': {
      const chId = String(msg.channel_id || '');
      const targetUid = String(msg.target_uid || '');
      const ch = store.getChannelById(chId);
      if (!ch || !ch.is_temp) {
        client.conn.sendJson({ type: 'error', message: 'Temporary room not found.' });
        return;
      }
      const perms = store.getUserPermissions(client.uid);
      const isOwner = ch.temp_owner_uid === client.uid;
      const isDesktopMod = client.clientType === 'desktop' && Boolean(perms.manageChannels || perms.moveUsers || perms.owner);
      if (!isOwner && !isDesktopMod) {
        client.conn.sendJson({ type: 'error', message: 'Insufficient permissions to kick from this temporary room.' });
        return;
      }
      const target = clients.get(targetUid);
      if (!target || target.channelId !== chId) return;
      handleVoiceLeave(target, true, { disconnectReason: 'kicked' });
      target.conn.sendJson({ type: 'voice:left' });
      target.conn.sendJson({ type: 'toast', message: 'Removed from temporary room.' });
      return;
    }

    case 'temp:set_access': {
      const chId = String(msg.channel_id || '');
      const ch = store.getChannelById(chId);
      if (!ch || !ch.is_temp) return;
      const perms = store.getUserPermissions(client.uid);
      if (ch.temp_owner_uid !== client.uid && !perms.owner && !perms.admin) {
        client.conn.sendJson({ type: 'error', message: 'Only the room owner can change access.' });
        return;
      }
      const access = msg.access === 'friends' ? 'friends' : 'everyone';
      tempRoomAccess.set(chId, access);
      client.conn.sendJson({ type: 'toast', message: access === 'friends' ? 'Room access: Friends only.' : 'Room access: Everyone.' });
      return;
    }

    case 'temp:ban': {
      const chId = String(msg.channel_id || '');
      const targetUid = String(msg.target_uid || '');
      const ch = store.getChannelById(chId);
      if (!ch || !ch.is_temp || !targetUid || targetUid === ch.temp_owner_uid) return;
      const perms = store.getUserPermissions(client.uid);
      if (ch.temp_owner_uid !== client.uid && !perms.owner && !perms.admin) {
        client.conn.sendJson({ type: 'error', message: 'Only the room owner can ban from this room.' });
        return;
      }
      if (!tempRoomBans.has(chId)) tempRoomBans.set(chId, new Set());
      tempRoomBans.get(chId).add(targetUid);
      const target = clients.get(targetUid);
      if (target && target.channelId === chId) {
        handleVoiceLeave(target, true, { disconnectReason: 'kicked' });
        target.conn.sendJson({ type: 'voice:left' });
        target.conn.sendJson({ type: 'toast', message: 'Banned from this temporary room.' });
      }
      client.conn.sendJson({ type: 'toast', message: 'User banned from this temp room.' });
      return;
    }

    case 'temp:mute': {
      const chId = String(msg.channel_id || '');
      const targetUid = String(msg.target_uid || '');
      const ch = store.getChannelById(chId);
      if (!ch || !ch.is_temp || !targetUid || targetUid === ch.temp_owner_uid) return;
      const perms = store.getUserPermissions(client.uid);
      if (ch.temp_owner_uid !== client.uid && !perms.owner && !perms.admin) {
        client.conn.sendJson({ type: 'error', message: 'Only the room owner can mute in this room.' });
        return;
      }
      const target = clients.get(targetUid);
      if (!target || target.channelId !== chId) return;
      target.muted = Boolean(msg.muted !== false);
      if (target.muted) target.speaking = false;
      broadcastPresenceSoon();
      target.conn.sendJson({ type: 'toast', message: target.muted ? 'Muted by temp room owner.' : 'Unmuted by temp room owner.' });
      return;
    }

    // -------- Desktop-Only Admin Server Management --------
    case 'admin:channel_create': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_channels', srvId)) return;
      const chInput = msg.channel || {};
      const ch = store.createChannel({ ...chInput, server_id: srvId });
      if (chInput.create_clock_child) {
        store.createChannel({
          parent_id: ch.id,
          name: '🕒 Server Clock',
          kind: 'info',
          topic: 'Live server time & schedule',
          sort_order: ch.sort_order + 1,
          server_id: srvId,
        });
      }
      if (chInput.create_temp_child) {
        store.createChannel({
          parent_id: ch.id,
          name: '+ Create Temp Room',
          kind: 'voice',
          topic: 'Join to create your own temporary voice room',
          is_temp_generator: true,
          temp_template: "{user}'s Room",
          sort_order: ch.sort_order + 2,
          server_id: srvId,
        });
      }
      store.logAudit(client.uid, client.nickname, 'CHANNEL_CREATE', ch.name, `Created ${ch.kind} (${srvId})`);
      broadcastToServer(srvId, { type: 'channels:update', channels: store.listChannels(srvId) });
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:channel_banner_update': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_channels', srvId)) return;
      const chId = String(msg.channelId || msg.channel_id || '').trim();
      if (!chId) return;
      if (getChannelServerId(chId) !== srvId && !store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Channel belongs to another server.', message: 'Channel belongs to another server.' });
        return;
      }
      const targetSrvId = getChannelServerId(chId);
      const bannerCard = store.setChannelBannerCard(chId, msg.bannerCard ?? msg.banner_card ?? null);
      store.logAudit(client.uid, client.nickname, 'BANNER_UPDATE', chId, bannerCard ? 'Updated banner card' : 'Cleared banner card');
      broadcastToServer(targetSrvId, { type: 'channel:banner_updated', channel_id: chId, channelId: chId, banner_card: bannerCard, bannerCard });
      broadcastToServer(targetSrvId, { type: 'channels:update', channels: store.listChannels(targetSrvId) });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:channel_update': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_channels', srvId)) return;
      const chId = String(msg.id || '');
      if (!chId) return;
      const targetSrvId = getChannelServerId(chId);
      if (targetSrvId !== srvId && !store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Channel belongs to another server.', message: 'Channel belongs to another server.' });
        return;
      }
      const ch = store.updateChannel(chId, msg.patch || {});
      if (!ch) return;
      store.logAudit(client.uid, client.nickname, 'CHANNEL_UPDATE', ch.name, 'Updated settings');
      broadcastToServer(targetSrvId, { type: 'channels:update', channels: store.listChannels(targetSrvId) });
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:channel_delete': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_channels', srvId)) return;
      const chId = String(msg.id || '');
      const targetSrvId = getChannelServerId(chId);
      if (targetSrvId !== srvId && !store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Channel belongs to another server.', message: 'Channel belongs to another server.' });
        return;
      }
      // Guard non-deletable default channel before evicting occupants.
      const existingCh = store.getChannelById(chId);
      if (!existingCh) {
        client.conn.sendJson({ type: 'error', message: 'Channel not found.' });
        return;
      }
      if (existingCh.is_default) {
        client.conn.sendJson({ type: 'error', message: 'Cannot delete the default entrance channel.' });
        return;
      }
      // Evict all occupants cleanly (closing voice sessions + removing from LiveKit) BEFORE deleting from SQLite.
      const occupants = [...clients.values()].filter((c) => c.channelId === chId);
      for (const occ of occupants) {
        handleVoiceLeave(occ, true, { disconnectReason: 'kicked', skipReconcile: true, skipPresence: true });
        occ.conn.sendJson({ type: 'voice:left', reason: 'channel_deleted', message: 'Channel was deleted.' });
      }
      cancelSoloSfuTimer(chId);
      shedChannels.delete(chId);
      tempRoomAccess.delete(chId);
      tempRoomBans.delete(chId);
      if (store.getChannelById(chId)) {
        const res = store.deleteChannel(chId);
        if (!res.ok) {
          client.conn.sendJson({ type: 'error', message: res.error });
          return;
        }
      }
      if (occupants.length > 0) broadcastPresenceSoon();
      store.logAudit(client.uid, client.nickname, 'CHANNEL_DELETE', chId, 'Removed channel');
      broadcastToServer(targetSrvId, { type: 'channels:update', channels: store.listChannels(targetSrvId) });
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:channel_reorder': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_channels', srvId)) return;
      store.reorderChannels(msg.order || [], srvId);
      broadcastToServer(srvId, { type: 'channels:update', channels: store.listChannels(srvId) });
      return;
    }

    case 'admin:role_create': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_roles', srvId)) return;
      const actor = store.getUserPowerProfile(client.uid);
      const isGlobal = store.isGlobalAdmin(client.uid);
      const roleInput = msg.role || {};
      if (!isGlobal && roleInput.permissions) {
        const chk = validateRolePermGrant(actor, roleInput.permissions);
        if (!chk.ok) {
          client.conn.sendJson({ type: 'error', message: chk.error });
          return;
        }
      }
      const r = store.createRole({
        ...roleInput,
        scope: 'server',
        server_id: srvId,
        icon_url: roleInput.icon_url || '',
      });
      invalidateAllPowerCaches();
      store.logAudit(client.uid, client.nickname, 'ROLE_CREATE', r.name, `${r.category} (${srvId})`);
      broadcastToServer(srvId, { type: 'roles:update', roles: store.listRoles(srvId, { includeHiddenGlobal: true }) }, (c) => store.isGlobalAdmin(c.uid));
      broadcastToServer(srvId, { type: 'roles:update', roles: store.listRoles(srvId, { includeHiddenGlobal: false }) }, (c) => !store.isGlobalAdmin(c.uid));
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:role_update': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_roles', srvId)) return;
      const roleId = String(msg.id || '');
      const isGlobal = store.isGlobalAdmin(client.uid);
      const actor = store.getUserPowerProfile(client.uid);
      const targetRole = store.listRoles(null, { includeHiddenGlobal: true }).find((x) => x.id === roleId);
      if (!targetRole) return;
      if (!isGlobal) {
        if (targetRole.scope === 'global' || GLOBAL_ROLE_SET.has(roleId)) {
          client.conn.sendJson({ type: 'error', error: 'Cannot modify a global role.', message: 'Cannot modify a global role.' });
          return;
        }
        if (String(targetRole.server_id || 'main') !== srvId) {
          client.conn.sendJson({ type: 'error', error: 'Role belongs to another server.', message: 'Role belongs to another server.' });
          return;
        }
        if (roleId === '72' || roleId === `${srvId}_owner` || targetRole.permissions?.owner || (srvId === 'main' && Number(targetRole.permissions?.power_level || 0) >= Number(actor.power_level || 0)) || (srvId !== 'main' && !store.isServerOwner(client.uid, srvId) && targetRole.permissions?.manage_roles)) {
          client.conn.sendJson({ type: 'error', message: 'Insufficient power to edit this role.' });
          return;
        }
        const nextCategory = msg.patch?.category !== undefined ? String(msg.patch.category) : targetRole.category;
        if (nextCategory === 'power' && msg.patch?.permissions) {
          const chk = validateRolePermGrant(actor, msg.patch.permissions);
          if (!chk.ok) {
            client.conn.sendJson({ type: 'error', message: chk.error });
            return;
          }
        }
      }
      const patchObj = { ...(msg.patch || {}) };
      if (patchObj.icon_url !== undefined) patchObj.icon_url = String(patchObj.icon_url || '');
      const r = store.updateRole(roleId, patchObj);
      if (!r) return;
      invalidateAllPowerCaches();
      syncLiveKitForVoiceUsers();
      const targetSrvId = r.server_id || srvId;
      store.logAudit(client.uid, client.nickname, 'ROLE_UPDATE', r.name, r.category);
      broadcastToServer(targetSrvId, { type: 'roles:update', roles: store.listRoles(targetSrvId, { includeHiddenGlobal: true }) }, (c) => store.isGlobalAdmin(c.uid));
      broadcastToServer(targetSrvId, { type: 'roles:update', roles: store.listRoles(targetSrvId, { includeHiddenGlobal: false }) }, (c) => !store.isGlobalAdmin(c.uid));
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:role_delete': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_roles', srvId)) return;
      const roleId = String(msg.id || '');
      const isGlobal = store.isGlobalAdmin(client.uid);
      const actor = store.getUserPowerProfile(client.uid);
      const targetRole = store.listRoles(null, { includeHiddenGlobal: true }).find((x) => x.id === roleId);
      if (!isGlobal && targetRole) {
        if (targetRole.scope === 'global' || GLOBAL_ROLE_SET.has(roleId)) {
          client.conn.sendJson({ type: 'error', error: 'Cannot delete a global role.', message: 'Cannot delete a global role.' });
          return;
        }
        if (String(targetRole.server_id || 'main') !== srvId) {
          client.conn.sendJson({ type: 'error', error: 'Role belongs to another server.', message: 'Role belongs to another server.' });
          return;
        }
        if (roleId === '72' || roleId === `${srvId}_owner` || targetRole.permissions?.owner || (srvId === 'main' && Number(targetRole.permissions?.power_level || 0) >= Number(actor.power_level || 0)) || (srvId !== 'main' && !store.isServerOwner(client.uid, srvId) && targetRole.permissions?.manage_roles)) {
          client.conn.sendJson({ type: 'error', message: 'Insufficient power to delete this role.' });
          return;
        }
      }
      const res = store.deleteRole(roleId);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      invalidateAllPowerCaches();
      syncLiveKitForVoiceUsers();
      store.logAudit(client.uid, client.nickname, 'ROLE_DELETE', roleId, 'Deleted role');
      broadcastToServer(srvId, { type: 'roles:update', roles: store.listRoles(srvId, { includeHiddenGlobal: true }) }, (c) => store.isGlobalAdmin(c.uid));
      broadcastToServer(srvId, { type: 'roles:update', roles: store.listRoles(srvId, { includeHiddenGlobal: false }) }, (c) => !store.isGlobalAdmin(c.uid));
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:user_set_roles': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_roles', srvId)) return;
      const targetUid = String(msg.target_uid || '');
      const isGlobal = store.isGlobalAdmin(client.uid);
      if (!isGlobal && srvId === 'main' && !checkPowerHierarchy(client, targetUid, 'modify_power')) return;
      if (!isGlobal && srvId !== 'main' && targetUid !== client.uid && (store.isGlobalAdmin(targetUid) || store.isServerOwner(targetUid, srvId))) {
        client.conn.sendJson({ type: 'error', message: 'Cannot modify roles of a server owner or global admin.' });
        return;
      }
      const nextRoleIds = Array.isArray(msg.role_ids) ? msg.role_ids.map(String) : [];
      if (!isGlobal && !canAssignRoleDelta(client.uid, targetUid, nextRoleIds, srvId)) {
        client.conn.sendJson({ type: 'error', message: 'Cannot assign or remove Owner, global, cross-server, or higher-power roles.' });
        return;
      }
      const res = store.validateAndSetRoles(targetUid, nextRoleIds, { actorIsGlobalAdmin: isGlobal, serverId: srvId });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      invalidatePowerCache(targetUid);
      syncLiveKitForVoiceUsers((c) => c.uid === targetUid);
      store.logAudit(client.uid, client.nickname, 'USER_ROLES', res.user?.nickname || targetUid, `${res.user?.roles.length || 0} roles`);
      broadcast({ type: 'user:updated', user: res.user }, (c) => store.isGlobalAdmin(c.uid));
      broadcast({ type: 'user:updated', user: filterHiddenRolesForViewer(res.user, false) }, (c) => !store.isGlobalAdmin(c.uid));
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:user_voice_mod': {
      if (!requireDesktopAdmin(client, ['serverMute', 'serverDeafen', 'timeout', 'kickBan'])) return;
      const targetUid = String(msg.target_uid || '');
      if (!targetUid) return;
      if (!checkPowerHierarchy(client, targetUid, 'modify_power')) return;
      const patch = {};
      if (typeof msg.server_muted === 'boolean') patch.server_muted = msg.server_muted;
      if (typeof msg.server_deafened === 'boolean') patch.server_deafened = msg.server_deafened;
      if (msg.timeout_minutes !== undefined) {
        const rawMins = Number(msg.timeout_minutes);
        if (!Number.isFinite(rawMins) || rawMins <= 0) {
          patch.timeout_until = 0;
        } else {
          const capped = Math.min(rawMins, 10080);
          patch.timeout_until = Date.now() + Math.round(capped * 60_000);
        }
      }
      const updated = store.setUserVoiceModeration(targetUid, patch);
      if (!updated) {
        client.conn.sendJson({ type: 'error', message: 'User not found.' });
        return;
      }
      const parts = [];
      if (patch.server_muted !== undefined) parts.push(`mute=${updated.server_muted}`);
      if (patch.server_deafened !== undefined) parts.push(`deaf=${updated.server_deafened}`);
      if (patch.timeout_until !== undefined) parts.push(updated.timeout_until > Date.now() ? `timeout_until=${updated.timeout_until}` : 'timeout=cleared');
      store.logAudit(client.uid, client.nickname, 'VOICE_MOD', updated.nickname, parts.join(', '));

      const caseReason = String(msg.reason || parts.join(', '));
      if (patch.timeout_until !== undefined) {
        const durMins = updated.timeout_until > Date.now() ? Math.min(10080, Math.round(Number(msg.timeout_minutes) || 0)) : 0;
        store.createModerationCase({
          case_type: durMins > 0 ? 'timeout' : 'timeout_clear',
          target_uid: updated.uid,
          target_name: updated.nickname,
          actor_uid: client.uid,
          actor_name: client.nickname,
          reason: caseReason,
          duration_mins: durMins,
        });
      }
      if (patch.server_muted !== undefined) {
        store.createModerationCase({
          case_type: updated.server_muted ? 'server_mute' : 'server_unmute',
          target_uid: updated.uid,
          target_name: updated.nickname,
          actor_uid: client.uid,
          actor_name: client.nickname,
          reason: caseReason,
          duration_mins: 0,
        });
      }
      if (patch.server_deafened !== undefined) {
        store.createModerationCase({
          case_type: updated.server_deafened ? 'server_deafen' : 'server_undeafen',
          target_uid: updated.uid,
          target_name: updated.nickname,
          actor_uid: client.uid,
          actor_name: client.nickname,
          reason: caseReason,
          duration_mins: 0,
        });
      }

      const targets = allUserSessions(targetUid);
      for (const target of targets) {
        const mod = syncEffectiveVoiceMod(target, target.voiceServerId || null);
        target.conn.sendJson({
          type: 'voice:mod_enforced',
          server_muted: mod.serverMuted,
          server_deafened: mod.serverDeafened,
          timeout_until: mod.timeoutUntil,
          by_name: client.nickname,
        });
        syncLiveKitParticipantPublish(target);
      }

      broadcast({ type: 'user:updated', user: updated });
      broadcastPresenceSoon();
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:user_toggle_vip': {
      if (!requireGlobalAdmin(client)) return;
      const targetUid = String(msg.target_uid || '');
      const u = store.setUserVip(targetUid, Boolean(msg.vip));
      if (!u) return;
      store.logAudit(client.uid, client.nickname, msg.vip ? 'VIP_GRANT' : 'VIP_REVOKE', u.nickname, '');
      broadcast({ type: 'user:updated', user: u });
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:user_move': {
      const uids = (Array.isArray(msg.target_uids) ? msg.target_uids : [msg.target_uid]).map(String);
      const chId = String(msg.channel_id || '');
      const destCh = store.getChannelById(chId);
      if (!destCh || destCh.kind !== 'voice') {
        client.conn.sendJson({ type: 'error', message: 'Destination voice channel not found.' });
        return;
      }
      const destSrvId = String(destCh.server_id || 'main');
      const isGlobal = store.isGlobalAdmin(client.uid);
      if (!isGlobal && !requireServerPerm(client, 'move_members', destSrvId)) return;
      const actorPerms = store.getUserPowerProfile(client.uid);
      if (!isGlobal) {
        if (destSrvId !== 'main' && (!store.isServerMember(destSrvId, client.uid) || store.isServerBanned(destSrvId, client.uid))) {
          client.conn.sendJson({ type: 'error', message: 'You cannot move users into a server you do not belong to.' });
          return;
        }
        if (store.evaluateChannelPerm(client.uid, chId, 'join') === 'deny') {
          client.conn.sendJson({ type: 'error', message: 'You do not have permission to access that channel.' });
          return;
        }
        if (destCh.is_locked && !actorPerms.joinLocked && !store.hasServerPerm(client.uid, destSrvId, 'join_locked')) {
          client.conn.sendJson({ type: 'error', message: 'Cannot move into a locked channel without Join Locked permission.' });
          return;
        }
        if (Number(destCh.needed_join_power || 0) > Number(actorPerms.join_power || 0)) {
          client.conn.sendJson({ type: 'error', message: 'Insufficient join power for destination channel.' });
          return;
        }
      }
      let moved = 0;
      for (const rawUid of uids) {
        if (rawUid.startsWith('bot:')) {
          if (!isGlobal) continue;
          const bRes = botEngine?.moveBotByAdmin(rawUid, chId);
          if (bRes?.ok) {
            moved++;
            if (bRes.sticky_snap) {
              client.conn.sendJson({ type: 'toast', message: `${bRes.bot?.name || 'Bot'} is sticky — snapping back in 1.5s.` });
            }
          }
          continue;
        }
        if (!isGlobal && destSrvId !== 'main' && (!store.isServerMember(destSrvId, rawUid) || store.isServerBanned(destSrvId, rawUid))) continue;
        if (!isGlobal && !checkPowerHierarchy(client, rawUid, 'modify_power')) continue;
        const target = clients.get(rawUid);
        if (!target || target.channelId === chId) continue;
        if (moveHumanToChannel(target, chId, 'You were moved by an administrator.')) moved++;
      }
      store.logAudit(client.uid, client.nickname, 'USER_MOVE', `${moved} user(s)`, `→ #${chId}`);
      broadcastPresenceSoon();
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:user_kick': {
      if (!requireDesktopAdmin(client, ['kick', 'kickBan'])) return;
      const targetUid = String(msg.target_uid || '');
      if (!checkPowerHierarchy(client, targetUid, 'kick_power')) return;
      const target = clients.get(targetUid);
      const allTargets = allUserSessions(targetUid);
      if (!allTargets.length) return;
      const targetName = (target || allTargets[0]).nickname;
      const fromChannel = Boolean(msg.from_channel);
      if (fromChannel) {
        if (target) {
          handleVoiceLeave(target, true, { disconnectReason: 'kicked' });
          target.conn.sendJson({ type: 'voice:left' });
          target.conn.sendJson({ type: 'toast', message: msg.reason || 'Kicked from voice channel.' });
        }
      } else {
        // Clear extraSessions first so closing primary never promotes another device.
        extraSessions.delete(targetUid);
        for (const s of allTargets) {
          handleVoiceLeave(s, true, { disconnectReason: 'kicked' });
          s.conn.sendJson({ type: 'auth:error', message: msg.reason || 'Kicked from server.' });
          s.conn.close(4004, 'Kicked');
        }
      }
      store.logAudit(client.uid, client.nickname, fromChannel ? 'KICK_CHANNEL' : 'KICK_SERVER', targetName, msg.reason || '');
      store.createModerationCase({
        case_type: fromChannel ? 'kick_channel' : 'kick_server',
        target_uid: targetUid,
        target_name: targetName,
        actor_uid: client.uid,
        actor_name: client.nickname,
        reason: msg.reason || '',
        duration_mins: 0,
      });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:ban_create': {
      if (!requireGlobalAdmin(client)) return;
      const targetUid = String(msg.target_uid || '');
      if (!checkPowerHierarchy(client, targetUid, 'ban_power')) return;
      const ban = store.createBan({
        target_uid: targetUid,
        scope: msg.scope || 'uid',
        reason: msg.reason || 'Banned by administrator',
        duration_mins: msg.duration_mins || 0,
        banned_by: client.nickname,
      });
      store.logAudit(client.uid, client.nickname, 'BAN_CREATE', ban.target_name, `${ban.scope} · ${ban.reason}`);
      store.createModerationCase({
        case_type: 'ban',
        target_uid: targetUid,
        target_name: ban.target_name,
        actor_uid: client.uid,
        actor_name: client.nickname,
        reason: ban.reason,
        duration_mins: Math.max(0, Math.round(Number(msg.duration_mins) || 0)),
      });
      // Disconnect all matching sessions (extraSessions first so primary close cannot promote a banned device).
      for (const [eUid, eSet] of [...extraSessions.entries()]) {
        for (const active of [...eSet]) {
          if (store.checkBan({ uid: active.uid, hwid: active.hwid, ip: active.ip })) {
            eSet.delete(active);
            if (eSet.size === 0) extraSessions.delete(eUid);
            active.conn.sendJson({ type: 'auth:banned', scope: ban.scope, reason: ban.reason, expires_at: ban.expires_at });
            active.conn.close(4003, 'Banned');
          }
        }
      }
      for (const active of [...clients.values()]) {
        if (store.checkBan({ uid: active.uid, hwid: active.hwid, ip: active.ip })) {
          if (active.channelId && active.roomTopology === 'sfu') {
            removeLiveKitParticipant(active.channelId, active.uid);
          }
          active.conn.sendJson({ type: 'auth:banned', scope: ban.scope, reason: ban.reason, expires_at: ban.expires_at });
          active.conn.close(4003, 'Banned');
        }
      }
      broadcast({ type: 'bans:update', bans: store.listBans() }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:ban_remove': {
      if (!requireGlobalAdmin(client)) return;
      store.removeBan(String(msg.ban_id || ''));
      store.logAudit(client.uid, client.nickname, 'BAN_REMOVE', String(msg.ban_id || ''), '');
      broadcast({ type: 'bans:update', bans: store.listBans() }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      broadcast({ type: 'audit:update', audit_log: store.listAudit(60) }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      return;
    }

    case 'admin:config_update': {
      const srvId = getClientViewingServerId(client);
      const rawPatch = msg.patch || msg.config || msg;
      const changedKeys = Object.keys(rawPatch || {}).filter((k) => k !== 'type' && k !== 'patch' && k !== 'config');
      if (store.isGlobalAdmin(client.uid)) {
        if (client.clientType !== 'desktop') {
          client.conn.sendJson({ type: 'error', error: 'Admin tools are desktop-only.', message: 'Admin tools are desktop-only.' });
          return;
        }
        const server_config = store.updateServerConfig(rawPatch);
        const ownerPatch = {};
        if (rawPatch.server_name !== undefined) ownerPatch.name = rawPatch.server_name;
        if (rawPatch.name !== undefined) ownerPatch.name = rawPatch.name;
        if (rawPatch.welcome_message !== undefined) ownerPatch.welcome_message = rawPatch.welcome_message;
        if (rawPatch.community_rules !== undefined) ownerPatch.community_rules = rawPatch.community_rules;
        if (rawPatch.auto_afk_mins !== undefined) ownerPatch.auto_afk_mins = rawPatch.auto_afk_mins;
        if (rawPatch.auto_afk_channel_id !== undefined) ownerPatch.auto_afk_channel_id = rawPatch.auto_afk_channel_id;
        if (rawPatch.icon_url !== undefined) ownerPatch.icon_url = rawPatch.icon_url;
        if (rawPatch.name_style !== undefined) ownerPatch.name_style = rawPatch.name_style;
        if (Object.keys(ownerPatch).length) {
          const updatedSrv = store.updateServerOwnerConfig(srvId, ownerPatch);
          if (updatedSrv) broadcastToServer(srvId, { type: 'server:updated', server: updatedSrv });
        }
        store.logAudit(client.uid, client.nickname, 'CONFIG_UPDATE', server_config.server_name, changedKeys.join(', '));
        broadcast({ type: 'server:config_update', server_config });
        broadcastAuditUpdate();
        return;
      }
      if (!requireServerPerm(client, 'manage_server_overview', srvId)) return;
      const disallowed = changedKeys.filter((k) => !SERVER_OVERVIEW_ALLOWED_KEYS.has(k));
      if (disallowed.length > 0) {
        client.conn.sendJson({
          type: 'error',
          error: 'Only Global Admins can change app-wide settings.',
          message: 'Only Global Admins can change app-wide settings.',
        });
        return;
      }
      const ownerPatch = {};
      if (rawPatch.server_name !== undefined) ownerPatch.name = rawPatch.server_name;
      if (rawPatch.name !== undefined) ownerPatch.name = rawPatch.name;
      if (rawPatch.welcome_message !== undefined) ownerPatch.welcome_message = rawPatch.welcome_message;
      if (rawPatch.community_rules !== undefined) ownerPatch.community_rules = rawPatch.community_rules;
      if (rawPatch.auto_afk_mins !== undefined) ownerPatch.auto_afk_mins = rawPatch.auto_afk_mins;
      if (rawPatch.auto_afk_channel_id !== undefined) ownerPatch.auto_afk_channel_id = rawPatch.auto_afk_channel_id;
      if (rawPatch.icon_url !== undefined) ownerPatch.icon_url = rawPatch.icon_url;
      if (rawPatch.name_style !== undefined) ownerPatch.name_style = rawPatch.name_style;
      const updatedSrv = store.updateServerOwnerConfig(srvId, ownerPatch);
      if (!updatedSrv) {
        client.conn.sendJson({ type: 'error', error: 'Server not found.', message: 'Server not found.' });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'SERVER_OVERVIEW_UPDATE', updatedSrv.name, changedKeys.join(', '));
      broadcastToServer(srvId, { type: 'server:updated', server: updatedSrv });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:channel_clone': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_channels', srvId)) return;
      const srcId = String(msg.id || '');
      const targetSrvId = getChannelServerId(srcId);
      if (targetSrvId !== srvId && !store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Channel belongs to another server.', message: 'Channel belongs to another server.' });
        return;
      }
      const ch = store.cloneChannel(srcId);
      if (!ch) {
        client.conn.sendJson({ type: 'error', message: 'Channel not found.' });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'CHANNEL_CLONE', ch.name, `Cloned from ${srcId}`);
      broadcastToServer(targetSrvId, { type: 'channels:update', channels: store.listChannels(targetSrvId) });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:channel_perms_set': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_channels', srvId)) return;
      const chId = String(msg.channel_id || '');
      const targetSrvId = getChannelServerId(chId);
      if (targetSrvId !== srvId && !store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Channel belongs to another server.', message: 'Channel belongs to another server.' });
        return;
      }
      const ch = store.getChannelById(chId);
      if (!ch || (ch.server_id || 'main') !== targetSrvId) {
        client.conn.sendJson({ type: 'error', message: 'Channel not found.' });
        return;
      }
      const overrides = store.setChannelPermissions(chId, Array.isArray(msg.overrides) ? msg.overrides : []);
      let presenceChanged = false;
      for (const m of clients.values()) {
        if (m.channelId === chId) {
          if (m.speaking && store.evaluateChannelPerm(m.uid, chId, 'speak') === 'deny') {
            m.speaking = false;
            presenceChanged = true;
          }
          syncLiveKitParticipantPublish(m);
        }
      }
      store.logAudit(client.uid, client.nickname, 'CHANNEL_PERMS', ch.name, `${overrides.length} override(s)`);
      broadcastToServer(targetSrvId, { type: 'channels:update', channels: store.listChannels(targetSrvId) });
      if (presenceChanged) broadcastPresenceSoon();
      broadcastAuditUpdate();
      return;
    }

    case 'admin:case_create': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, ['manage_reports', 'ban_members', 'kick_members', 'timeout_members'], srvId)) return;
      const caseType = String(msg.case_type || '');
      if (caseType !== 'warn' && caseType !== 'note') {
        client.conn.sendJson({ type: 'error', message: 'Invalid case type.' });
        return;
      }
      const targetUid = String(msg.target_uid || '');
      if (!targetUid) {
        client.conn.sendJson({ type: 'error', message: 'Target user is required.' });
        return;
      }
      const targetUser = store.getUser(targetUid);
      const targetName = targetUser?.nickname || String(msg.target_name || targetUid);
      const c = store.createModerationCase({
        server_id: srvId,
        case_type: caseType,
        target_uid: targetUid,
        target_name: targetName,
        actor_uid: client.uid,
        actor_name: client.nickname,
        reason: msg.reason || '',
        duration_mins: 0,
      });
      store.logAudit(client.uid, client.nickname, caseType === 'warn' ? 'MOD_WARN' : 'MOD_NOTE', targetName, c.reason);
      broadcastAuditUpdate();
      client.conn.sendJson({
        type: 'admin:cases_data',
        target_uid: targetUid,
        server_id: srvId,
        cases: store.listModerationCases({ target_uid: targetUid, limit: 80, server_id: srvId }),
      });
      if (caseType === 'warn') {
        const onlineTarget = clients.get(targetUid);
        if (onlineTarget) {
          onlineTarget.conn.sendJson({
            type: 'mod:warned',
            case_id: c.id,
            reason: c.reason,
            by_name: client.nickname,
          });
        }
      }
      return;
    }

    case 'admin:cases_list': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, ['manage_reports', 'ban_members', 'kick_members', 'timeout_members'], srvId)) return;
      const targetUid = msg.target_uid ? String(msg.target_uid) : '';
      client.conn.sendJson({
        type: 'admin:cases_data',
        target_uid: targetUid,
        server_id: srvId,
        cases: store.listModerationCases({ target_uid: targetUid, limit: 80, server_id: srvId }),
      });
      return;
    }

    case 'admin:chat_purge': {
      const chId = String(msg.channel_id || '');
      if (!chId || chId.startsWith('dm:')) {
        client.conn.sendJson({ type: 'error', message: 'Cannot purge private DM channels.' });
        return;
      }
      const chSrvId = chId.startsWith('all:') ? chId.slice(4) : store.getChannelServerId(chId);
      if (!store.isGlobalAdmin(client.uid) && !requireServerPerm(client, 'delete_messages', chSrvId)) return;
      const res = store.purgeMessages({
        channel_id: chId,
        count: msg.count,
        target_uid: msg.target_uid ? String(msg.target_uid) : '',
      });
      store.logAudit(
        client.uid,
        client.nickname,
        'CHAT_PURGE',
        chId,
        `Deleted ${res.deleted_ids.length} message(s)${msg.target_uid ? ` from ${msg.target_uid}` : ''}`
      );
      broadcastChannel(chId, { type: 'chat:purged', channel_id: chId, deleted_ids: res.deleted_ids });
      client.conn.sendJson({ type: 'toast', message: `Purged ${res.deleted_ids.length} message(s).` });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:audit_query': {
      if (!requireGlobalAdmin(client)) return;
      client.conn.sendJson({
        type: 'audit:query_result',
        ...store.queryAudit(msg || {}),
      });
      return;
    }

    case 'admin:template_export': {
      if (!requireGlobalAdmin(client)) return;
      client.conn.sendJson({
        type: 'admin:template_data',
        template: store.exportServerTemplate(),
      });
      return;
    }

    case 'admin:template_import': {
      if (!requireGlobalAdmin(client)) return;
      if (!store.getUserPowerProfile(client.uid).owner) {
        client.conn.sendJson({ type: 'error', message: 'Only the Server Owner can import server templates.' });
        return;
      }
      const res = store.importServerTemplate(msg.template);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error || 'Template import failed.' });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'TEMPLATE_IMPORT', 'server', 'Imported server template');
      invalidateAllPowerCaches();
      broadcast({ type: 'server:config_update', server_config: store.getServerConfig() });
      broadcast({ type: 'roles:update', roles: store.listRoles() });
      broadcast({ type: 'channels:update', channels: store.listChannels() });
      broadcastAuditUpdate();
      client.conn.sendJson({ type: 'toast', message: 'Server template imported.' });
      return;
    }

    case 'admin:health': {
      if (!requireGlobalAdmin(client)) return;
      const membersByCh = new Map();
      for (const c of clients.values()) {
        if (!c.channelId) continue;
        if (!membersByCh.has(c.channelId)) membersByCh.set(c.channelId, []);
        membersByCh.get(c.channelId).push({ uid: c.uid, nickname: c.nickname });
      }
      const rooms = store
        .listChannels()
        .filter((ch) => ch.kind === 'voice' && (membersByCh.has(ch.id) || ch.is_temp))
        .map((ch) => ({
          id: ch.id,
          name: ch.name,
          is_temp: Boolean(ch.is_temp),
          members: membersByCh.get(ch.id) || [],
        }));
      const mem = process.memoryUsage();
      client.conn.sendJson({
        type: 'admin:health_data',
        health: {
          uptime_s: Math.floor((Date.now() - startedAt) / 1000),
          memory_mb: Math.round((mem.rss / 1048576) * 10) / 10,
          heap_mb: Math.round((mem.heapUsed / 1048576) * 10) / 10,
          online_users: clients.size,
          voice_rooms: membersByCh.size,
          uploadsBytes: getUploadsTotalBytes(),
          backupCount: store.listBackups(BACKUPS_DIR).length,
          ...store.getDbCounts(),
          rooms,
        },
      });
      return;
    }

    case 'admin:bulk_action': {
      if (!requireGlobalAdmin(client)) return;
      const targetKind = String(msg.target_kind || '');
      const action = String(msg.action || '');
      const ids = Array.isArray(msg.target_ids) ? [...new Set(msg.target_ids.map(String).filter(Boolean))] : [];
      if (!ids.length) return;

      let affected = 0;
      if (targetKind === 'users') {
        if (action === 'move') {
          if (!requireDesktopAdmin(client, 'moveUsers')) return;
          const chId = String(msg.channel_id || '');
          const destCh = store.getChannelById(chId);
          if (!destCh || destCh.kind !== 'voice') {
            client.conn.sendJson({ type: 'error', message: 'Destination voice channel not found.' });
            return;
          }
          for (const rawUid of ids) {
            if (!checkPowerHierarchy(client, rawUid, 'modify_power')) continue;
            const target = clients.get(rawUid);
            if (!target || target.channelId === chId) continue;
            enterVoiceChannel(target, chId, {
              serverId: destCh.server_id || 'main',
              toastMsg: 'You were moved by an administrator.',
              leaveReason: 'server_switch',
              skipReconcile: true,
              skipPresence: true,
            });
            affected++;
          }
          if (affected > 0) {
            reconcileAutoLobbies();
            broadcastPresenceSoon();
          }
        } else if (action === 'server_mute' || action === 'server_unmute') {
          if (!requireDesktopAdmin(client, ['serverMute', 'kickBan'])) return;
          const muteVal = action === 'server_mute';
          for (const rawUid of ids) {
            if (!checkPowerHierarchy(client, rawUid, 'modify_power')) continue;
            const updated = store.setUserVoiceModeration(rawUid, { server_muted: muteVal });
            if (!updated) continue;
            for (const target of allUserSessions(rawUid)) {
              const mod = syncEffectiveVoiceMod(target, target.voiceServerId || null);
              target.conn.sendJson({
                type: 'voice:mod_enforced',
                server_muted: mod.serverMuted,
                server_deafened: mod.serverDeafened,
                timeout_until: mod.timeoutUntil,
                by_name: client.nickname,
              });
              syncLiveKitParticipantPublish(target);
            }
            broadcast({ type: 'user:updated', user: updated });
            affected++;
          }
          if (affected > 0) broadcastPresenceSoon();
        } else if (action === 'kick') {
          if (!requireDesktopAdmin(client, ['kick', 'kickBan'])) return;
          const fromChannel = Boolean(msg.from_channel);
          for (const rawUid of ids) {
            if (!checkPowerHierarchy(client, rawUid, 'kick_power')) continue;
            const target = clients.get(rawUid);
            const allTargets = allUserSessions(rawUid);
            if (!allTargets.length) continue;
            if (fromChannel) {
              if (target) {
                handleVoiceLeave(target, true, { disconnectReason: 'kicked' });
                target.conn.sendJson({ type: 'voice:left' });
                target.conn.sendJson({ type: 'toast', message: msg.reason || 'Kicked from voice channel.' });
              }
            } else {
              extraSessions.delete(rawUid);
              for (const s of allTargets) {
                handleVoiceLeave(s, true, { disconnectReason: 'kicked' });
                s.conn.sendJson({ type: 'auth:error', message: msg.reason || 'Kicked from server.' });
                s.conn.close(4004, 'Kicked');
              }
            }
            affected++;
          }
        } else if (action === 'add_role' || action === 'remove_role') {
          if (!requireDesktopAdmin(client, 'manageRoles')) return;
          const roleId = String(msg.role_id || '');
          if (!roleId) {
            client.conn.sendJson({ type: 'error', message: 'Role ID is required.' });
            return;
          }
          for (const rawUid of ids) {
            if (!checkPowerHierarchy(client, rawUid, 'modify_power')) continue;
            const curRoles = store.getUserRoles(rawUid);
            const nextRoles =
              action === 'add_role'
                ? [...new Set([...curRoles, roleId])]
                : curRoles.filter((r) => r !== roleId);
            if (!canAssignRoleDelta(client.uid, rawUid, nextRoles)) continue;
            const res = store.validateAndSetRoles(rawUid, nextRoles);
            if (res.ok && res.user) {
              invalidatePowerCache(rawUid);
              broadcast({ type: 'user:updated', user: res.user });
              affected++;
            }
          }
        } else {
          client.conn.sendJson({ type: 'error', message: 'Unknown bulk user action.' });
          return;
        }
      } else if (targetKind === 'channels') {
        if (!requireDesktopAdmin(client, 'manageChannels')) return;
        if (action === 'lock' || action === 'unlock') {
          const locked = action === 'lock';
          for (const chId of ids) {
            if (store.updateChannel(chId, { is_locked: locked })) affected++;
          }
        } else if (action === 'delete') {
          for (const chId of ids) {
            const res = store.deleteChannel(chId);
            if (res.ok) affected++;
          }
        } else {
          client.conn.sendJson({ type: 'error', message: 'Unknown bulk channel action.' });
          return;
        }
        if (affected > 0) broadcast({ type: 'channels:update', channels: store.listChannels() });
      } else {
        client.conn.sendJson({ type: 'error', message: 'Invalid bulk target kind.' });
        return;
      }

      store.logAudit(client.uid, client.nickname, 'BULK_ACTION', `${targetKind}:${action}`, `${affected}/${ids.length} affected`);
      broadcastAuditUpdate();
      return;
    }

    case 'admin:snapshot': {
      const srvId = getClientViewingServerId(client);
      const isGlobal = store.isGlobalAdmin(client.uid);
      if (!isGlobal && !requireDesktopAdmin(client)) return;
      const allowPrivate = isGlobal || canViewPrivateInfo(client.uid);
      const rawBans = isGlobal ? store.listBans() : [];
      const safeBans = allowPrivate ? rawBans : rawBans.map(({ target_ip, target_hwid, ...rest }) => rest);
      client.conn.sendJson({
        type: 'admin:snapshot',
        server_config: store.getServerConfig(),
        users: store.listUsers({ includePrivate: allowPrivate }).map((u) => filterHiddenRolesForViewer(u, isGlobal)),
        bans: safeBans,
        audit_log: isGlobal ? store.listAudit(80) : [],
        roles: store.listRoles(srvId, { includeHiddenGlobal: isGlobal }),
        channels: store.listChannels(srvId),
        invites: (isGlobal || store.hasServerPerm(client.uid, srvId, 'manage_invites')) ? store.listInvites(srvId) : [],
        reports: (isGlobal || store.hasServerPerm(client.uid, srvId, 'manage_reports')) ? store.listReports({ server_id: srvId, limit: 100 }) : [],
        scheduled: isGlobal ? store.listScheduledAnnouncements() : [],
        backups: isGlobal ? store.listBackups(BACKUPS_DIR) : [],
        soundboard: store.listSoundboardClips(),
        events: store.listEvents(),
        lfgPosts: store.listLfgPosts(),
        bots: isGlobal && botEngine ? botEngine.listBots() : [],
        bot_config: isGlobal && botEngine ? botEngine.getConfig() : {},
      });
      return;
    }

    // -------- Admin: Native DLP Bot Engine --------
    case 'admin:bots_config_get': {
      if (!requireBotAccess(client)) return;
      client.conn.sendJson({
        type: 'admin:bots_config',
        config: botEngine.getConfig(),
        bots: botEngine.listBots(),
      });
      return;
    }

    case 'admin:bots_config_save': {
      if (!requireBotAccess(client)) return;
      const patch = msg.config || msg.patch || msg;
      const { config, bots } = botEngine.saveConfig(patch);
      store.logAudit(client.uid, client.nickname, 'BOT_CONFIG_SAVE', 'DLP Bot Engine', 'Updated bot settings');
      broadcast(
        { type: 'admin:bots_config', config, bots },
        (c) => c.clientType === 'desktop' && isAdminUser(c.uid)
      );
      broadcast({ type: 'bot:music', bots });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:bot_action': {
      if (!requireBotAccess(client)) return;
      const botId = String(msg.botId || msg.bot_id || '');
      const action = String(msg.action || '');
      const res = botEngine.handleBotAction({
        botId,
        action,
        channelId: msg.channel_id || msg.channelId || '',
        bot: msg.bot || null,
      });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      const bots = botEngine.listBots();
      broadcast({ type: 'bot:music', bots });
      store.logAudit(client.uid, client.nickname, 'BOT_ACTION', botId || res.id || '', action);
      broadcast(
        { type: 'admin:bots_config', config: botEngine.getConfig(), bots },
        (c) => c.clientType === 'desktop' && isAdminUser(c.uid)
      );
      broadcastAuditUpdate();
      return;
    }

    case 'admin:bot_send': {
      if (!requireBotAccess(client)) return;
      const res = botEngine.sendAsBot({
        botId: msg.botId || msg.bot_id || '',
        targetType: msg.targetType || msg.target_type || 'channel',
        targetId: msg.targetId || msg.target_id || 'all',
        message: msg.message || '',
      });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'BOT_SEND', String(msg.botId || msg.bot_id || ''), `${msg.targetType || 'channel'} -> ${msg.targetId || 'all'}`);
      broadcastAuditUpdate();
      return;
    }

    case 'admin:bot_audio_list': {
      if (!requireBotAccess(client)) return;
      const botId = String(msg.botId || msg.bot_id || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const info = listBotAudioFilesOnDisk(botId);
      client.conn.sendJson({ type: 'admin:bot_audio', botId, ...info });
      return;
    }

    case 'admin:bot_audio_delete': {
      if (!requireBotAccess(client)) return;
      const filename = String(msg.filename || '').trim();
      if (!BOT_AUDIO_RE.test(filename)) {
        client.conn.sendJson({ type: 'error', message: 'Invalid audio filename.' });
        return;
      }
      const full = path.join(BOT_AUDIO_DIR, filename);
      if (!isInsideDir(BOT_AUDIO_DIR, full) || !fs.existsSync(full)) {
        client.conn.sendJson({ type: 'error', message: 'Audio file not found.' });
        return;
      }
      const owner = botAudioOwnerOf(filename);
      try { fs.unlinkSync(full); } catch {}
      store.deleteUploadMeta(filename);
      // Clear track_url on any bot pointing at the deleted file
      const cfg = botEngine.getConfig();
      const music = { ...(cfg.bot_music || {}) };
      let changed = false;
      for (const [id, m] of Object.entries(music)) {
        if (m && m.track_url === `bot-audio/${filename}`) {
          music[id] = { ...m, enabled: false, track_url: '' };
          changed = true;
        }
      }
      if (changed) {
        const saved = botEngine.saveConfig({ bot_music: music });
        broadcast({ type: 'bot:music', bots: saved.bots });
        broadcast({ type: 'admin:bots_config', config: saved.config, bots: saved.bots }, (c) => c.clientType === 'desktop' && isAdminUser(c.uid));
      }
      const info = listBotAudioFilesOnDisk(owner);
      client.conn.sendJson({ type: 'admin:bot_audio', botId: owner, ...info });
      store.logAudit(client.uid, client.nickname, 'BOT_AUDIO_DELETE', owner || 'bot', filename);
      broadcastAuditUpdate();
      return;
    }

    // -------- Ultra-Fast P2P Screen Share Signaling (480p24 Free, 720p30 VIP, 1080p60 VIP+) --------
    case 'screen:start': {
      if (clients.get(client.uid) !== client) return;
      if (!checkSlidingRateLimit(screenStartRateMap, client.uid, 4, 10_000)) {
        client.conn.sendJson({ type: 'error', message: 'Slow down starting screen share.' });
        return;
      }
      if (!client.channelId) {
        client.conn.sendJson({ type: 'error', message: 'Join a voice channel to share your screen.' });
        return;
      }
      if (client.serverMuted || client.serverDeafened || Number(client.timeoutUntil || 0) > Date.now()) {
        client.conn.sendJson({ type: 'error', message: 'You cannot share your screen while muted, deafened, or timed out.' });
        return;
      }
      const u = store.getUser(client.uid);
      const roles = Array.isArray(u?.roles) ? u.roles.map(String) : [];
      const perms = u?.permissions || {};
      if (!store.isGlobalAdmin(client.uid) && !roles.includes('326')) {
        client.conn.sendJson({ type: 'error', message: 'You need the Share Screen role to share your screen.' });
        return;
      }
      const tierRank = (perms.owner || perms.admin || u?.is_vip_plus || roles.includes('324')) ? 2
        : (u?.is_vip || roles.includes('320')) ? 1 : 0;
      const maxW = tierRank >= 2 ? 1920 : tierRank >= 1 ? 1280 : 854;
      const maxH = tierRank >= 2 ? 1080 : tierRank >= 1 ? 720 : 480;
      const maxFps = tierRank >= 2 ? 60 : tierRank >= 1 ? 30 : 24;
      const chId = client.channelId;
      const w = Math.max(320, Math.min(maxW, Math.round(Number(msg.width) || 854)));
      const h = Math.max(180, Math.min(maxH, Math.round(Number(msg.height) || 480)));
      const fr = Math.max(10, Math.min(maxFps, Math.round(Number(msg.fps) || 24)));
      stopScreenShare(client.uid, { reason: 'restarted', broadcastState: false });
      const stream = {
        uid: client.uid,
        nickname: client.nickname,
        channelId: chId,
        width: w,
        height: h,
        fps: fr,
        hasAudio: Boolean(msg.hasAudio),
        voiceMutedForViewers: Boolean(msg.voiceMutedForViewers),
        startedAt: Date.now(),
        watchers: new Set(),
      };
      activeStreams.set(client.uid, stream);
      client.lastActivityAt = Date.now();
      if (client.voiceSessionId) {
        try { store.updateVoiceSessionTelemetry(client.voiceSessionId, { had_screen_share: 1 }); } catch {}
      }
      const roomMembers = [...clients.values()].filter((c) => c.channelId === chId);
      reconcileShedState(chId, roomMembers.length, true);
      broadcastRoomTopology(chId);
      broadcastScreenState(chId);
      broadcastPresenceSoon();
      broadcast(
        { type: 'toast', message: `${client.nickname} started sharing screen (${h}p${fr}).` },
        (c) => c.channelId === chId && c.uid !== client.uid
      );
      return;
    }

    case 'screen:stop': {
      if (clients.get(client.uid) !== client) return;
      if (stopScreenShare(client.uid, { reason: 'stopped', broadcastState: true })) {
        broadcastPresenceSoon();
      }
      return;
    }

    case 'screen:update': {
      if (clients.get(client.uid) !== client) return;
      const stream = activeStreams.get(client.uid);
      if (!stream) return;
      if (typeof msg.voiceMutedForViewers === 'boolean') {
        stream.voiceMutedForViewers = msg.voiceMutedForViewers;
      }
      if (typeof msg.hasAudio === 'boolean') {
        stream.hasAudio = msg.hasAudio;
      }
      broadcastScreenState(stream.channelId);
      return;
    }

    case 'screen:watch': {
      if (clients.get(client.uid) !== client) return;
      const streamerUid = String(msg.streamer_uid || msg.streamerUid || '');
      if (!streamerUid || streamerUid === client.uid) return;
      const stream = activeStreams.get(streamerUid);
      if (!stream) {
        client.conn.sendJson({ type: 'screen:stopped', streamer_uid: streamerUid, reason: 'not_found' });
        return;
      }
      if (!client.channelId || client.channelId !== stream.channelId) {
        client.conn.sendJson({ type: 'error', message: 'Join the same voice channel to watch this stream.' });
        return;
      }
      const streamer = clients.get(streamerUid);
      if (!streamer) {
        stopScreenShare(streamerUid, { reason: 'offline', broadcastState: true });
        return;
      }
      client.lastActivityAt = Date.now();
      if (!stream.watchers.has(client.uid)) {
        stream.watchers.add(client.uid);
        streamer.conn.sendJson({
          type: 'screen:watcher_joined',
          watcher_uid: client.uid,
          watcher_name: client.nickname,
        });
        broadcastScreenState(stream.channelId);
      }
      return;
    }

    case 'screen:unwatch': {
      if (clients.get(client.uid) !== client) return;
      const streamerUid = String(msg.streamer_uid || msg.streamerUid || '');
      const stream = activeStreams.get(streamerUid);
      if (!stream) return;
      if (stream.watchers.delete(client.uid)) {
        const streamer = clients.get(streamerUid);
        if (streamer) {
          streamer.conn.sendJson({ type: 'screen:watcher_left', watcher_uid: client.uid });
        }
        broadcastScreenState(stream.channelId);
      }
      return;
    }

    case 'screen:offer':
    case 'screen:answer':
    case 'screen:ice': {
      if (clients.get(client.uid) !== client) return;
      if (!checkSlidingRateLimit(screenSignalRateMap, client.uid, 200, 5_000)) return;
      const toUid = String(msg.to_uid || msg.target_uid || '');
      if (!toUid) return;
      const target = clients.get(toUid);
      if (!target) return;
      // Validate sender/recipient share an active stream relationship (prevents unsolicited SDP relay)
      const senderStream = activeStreams.get(client.uid);
      const targetStream = activeStreams.get(toUid);
      const allowed = Boolean(
        (senderStream && senderStream.watchers.has(toUid)) ||
        (targetStream && targetStream.watchers.has(client.uid))
      );
      if (!allowed) return;
      target.conn.sendJson({
        type: msg.type,
        from_uid: client.uid,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      return;
    }

    case 'screen:react': {
      if (clients.get(client.uid) !== client) return;
      const streamerUid = String(msg.streamer_uid || msg.streamerUid || '');
      const stream = activeStreams.get(streamerUid);
      if (!stream || !client.channelId || client.channelId !== stream.channelId) return;
      if (!checkSlidingRateLimit(ssReactRateMap, client.uid, 8, 3000)) return;
      const ALLOWED_SS_REACT = new Set(['🔥', '😂', '👏', '❤️', '😮', '💀', '👍']);
      const emoji = String(msg.emoji || '').trim();
      if (!ALLOWED_SS_REACT.has(emoji)) return;
      client.lastActivityAt = Date.now();
      const payload = {
        type: 'screen:react',
        streamer_uid: streamerUid,
        from_uid: client.uid,
        from_name: client.nickname,
        emoji,
      };
      for (const peer of clients.values()) {
        if (peer.channelId === stream.channelId) peer.conn.sendJson(payload);
      }
      return;
    }

    case 'screen:draw': {
      if (clients.get(client.uid) !== client) return;
      const streamerUid = String(msg.streamer_uid || msg.streamerUid || '');
      const stream = activeStreams.get(streamerUid);
      if (!stream || !client.channelId || client.channelId !== stream.channelId) return;
      if (streamerUid !== client.uid) return;
      const action = String(msg.action || 'stroke');
      if (action === 'clear') {
        if (!checkSlidingRateLimit(ssDrawRateMap, `clr:${client.uid}`, 6, 3000)) return;
        const payload = { type: 'screen:draw', streamer_uid: streamerUid, from_uid: client.uid, action: 'clear' };
        for (const peer of clients.values()) {
          if (peer.channelId === stream.channelId) peer.conn.sendJson(payload);
        }
        return;
      }
      if (action === 'undo') {
        if (!checkSlidingRateLimit(ssDrawRateMap, `undo:${client.uid}`, 12, 3000)) return;
        const strokeId = String(msg.id || '').trim();
        if (!/^[a-zA-Z0-9_-]{1,32}$/.test(strokeId)) return;
        const payload = { type: 'screen:draw', streamer_uid: streamerUid, from_uid: client.uid, action: 'undo', id: strokeId };
        for (const peer of clients.values()) {
          if (peer.channelId === stream.channelId && peer.uid !== client.uid) peer.conn.sendJson(payload);
        }
        return;
      }
      if (action !== 'stroke') return;
      if (!checkSlidingRateLimit(ssDrawRateMap, client.uid, 40, 1000)) return;
      const ALLOWED_DRAW_COLORS = new Set([
        '#f43f5e', '#fb923c', '#fbbf24', '#34d399', '#38bdf8', '#a78bfa', '#f3f4f6', '#0c0d10',
        '#ef4444', '#facc15', '#22c55e', '#3b82f6', '#f8fafc', '#a855f7',
      ]);
      const ALLOWED_DRAW_TOOLS = new Set(['pen', 'highlighter', 'marker', 'arrow', 'rect', 'ellipse', 'line']);
      const color = String(msg.color || '#ef4444');
      if (!ALLOWED_DRAW_COLORS.has(color)) return;
      const tool = ALLOWED_DRAW_TOOLS.has(String(msg.tool || 'pen')) ? String(msg.tool || 'pen') : 'pen';
      const strokeId = typeof msg.id === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(msg.id) ? msg.id : '';
      const fade = msg.fade !== false;
      const sizeNum = Number(msg.size);
      const size = Number.isFinite(sizeNum) ? Math.min(24, Math.max(2, sizeNum)) : 3.5;
      const rawPts = Array.isArray(msg.points) ? msg.points.slice(0, 64) : [];
      const points = [];
      for (const pt of rawPts) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const x = Number(pt[0]);
        const y = Number(pt[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        points.push([Math.min(1, Math.max(0, Math.round(x * 10000) / 10000)), Math.min(1, Math.max(0, Math.round(y * 10000) / 10000))]);
      }
      if (points.length < 2) return;
      const payload = {
        type: 'screen:draw',
        streamer_uid: streamerUid,
        from_uid: client.uid,
        action: 'stroke',
        id: strokeId,
        tool,
        fade,
        color,
        size,
        points,
      };
      for (const peer of clients.values()) {
        if (peer.channelId === stream.channelId && peer.uid !== client.uid) peer.conn.sendJson(payload);
      }
      return;
    }

    // -------- Channel Banner Interactive Widgets --------
    case 'banner:poll_vote': {
      const chId = String(msg.channelId || msg.channel_id || '');
      const pollId = String(msg.pollId || msg.poll_id || '');
      const optionIdx = Number(msg.optionIdx ?? msg.option_idx ?? 0);
      if (!chId || !pollId || !canAccessChannelChat(client, chId)) return;
      const widget_state = store.voteChannelPoll(chId, pollId, client.uid, optionIdx);
      if (!widget_state) return;
      broadcastChannel(chId, { type: 'banner:widget_state', channelId: chId, channel_id: chId, widget_state, widgetState: widget_state });
      return;
    }

    case 'banner:lfg_toggle': {
      const chId = String(msg.channelId || msg.channel_id || '');
      const widgetId = String(msg.widgetId || msg.widget_id || '');
      const roleTag = String(msg.roleTag || msg.role_tag || '');
      if (!chId || !widgetId || !canAccessChannelChat(client, chId)) return;
      const widget_state = store.toggleBannerSignup(chId, widgetId, client.uid, roleTag);
      if (!widget_state) return;
      broadcastChannel(chId, { type: 'banner:widget_state', channelId: chId, channel_id: chId, widget_state, widgetState: widget_state });
      return;
    }

    // -------- User Blocks & Friend Notes --------
    case 'user:block': {
      const targetUid = String(msg.targetUid || msg.target_uid || '');
      const blockedUids = store.blockUser(client.uid, targetUid);
      client.conn.sendJson({ type: 'user:blocks', blockedUids, blocked_uids: blockedUids });
      return;
    }

    case 'user:unblock': {
      const targetUid = String(msg.targetUid || msg.target_uid || '');
      const blockedUids = store.unblockUser(client.uid, targetUid);
      client.conn.sendJson({ type: 'user:blocks', blockedUids, blocked_uids: blockedUids });
      return;
    }

    case 'friend:note_set': {
      const targetUid = String(msg.targetUid || msg.target_uid || '');
      const notes = store.setFriendNote(client.uid, targetUid, msg.note || '');
      client.conn.sendJson({ type: 'friend:notes', notes });
      return;
    }

    // -------- User Reports --------
    case 'report:create': {
      if (!checkSlidingRateLimit(reportRateMap, client.uid, 5, 300_000)) {
        client.conn.sendJson({ type: 'error', message: 'Report rate limit reached (5 per 5 minutes).' });
        return;
      }
      const srvId = getClientViewingServerId(client);
      const targetUid = String(msg.targetUid || msg.target_uid || '');
      const targetUser = targetUid ? store.getUser(targetUid) : null;
      const rawMsgObj = msg.messageId || msg.message_id ? store.getMessageById(msg.messageId || msg.message_id) : null;
      const msgObj = rawMsgObj && canAccessChannelChat(client, rawMsgObj.channel_id) ? rawMsgObj : null;
      const res = store.createReport({
        server_id: srvId,
        reporter_uid: client.uid,
        reporter_name: client.nickname,
        target_uid: targetUid,
        target_name: targetUser?.nickname || targetUid || 'Unknown',
        channel_id: String(msg.channelId || msg.channel_id || msgObj?.channel_id || ''),
        message_id: String(msg.messageId || msg.message_id || ''),
        message_excerpt: msgObj?.content || '',
        reason: msg.reason || '',
      });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      client.conn.sendJson({ type: 'toast', message: 'Report submitted to staff.' });
      broadcastToServer(
        srvId,
        { type: 'admin:report_new', report: res.report },
        (c) => c.clientType === 'desktop' && (store.isGlobalAdmin(c.uid) || store.hasServerPerm(c.uid, srvId, 'manage_reports'))
      );
      return;
    }

    // -------- Presence / Activity --------
    case 'presence:update': {
      if (!checkSlidingRateLimit(presenceRateMap, client.uid, 10, 1_000)) return;
      const updated = store.updateUserPresence(client.uid, msg.status, msg.activity);
      if (!updated) return;
      client.statusMode = updated.status_mode;
      client.activity = updated.activity;
      client.lastActivityAt = Date.now();
      broadcast({
        type: 'user:presence',
        uid: client.uid,
        status_mode: updated.status_mode,
        status: updated.status_mode,
        activity: updated.activity,
      });
      broadcastPresenceSoon();
      return;
    }

    case 'presence:activity': {
      const now = Date.now();
      if (now - (client.lastActivityPingAt || 0) < 5000) return;
      client.lastActivityPingAt = now;
      client.lastActivityAt = now;
      if (now - (client.lastActivityBcastAt || 0) >= 15_000) {
        client.lastActivityBcastAt = now;
        broadcast({ type: 'presence:activity', uid: client.uid, last_active_at: now });
      }
      return;
    }

    // -------- Account Password & Linked Device Keys --------
    case 'auth:set_password': {
      if (!checkSlidingRateLimit(pwChangeRateMap, `u:${client.uid}`, 10, 300_000)) {
        client.conn.sendJson({ type: 'error', message: 'Too many password updates. Please wait a few minutes.' });
        return;
      }
      const res = store.setUserPassword(client.uid, msg.new_password || msg.newPassword || '');
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        client.conn.sendJson({ type: 'auth:password_updated', ok: false, error: res.error });
        return;
      }
      const updated = store.getUser(client.uid, { includePrivate: true });
      client.conn.sendJson({ type: 'user:updated', user: updated });
      client.conn.sendJson({ type: 'auth:password_updated', ok: true, has_password: true });
      client.conn.sendJson({ type: 'toast', message: 'Account password saved.' });
      return;
    }

    case 'auth:link_dlp_otp': {
      const code = String(msg.code || msg.otp || '').trim();
      if (!botEngine || typeof botEngine.verifyWebsiteOtpForUser !== 'function') {
        client.conn.sendJson({ type: 'auth:dlp_link_result', ok: false, error: 'Website OTP verifier unavailable.' });
        return;
      }
      botEngine.verifyWebsiteOtpForUser(client, code).then((res) => {
        client.conn.sendJson({ type: 'auth:dlp_link_result', ok: res.ok, error: res.ok ? '' : res.message });
        client.conn.sendJson({ type: 'toast', message: res.message });
      }).catch(() => {
        client.conn.sendJson({ type: 'auth:dlp_link_result', ok: false, error: 'Verification failed.' });
      });
      return;
    }

    case 'auth:dlp_linked': {
      if (msg.linked) {
        client.conn.sendJson({ type: 'error', message: 'Use your OTP code to link deadlockpersian.ir.' });
        return;
      }
      const updated = store.setWebsiteLinked(client.uid, false);
      if (updated) {
        client.websiteLinked = false;
        broadcast({ type: 'user:updated', user: updated }, (c) => store.isGlobalAdmin(c.uid));
        broadcast({ type: 'user:updated', user: filterHiddenRolesForViewer(updated, false) }, (c) => !store.isGlobalAdmin(c.uid));
        client.conn.sendJson({ type: 'toast', message: 'DLP account disconnected.' });
      }
      return;
    }

    case 'auth:list_keys': {
      client.conn.sendJson({
        type: 'auth:keys_data',
        keys: store.listUserKeys(client.uid),
        current_key: client.publicKey || '',
      });
      return;
    }

    case 'auth:revoke_key': {
      const targetKey = String(msg.public_key || msg.publicKey || '').trim();
      const res = store.revokeUserKey(client.uid, targetKey);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'KEY_REVOKED', client.uid, 'Revoked a linked device key');
      client.conn.sendJson({
        type: 'auth:keys_data',
        keys: res.keys,
        current_key: client.publicKey || '',
      });
      client.conn.sendJson({ type: 'toast', message: 'Device key revoked.' });
      // Disconnect any active sessions authenticated with the revoked key.
      for (const s of allUserSessions(client.uid)) {
        if (s.publicKey === targetKey) {
          s.conn.sendJson({ type: 'auth:error', message: 'This device key was revoked.' });
          s.conn.close(4006, 'Key revoked');
        }
      }
      return;
    }

    case 'auth:delete_account': {
      const uid = client.uid;
      const nick = client.nickname;
      const res = store.deleteUserAccount(uid);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      store.logAudit(uid, nick, 'ACCOUNT_DELETED', uid, 'User deleted their own account');
      const primary = clients.get(uid);
      if (primary) {
        clearWhisperTargets(primary);
        stopScreenShare(uid, { reason: 'deleted', broadcastState: true });
        removeWatcherFromAllStreams(uid);
        handleVoiceLeave(primary, true);
        clients.delete(uid);
      }
      const extras = extraSessions.get(uid);
      extraSessions.delete(uid);
      const targets = [...(primary ? [primary] : []), ...(extras ? [...extras] : [])];
      if (!targets.includes(client)) targets.push(client);
      for (const s of targets) {
        s.conn.sendJson({ type: 'auth:deleted', message: 'Account deleted.' });
        s.conn.close(4008, 'Account deleted');
      }
      broadcastPresenceSoon();
      return;
    }

    // -------- Account Recovery --------
    case 'auth:register_recovery': {
      const res = store.setRecoveryCodeHash(client.uid, msg.recoveryCode || msg.recovery_code || '');
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      client.conn.sendJson({ type: 'toast', message: 'Recovery code saved securely.' });
      return;
    }

    case 'auth:recover_uid': {
      if (!checkSlidingRateLimit(recoveryRateMap, `ip:${client.ip}`, 5, 600_000) ||
          !checkSlidingRateLimit(recoveryGlobalRateMap, 'global', 20, 60_000)) {
        client.conn.sendJson({ type: 'error', message: 'Too many recovery attempts.' });
        return;
      }
      const found = store.findUserByRecoveryCode(msg.recoveryCode || msg.recovery_code || '');
      if (!found) {
        client.conn.sendJson({ type: 'error', message: 'Invalid recovery code.' });
        return;
      }
      client.conn.sendJson({ type: 'auth:recovered', uid: found.uid, nickname: found.nickname });
      return;
    }

    // -------- Connection Info (IP visible ONLY to Desktop Admins!) --------
    case 'conn:info': {
      const targetUid = String(msg.target_uid || msg.targetUid || client.uid);
      const showPrivate = client.clientType === 'desktop' && canViewPrivateInfo(client.uid);
      const target = clients.get(targetUid);
      const userObj = store.getUser(targetUid, { includePrivate: showPrivate });
      if (!userObj) {
        client.conn.sendJson({ type: 'error', message: 'User not found.' });
        return;
      }
      const info = {
        uid: userObj.uid,
        nickname: userObj.nickname,
        online: Boolean(target),
        client_type: target?.clientType || null,
        channel_id: target?.channelId || null,
        connected_at: target?.connectedAt || null,
        uptime_s: target ? Math.floor((Date.now() - target.connectedAt) / 1000) : 0,
        last_seen: userObj.last_seen,
      };
      if (showPrivate) {
        info.ip = target?.ip || userObj.last_ip || '';
        info.hwid = target?.hwid || userObj.hwid || '';
      }
      client.conn.sendJson({ type: 'conn:info', info });
      return;
    }

    // -------- LFG Board --------
    case 'lfg:list': {
      client.conn.sendJson({ type: 'lfg:updated', posts: store.listLfgPosts() });
      return;
    }

    case 'lfg:create': {
      if (!checkSlidingRateLimit(lfgRateMap, client.uid, 6, 60_000)) {
        client.conn.sendJson({ type: 'error', message: 'Slow down posting LFG entries.' });
        return;
      }
      const res = store.createLfgPost({
        creator_uid: client.uid,
        creator_name: client.nickname,
        title: msg.title,
        rank_tier: msg.rank_tier || msg.rankTier || 'Any',
        region: msg.region || 'EU / IR',
        channel_id: msg.channel_id || msg.channelId || client.channelId || '',
        max_slots: msg.max_slots || msg.maxSlots || 6,
        expires_in_mins: msg.expires_in_mins || 120,
      });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      broadcast({ type: 'lfg:updated', posts: store.listLfgPosts() });
      return;
    }

    case 'lfg:join': {
      const res = store.joinLfgPost(msg.id || msg.post_id, { uid: client.uid, nickname: client.nickname });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      broadcast({ type: 'lfg:updated', posts: res.posts });
      return;
    }

    case 'lfg:leave': {
      const res = store.leaveLfgPost(msg.id || msg.post_id, client.uid);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      broadcast({ type: 'lfg:updated', posts: res.posts });
      return;
    }

    case 'lfg:close': {
      const res = store.closeLfgPost(msg.id || msg.post_id, client.uid, isAdminUser(client.uid));
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      broadcast({ type: 'lfg:updated', posts: res.posts });
      return;
    }

    // -------- Community Events & RSVPs --------
    case 'event:list': {
      client.conn.sendJson({ type: 'events:updated', events: store.listEvents() });
      return;
    }

    case 'event:create': {
      const perms = store.getUserPowerProfile(client.uid);
      if (!perms.owner && !perms.admin && !perms.manageEvents) {
        client.conn.sendJson({ type: 'error', message: 'You need Manage Events permission to create events.' });
        return;
      }
      const res = store.createEvent({
        title: msg.title,
        description: msg.description || '',
        channel_id: msg.channel_id || msg.channelId || '',
        starts_at: msg.starts_at || msg.startsAt,
        max_attendees: msg.max_attendees || msg.maxAttendees || 0,
        created_by: client.uid,
        creator_name: client.nickname,
      });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      broadcast({ type: 'events:updated', events: store.listEvents() });
      return;
    }

    case 'event:rsvp': {
      const res = store.rsvpEvent(msg.event_id || msg.eventId || msg.id, client.uid, msg.status || 'going');
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      broadcast({ type: 'events:updated', events: res.events });
      return;
    }

    case 'event:delete': {
      const perms = store.getUserPowerProfile(client.uid);
      if (!perms.owner && !perms.admin && !perms.manageEvents) {
        client.conn.sendJson({ type: 'error', message: 'You need Manage Events permission to delete events.' });
        return;
      }
      store.deleteEvent(msg.event_id || msg.eventId || msg.id);
      broadcast({ type: 'events:updated', events: store.listEvents() });
      return;
    }

    // -------- Soundboard --------
    case 'sound:list': {
      client.conn.sendJson({ type: 'sound:list', clips: store.listSoundboardClips() });
      return;
    }

    case 'sound:play': {
      if (!client.channelId) {
        client.conn.sendJson({ type: 'error', message: 'Join a voice channel to play soundboard clips.' });
        return;
      }
      const perms = store.getUserPowerProfile(client.uid);
      if (!perms.owner && !perms.admin && !perms.soundboard) {
        client.conn.sendJson({ type: 'error', message: 'You do not have Soundboard permission.' });
        return;
      }
      const cooldownSec = Number(store.getServerConfig().soundboard_cooldown_sec ?? 5);
      const last = Number(soundCooldownMap.get(client.uid) || 0);
      if (cooldownSec > 0 && Date.now() - last < cooldownSec * 1000 && !perms.owner && !perms.bypassAutomod) {
        const waitS = Math.ceil((cooldownSec * 1000 - (Date.now() - last)) / 1000);
        client.conn.sendJson({ type: 'error', message: `Soundboard cooldown: wait ${waitS}s.` });
        return;
      }
      const clipId = String(msg.clip_id || msg.clipId || msg.id || '');
      const clip = store.listSoundboardClips().find((c) => c.id === clipId || (msg.synth_key && c.synth_key === msg.synth_key));
      if (!clip) {
        client.conn.sendJson({ type: 'error', message: 'Soundboard clip not found.' });
        return;
      }
      soundCooldownMap.set(client.uid, Date.now());
      client.lastActivityAt = Date.now();
      broadcast(
        {
          type: 'sound:played',
          channel_id: client.channelId,
          clip,
          by_uid: client.uid,
          by_name: client.nickname,
        },
        (c) => c.channelId === client.channelId
      );
      return;
    }

    case 'admin:sound_create': {
      if (!requireDesktopAdmin(client, ['manageServer', 'admin'])) return;
      const res = store.createSoundboardClip({
        name: msg.name,
        category: msg.category || 'Custom',
        synth_key: msg.synth_key || msg.synthKey || '',
        audio_url: msg.audio_url || msg.audioUrl || '',
        created_by: client.uid,
      });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'SOUND_CREATE', res.clip.name, res.clip.category);
      broadcast({ type: 'sound:list', clips: store.listSoundboardClips() });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:sound_delete': {
      if (!requireDesktopAdmin(client, ['manageServer', 'admin'])) return;
      const id = String(msg.id || msg.clip_id || '');
      if (store.deleteSoundboardClip(id)) {
        store.logAudit(client.uid, client.nickname, 'SOUND_DELETE', id, '');
        broadcast({ type: 'sound:list', clips: store.listSoundboardClips() });
        broadcastAuditUpdate();
      }
      return;
    }

    // -------- Admin: Force Rename, Invites, Reports, Scheduled, Backups --------
    case 'admin:user_rename': {
      if (!requireGlobalAdmin(client)) return;
      const targetUid = String(msg.target_uid || msg.targetUid || '');
      const newNick = String(msg.nickname || '').trim().slice(0, 32);
      if (!targetUid || !newNick) {
        client.conn.sendJson({ type: 'error', message: 'Target UID and new nickname are required.' });
        return;
      }
      if (!checkPowerHierarchy(client, targetUid, 'modify_power')) return;
      const updated = store.forceRenameUser(targetUid, newNick);
      if (!updated) {
        client.conn.sendJson({ type: 'error', message: 'User not found.' });
        return;
      }
      const onlineTarget = clients.get(targetUid);
      if (onlineTarget) {
        onlineTarget.nickname = updated.nickname;
        onlineTarget.conn.sendJson({ type: 'toast', message: `Your nickname was changed to "${updated.nickname}" by an administrator.` });
      }
      store.logAudit(client.uid, client.nickname, 'FORCE_RENAME', targetUid, `→ ${updated.nickname}`);
      broadcast({ type: 'user:updated', user: updated });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:invite_create': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_invites', srvId)) return;
      const isGlobal = store.isGlobalAdmin(client.uid);
      const reqRoleId = String(msg.role_id || msg.roleId || '').trim();
      if (reqRoleId) {
        if (reqRoleId === '72') {
          client.conn.sendJson({ type: 'error', message: 'Invites cannot grant the Owner role.' });
          return;
        }
        if (!isGlobal && GLOBAL_ROLE_SET.has(reqRoleId)) {
          client.conn.sendJson({ type: 'error', message: 'Invites cannot grant global roles.' });
          return;
        }
        const roleObj = store.listRoles(srvId, { includeHiddenGlobal: isGlobal }).find((r) => r.id === reqRoleId);
        if (!roleObj) {
          client.conn.sendJson({ type: 'error', message: 'Invite role not found.' });
          return;
        }
        if (roleObj.permissions?.owner || roleObj.category === 'power' || (!isGlobal && !canAssignRoleDelta(client.uid, '', [reqRoleId]))) {
          client.conn.sendJson({ type: 'error', message: 'Invites cannot grant power or privileged roles.' });
          return;
        }
      }
      const inv = store.createInvite({
        server_id: srvId,
        created_by: client.uid,
        creator_name: client.nickname,
        channel_id: msg.channel_id || msg.channelId || '',
        role_id: reqRoleId,
        max_uses: msg.max_uses || msg.maxUses || 0,
        expires_in_mins: msg.expires_in_mins || msg.expiresInMins || 0,
      });
      store.logAudit(client.uid, client.nickname, 'INVITE_CREATE', inv.code, `srv=${srvId} max=${inv.max_uses}`);
      client.conn.sendJson({ type: 'admin:invites_data', server_id: srvId, invites: store.listInvites(srvId), created: inv });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:invite_list': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_invites', srvId)) return;
      client.conn.sendJson({ type: 'admin:invites_data', server_id: srvId, invites: store.listInvites(srvId) });
      return;
    }

    case 'admin:invite_revoke': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_invites', srvId)) return;
      const code = String(msg.code || '').trim();
      const inv = store.getInvite(code);
      if (inv && String(inv.server_id || 'main') !== srvId && !store.isGlobalAdmin(client.uid)) {
        client.conn.sendJson({ type: 'error', error: 'Invite belongs to another server.', message: 'Invite belongs to another server.' });
        return;
      }
      store.revokeInvite(code);
      store.logAudit(client.uid, client.nickname, 'INVITE_REVOKE', code, srvId);
      client.conn.sendJson({ type: 'admin:invites_data', server_id: srvId, invites: store.listInvites(srvId) });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:reports_list': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_reports', srvId)) return;
      client.conn.sendJson({ type: 'admin:reports_data', server_id: srvId, reports: store.listReports({ status: msg.status, limit: msg.limit || 100, server_id: srvId }) });
      return;
    }

    case 'admin:report_resolve': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_reports', srvId)) return;
      const rep = store.resolveReport(
        msg.id || msg.report_id,
        client.nickname,
        msg.resolution_note || msg.resolutionNote || '',
        msg.status || 'resolved',
        store.isGlobalAdmin(client.uid) ? null : srvId
      );
      if (rep) {
        store.logAudit(client.uid, client.nickname, 'REPORT_RESOLVE', `#${rep.id}`, `${rep.status} · ${rep.resolution_note}`);
        broadcastAuditUpdate();
      }
      client.conn.sendJson({ type: 'admin:reports_data', server_id: srvId, reports: store.listReports({ limit: 100, server_id: srvId }) });
      return;
    }

    case 'admin:sched_list': {
      if (!requireDesktopAdmin(client, ['manageServer', 'manageChannels', 'admin'])) return;
      client.conn.sendJson({ type: 'admin:sched_data', scheduled: store.listScheduledAnnouncements() });
      return;
    }

    case 'admin:sched_create': {
      if (!requireDesktopAdmin(client, ['manageServer', 'manageChannels', 'admin'])) return;
      const res = store.createScheduledAnnouncement({
        channel_id: msg.channel_id || msg.channelId || 'all',
        message: msg.message,
        interval_mins: msg.interval_mins || msg.intervalMins || 60,
        created_by: client.uid,
      });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'SCHED_CREATE', res.announcement.channel_id, `every ${res.announcement.interval_mins}m`);
      client.conn.sendJson({ type: 'admin:sched_data', scheduled: store.listScheduledAnnouncements() });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:sched_toggle': {
      if (!requireDesktopAdmin(client, ['manageServer', 'manageChannels', 'admin'])) return;
      store.toggleScheduledAnnouncement(msg.id, msg.enabled);
      client.conn.sendJson({ type: 'admin:sched_data', scheduled: store.listScheduledAnnouncements() });
      return;
    }

    case 'admin:sched_delete': {
      if (!requireDesktopAdmin(client, ['manageServer', 'manageChannels', 'admin'])) return;
      store.deleteScheduledAnnouncement(msg.id);
      store.logAudit(client.uid, client.nickname, 'SCHED_DELETE', String(msg.id || ''), '');
      client.conn.sendJson({ type: 'admin:sched_data', scheduled: store.listScheduledAnnouncements() });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:emoji_add': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_emojis', srvId)) return;
      const url = normalizeUploadUrl(msg.url);
      if (!url) {
        client.conn.sendJson({ type: 'error', message: 'Invalid emoji/sticker image URL.' });
        return;
      }
      const res = store.addCustomEmoji({ name: msg.name, kind: msg.kind, url, created_by: client.uid, server_id: srvId });
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'EMOJI_ADD', res.emoji.name, `${res.emoji.kind} (${srvId})`);
      broadcastToServer(srvId, { type: 'server:emojis', server_id: srvId, emojis: store.listCustomEmojis(srvId) });
      return;
    }

    case 'admin:emoji_delete': {
      const srvId = getClientViewingServerId(client);
      if (!requireServerPerm(client, 'manage_emojis', srvId)) return;
      const id = String(msg.id || '').trim();
      if (!store.deleteCustomEmoji(id, store.isGlobalAdmin(client.uid) ? null : srvId)) return;
      store.logAudit(client.uid, client.nickname, 'EMOJI_DELETE', id, srvId);
      broadcastToServer(srvId, { type: 'server:emojis', server_id: srvId, emojis: store.listCustomEmojis(srvId) });
      return;
    }

    case 'admin:backup_create': {
      if (!requireGlobalAdmin(client)) return;
      const res = store.createBackup(BACKUPS_DIR, msg.label || 'manual');
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      store.pruneBackups(BACKUPS_DIR, 14);
      store.logAudit(client.uid, client.nickname, 'BACKUP_CREATE', res.backup.filename, `${res.backup.size} bytes`);
      client.conn.sendJson({ type: 'admin:backups_data', backups: store.listBackups(BACKUPS_DIR), created: res.backup });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:backup_list': {
      if (!requireGlobalAdmin(client)) return;
      client.conn.sendJson({ type: 'admin:backups_data', backups: store.listBackups(BACKUPS_DIR) });
      return;
    }

    case 'admin:backup_restore': {
      if (!requireGlobalAdmin(client)) return;
      const res = store.restoreBackup(BACKUPS_DIR, msg.filename, DB_PATH);
      if (!res.ok) {
        client.conn.sendJson({ type: 'error', message: res.error });
        return;
      }
      store.logAudit(client.uid, client.nickname, 'BACKUP_RESTORE', res.filename, 'Staged for restart');
      client.conn.sendJson({
        type: 'toast',
        message: `Backup ${res.filename} verified & staged. Restart server to apply.`,
      });
      broadcastAuditUpdate();
      return;
    }

    case 'admin:backup_delete': {
      if (!requireGlobalAdmin(client)) return;
      if (store.deleteBackup(BACKUPS_DIR, msg.filename)) {
        store.logAudit(client.uid, client.nickname, 'BACKUP_DELETE', String(msg.filename || ''), '');
        broadcastAuditUpdate();
      }
      client.conn.sendJson({ type: 'admin:backups_data', backups: store.listBackups(BACKUPS_DIR) });
      return;
    }

    default:
      break;
  }
}

server.on('upgrade', (req, socket, head) => {
  const url = parseRequestUrl(req);
  if (!url || url.pathname !== '/ws') {
    try { socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); } catch {}
    socket.destroy();
    return;
  }
  const ip = getClientIp(req);
  const ipCount = socketsByIp.get(ip) || 0;
  if (ipCount >= MAX_SOCKETS_PER_IP) {
    try { socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n'); } catch {}
    socket.destroy();
    return;
  }

  const client = {
    authed: false,
    authNonce: null,
    authTimer: null,
    uid: null,
    nickname: 'Guest',
    hwid: '',
    ip,
    clientType: 'web',
    channelId: null,
    muted: false,
    deafened: false,
    hasMic: true,
    afk: false,
    speaking: false,
    serverMuted: false,
    serverDeafened: false,
    timeoutUntil: 0,
    priorityActive: true,
    whisperTargets: new Set(),
    connectedAt: Date.now(),
    lastActivityAt: Date.now(),
    statusMode: 'online',
    activity: {},
    websiteLinked: false,
    userSessionId: null,
    voiceSessionId: null,
    lastTelemetryAt: 0,
    _pendingPing: null,
    _pendingTelemetry: null,
    conn: null,
  };

  let cleaned = false;
  let ipCounted = false;
  const conn = attachWebSocket(req, socket, head, {
    getMaxPayload: () => (client.authed ? POST_AUTH_MAX_PAYLOAD : PRE_AUTH_MAX_PAYLOAD),
    isOriginAllowed,
    onMessage: (text) => handleClientMessage(client, text),
    onClose: () => {
      if (cleaned) return;
      cleaned = true;
      if (client.authTimer) {
        clearTimeout(client.authTimer);
        client.authTimer = null;
      }
      allSockets.delete(conn);
      if (ipCounted) {
        ipCounted = false;
        const nextCount = (socketsByIp.get(ip) || 1) - 1;
        if (nextCount <= 0) socketsByIp.delete(ip);
        else socketsByIp.set(ip, nextCount);
      }
      if (client.uid) {
        flushClientTelemetry(client);
        if (client.userSessionId) {
          try { store.closeUserSession(client.userSessionId); } catch {}
          client.userSessionId = null;
        }
        if (removeExtraSession(client)) {
          // Another device for this account is still primary/online.
        } else if (clients.get(client.uid) === client) {
          clearWhisperTargets(client);
          stopScreenShare(client.uid, { reason: 'disconnected', broadcastState: !shuttingDown });
          removeWatcherFromAllStreams(client.uid);
          handleVoiceLeave(client, !shuttingDown, { disconnectReason: shuttingDown ? 'server_restart' : 'network_drop' });
          const now = Date.now();
          const elapsedSec = Math.max(0, Math.floor((now - Number(client.connectedAt || now)) / 1000));
          try { store.addUserConnectedSeconds?.(client.uid, elapsedSec); } catch {}
          const remainingExtras = extraSessions.get(client.uid);
          const promoted = remainingExtras ? remainingExtras.values().next().value : null;
          if (promoted) {
            remainingExtras.delete(promoted);
            if (remainingExtras.size === 0) extraSessions.delete(client.uid);
            promoted.connectedAt = now;
            clients.set(client.uid, promoted);
            if (!shuttingDown) broadcastPresenceSoon();
          } else {
            clients.delete(client.uid);
            if (client.websiteLinked) {
              botEngine?.queueWebsitePresence?.(client.uid, false, false);
            }
            if (!shuttingDown) broadcastPresenceSoon();
          }
        }
      }
    },
    onError: (err) => {
      console.error('[WS error]', err?.message || err);
    },
  });
  if (!conn) return;
  client.conn = conn;
  allSockets.add(conn);
  socketsByIp.set(ip, ipCount + 1);
  ipCounted = true;

  client.authNonce = crypto.randomBytes(32).toString('hex');
  client.authTimer = setTimeout(() => {
    client.authTimer = null;
    if (!client.authed) conn.close(4008, 'Authentication timeout');
  }, AUTH_TIMEOUT_MS);
  client.authTimer.unref?.();
  conn.sendJson({ type: 'auth:challenge', nonce: client.authNonce });
});

setInterval(() => {
  for (const conn of allSockets) {
    if (!conn.isAlive()) {
      conn.close(4000, 'Timeout');
      allSockets.delete(conn);
    } else {
      conn.ping();
    }
  }
}, 25_000).unref?.();

// Scheduled Announcements runner (30s interval)
setInterval(() => {
  const now = Date.now();
  let due = [];
  try { due = store.getDueScheduledAnnouncements(now); } catch { return; }
  for (const item of due) {
    try {
      const saved = store.addMessage({
        channel_id: item.channel_id || 'all',
        sender_uid: 'system',
        content: `📢 ${item.message}`,
      });
      store.advanceScheduledAnnouncement(item.id, now);
      if (saved) broadcast({ type: 'chat:message', message: saved });
    } catch {}
  }
}, 30_000).unref?.();

// Batched telemetry/ping flush (30s interval)
const telemetryFlushTimer = setInterval(() => {
  try { flushAllPendingTelemetry(); } catch {}
}, 30_000);
telemetryFlushTimer.unref?.();

// Per-server Auto-AFK idle voice mover (60s interval)
setInterval(() => {
  if (shuttingDown) return;
  const now = Date.now();
  const mainCfg = store.getServerConfig();
  const srvAfkCache = new Map();
  const getAfkCfg = (srvId) => {
    const sid = String(srvId || 'main');
    if (srvAfkCache.has(sid)) return srvAfkCache.get(sid);
    let mins = 0;
    let chId = '';
    if (sid === 'main') {
      mins = Number(mainCfg.auto_afk_mins || 0);
      chId = String(mainCfg.auto_afk_channel_id || '').trim();
    } else {
      const srv = store.getServer(sid);
      mins = Number(srv?.auto_afk_mins || 0);
      chId = String(srv?.auto_afk_channel_id || '').trim();
    }
    const ch = (mins > 0 && chId) ? store.getChannelById(chId) : null;
    const valid = ch && ch.kind === 'voice' && (ch.server_id || 'main') === sid;
    const res = valid ? { mins, chId, ch } : null;
    srvAfkCache.set(sid, res);
    return res;
  };

  // Exempt active streamers and active stream watchers from Auto-AFK.
  const activeMediaUsers = new Set();
  for (const s of activeStreams.values()) {
    activeMediaUsers.add(s.uid);
    for (const wUid of s.watchers) activeMediaUsers.add(wUid);
  }

  let movedAny = false;
  for (const c of clients.values()) {
    if (!c.channelId) continue;
    const srvId = c.voiceServerId || getChannelServerId(c.channelId);
    const afk = getAfkCfg(srvId);
    if (!afk || c.channelId === afk.chId) continue;
    if (c.speaking || activeMediaUsers.has(c.uid)) continue;
    const cutoff = now - afk.mins * 60_000;
    if ((c.lastActivityAt || c.connectedAt) > cutoff) continue;
    enterVoiceChannel(c, afk.chId, {
      serverId: srvId,
      afk: true,
      autoAfkPayload: { type: 'voice:auto_afk', channel_id: afk.chId, channel_name: afk.ch.name, idle_mins: afk.mins },
      skipPresence: true,
      skipReconcile: true,
    });
    movedAny = true;
  }
  if (movedAny) {
    reconcileAutoLobbies();
    broadcastPresenceSoon();
  }
}, 60_000).unref?.();

// Sample real VPS CPU, NIC TX Mbps, and MemAvailable every 5s for foolproof SFU load shedding
// and expire natural voice timeouts (syncing LiveKit publish permissions).
sampleSfuHealth({ allowWave: false });
setInterval(() => {
  try { sampleSfuHealth({ allowWave: true }); } catch {}
  try {
    const now = Date.now();
    let expiredAny = false;
    for (const c of clients.values()) {
      const tUntil = Number(c.timeoutUntil || 0);
      if (tUntil > 0 && tUntil <= now) {
        c.timeoutUntil = 0;
        if (!c.serverMuted && !c.serverDeafened) {
          c.conn.sendJson({
            type: 'voice:mod_enforced',
            server_muted: false,
            server_deafened: false,
            timeout_until: 0,
            by_name: 'Server',
          });
          syncLiveKitParticipantPublish(c);
          expiredAny = true;
        }
      }
    }
    if (expiredAny) broadcastPresenceSoon();
  } catch {}
}, 5_000).unref?.();

// 60-second Health Snapshot Sampler for Constructor-only Statistics & Telemetry
const healthSnapshotTimer = setInterval(() => {
  try {
    const shed = shedController.getState();
    const m = shed.metrics || {};
    let voiceUsers = 0;
    for (const c of clients.values()) {
      if (c.channelId) voiceUsers++;
    }
    const cpu = Number(m.cpuPct || 0);
    store.recordHealthSnapshot({
      online_users: clients.size,
      voice_users: voiceUsers,
      sfu_users: getActiveSfuUserCount(),
      host_cpu_pct: cpu,
      host_tx_mbps: Number(m.txMbps || 0),
      host_mem_avail_mb: Number(m.memAvailMb || 0),
      sfu_shed_active: shed.active ? 1 : 0,
      shed_rooms: shedChannels.size,
      lag_event: (cpu >= 80 || shed.active) ? 1 : 0,
    });
  } catch {}
}, 60_000);
healthSnapshotTimer.unref?.();

// Daily automatic backup check (keeps last 14 backups)
function runDailyBackupCheck() {
  try {
    try { store.db.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch {}
    const backups = store.listBackups(BACKUPS_DIR);
    const latestTs = backups.length ? backups[0].created_at : 0;
    if (Date.now() - latestTs >= 24 * 60 * 60 * 1000) {
      const res = store.createBackup(BACKUPS_DIR, 'auto-daily');
      if (res.ok) store.pruneBackups(BACKUPS_DIR, 14);
    }
  } catch {}
}
setInterval(runDailyBackupCheck, 6 * 60 * 60 * 1000).unref?.();
setTimeout(runDailyBackupCheck, 15_000).unref?.();

botEngine = createBotEngine({
  store,
  clients,
  broadcast,
  presenceSnapshot,
  isAdminUser,
  hasPerm: (uid, perm) => {
    const p = store.getUserPowerProfile(uid);
    return Boolean(p.owner || p.admin || p[perm]);
  },
  fetchSteamRank,
  moveHumanToChannel,
  startedAt,
});

function shutdown(signal) {
  shuttingDown = true;
  console.log(`[DLP Voice Server] Shutting down (${signal})...`);
  if (_presenceTimer) { clearTimeout(_presenceTimer); _presenceTimer = null; }
  clearInterval(telemetryFlushTimer);
  clearInterval(healthSnapshotTimer);
  for (const timer of soloSfuTimers.values()) clearTimeout(timer);
  soloSfuTimers.clear();
  try { flushAllPendingTelemetry(); } catch {}
  for (const c of clients.values()) {
    if (c.voiceSessionId) {
      try { store.closeVoiceSession(c.voiceSessionId, { disconnect_reason: 'server_restart' }); } catch {}
      c.voiceSessionId = null;
    }
  }
  try { botEngine?.destroy(); } catch {}
  for (const conn of [...allSockets]) {
    try { conn.close(1001, 'Server shutting down'); } catch {}
  }
  server.close(() => {
    try { store.db.close(); } catch {}
    process.exit(0);
  });
  setTimeout(() => {
    try { store.db.close(); } catch {}
    process.exit(0);
  }, 3000).unref?.();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(PORT, HOST, () => {
  console.log(`[DLP Voice Server] Listening on http://127.0.0.1:${PORT} (WS: /ws)`);
  console.log(`[DLP Voice Server] SQLite DB: ${DB_PATH}`);
  if (!(process.env.DLP_TURN_HOST || '').trim() || !(process.env.DLP_TURN_SECRET || '').trim()) {
    console.warn('[DLP Voice Server] Warning: DLP_TURN_HOST / DLP_TURN_SECRET not configured; falling back to public STUN only.');
  }
});

export { dmChannelKey };
