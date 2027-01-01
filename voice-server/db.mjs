// Zero-dependency SQLite persistence layer using Node.js v24 built-in node:sqlite.
// Enforces:
//   - Only 'power' category roles may carry permissions
//   - Single Rank role max per user
//   - 3 Heroes max (6 for VIP), 3 Fun max (6 for VIP)
//   - Per-channel pins (never global)
//   - Friends-only poke verification
//   - Ban scopes: 'uid' | 'uid_hwid' | 'uid_hwid_ip'

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  buildSeedRoles,
  DEFAULT_CHANNELS,
  HERO_IDS,
  RANK_IDS,
  FUN_IDS,
  BANNER_PRESET_IDS,
  PROFILE_EFFECTS,
  TEXT_FONTS,
  TEXT_EFFECTS,
  TEXT_ANIMS,
  TIER_RANK,
  DEFAULT_COSMETIC_TIERS,
  TS3_BOTS,
  GLOBAL_ROLE_IDS,
  HIDDEN_GLOBAL_ROLE_IDS,
  GLOBAL_BADGE_CATEGORIES,
  GLOBAL_OWNER_PERMS,
  GLOBAL_ADMIN_PERMS,
  SERVER_ROLE_ALLOWED_PERMS,
} from './lib/ts3-catalog.mjs';

const UPLOAD_IMAGE_URL_RE = /^(?:\.\/|\/)uploads\/[a-f0-9-]{8,64}\.(?:png|jpg|jpeg|webp|gif)$/i;
const ROLE_ICON_PRESET_RE = /^[a-z0-9:_-]{1,48}$/i;
const SERVER_ROLE_ALLOWED_PERMS_SET = new Set(SERVER_ROLE_ALLOWED_PERMS);
const HIDDEN_GLOBAL_ROLE_SET = new Set(HIDDEN_GLOBAL_ROLE_IDS);
const GLOBAL_ROLE_SET = new Set(GLOBAL_ROLE_IDS);
const GRADIENT_RE = /^linear-gradient\(\s*(?:\d{1,3}deg|to\s+(?:top|bottom|left|right)(?:\s+(?:top|bottom|left|right))?)\s*(?:,\s*(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))(?:\s+\d{1,3}%)?){2,5}\s*\)$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ALLOWED_FONTS = new Set(TEXT_FONTS.map(([id]) => id));
const ALLOWED_TEXT_FX = new Set(TEXT_EFFECTS.map(([id]) => id));
const ALLOWED_TEXT_ANIMS = new Set(TEXT_ANIMS.map(([id]) => id));
const ALLOWED_BANNER_FX = new Set(PROFILE_EFFECTS.map((e) => e.id));
const ALLOWED_BANNER_PRESETS = new Set(BANNER_PRESET_IDS);

function sanitizeTextStyle(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  if (raw.font && ALLOWED_FONTS.has(String(raw.font))) out.font = String(raw.font);
  if (raw.effect && ALLOWED_TEXT_FX.has(String(raw.effect))) out.effect = String(raw.effect);
  if (raw.anim && ALLOWED_TEXT_ANIMS.has(String(raw.anim))) out.anim = String(raw.anim);
  if (raw.color && HEX_COLOR_RE.test(String(raw.color).trim())) out.color = String(raw.color).trim().toLowerCase();
  return out;
}

function sanitizeBannerValue(raw, fallback) {
  const s = String(raw || '').trim();
  if (ALLOWED_BANNER_PRESETS.has(s)) return s;
  if (UPLOAD_IMAGE_URL_RE.test(s)) return s;
  if (GRADIENT_RE.test(s)) return s;
  if (HEX_COLOR_RE.test(s)) return s.toLowerCase();
  return fallback;
}

function escapeLike(s) {
  return String(s || '').replace(/[\\%_]/g, '\\$&');
}

function parseDmChannel(channelId) {
  const s = String(channelId || '');
  if (!s.startsWith('dm:')) return null;
  const tokens = s.slice(3).match(/bot:[^:]+|[^:]+/g);
  return tokens && tokens.length === 2 ? tokens : null;
}

function isInsideDir(baseDir, targetPath) {
  const base = path.resolve(baseDir);
  const full = path.resolve(targetPath);
  const rel = path.relative(base, full);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function createVoiceDb(dbPath) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      icon_key TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#8b94a3',
      permissions_json TEXT NOT NULL DEFAULT '{}',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'voice',
      divider_style TEXT NOT NULL DEFAULT '',
      topic TEXT NOT NULL DEFAULT '',
      codec TEXT NOT NULL DEFAULT 'opus',
      bitrate INTEGER NOT NULL DEFAULT 48000,
      max_users INTEGER NOT NULL DEFAULT 0,
      password_hash TEXT,
      is_locked INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_temp_generator INTEGER NOT NULL DEFAULT 0,
      temp_template TEXT NOT NULL DEFAULT '{user}''s Room',
      temp_max_users INTEGER NOT NULL DEFAULT 0,
      is_temp INTEGER NOT NULL DEFAULT 0,
      temp_owner_uid TEXT NOT NULL DEFAULT '',
      banner_card_json TEXT NOT NULL DEFAULT '',
      slowmode_sec INTEGER NOT NULL DEFAULT 0,
      needed_join_power INTEGER NOT NULL DEFAULT 0,
      auto_expand INTEGER NOT NULL DEFAULT 0,
      auto_expand_min INTEGER NOT NULL DEFAULT 1,
      auto_expand_template TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS users (
      uid TEXT PRIMARY KEY,
      public_key TEXT NOT NULL DEFAULT '',
      public_fingerprint TEXT NOT NULL DEFAULT '',
      nickname TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '',
      tagline_style_json TEXT NOT NULL DEFAULT '{}',
      bio TEXT NOT NULL DEFAULT '',
      avatar_kind TEXT NOT NULL DEFAULT 'hero',
      avatar_value TEXT NOT NULL DEFAULT '47',
      avatar_nobg INTEGER NOT NULL DEFAULT 0,
      banner_value TEXT NOT NULL DEFAULT 'linear-gradient(135deg,#21242e,#14161c)',
      banner_effect TEXT NOT NULL DEFAULT 'none',
      name_style_json TEXT NOT NULL DEFAULT '{}',
      bio_style_json TEXT NOT NULL DEFAULT '{}',
      fav_friends_json TEXT NOT NULL DEFAULT '[]',
      steam_id TEXT,
      steam_rank_sgid TEXT,
      website_linked INTEGER NOT NULL DEFAULT 0,
      hwid TEXT NOT NULL DEFAULT '',
      last_ip TEXT NOT NULL DEFAULT '',
      is_vip INTEGER NOT NULL DEFAULT 0,
      vip_until INTEGER NOT NULL DEFAULT 0,
      vip_plus_until INTEGER NOT NULL DEFAULT 0,
      server_muted INTEGER NOT NULL DEFAULT 0,
      server_deafened INTEGER NOT NULL DEFAULT 0,
      timeout_until INTEGER NOT NULL DEFAULT 0,
      recovery_code_hash TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL DEFAULT '',
      status_mode TEXT NOT NULL DEFAULT 'online',
      activity_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_keys (
      uid TEXT NOT NULL,
      public_key TEXT NOT NULL,
      fingerprint TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      PRIMARY KEY (uid, public_key),
      FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_user_keys_uid ON user_keys(uid);

    CREATE TABLE IF NOT EXISTS user_roles (
      uid TEXT NOT NULL,
      role_id TEXT NOT NULL,
      PRIMARY KEY (uid, role_id),
      FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE,
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      sender_uid TEXT NOT NULL,
      content TEXT NOT NULL,
      reply_to_id TEXT,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      edited_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_ch ON messages(channel_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_uid);
    CREATE INDEX IF NOT EXISTS idx_users_last_seen ON users(last_seen);

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      uid TEXT NOT NULL,
      PRIMARY KEY (message_id, emoji, uid),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pinned_messages (
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      pinned_by TEXT NOT NULL,
      pinned_at INTEGER NOT NULL,
      PRIMARY KEY (channel_id, message_id),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS friends (
      uid_a TEXT NOT NULL,
      uid_b TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (uid_a, uid_b)
    );

    CREATE TABLE IF NOT EXISTS friend_requests (
      id TEXT PRIMARY KEY,
      from_uid TEXT NOT NULL,
      to_uid TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_friend_req_to ON friend_requests(to_uid, status);
    CREATE INDEX IF NOT EXISTS idx_friend_req_from ON friend_requests(from_uid, status);

    CREATE TABLE IF NOT EXISTS bans (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      target_uid TEXT NOT NULL,
      target_hwid TEXT NOT NULL DEFAULT '',
      target_ip TEXT NOT NULL DEFAULT '',
      target_name TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      banned_by TEXT NOT NULL,
      expires_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bans_uid ON bans(target_uid);

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_uid TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);

    CREATE TABLE IF NOT EXISTS server_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS channel_permissions (
      channel_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      perm_key TEXT NOT NULL,
      mode TEXT NOT NULL,
      PRIMARY KEY (channel_id, role_id, perm_key)
    );

    CREATE TABLE IF NOT EXISTS moderation_cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_type TEXT NOT NULL,
      target_uid TEXT NOT NULL,
      target_name TEXT NOT NULL,
      actor_uid TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      duration_mins INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mod_cases_target ON moderation_cases(target_uid, created_at);

    CREATE TABLE IF NOT EXISTS channel_poll_votes (
      channel_id TEXT NOT NULL,
      poll_id TEXT NOT NULL,
      uid TEXT NOT NULL,
      option_idx INTEGER NOT NULL,
      voted_at INTEGER NOT NULL,
      PRIMARY KEY (channel_id, poll_id, uid)
    );

    CREATE TABLE IF NOT EXISTS channel_banner_signups (
      channel_id TEXT NOT NULL,
      widget_id TEXT NOT NULL,
      uid TEXT NOT NULL,
      role_tag TEXT NOT NULL DEFAULT '',
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (channel_id, widget_id, uid)
    );

    CREATE TABLE IF NOT EXISTS server_invites (
      code TEXT PRIMARY KEY,
      created_by TEXT NOT NULL,
      creator_name TEXT NOT NULL,
      channel_id TEXT NOT NULL DEFAULT '',
      role_id TEXT NOT NULL DEFAULT '',
      max_uses INTEGER NOT NULL DEFAULT 0,
      uses INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reporter_uid TEXT NOT NULL,
      reporter_name TEXT NOT NULL,
      target_uid TEXT NOT NULL,
      target_name TEXT NOT NULL,
      channel_id TEXT NOT NULL DEFAULT '',
      message_id TEXT NOT NULL DEFAULT '',
      message_excerpt TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      resolved_by TEXT NOT NULL DEFAULT '',
      resolution_note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      resolved_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker_uid TEXT NOT NULL,
      blocked_uid TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker_uid, blocked_uid)
    );

    CREATE TABLE IF NOT EXISTS friend_notes (
      owner_uid TEXT NOT NULL,
      target_uid TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (owner_uid, target_uid)
    );

    CREATE TABLE IF NOT EXISTS scheduled_announcements (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      message TEXT NOT NULL,
      interval_mins INTEGER NOT NULL,
      next_run_at INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS community_events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      channel_id TEXT NOT NULL DEFAULT '',
      starts_at INTEGER NOT NULL,
      max_attendees INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      creator_name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_rsvps (
      event_id TEXT NOT NULL,
      uid TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'going',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (event_id, uid)
    );

    CREATE TABLE IF NOT EXISTS lfg_posts (
      id TEXT PRIMARY KEY,
      creator_uid TEXT NOT NULL,
      creator_name TEXT NOT NULL,
      title TEXT NOT NULL,
      rank_tier TEXT NOT NULL DEFAULT 'Any',
      region TEXT NOT NULL DEFAULT 'EU / IR',
      channel_id TEXT NOT NULL DEFAULT '',
      max_slots INTEGER NOT NULL DEFAULT 6,
      members_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS soundboard_clips (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Studio',
      synth_key TEXT NOT NULL DEFAULT '',
      audio_url TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_emojis (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      kind TEXT NOT NULL DEFAULT 'emoji',
      url TEXT NOT NULL,
      created_by TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS servers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
      icon_url TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      owner_uid TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'private',
      is_default INTEGER NOT NULL DEFAULT 0,
      welcome_message TEXT NOT NULL DEFAULT '',
      community_rules TEXT NOT NULL DEFAULT '',
      auto_afk_mins INTEGER NOT NULL DEFAULT 0,
      auto_afk_channel_id TEXT NOT NULL DEFAULT '',
      max_upload_mb INTEGER NOT NULL DEFAULT 50,
      bot_access_enabled INTEGER NOT NULL DEFAULT 0,
      name_style TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS server_members (
      server_id TEXT NOT NULL,
      uid TEXT NOT NULL,
      joined_at INTEGER NOT NULL,
      server_muted INTEGER NOT NULL DEFAULT 0,
      server_deafened INTEGER NOT NULL DEFAULT 0,
      timeout_until INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (server_id, uid),
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
      FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_server_members_uid ON server_members(uid);

    CREATE TABLE IF NOT EXISTS server_bans (
      id TEXT PRIMARY KEY,
      server_id TEXT NOT NULL,
      target_uid TEXT NOT NULL,
      target_name TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      banned_by TEXT NOT NULL,
      expires_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_server_bans_srv ON server_bans(server_id, target_uid);

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      server_id TEXT NOT NULL DEFAULT 'main',
      client_type TEXT NOT NULL DEFAULT 'desktop',
      started_at INTEGER NOT NULL,
      ended_at INTEGER NOT NULL DEFAULT 0,
      duration_sec INTEGER NOT NULL DEFAULT 0,
      avg_ping_ms REAL NOT NULL DEFAULT 0,
      max_ping_ms REAL NOT NULL DEFAULT 0,
      ping_samples INTEGER NOT NULL DEFAULT 0,
      reconnect_count INTEGER NOT NULL DEFAULT 0,
      had_lag_spike INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_user_sessions_uid ON user_sessions(uid, started_at);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_srv ON user_sessions(server_id, started_at);

    CREATE TABLE IF NOT EXISTS voice_sessions (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      server_id TEXT NOT NULL DEFAULT 'main',
      channel_id TEXT NOT NULL,
      transport TEXT NOT NULL DEFAULT 'sfu',
      started_at INTEGER NOT NULL,
      ended_at INTEGER NOT NULL DEFAULT 0,
      duration_sec INTEGER NOT NULL DEFAULT 0,
      avg_rtt_ms REAL NOT NULL DEFAULT 0,
      p95_rtt_ms REAL NOT NULL DEFAULT 0,
      avg_loss_pct REAL NOT NULL DEFAULT 0,
      avg_jitter_ms REAL NOT NULL DEFAULT 0,
      telemetry_samples INTEGER NOT NULL DEFAULT 0,
      had_screen_share INTEGER NOT NULL DEFAULT 0,
      disconnect_reason TEXT NOT NULL DEFAULT 'leave',
      quality_score INTEGER NOT NULL DEFAULT 100
    );
    CREATE INDEX IF NOT EXISTS idx_voice_sessions_uid ON voice_sessions(uid, started_at);
    CREATE INDEX IF NOT EXISTS idx_voice_sessions_srv ON voice_sessions(server_id, started_at);

    CREATE TABLE IF NOT EXISTS server_health_snapshots (
      ts INTEGER PRIMARY KEY,
      online_users INTEGER NOT NULL DEFAULT 0,
      voice_users INTEGER NOT NULL DEFAULT 0,
      sfu_users INTEGER NOT NULL DEFAULT 0,
      host_cpu_pct REAL NOT NULL DEFAULT 0,
      host_tx_mbps REAL NOT NULL DEFAULT 0,
      host_mem_avail_mb REAL NOT NULL DEFAULT 0,
      sfu_shed_active INTEGER NOT NULL DEFAULT 0,
      shed_rooms INTEGER NOT NULL DEFAULT 0,
      lag_event INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS server_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL,
      server_id TEXT NOT NULL DEFAULT 'main',
      voice_session_id TEXT NOT NULL DEFAULT '',
      rating INTEGER NOT NULL,
      tags_json TEXT NOT NULL DEFAULT '[]',
      comment TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_server_feedback_srv ON server_feedback(server_id, created_at);
  `);

  const DEFAULT_SERVER_CONFIG = {
    server_name: 'DeadlockPersian',
    welcome_message: 'Welcome to DeadlockPersian!',
    community_rules: '',
    default_bitrate_bps: '48000',
    max_slots: '64',
    hero_cap_free: '3',
    hero_cap_vip: '6',
    fun_cap_free: '3',
    fun_cap_vip: '6',
    lockdown_enabled: '0',
    maintenance_mode: '0',
    maintenance_message: 'Server maintenance in progress.',
    broadcast_banner: '',
    automod_rate_msgs: '8',
    automod_rate_window_sec: '10',
    automod_dup_guard: '1',
    automod_bad_words: '',
    automod_block_links: '0',
    automod_max_mentions: '5',
    auto_afk_mins: '0',
    auto_afk_channel_id: '',
    uploads_max_mb: '250',
    soundboard_cooldown_sec: '5',
  };

  const DEFAULT_BOT_MUSIC = {
    door: { enabled: true, loop: true, volume: 50, track_url: 'bot-audio/doormans-servant.mp3', track_name: 'Doormans Servant (h.mp3)' },
    rem: { enabled: true, loop: true, volume: 25, track_url: 'bot-audio/rems-jukebox.mp3', track_name: 'Music_hideout_rem_70bpm.mp3' },
    mb1: { enabled: false, loop: true, volume: 50, track_url: '', track_name: '' },
    mb2: { enabled: false, loop: true, volume: 50, track_url: '', track_name: '' },
  };

  function safeBotTrackUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^bot-audio\/[a-z0-9_-]+\.(mp3|ogg|opus|m4a|wav|mp4|webm)$/i.test(s)) return s;
    if (/^https?:\/\//i.test(s) && s.length <= 500) return s;
    return '';
  }

  const BOT_ID_RE = /^[a-z0-9_-]{2,24}$/;
  const BOT_FUNCTIONS = new Set(['coordinator', 'music', 'greeter', 'announcer', 'utility']);
  const BOT_CMD_NAMES = ['help', 'me', 'sync', 'cid', 'channels', 'whois', 'match', 'recall', 'login', 'hub', 'clean', 'botinfo'];

  const DEFAULT_BOT_PROFILES = Object.fromEntries(
    TS3_BOTS.map((b) => [
      b.id,
      {
        id: b.id,
        name: b.name,
        role: b.role,
        home_cid: String(b.cid),
        status_text: b.mode || 'Ready',
        fn: b.id === 'dlp' ? 'coordinator' : (b.id === 'rem' || b.id === 'door' || b.id === 'mb1' || b.id === 'mb2' ? 'music' : 'utility'),
        enabled: b.online !== false,
        sticky: true,
        follow: b.id === 'dlp',
        priority_speaker: b.id === 'dlp',
        muted: false,
        deafened: false,
        commands_enabled: b.id === 'dlp',
        dm_auto_reply: b.id === 'dlp' ? 'Type !help for commands.' : '',
        avatar_kind: 'hero',
        avatar_value: b.id === 'dlp' ? '18' : (b.id === 'door' ? '34' : (b.id === 'rem' ? '36' : '23')),
        is_custom: false,
      },
    ])
  );

  function safeBotAvatar(kind, val) {
    const k = String(kind || 'hero').toLowerCase() === 'url' ? 'url' : 'hero';
    const v = String(val || '').trim();
    if (k === 'hero') return { avatar_kind: 'hero', avatar_value: /^[0-9]{1,4}$/.test(v) ? v : '23' };
    if (/^https?:\/\//i.test(v) && v.length <= 500) return { avatar_kind: 'url', avatar_value: v };
    if (UPLOAD_IMAGE_URL_RE.test(v)) return { avatar_kind: 'url', avatar_value: v };
    return { avatar_kind: 'hero', avatar_value: '23' };
  }

  function sanitizeBotProfiles(raw) {
    let parsed = raw;
    if (typeof raw === 'string') {
      try { parsed = JSON.parse(raw); } catch { parsed = {}; }
    }
    const src = parsed && typeof parsed === 'object' ? parsed : {};
    const out = {};
    const seedIds = new Set(Object.keys(DEFAULT_BOT_PROFILES));
    // Ensure all built-in bots always exist
    for (const [id, def] of Object.entries(DEFAULT_BOT_PROFILES)) {
      const item = src[id] && typeof src[id] === 'object' ? src[id] : {};
      const av = safeBotAvatar(item.avatar_kind ?? def.avatar_kind, item.avatar_value ?? def.avatar_value);
      const fn = BOT_FUNCTIONS.has(item.fn) ? item.fn : def.fn;
      out[id] = {
        id,
        name: String(item.name ?? def.name).trim().slice(0, 48) || def.name,
        role: String(item.role ?? def.role).trim().slice(0, 80),
        home_cid: String(item.home_cid ?? def.home_cid).trim().slice(0, 40) || def.home_cid,
        status_text: String(item.status_text ?? def.status_text).trim().slice(0, 40),
        fn,
        enabled: item.enabled === undefined ? def.enabled : Boolean(item.enabled),
        sticky: item.sticky === undefined ? def.sticky : Boolean(item.sticky),
        follow: item.follow === undefined ? def.follow : Boolean(item.follow),
        priority_speaker: item.priority_speaker === undefined ? def.priority_speaker : Boolean(item.priority_speaker),
        muted: Boolean(item.muted),
        deafened: Boolean(item.deafened),
        commands_enabled: item.commands_enabled === undefined ? def.commands_enabled : Boolean(item.commands_enabled),
        dm_auto_reply: String(item.dm_auto_reply ?? def.dm_auto_reply).trim().slice(0, 500),
        ...av,
        is_custom: false,
      };
    }
    // Preserve custom bots (up to 16 total)
    let customCount = 0;
    for (const [rawId, item] of Object.entries(src)) {
      const id = String(rawId || '').trim().toLowerCase();
      if (seedIds.has(id) || !BOT_ID_RE.test(id) || !item || typeof item !== 'object') continue;
      if (customCount >= 16) break;
      customCount++;
      const av = safeBotAvatar(item.avatar_kind, item.avatar_value);
      const fn = BOT_FUNCTIONS.has(item.fn) ? item.fn : 'utility';
      out[id] = {
        id,
        name: String(item.name || id).trim().slice(0, 48) || id,
        role: String(item.role || '').trim().slice(0, 80),
        home_cid: String(item.home_cid || '14').trim().slice(0, 40) || '14',
        status_text: String(item.status_text || 'Ready').trim().slice(0, 40),
        fn,
        enabled: item.enabled !== false,
        sticky: item.sticky !== false,
        follow: Boolean(item.follow),
        priority_speaker: Boolean(item.priority_speaker),
        muted: Boolean(item.muted),
        deafened: Boolean(item.deafened),
        commands_enabled: Boolean(item.commands_enabled),
        dm_auto_reply: String(item.dm_auto_reply || '').trim().slice(0, 500),
        ...av,
        is_custom: true,
      };
    }
    return out;
  }

  function sanitizeDisabledCmds(raw) {
    let parsed = raw;
    if (typeof raw === 'string') {
      try { parsed = JSON.parse(raw); } catch { parsed = []; }
    }
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set(BOT_CMD_NAMES);
    return [...new Set(parsed.map((c) => String(c || '').toLowerCase()).filter((c) => allowed.has(c)))];
  }

  function sanitizeBotMusic(raw) {
    let parsed = raw;
    if (typeof raw === 'string') {
      try { parsed = JSON.parse(raw); } catch { parsed = {}; }
    }
    const src = parsed && typeof parsed === 'object' ? parsed : {};
    const out = {};
    for (const [id, def] of Object.entries(DEFAULT_BOT_MUSIC)) {
      const item = src[id] && typeof src[id] === 'object' ? src[id] : {};
      out[id] = {
        enabled: item.enabled === undefined ? def.enabled : Boolean(item.enabled),
        loop: item.loop === undefined ? def.loop : Boolean(item.loop),
        volume: clampInt(item.volume, 0, 100, def.volume),
        track_url: item.track_url === undefined ? def.track_url : safeBotTrackUrl(item.track_url),
        track_name: String(item.track_name === undefined ? def.track_name : item.track_name).trim().slice(0, 120),
      };
    }
    for (const [rawId, item] of Object.entries(src)) {
      const id = String(rawId || '').trim().toLowerCase();
      if (out[id] || !BOT_ID_RE.test(id) || !item || typeof item !== 'object') continue;
      out[id] = {
        enabled: Boolean(item.enabled),
        loop: item.loop !== false,
        volume: clampInt(item.volume, 0, 100, 50),
        track_url: safeBotTrackUrl(item.track_url),
        track_name: String(item.track_name || '').trim().slice(0, 120),
      };
    }
    return out;
  }

  const DEFAULT_BOT_CONFIG = {
    bot_welcome_enabled: '0',
    bot_welcome_msg: 'Welcome to DeadlockPersian, %n! Type !help for commands.',
    bot_welcome_mode: 'dm',
    bot_ads_enabled: '0',
    bot_ads_interval_sec: '900',
    bot_ads_lines: '',
    bot_sticky_enabled: '1',
    bot_sticky_delay_ms: '1500',
    bot_follow_uids: '',
    bot_bots_enabled: '1',
    bot_music_json: JSON.stringify(DEFAULT_BOT_MUSIC),
    bot_profiles_json: JSON.stringify(DEFAULT_BOT_PROFILES),
    bot_disabled_cmds_json: '[]',
  };

  const VALID_PERM_KEYS = new Set([
    'view', 'join', 'speak', 'send_message', 'upload_media', 'bypass_cap', 'manage_banner', 'priority_speaker',
  ]);
  const VALID_PERM_MODES = new Set(['allow', 'deny']);

  const ROLE_BOOL_PERM_KEYS = [
    'admin', 'manageServer', 'manageChannels', 'manageRoles', 'manageBans',
    'kick', 'move', 'serverMute', 'serverDeafen', 'timeout', 'warn',
    'purgeChat', 'pinMessages', 'prioritySpeaker', 'whisperAll',
    'bypassChannelCap', 'bypassAutomod', 'createTemp', 'manageInvites',
    'manageEvents', 'soundboard', 'uploadMedia', 'manageBanners', 'forceRename',
  ];
  const LEGACY_BOOL_PERM_KEYS = ['owner', 'joinLocked', 'kickBan', 'moveUsers'];
  const ROLE_POWER_KEYS = ['power_level', 'join_power', 'modify_power', 'kick_power', 'ban_power'];

  const DEFAULT_POWER_UPGRADES = {
    '72': {
      owner: true, joinLocked: true, kickBan: true, moveUsers: true,
      admin: true, manageServer: true, manageChannels: true, manageRoles: true, manageBans: true,
      kick: true, move: true, serverMute: true, serverDeafen: true, timeout: true, warn: true,
      purgeChat: true, pinMessages: true, prioritySpeaker: true, whisperAll: true,
      bypassChannelCap: true, bypassAutomod: true, createTemp: true, manageInvites: true,
      manageEvents: true, soundboard: true, uploadMedia: true, manageBanners: true, forceRename: true,
      power_level: 100, join_power: 100, modify_power: 100, kick_power: 100, ban_power: 100,
    },
    '15': {
      joinLocked: true, kickBan: true, moveUsers: true,
      admin: true, manageServer: true, manageChannels: true, manageRoles: true, manageBans: true,
      kick: true, move: true, serverMute: true, serverDeafen: true, timeout: true, warn: true,
      purgeChat: true, pinMessages: true, prioritySpeaker: true, whisperAll: true,
      bypassChannelCap: true, bypassAutomod: true, createTemp: true, manageInvites: true,
      manageEvents: true, soundboard: true, uploadMedia: true, manageBanners: true, forceRename: true,
      power_level: 90, join_power: 90, modify_power: 90, kick_power: 90, ban_power: 90,
    },
    '113': {
      joinLocked: true, kickBan: true, moveUsers: true,
      admin: true, manageServer: true, manageChannels: true, manageRoles: true, manageBans: true,
      kick: true, move: true, serverMute: true, serverDeafen: true, timeout: true, warn: true,
      purgeChat: true, pinMessages: true, prioritySpeaker: true, whisperAll: true,
      bypassChannelCap: true, bypassAutomod: true, createTemp: true, manageInvites: true,
      manageEvents: true, soundboard: true, uploadMedia: true, manageBanners: true, forceRename: true,
      power_level: 85, join_power: 85, modify_power: 85, kick_power: 85, ban_power: 85,
    },
    '112': {
      joinLocked: true, kickBan: true, moveUsers: true,
      kick: true, move: true, serverMute: true, serverDeafen: true, timeout: true, warn: true,
      purgeChat: true, pinMessages: true, bypassChannelCap: true, bypassAutomod: true,
      createTemp: true, manageEvents: true, soundboard: true, uploadMedia: true, forceRename: true,
      power_level: 65, join_power: 70, modify_power: 60, kick_power: 65, ban_power: 55,
    },
    '111': {
      joinLocked: true, moveUsers: true,
      move: true, warn: true, pinMessages: true, bypassChannelCap: true,
      createTemp: true, soundboard: true, uploadMedia: true,
      power_level: 40, join_power: 50, modify_power: 35, kick_power: 30, ban_power: 0,
    },
    '106': {
      joinLocked: true, moveUsers: true,
      move: true, prioritySpeaker: true, bypassChannelCap: true,
      createTemp: true, manageEvents: true, soundboard: true, uploadMedia: true,
      power_level: 35, join_power: 45, modify_power: 30, kick_power: 25, ban_power: 0,
    },
    '114': {
      prioritySpeaker: true, bypassAutomod: true, uploadMedia: true,
      power_level: 50, join_power: 60, modify_power: 0, kick_power: 0, ban_power: 0,
    },
    '16': {
      createTemp: true, soundboard: true, uploadMedia: true,
      power_level: 10, join_power: 10, modify_power: 0, kick_power: 0, ban_power: 0,
    },
    '17': {
      power_level: 0, join_power: 0, modify_power: 0, kick_power: 0, ban_power: 0,
    },
  };

  const DEFAULT_SOUNDBOARD_CLIPS = [
    { id: 'snd-horn', name: 'Horn', category: 'Studio', synth_key: 'horn' },
    { id: 'snd-gg', name: 'GG Fanfare', category: 'Studio', synth_key: 'gg_fanfare' },
    { id: 'snd-ready', name: 'Ready Check', category: 'Studio', synth_key: 'ready_check' },
    { id: 'snd-alert', name: 'Alert Ping', category: 'Studio', synth_key: 'alert_ping' },
    { id: 'snd-victory', name: 'Victory Chime', category: 'Studio', synth_key: 'victory_chime' },
    { id: 'snd-trombone', name: 'Sad Trombone', category: 'Meme', synth_key: 'sad_trombone' },
    { id: 'snd-rimshot', name: 'Rimshot', category: 'Meme', synth_key: 'rimshot' },
    { id: 'snd-hype', name: 'Hype Drum', category: 'Hype', synth_key: 'hype_drum' },
  ];

  const DEFAULT_BANNER_CARDS = {
    all: {
      title: 'DeadlockPersian Community',
      subtitle: 'Voice Studio • Custom Matches • Ranked LFG',
      ascii: '',
      markdown: 'Welcome to **DeadlockPersian**! Pick a voice lobby on the left, link your Steam ID in Profile to sync your rank, and keep comms crisp.',
      theme: 'amber',
      widgets: [
        {
          id: 'rules-main',
          type: 'rules',
          title: 'Community Rules',
          items: [
            'Respect teammates — zero toxicity, harassment, or doxxing.',
            'No mic spam, ear-rape, or unapproved soundboard abuse.',
            'Follow Host and Rank-Admin calls during custom lobbies.',
            'Report issues directly to staff via the Report button.',
          ],
        },
      ],
    },
    support: {
      title: 'Support & Feedback Desk',
      subtitle: 'Staff Assistance • Tournament Feedback',
      ascii: '',
      markdown: 'Need help with voice setup, rank sync, or custom matches? Describe your issue clearly here and a **Rank-Helper** or **Server-Admin** will jump in.',
      theme: 'cyan',
      widgets: [
        {
          id: 'poll-tournament-mode',
          type: 'poll',
          question: 'Preferred community tournament mode?',
          options: ['6v6 Standard', '4v4 Mid Only', 'Custom Draft'],
        },
      ],
    },
    '9': {
      title: 'Support & Feedback Desk',
      subtitle: 'Staff Assistance • Tournament Feedback',
      ascii: '',
      markdown: 'Need help with voice setup, rank sync, or custom matches? Describe your issue clearly here and a **Rank-Helper** or **Server-Admin** will jump in.',
      theme: 'cyan',
      widgets: [
        {
          id: 'poll-tournament-mode',
          type: 'poll',
          question: 'Preferred community tournament mode?',
          options: ['6v6 Standard', '4v4 Mid Only', 'Custom Draft'],
        },
      ],
    },
    announcements: {
      title: 'Server Announcements',
      subtitle: 'Official Updates & Events',
      ascii: '',
      markdown: 'Stay tuned here for patch nights, community tournaments, and server maintenance notices.',
      theme: 'gold',
      widgets: [],
    },
  };

  const insCfg = db.prepare('INSERT OR IGNORE INTO server_config (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SERVER_CONFIG)) {
    insCfg.run(k, v);
  }
  for (const [k, v] of Object.entries(DEFAULT_BOT_CONFIG)) {
    insCfg.run(k, v);
  }

  // Safely migrate existing users table for Ed25519 key binding, voice moderation, recovery & presence columns
  const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!userColumns.has('public_key')) {
    db.exec("ALTER TABLE users ADD COLUMN public_key TEXT NOT NULL DEFAULT '';");
  }
  if (!userColumns.has('tagline')) {
    db.exec("ALTER TABLE users ADD COLUMN tagline TEXT NOT NULL DEFAULT '';");
  }
  if (!userColumns.has('tagline_style_json')) {
    db.exec("ALTER TABLE users ADD COLUMN tagline_style_json TEXT NOT NULL DEFAULT '{}';");
  }
  if (!userColumns.has('server_muted')) {
    db.exec('ALTER TABLE users ADD COLUMN server_muted INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userColumns.has('server_deafened')) {
    db.exec('ALTER TABLE users ADD COLUMN server_deafened INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userColumns.has('timeout_until')) {
    db.exec('ALTER TABLE users ADD COLUMN timeout_until INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userColumns.has('recovery_code_hash')) {
    db.exec("ALTER TABLE users ADD COLUMN recovery_code_hash TEXT NOT NULL DEFAULT '';");
  }
  if (!userColumns.has('recovery_lookup')) {
    db.exec("ALTER TABLE users ADD COLUMN recovery_lookup TEXT NOT NULL DEFAULT '';");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_recovery_lookup ON users(recovery_lookup);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_friends_uid_b ON friends(uid_b);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks(blocked_uid);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_user_reports_status_id ON user_reports(status, id);');
  if (!userColumns.has('password_hash')) {
    db.exec("ALTER TABLE users ADD COLUMN password_hash TEXT NOT NULL DEFAULT '';");
  }
  if (!userColumns.has('status_mode')) {
    db.exec("ALTER TABLE users ADD COLUMN status_mode TEXT NOT NULL DEFAULT 'online';");
  }
  if (!userColumns.has('activity_json')) {
    db.exec("ALTER TABLE users ADD COLUMN activity_json TEXT NOT NULL DEFAULT '{}';");
  }
  if (!userColumns.has('lifetime_connected_sec')) {
    db.exec('ALTER TABLE users ADD COLUMN lifetime_connected_sec INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userColumns.has('friend_code')) {
    db.exec("ALTER TABLE users ADD COLUMN friend_code TEXT NOT NULL DEFAULT '';");
  }
  if (!userColumns.has('privacy_json')) {
    db.exec("ALTER TABLE users ADD COLUMN privacy_json TEXT NOT NULL DEFAULT '{}';");
  }
  if (!userColumns.has('avatar_nobg')) {
    db.exec('ALTER TABLE users ADD COLUMN avatar_nobg INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userColumns.has('vip_until')) {
    db.exec('ALTER TABLE users ADD COLUMN vip_until INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userColumns.has('vip_plus_until')) {
    db.exec('ALTER TABLE users ADD COLUMN vip_plus_until INTEGER NOT NULL DEFAULT 0;');
  }
  // Backfill sequential 4-digit DLP-XXXX friend codes (starting at 1000) for any missing rows
  {
    const rows = db.prepare("SELECT uid, friend_code FROM users ORDER BY created_at ASC, uid ASC").all();
    let maxNum = 999;
    for (const r of rows) {
      const m = /^DLP-(\d+)$/i.exec(String(r.friend_code || '').trim());
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    const updCode = db.prepare('UPDATE users SET friend_code = ? WHERE uid = ?');
    for (const r of rows) {
      if (!/^DLP-\d+$/i.test(String(r.friend_code || '').trim())) {
        maxNum += 1;
        updCode.run(`DLP-${maxNum}`, r.uid);
      }
    }
  }

  // Seed user_keys from existing users.public_key rows (idempotent)
  db.exec(`
    INSERT OR IGNORE INTO user_keys (uid, public_key, fingerprint, label, created_at, last_seen)
    SELECT uid, public_key, public_fingerprint, 'Primary Device', created_at, last_seen
    FROM users
    WHERE public_key != '';
  `);

  // Deduplicate any pre-existing case-insensitive duplicate nicknames before enforcing uniqueness
  const allUsersForDedup = db.prepare('SELECT uid, nickname, last_seen, created_at FROM users ORDER BY last_seen DESC, created_at ASC').all();
  const seenNicks = new Set();
  for (const row of allUsersForDedup) {
    const base = String(row.nickname || 'Player').trim().slice(0, 32) || 'Player';
    const key = base.toLowerCase();
    if (!seenNicks.has(key)) {
      if (base !== row.nickname) {
        db.prepare('UPDATE users SET nickname = ? WHERE uid = ?').run(base, row.uid);
      }
      seenNicks.add(key);
      continue;
    }
    const stem = base.slice(0, 26);
    let candidate = '';
    for (let i = 0; i < 50; i++) {
      const suffix = i < 10
        ? String(crypto.createHash('sha256').update(`${row.uid}:${i}`).digest().readUInt16BE(0) % 9000 + 1000)
        : String(crypto.randomInt(1000, 99999));
      const tryNick = `${stem}-${suffix}`.slice(0, 32);
      if (!seenNicks.has(tryNick.toLowerCase())) {
        candidate = tryNick;
        break;
      }
    }
    if (candidate) {
      db.prepare('UPDATE users SET nickname = ? WHERE uid = ?').run(candidate, row.uid);
      seenNicks.add(candidate.toLowerCase());
    }
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nick_ci ON users(nickname COLLATE NOCASE);');
  db.exec(`
    CREATE TABLE IF NOT EXISTS uploads_meta (
      filename TEXT PRIMARY KEY,
      owner_uid TEXT NOT NULL DEFAULT '',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      is_temp INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL DEFAULT 0,
      bot_id TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_uploads_meta_owner ON uploads_meta(owner_uid);
    CREATE INDEX IF NOT EXISTS idx_uploads_meta_temp_exp ON uploads_meta(is_temp, expires_at);
  `);

  // Safely migrate existing channels table for Join-to-Create, banner card, slowmode, join power & server_id columns
  const channelColumns = new Set(db.prepare('PRAGMA table_info(channels)').all().map((c) => c.name));
  if (!channelColumns.has('server_id')) {
    db.exec("ALTER TABLE channels ADD COLUMN server_id TEXT NOT NULL DEFAULT 'main';");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_channels_server ON channels(server_id, sort_order);');

  // Safely migrate roles table for scope, server_id & icon_url
  const roleColumns = new Set(db.prepare('PRAGMA table_info(roles)').all().map((c) => c.name));
  if (!roleColumns.has('scope')) {
    db.exec("ALTER TABLE roles ADD COLUMN scope TEXT NOT NULL DEFAULT 'server';");
  }
  if (!roleColumns.has('server_id')) {
    db.exec("ALTER TABLE roles ADD COLUMN server_id TEXT NOT NULL DEFAULT 'main';");
  }
  if (!roleColumns.has('icon_url')) {
    db.exec("ALTER TABLE roles ADD COLUMN icon_url TEXT NOT NULL DEFAULT '';");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_roles_scope_srv ON roles(scope, server_id);');

  const srvColumns = new Set(db.prepare('PRAGMA table_info(servers)').all().map((c) => c.name));
  if (!srvColumns.has('name_style')) {
    db.exec("ALTER TABLE servers ADD COLUMN name_style TEXT NOT NULL DEFAULT '';");
  }

  // Safely migrate multi-server columns on invites, reports, moderation cases, emojis & uploads_meta
  const inviteColumns = new Set(db.prepare('PRAGMA table_info(server_invites)').all().map((c) => c.name));
  if (!inviteColumns.has('server_id')) {
    db.exec("ALTER TABLE server_invites ADD COLUMN server_id TEXT NOT NULL DEFAULT 'main';");
  }
  const reportColumns = new Set(db.prepare('PRAGMA table_info(user_reports)').all().map((c) => c.name));
  if (!reportColumns.has('server_id')) {
    db.exec("ALTER TABLE user_reports ADD COLUMN server_id TEXT NOT NULL DEFAULT 'main';");
  }
  const modCaseColumns = new Set(db.prepare('PRAGMA table_info(moderation_cases)').all().map((c) => c.name));
  if (!modCaseColumns.has('server_id')) {
    db.exec("ALTER TABLE moderation_cases ADD COLUMN server_id TEXT NOT NULL DEFAULT 'main';");
  }
  const emojiColumns = new Set(db.prepare('PRAGMA table_info(custom_emojis)').all().map((c) => c.name));
  if (!emojiColumns.has('server_id')) {
    db.exec("ALTER TABLE custom_emojis ADD COLUMN server_id TEXT NOT NULL DEFAULT 'main';");
  }
  const uploadMetaColumns = new Set(db.prepare('PRAGMA table_info(uploads_meta)').all().map((c) => c.name));
  if (!uploadMetaColumns.has('server_id')) {
    db.exec("ALTER TABLE uploads_meta ADD COLUMN server_id TEXT NOT NULL DEFAULT 'main';");
  }
  if (!uploadMetaColumns.has('original_name')) {
    db.exec("ALTER TABLE uploads_meta ADD COLUMN original_name TEXT NOT NULL DEFAULT '';");
  }
  if (!uploadMetaColumns.has('mime_type')) {
    db.exec("ALTER TABLE uploads_meta ADD COLUMN mime_type TEXT NOT NULL DEFAULT '';");
  }
  if (!channelColumns.has('is_temp_generator')) {
    db.exec('ALTER TABLE channels ADD COLUMN is_temp_generator INTEGER NOT NULL DEFAULT 0;');
  }
  if (!channelColumns.has('temp_template')) {
    db.exec("ALTER TABLE channels ADD COLUMN temp_template TEXT NOT NULL DEFAULT '{user}''s Room';");
  }
  if (!channelColumns.has('temp_max_users')) {
    db.exec('ALTER TABLE channels ADD COLUMN temp_max_users INTEGER NOT NULL DEFAULT 0;');
  }
  if (!channelColumns.has('is_temp')) {
    db.exec('ALTER TABLE channels ADD COLUMN is_temp INTEGER NOT NULL DEFAULT 0;');
  }
  if (!channelColumns.has('temp_owner_uid')) {
    db.exec("ALTER TABLE channels ADD COLUMN temp_owner_uid TEXT NOT NULL DEFAULT '';");
  }
  if (!channelColumns.has('banner_card_json')) {
    db.exec("ALTER TABLE channels ADD COLUMN banner_card_json TEXT NOT NULL DEFAULT '';");
  }
  if (!channelColumns.has('slowmode_sec')) {
    db.exec('ALTER TABLE channels ADD COLUMN slowmode_sec INTEGER NOT NULL DEFAULT 0;');
  }
  if (!channelColumns.has('needed_join_power')) {
    db.exec('ALTER TABLE channels ADD COLUMN needed_join_power INTEGER NOT NULL DEFAULT 0;');
  }
  if (!channelColumns.has('auto_expand')) {
    db.exec('ALTER TABLE channels ADD COLUMN auto_expand INTEGER NOT NULL DEFAULT 0;');
  }
  if (!channelColumns.has('auto_expand_min')) {
    db.exec('ALTER TABLE channels ADD COLUMN auto_expand_min INTEGER NOT NULL DEFAULT 1;');
  }
  if (!channelColumns.has('auto_expand_template')) {
    db.exec("ALTER TABLE channels ADD COLUMN auto_expand_template TEXT NOT NULL DEFAULT '';");
  }

  // One-time backfill: persist legacy hardcoded AUTO_LOBBY_GROUPS onto channel rows
  // so Edit Channel reflects their real Auto-Expand state and admins can toggle them off.
  const aeMigrated = db.prepare("SELECT value FROM server_config WHERE key = 'migrated_legacy_auto_expand_v1'").get();
  if (!aeMigrated) {
    const legacyGroups = [
      { re: /^Lobby (\d+)$/i, tpl: 'Lobby {n}', min: 3 },
      { re: /^High Rank (\d+)$/i, tpl: 'High Rank {n}', min: 1 },
      { re: /^High Rank (\d+) \(Try Hard\)$/i, tpl: 'High Rank {n} (Try Hard)', min: 1 },
      { re: /^Mid Rank (\d+)$/i, tpl: 'Mid Rank {n}', min: 1 },
      { re: /^Mid Rank (\d+) \(Try Hard\)$/i, tpl: 'Mid Rank {n} (Try Hard)', min: 1 },
      { re: /^Low Rank (\d+)$/i, tpl: 'Low Rank {n}', min: 1 },
      { re: /^Low Rank (\d+) \(Try Hard\)$/i, tpl: 'Low Rank {n} (Try Hard)', min: 1 },
      { re: /^•°• Voice (\d+) •°•$/, tpl: '•°• Voice {n} •°•', min: 3 },
    ];
    const mainVoices = db.prepare("SELECT id, name, auto_expand FROM channels WHERE server_id = 'main' AND kind = 'voice' AND is_temp = 0 AND is_temp_generator = 0").all();
    const updAe = db.prepare('UPDATE channels SET auto_expand = 1, auto_expand_min = ?, auto_expand_template = ? WHERE id = ?');
    for (const ch of mainVoices) {
      if (ch.auto_expand) continue;
      const nm = String(ch.name || '').trim();
      const match = legacyGroups.find((g) => g.re.test(nm));
      if (match) updAe.run(match.min, match.tpl, ch.id);
    }
    db.prepare("INSERT OR REPLACE INTO server_config (key, value) VALUES ('migrated_legacy_auto_expand_v1', '1')").run();
  }

  // Safely migrate existing messages table for attachments
  const messageColumns = new Set(db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name));
  if (!messageColumns.has('attachments_json')) {
    db.exec("ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';");
  }

  function sanitizeRolePermissions(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const k of ROLE_BOOL_PERM_KEYS) {
      if (raw[k] !== undefined) out[k] = Boolean(raw[k]);
    }
    for (const k of LEGACY_BOOL_PERM_KEYS) {
      if (raw[k] !== undefined) out[k] = Boolean(raw[k]);
    }
    for (const k of ROLE_POWER_KEYS) {
      if (raw[k] !== undefined) {
        const n = Number(raw[k]);
        out[k] = Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 0;
      }
    }
    // Keep legacy aliases coherent when new granular flags are saved (never synthesize kickBan from a single granular flag)
    if (out.admin) {
      if (out.manageServer === undefined) out.manageServer = true;
      if (out.manageChannels === undefined) out.manageChannels = true;
      if (out.manageRoles === undefined) out.manageRoles = true;
      if (out.manageBans === undefined) out.manageBans = true;
    }
    if (out.move) out.moveUsers = true;
    if (out.bypassChannelCap) out.joinLocked = true;
    return out;
  }

  // Seed all 66 real TS3 roles if empty
  const roleCount = db.prepare('SELECT COUNT(*) AS c FROM roles').get().c;
  if (roleCount === 0) {
    const ins = db.prepare(
      'INSERT INTO roles (id, name, category, icon_key, color, permissions_json, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const r of buildSeedRoles()) {
      const upgraded = r.category === 'power'
        ? sanitizeRolePermissions({ ...(r.permissions || {}), ...(DEFAULT_POWER_UPGRADES[r.id] || {}) })
        : {};
      ins.run(r.id, r.name, r.category, r.icon_key, r.color, JSON.stringify(upgraded), r.sort_order);
    }
  } else {
    // Idempotently upgrade existing seeded power roles with default TS3 numeric powers & new flags if missing
    const selRole = db.prepare('SELECT id, permissions_json FROM roles WHERE id = ? AND category = \'power\'');
    const updRole = db.prepare('UPDATE roles SET permissions_json = ? WHERE id = ?');
    for (const [roleId, defaults] of Object.entries(DEFAULT_POWER_UPGRADES)) {
      const row = selRole.get(roleId);
      if (!row) continue;
      let cur = {};
      try { cur = JSON.parse(row.permissions_json || '{}') || {}; } catch { cur = {}; }
      if (cur.power_level === undefined) {
        const merged = sanitizeRolePermissions({ ...defaults, ...cur });
        updRole.run(JSON.stringify(merged), roleId);
      }
    }
  }

  // Ensure DLP Linked (323), Plus (325), and Share Screen (326) global roles exist on fresh & migrated DBs
  db.prepare(`
    INSERT OR IGNORE INTO roles (id, name, category, icon_key, color, permissions_json, sort_order, scope, server_id)
    VALUES ('323', 'DLP Linked', 'events', '323', '#38bdf8', '{}', 90, 'global', '')
  `).run();
  db.prepare(`
    INSERT OR IGNORE INTO roles (id, name, category, icon_key, color, permissions_json, sort_order, scope, server_id)
    VALUES ('325', 'Plus', 'events', '325', '#38bdf8', '{}', 91, 'global', '')
  `).run();
  db.prepare(`
    INSERT OR IGNORE INTO roles (id, name, category, icon_key, color, permissions_json, sort_order, scope, server_id)
    VALUES ('326', 'Share Screen', 'events', '326', '#a78bfa', '{}', 92, 'global', '')
  `).run();
  db.prepare("UPDATE roles SET scope = 'global', server_id = '' WHERE id IN ('323', '325', '326')").run();

  // One-time migration: grant the default Plus role (325) to all existing users
  const plusSeeded = db.prepare("SELECT value FROM server_config WHERE key = 'plus_role_seeded_v1'").get();
  if (!plusSeeded) {
    db.exec("INSERT OR IGNORE INTO user_roles (uid, role_id) SELECT uid, '325' FROM users");
    db.prepare("INSERT OR REPLACE INTO server_config (key, value) VALUES ('plus_role_seeded_v1', '1')").run();
  }

  // ---------- Multi-Server & Global Role Seed / Migration (idempotent) ----------
  const ownerEnv = (process.env.DLP_OWNER_UID || '').trim();
  {
    const cfgRows = {};
    for (const r of db.prepare('SELECT key, value FROM server_config').all()) cfgRows[r.key] = r.value;
    const now = Date.now();
    db.prepare(`
      INSERT OR IGNORE INTO servers (
        id, name, slug, icon_url, description, owner_uid, visibility, is_default,
        welcome_message, community_rules, auto_afk_mins, auto_afk_channel_id,
        max_upload_mb, bot_access_enabled, created_at
      ) VALUES ('main', ?, 'deadlockpersian', '', '', '', 'public', 1, ?, ?, ?, ?, 250, 1, ?)
    `).run(
      String(cfgRows.server_name || 'DeadlockPersian').trim().slice(0, 48) || 'DeadlockPersian',
      String(cfgRows.welcome_message ?? '').slice(0, 500),
      String(cfgRows.community_rules ?? '').slice(0, 4000),
      Math.max(0, Math.min(240, Math.round(Number(cfgRows.auto_afk_mins) || 0))),
      String(cfgRows.auto_afk_channel_id ?? '').trim().slice(0, 64),
      now
    );

    // Auto-enroll all existing users into main server
    db.exec(`
      INSERT OR IGNORE INTO server_members (server_id, uid, joined_at)
      SELECT 'main', uid, created_at FROM users;
    `);

    // Seed global_owner and global_admin roles
    db.prepare(`
      INSERT OR IGNORE INTO roles (id, name, category, icon_key, color, permissions_json, sort_order, scope, server_id, icon_url)
      VALUES ('global_owner', 'Global Owner', 'power', 'global_owner', '#f3f4f6', ?, -100, 'global', '', '')
    `).run(JSON.stringify(GLOBAL_OWNER_PERMS));
    db.prepare(`
      INSERT OR IGNORE INTO roles (id, name, category, icon_key, color, permissions_json, sort_order, scope, server_id, icon_url)
      VALUES ('global_admin', 'Global Admin', 'power', 'global_admin', '#8fa8ff', ?, -99, 'global', '', '')
    `).run(JSON.stringify(GLOBAL_ADMIN_PERMS));

    // Mark hidden global power roles strictly global
    db.prepare(`UPDATE roles SET scope = 'global', server_id = '' WHERE id IN ('global_owner', 'global_admin')`).run();

    // Mark all global badge categories (rank, heroes, fun, matchmaking, community, events) as global
    const badgeCatPh = GLOBAL_BADGE_CATEGORIES.map(() => '?').join(',');
    db.prepare(`UPDATE roles SET scope = 'global', server_id = '' WHERE category IN (${badgeCatPh})`).run(...GLOBAL_BADGE_CATEGORIES);

    // Keep main power roles scoped to 'main'
    db.prepare(`UPDATE roles SET scope = 'server', server_id = 'main' WHERE category = 'power' AND id NOT IN ('global_owner', 'global_admin') AND server_id IN ('', 'main')`).run();

    // Migrate existing role '72' holders and DLP_OWNER_UID to also hold global_owner
    const mainOwnerRows = db.prepare("SELECT uid FROM user_roles WHERE role_id = '72'").all();
    const globalOwnerUids = new Set(mainOwnerRows.map((r) => r.uid));
    if (ownerEnv) {
      const envExists = db.prepare('SELECT uid FROM users WHERE uid = ?').get(ownerEnv);
      if (envExists) globalOwnerUids.add(ownerEnv);
    }
    const insGlobalOwner = db.prepare("INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, 'global_owner')");
    for (const uid of globalOwnerUids) {
      insGlobalOwner.run(uid);
    }

    // Set servers.owner_uid for 'main' if empty
    const mainSrv = db.prepare("SELECT owner_uid FROM servers WHERE id = 'main'").get();
    if (mainSrv && !mainSrv.owner_uid) {
      const firstOwner = (ownerEnv && globalOwnerUids.has(ownerEnv)) ? ownerEnv : [...globalOwnerUids][0] || '';
      if (firstOwner) {
        db.prepare("UPDATE servers SET owner_uid = ? WHERE id = 'main'").run(firstOwner);
      }
    }
  }

  // Seed built-in synth soundboard clips if empty
  const sndCount = db.prepare('SELECT COUNT(*) AS c FROM soundboard_clips').get().c;
  if (sndCount === 0) {
    const insSnd = db.prepare(
      'INSERT INTO soundboard_clips (id, name, category, synth_key, audio_url, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    const now = Date.now();
    for (const s of DEFAULT_SOUNDBOARD_CLIPS) {
      insSnd.run(s.id, s.name, s.category, s.synth_key, '', 'system', now);
    }
  }

  // Seed default DeadlockPersian channel tree & engraved ASCII dividers if empty
  const chCount = db.prepare('SELECT COUNT(*) AS c FROM channels').get().c;
  if (chCount === 0) {
    const insCh = db.prepare(
      'INSERT INTO channels (id, parent_id, name, kind, divider_style, topic, codec, bitrate, max_users, password_hash, is_locked, is_default, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const ch of DEFAULT_CHANNELS) {
      insCh.run(
        ch.id,
        ch.parent_id || null,
        ch.name,
        ch.kind,
        ch.divider_style || '',
        ch.topic || '',
        'opus',
        ch.bitrate || 0,
        ch.max_users || 0,
        null,
        ch.is_locked ? 1 : 0,
        ch.is_default ? 1 : 0,
        ch.sort_order || 0
      );
    }
  }

  // Ensure a default Join-to-Create generator voice channel exists if none does
  const genCount = db.prepare('SELECT COUNT(*) AS c FROM channels WHERE is_temp_generator = 1').get().c;
  if (genCount === 0) {
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM channels').get().m;
    const existsGenId = db.prepare('SELECT 1 FROM channels WHERE id = ?').get('temp-gen-1');
    const genId = existsGenId ? 'temp-gen-' + crypto.randomUUID().slice(0, 6) : 'temp-gen-1';
    db.prepare(`
      INSERT INTO channels (id, parent_id, name, kind, divider_style, topic, codec, bitrate, max_users, password_hash, is_locked, is_default, sort_order, is_temp_generator, temp_template, temp_max_users, is_temp, temp_owner_uid)
      VALUES (?, NULL, ?, 'voice', '', ?, 'opus', 48000, 0, NULL, 0, 0, ?, 1, ?, 0, 0, '')
    `).run(genId, '+ Create Temp Room', 'Join to create your own temporary voice room', maxSort + 1, "{user}'s Room");
  }

  // Banner cards start empty — admins create them manually per channel.

  // Seed initial welcome message if empty
  const msgCount = db.prepare('SELECT COUNT(*) AS c FROM messages').get().c;
  if (msgCount === 0) {
    db.prepare(
      'INSERT INTO messages (id, channel_id, sender_uid, content, reply_to_id, edited_at, created_at) VALUES (?, ?, ?, ?, NULL, NULL, ?)'
    ).run(
      'msg-welcome',
      'all',
      'system',
      'Welcome to DeadlockPersian Voice Studio. Double-click any message to reply, hover a name for their profile card, and open Settings to tune your mic & noise gate.',
      Date.now()
    );
  }

  // Initial welcome message seeded below

  function parseJson(s, fallback) {
    try { return JSON.parse(s); } catch { return fallback; }
  }

  function hashPassword(pw) {
    if (!pw) return null;
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(pw), salt, 32).toString('hex');
    return `scrypt$${salt}$${derived}`;
  }

  function verifyPassword(pw, stored) {
    if (!stored) return { ok: true, needsRehash: false };
    const given = String(pw || '');
    if (!given) return { ok: false, needsRehash: false };
    if (stored.startsWith('scrypt$')) {
      const parts = stored.split('$');
      if (parts.length !== 3) return { ok: false, needsRehash: false };
      const [, salt, expectedHex] = parts;
      const actual = crypto.scryptSync(given, salt, 32);
      const expected = Buffer.from(expectedHex, 'hex');
      if (actual.length !== expected.length) return { ok: false, needsRehash: false };
      return { ok: crypto.timingSafeEqual(actual, expected), needsRehash: false };
    }
    // Legacy unsalted SHA-256 fallback (rehashed to scrypt on success)
    const legacyHex = crypto.createHash('sha256').update(given).digest('hex');
    const a = Buffer.from(legacyHex, 'hex');
    const b = Buffer.from(String(stored), 'hex');
    const match = a.length === b.length && crypto.timingSafeEqual(a, b);
    return { ok: match, needsRehash: match };
  }

  function verifyChannelPassword(channelId, pw) {
    const stored = getChannelPasswordHash(channelId);
    const res = verifyPassword(pw, stored);
    if (res.ok && res.needsRehash) {
      db.prepare('UPDATE channels SET password_hash = ? WHERE id = ?').run(hashPassword(pw), String(channelId));
    }
    return res.ok;
  }

  function friendPair(a, b) {
    return a < b ? [a, b] : [b, a];
  }

  function logAudit(actorUid, actorName, action, target = '', detail = '') {
    db.prepare(
      'INSERT INTO audit_log (actor_uid, actor_name, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(actorUid, actorName, action, target, detail, Date.now());
  }

  function clampInt(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function getServerConfig() {
    const map = { ...DEFAULT_SERVER_CONFIG };
    for (const row of db.prepare('SELECT key, value FROM server_config').all()) {
      map[row.key] = row.value;
    }
    return {
      server_name: String(map.server_name || 'DeadlockPersian'),
      welcome_message: String(map.welcome_message ?? ''),
      community_rules: String(map.community_rules ?? ''),
      default_bitrate_bps: clampInt(map.default_bitrate_bps, 24000, 128000, 48000),
      max_slots: clampInt(map.max_slots, 2, 500, 64),
      hero_cap_free: clampInt(map.hero_cap_free, 1, 20, 3),
      hero_cap_vip: clampInt(map.hero_cap_vip, 1, 20, 6),
      fun_cap_free: clampInt(map.fun_cap_free, 1, 20, 3),
      fun_cap_vip: clampInt(map.fun_cap_vip, 1, 20, 6),
      lockdown_enabled: map.lockdown_enabled === '1' || map.lockdown_enabled === 'true',
      maintenance_mode: map.maintenance_mode === '1' || map.maintenance_mode === 'true',
      maintenance_message: String(map.maintenance_message ?? 'Server maintenance in progress.'),
      broadcast_banner: String(map.broadcast_banner ?? ''),
      automod_rate_msgs: clampInt(map.automod_rate_msgs, 1, 100, 8),
      automod_rate_window_sec: clampInt(map.automod_rate_window_sec, 1, 120, 10),
      automod_dup_guard: map.automod_dup_guard === '1' || map.automod_dup_guard === 'true',
      automod_bad_words: String(map.automod_bad_words ?? ''),
      automod_block_links: map.automod_block_links === '1' || map.automod_block_links === 'true',
      automod_max_mentions: clampInt(map.automod_max_mentions, 1, 50, 5),
      auto_afk_mins: clampInt(map.auto_afk_mins, 0, 240, 0),
      auto_afk_channel_id: String(map.auto_afk_channel_id ?? ''),
      uploads_max_mb: clampInt(map.uploads_max_mb, 10, 5000, 250),
      soundboard_cooldown_sec: clampInt(map.soundboard_cooldown_sec, 0, 120, 5),
      cosmetic_tiers: sanitizeCosmeticTiers(parseJson(map.cosmetic_tiers_json, null)),
    };
  }

  function sanitizeCosmeticTiers(raw) {
    const out = {};
    const src = raw && typeof raw === 'object' ? raw : {};
    for (const bucket of Object.keys(DEFAULT_COSMETIC_TIERS)) {
      const defMap = DEFAULT_COSMETIC_TIERS[bucket];
      const inMap = src[bucket] && typeof src[bucket] === 'object' ? src[bucket] : {};
      out[bucket] = {};
      for (const [k, defTier] of Object.entries(defMap)) {
        const v = String(inMap[k] || defTier);
        out[bucket][k] = Object.prototype.hasOwnProperty.call(TIER_RANK, v) ? v : defTier;
      }
    }
    return out;
  }

  function sanitizeConfigEntries(patch) {
    const entries = [];
    if (!patch || typeof patch !== 'object') return entries;
    if (patch.server_name !== undefined) {
      const s = String(patch.server_name).trim().slice(0, 64);
      if (s) entries.push(['server_name', s]);
    }
    if (patch.welcome_message !== undefined) {
      entries.push(['welcome_message', String(patch.welcome_message).slice(0, 500)]);
    }
    if (patch.community_rules !== undefined) {
      entries.push(['community_rules', String(patch.community_rules).slice(0, 4000)]);
    }
    if (patch.maintenance_message !== undefined) {
      entries.push(['maintenance_message', String(patch.maintenance_message).slice(0, 300)]);
    }
    if (patch.broadcast_banner !== undefined) {
      entries.push(['broadcast_banner', String(patch.broadcast_banner).slice(0, 300)]);
    }
    if (patch.default_bitrate_bps !== undefined) {
      entries.push(['default_bitrate_bps', String(clampInt(patch.default_bitrate_bps, 24000, 128000, 48000))]);
    }
    if (patch.max_slots !== undefined) {
      entries.push(['max_slots', String(clampInt(patch.max_slots, 2, 500, 64))]);
    }
    if (patch.hero_cap_free !== undefined) {
      entries.push(['hero_cap_free', String(clampInt(patch.hero_cap_free, 1, 20, 3))]);
    }
    if (patch.hero_cap_vip !== undefined) {
      entries.push(['hero_cap_vip', String(clampInt(patch.hero_cap_vip, 1, 20, 6))]);
    }
    if (patch.fun_cap_free !== undefined) {
      entries.push(['fun_cap_free', String(clampInt(patch.fun_cap_free, 1, 20, 3))]);
    }
    if (patch.fun_cap_vip !== undefined) {
      entries.push(['fun_cap_vip', String(clampInt(patch.fun_cap_vip, 1, 20, 6))]);
    }
    if (patch.cosmetic_tiers !== undefined) {
      entries.push(['cosmetic_tiers_json', JSON.stringify(sanitizeCosmeticTiers(patch.cosmetic_tiers))]);
    }
    if (patch.lockdown_enabled !== undefined) {
      entries.push(['lockdown_enabled', patch.lockdown_enabled ? '1' : '0']);
    }
    if (patch.maintenance_mode !== undefined) {
      entries.push(['maintenance_mode', patch.maintenance_mode ? '1' : '0']);
    }
    if (patch.automod_rate_msgs !== undefined) {
      entries.push(['automod_rate_msgs', String(clampInt(patch.automod_rate_msgs, 1, 100, 8))]);
    }
    if (patch.automod_rate_window_sec !== undefined) {
      entries.push(['automod_rate_window_sec', String(clampInt(patch.automod_rate_window_sec, 1, 120, 10))]);
    }
    if (patch.automod_dup_guard !== undefined) {
      entries.push(['automod_dup_guard', patch.automod_dup_guard ? '1' : '0']);
    }
    if (patch.automod_bad_words !== undefined) {
      entries.push(['automod_bad_words', String(patch.automod_bad_words).slice(0, 2000)]);
    }
    if (patch.automod_block_links !== undefined) {
      entries.push(['automod_block_links', patch.automod_block_links ? '1' : '0']);
    }
    if (patch.automod_max_mentions !== undefined) {
      entries.push(['automod_max_mentions', String(clampInt(patch.automod_max_mentions, 1, 50, 5))]);
    }
    if (patch.auto_afk_mins !== undefined) {
      entries.push(['auto_afk_mins', String(clampInt(patch.auto_afk_mins, 0, 240, 0))]);
    }
    if (patch.auto_afk_channel_id !== undefined) {
      entries.push(['auto_afk_channel_id', String(patch.auto_afk_channel_id || '').trim().slice(0, 64)]);
    }
    if (patch.uploads_max_mb !== undefined) {
      entries.push(['uploads_max_mb', String(clampInt(patch.uploads_max_mb, 10, 5000, 250))]);
    }
    if (patch.soundboard_cooldown_sec !== undefined) {
      entries.push(['soundboard_cooldown_sec', String(clampInt(patch.soundboard_cooldown_sec, 0, 120, 5))]);
    }
    return entries;
  }

  function updateServerConfig(patch) {
    const entries = sanitizeConfigEntries(patch);
    if (entries.length) {
      const stmt = db.prepare('INSERT INTO server_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const [k, v] of entries) stmt.run(k, v);
    }
    return getServerConfig();
  }

  function getBotConfig() {
    const map = { ...DEFAULT_BOT_CONFIG };
    const stmt = db.prepare("SELECT key, value FROM server_config WHERE key LIKE 'bot_%'");
    for (const row of stmt.all()) {
      map[row.key] = row.value;
    }
    const mode = String(map.bot_welcome_mode || 'dm').toLowerCase() === 'poke' ? 'poke' : 'dm';
    return {
      bot_welcome_enabled: map.bot_welcome_enabled === '1' || map.bot_welcome_enabled === 'true' ? '1' : '0',
      bot_welcome_msg: String(map.bot_welcome_msg ?? DEFAULT_BOT_CONFIG.bot_welcome_msg),
      bot_welcome_mode: mode,
      bot_ads_enabled: map.bot_ads_enabled === '1' || map.bot_ads_enabled === 'true' ? '1' : '0',
      bot_ads_interval_sec: String(clampInt(map.bot_ads_interval_sec, 30, 86400, 900)),
      bot_ads_lines: String(map.bot_ads_lines ?? ''),
      bot_sticky_enabled: map.bot_sticky_enabled === '1' || map.bot_sticky_enabled === 'true' ? '1' : '0',
      bot_sticky_delay_ms: String(clampInt(map.bot_sticky_delay_ms, 500, 60000, 1500)),
      bot_follow_uids: String(map.bot_follow_uids ?? ''),
      bot_bots_enabled: map.bot_bots_enabled === '1' || map.bot_bots_enabled === 'true' ? '1' : '0',
      bot_music: sanitizeBotMusic(map.bot_music_json),
      bot_profiles: sanitizeBotProfiles(map.bot_profiles_json),
      bot_disabled_cmds: sanitizeDisabledCmds(map.bot_disabled_cmds_json),
    };
  }

  function updateBotConfig(patch) {
    if (!patch || typeof patch !== 'object') return getBotConfig();
    const boolKeys = ['bot_welcome_enabled', 'bot_ads_enabled', 'bot_sticky_enabled', 'bot_bots_enabled'];
    const entries = [];
    for (const k of boolKeys) {
      if (patch[k] !== undefined) {
        const v = patch[k];
        entries.push([k, v === true || v === 1 || v === '1' || v === 'true' ? '1' : '0']);
      }
    }
    if (patch.bot_welcome_msg !== undefined) {
      entries.push(['bot_welcome_msg', String(patch.bot_welcome_msg).slice(0, 500)]);
    }
    if (patch.bot_welcome_mode !== undefined) {
      const m = String(patch.bot_welcome_mode).toLowerCase() === 'poke' ? 'poke' : 'dm';
      entries.push(['bot_welcome_mode', m]);
    }
    if (patch.bot_ads_interval_sec !== undefined) {
      entries.push(['bot_ads_interval_sec', String(clampInt(patch.bot_ads_interval_sec, 30, 86400, 900))]);
    }
    if (patch.bot_sticky_delay_ms !== undefined) {
      entries.push(['bot_sticky_delay_ms', String(clampInt(patch.bot_sticky_delay_ms, 500, 60000, 1500))]);
    }
    if (patch.bot_ads_lines !== undefined) {
      const lines = Array.isArray(patch.bot_ads_lines)
        ? patch.bot_ads_lines.join('\n')
        : String(patch.bot_ads_lines);
      entries.push(['bot_ads_lines', lines.slice(0, 8000)]);
    }
    if (patch.bot_follow_uids !== undefined) {
      const uids = Array.isArray(patch.bot_follow_uids)
        ? patch.bot_follow_uids.map((u) => String(u).trim()).filter(Boolean).join(',')
        : String(patch.bot_follow_uids)
            .split(/[,\n]/)
            .map((u) => u.trim())
            .filter(Boolean)
            .join(',');
      entries.push(['bot_follow_uids', uids.slice(0, 2000)]);
    }
    if (patch.bot_music !== undefined || patch.bot_music_json !== undefined) {
      const merged = sanitizeBotMusic(patch.bot_music !== undefined ? patch.bot_music : patch.bot_music_json);
      entries.push(['bot_music_json', JSON.stringify(merged)]);
    }
    if (patch.bot_profiles !== undefined || patch.bot_profiles_json !== undefined) {
      const merged = sanitizeBotProfiles(patch.bot_profiles !== undefined ? patch.bot_profiles : patch.bot_profiles_json);
      entries.push(['bot_profiles_json', JSON.stringify(merged)]);
    }
    if (patch.bot_disabled_cmds !== undefined || patch.bot_disabled_cmds_json !== undefined) {
      const clean = sanitizeDisabledCmds(patch.bot_disabled_cmds !== undefined ? patch.bot_disabled_cmds : patch.bot_disabled_cmds_json);
      entries.push(['bot_disabled_cmds_json', JSON.stringify(clean)]);
    }
    if (entries.length) {
      const stmt = db.prepare('INSERT INTO server_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const [k, v] of entries) stmt.run(k, v);
    }
    return getBotConfig();
  }

  // -------- Hot-path Read Caches (invalidated on every write) --------
  let _channelsById = null; // Map<id, channelObj>
  let _channelsByServer = null; // Map<serverId, channelObj[]>
  let _channelPermsByCh = null; // Map<chId, Array<{role_id, perm_key, mode}>>
  let _channelPermsIndex = null; // Map<chId, Map<permKey, Map<roleId, mode>>>
  const _userRolesCache = new Map(); // uid -> string[]
  const _userPowerCache = new Map(); // uid -> profileObj

  function invalidateChannelCache() {
    _channelsById = null;
    _channelsByServer = null;
  }

  function invalidateChannelPermsCache() {
    _channelPermsByCh = null;
    _channelPermsIndex = null;
    _channelsById = null;
    _channelsByServer = null;
  }

  function invalidateUserRolesCache(uid = null) {
    if (uid !== null && uid !== undefined && String(uid)) {
      const k = String(uid);
      _userRolesCache.delete(k);
      _userPowerCache.delete(k);
    } else {
      _userRolesCache.clear();
      _userPowerCache.clear();
    }
  }

  function ensureChannelPermsLoaded() {
    if (_channelPermsByCh && _channelPermsIndex) return;
    const byCh = new Map();
    const index = new Map();
    const rows = db.prepare(
      'SELECT channel_id, role_id, perm_key, mode FROM channel_permissions ORDER BY role_id ASC, perm_key ASC'
    ).all();
    for (const r of rows) {
      let arr = byCh.get(r.channel_id);
      if (!arr) { arr = []; byCh.set(r.channel_id, arr); }
      arr.push({ role_id: r.role_id, perm_key: r.perm_key, mode: r.mode });

      let permMap = index.get(r.channel_id);
      if (!permMap) { permMap = new Map(); index.set(r.channel_id, permMap); }
      let roleMap = permMap.get(r.perm_key);
      if (!roleMap) { roleMap = new Map(); permMap.set(r.perm_key, roleMap); }
      roleMap.set(r.role_id, r.mode);
    }
    _channelPermsByCh = byCh;
    _channelPermsIndex = index;
  }

  function ensureChannelsLoaded() {
    if (_channelsById && _channelsByServer) return;
    ensureChannelPermsLoaded();
    const widgetStates = getAllWidgetStates();
    const byId = new Map();
    const byServer = new Map();
    const rows = db.prepare('SELECT * FROM channels ORDER BY sort_order ASC, id ASC').all();
    for (const c of rows) {
      const sid = c.server_id || 'main';
      const obj = {
        id: c.id,
        server_id: sid,
        parent_id: c.parent_id,
        name: c.name,
        kind: c.kind,
        divider_style: c.divider_style,
        topic: c.topic,
        codec: c.codec,
        bitrate: c.bitrate,
        max_users: c.max_users,
        has_password: Boolean(c.password_hash),
        is_locked: Boolean(c.is_locked),
        is_default: Boolean(c.is_default),
        sort_order: c.sort_order,
        is_temp_generator: Boolean(c.is_temp_generator),
        temp_template: c.temp_template || "{user}'s Room",
        temp_max_users: Number(c.temp_max_users || 0),
        is_temp: Boolean(c.is_temp),
        temp_owner_uid: c.temp_owner_uid || '',
        banner_card: parseBannerCard(c.banner_card_json),
        slowmode_sec: clampInt(c.slowmode_sec, 0, 3600, 0),
        needed_join_power: clampInt(c.needed_join_power, 0, 100, 0),
        auto_expand: Boolean(c.auto_expand),
        auto_expand_min: clampInt(c.auto_expand_min, 1, 25, 1),
        auto_expand_template: String(c.auto_expand_template || ''),
        widget_state: widgetStates[c.id] || { polls: {}, signups: {} },
        permission_overrides: _channelPermsByCh.get(c.id) || [],
      };
      byId.set(c.id, obj);
      let list = byServer.get(sid);
      if (!list) { list = []; byServer.set(sid, list); }
      list.push(obj);
    }
    _channelsById = byId;
    _channelsByServer = byServer;
  }

  function getChannelById(chId) {
    if (!chId) return null;
    ensureChannelsLoaded();
    return _channelsById.get(String(chId)) || null;
  }

  function listChannelPermissions(channelId) {
    ensureChannelPermsLoaded();
    return (_channelPermsByCh.get(String(channelId)) || []).map((r) => ({ ...r }));
  }

  function setChannelPermissions(channelId, overrides) {
    const chId = String(channelId);
    const dedup = new Map();
    if (Array.isArray(overrides)) {
      for (const o of overrides) {
        if (!o) continue;
        const roleId = String(o.role_id || '').trim();
        const permKey = String(o.perm_key || '').trim();
        const mode = String(o.mode || '').trim();
        if (!roleId || !VALID_PERM_KEYS.has(permKey) || !VALID_PERM_MODES.has(mode)) continue;
        dedup.set(`${roleId}\0${permKey}`, { role_id: roleId, perm_key: permKey, mode });
      }
    }
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM channel_permissions WHERE channel_id = ?').run(chId);
      const ins = db.prepare(
        'INSERT INTO channel_permissions (channel_id, role_id, perm_key, mode) VALUES (?, ?, ?, ?)'
      );
      for (const item of dedup.values()) {
        ins.run(chId, item.role_id, item.perm_key, item.mode);
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    invalidateChannelPermsCache();
    return listChannelPermissions(chId);
  }

  function evaluateChannelPerm(uid, channelId, permKey) {
    if (!VALID_PERM_KEYS.has(permKey)) return 'inherit';
    const perms = getUserPowerProfile(uid);
    if (perms.owner) return 'allow';
    const roleIds = getUserRoles(uid);
    if (!roleIds.length) return 'inherit';
    ensureChannelPermsLoaded();
    const roleMap = _channelPermsIndex.get(String(channelId))?.get(String(permKey));
    if (!roleMap) return 'inherit';
    let hasAllow = false;
    for (const rid of roleIds) {
      const mode = roleMap.get(rid);
      if (mode === 'deny') return 'deny';
      if (mode === 'allow') hasAllow = true;
    }
    return hasAllow ? 'allow' : 'inherit';
  }

  function sanitizeRoleIconUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (UPLOAD_IMAGE_URL_RE.test(s)) return s;
    if (ROLE_ICON_PRESET_RE.test(s)) return s;
    return '';
  }

  function sanitizeServerScopedPerms(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const k of SERVER_ROLE_ALLOWED_PERMS) {
      if (raw[k] !== undefined) out[k] = Boolean(raw[k]);
    }
    return out;
  }

  function listRoles(serverId = null, opts = {}) {
    const includeHiddenGlobal = opts?.includeHiddenGlobal !== undefined
      ? Boolean(opts.includeHiddenGlobal)
      : (serverId == null);
    let rows;
    if (serverId != null && String(serverId) !== '') {
      const sid = String(serverId);
      if (includeHiddenGlobal) {
        rows = db.prepare(
          "SELECT * FROM roles WHERE scope = 'global' OR (scope = 'server' AND server_id = ?) ORDER BY sort_order ASC, id ASC"
        ).all(sid);
      } else {
        const hiddenPh = HIDDEN_GLOBAL_ROLE_IDS.map(() => '?').join(',');
        rows = db.prepare(
          `SELECT * FROM roles WHERE (scope = 'global' AND id NOT IN (${hiddenPh})) OR (scope = 'server' AND server_id = ?) ORDER BY sort_order ASC, id ASC`
        ).all(...HIDDEN_GLOBAL_ROLE_IDS, sid);
      }
    } else if (includeHiddenGlobal) {
      rows = db.prepare('SELECT * FROM roles ORDER BY sort_order ASC, id ASC').all();
    } else {
      const hiddenPh = HIDDEN_GLOBAL_ROLE_IDS.map(() => '?').join(',');
      rows = db.prepare(
        `SELECT * FROM roles WHERE NOT (scope = 'global' AND id IN (${hiddenPh})) ORDER BY sort_order ASC, id ASC`
      ).all(...HIDDEN_GLOBAL_ROLE_IDS);
    }
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      icon_key: r.icon_key,
      icon_url: r.icon_url || '',
      scope: r.scope || (GLOBAL_ROLE_SET.has(r.id) ? 'global' : 'server'),
      server_id: r.server_id ?? (GLOBAL_ROLE_SET.has(r.id) ? '' : 'main'),
      color: r.color,
      permissions: r.category === 'power' ? parseJson(r.permissions_json, {}) : {},
      sort_order: r.sort_order,
    }));
  }

  // ---------- Global & Server Permission Helpers ----------
  function isGlobalOwner(uid) {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return false;
    if (ownerEnv && cleanUid === ownerEnv) return true;
    return Boolean(db.prepare("SELECT 1 FROM user_roles WHERE uid = ? AND role_id = 'global_owner'").get(cleanUid));
  }

  function isGlobalAdmin(uid) {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return false;
    if (isGlobalOwner(cleanUid)) return true;
    return Boolean(db.prepare("SELECT 1 FROM user_roles WHERE uid = ? AND role_id = 'global_admin'").get(cleanUid));
  }

  function isServerOwner(uid, serverId = 'main') {
    const cleanUid = String(uid || '').trim();
    const sid = String(serverId || 'main').trim() || 'main';
    if (!cleanUid) return false;
    const srv = db.prepare('SELECT owner_uid FROM servers WHERE id = ?').get(sid);
    if (srv && srv.owner_uid && srv.owner_uid === cleanUid) return true;
    const ownerRoleId = sid === 'main' ? '72' : `${sid}_owner`;
    return Boolean(db.prepare('SELECT 1 FROM user_roles WHERE uid = ? AND role_id = ?').get(cleanUid, ownerRoleId));
  }

  function getServerPermissions(uid, serverId = 'main') {
    const cleanUid = String(uid || '').trim();
    const sid = String(serverId || 'main').trim() || 'main';
    const gOwner = isGlobalOwner(cleanUid);
    const gAdmin = gOwner || isGlobalAdmin(cleanUid);
    const sOwner = isServerOwner(cleanUid, sid);

    if (gOwner) {
      return {
        isGlobalOwner: true,
        isGlobalAdmin: true,
        isServerOwner: sOwner,
        canManageServer: true,
        perms: { ...GLOBAL_OWNER_PERMS },
      };
    }
    if (gAdmin) {
      return {
        isGlobalOwner: false,
        isGlobalAdmin: true,
        isServerOwner: sOwner,
        canManageServer: true,
        perms: { ...GLOBAL_ADMIN_PERMS },
      };
    }

    const perms = {};
    for (const k of SERVER_ROLE_ALLOWED_PERMS) perms[k] = false;

    if (sOwner) {
      for (const k of SERVER_ROLE_ALLOWED_PERMS) perms[k] = true;
    } else if (cleanUid) {
      const rows = db.prepare(`
        SELECT r.permissions_json
        FROM user_roles ur
        JOIN roles r ON r.id = ur.role_id
        WHERE ur.uid = ? AND r.scope = 'server' AND r.server_id = ? AND r.category = 'power'
      `).all(cleanUid, sid);
      for (const row of rows) {
        const p = parseJson(row.permissions_json, {});
        for (const k of SERVER_ROLE_ALLOWED_PERMS) {
          if (p[k]) perms[k] = true;
        }
        // Map legacy main-server flags onto SERVER_ROLE_ALLOWED_PERMS so existing staff keep working
        if (p.manageChannels) perms.manage_channels = true;
        if (p.manageRoles) perms.manage_roles = true;
        if (p.manageInvites) perms.manage_invites = true;
        if (p.manageServer || p.admin) {
          perms.manage_server_overview = true;
          perms.manage_reports = true;
          perms.manage_emojis = true;
          perms.manage_bots = true;
        }
        if (p.kick || p.kickBan) perms.kick_members = true;
        if (p.serverMute || p.serverDeafen) perms.mute_members = true;
        if (p.timeout) perms.timeout_members = true;
        if (p.manageBans || p.kickBan) perms.ban_members = true;
        if (p.move || p.moveUsers) perms.move_members = true;
        if (p.pinMessages) perms.pin_messages = true;
        if (p.purgeChat) perms.delete_messages = true;
        if (p.prioritySpeaker) perms.priority_speaker = true;
        if (p.joinLocked || p.bypassChannelCap) perms.join_locked = true;
      }
    }

    const canManageServer = sOwner
      || perms.manage_server_overview
      || perms.manage_channels
      || perms.manage_roles
      || perms.manage_invites
      || perms.manage_reports
      || perms.manage_emojis
      || perms.manage_bots;

    return {
      isGlobalOwner: false,
      isGlobalAdmin: false,
      isServerOwner: sOwner,
      canManageServer,
      perms,
    };
  }

  function hasServerPerm(uid, serverId, permKey) {
    const info = getServerPermissions(uid, serverId);
    if (info.isGlobalOwner || info.isGlobalAdmin) return true;
    if (info.isServerOwner && SERVER_ROLE_ALLOWED_PERMS_SET.has(permKey)) return true;
    return Boolean(info.perms?.[permKey]);
  }

  // ---------- Multi-Server CRUD, Membership & Bans ----------
  function formatServerRow(row) {
    if (!row) return null;
    const member_count = db.prepare('SELECT COUNT(*) AS c FROM server_members WHERE server_id = ?').get(row.id)?.c || 0;
    const channel_count = db.prepare('SELECT COUNT(*) AS c FROM channels WHERE server_id = ?').get(row.id)?.c || 0;
    const upload_bytes = getServerUploadUsageBytes(row.id);
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      icon_url: row.icon_url || '',
      description: row.description || '',
      owner_uid: row.owner_uid || '',
      visibility: row.visibility === 'public' ? 'public' : 'private',
      is_default: Boolean(row.is_default),
      welcome_message: row.welcome_message || '',
      community_rules: row.community_rules || '',
      auto_afk_mins: Number(row.auto_afk_mins || 0),
      auto_afk_channel_id: row.auto_afk_channel_id || '',
      max_upload_mb: Number(row.max_upload_mb || 50),
      bot_access_enabled: Boolean(row.bot_access_enabled),
      name_style: String(row.name_style || ''),
      created_at: row.created_at,
      member_count,
      channel_count,
      upload_bytes,
    };
  }

  function getServerUploadUsageBytes(serverId = 'main') {
    const row = db.prepare(
      'SELECT COALESCE(SUM(size_bytes), 0) AS total FROM uploads_meta WHERE server_id = ?'
    ).get(String(serverId || 'main'));
    return Number(row?.total || 0);
  }

  function listServers() {
    return db.prepare('SELECT * FROM servers ORDER BY is_default DESC, created_at ASC').all().map(formatServerRow);
  }

  function getServer(serverId) {
    const sid = String(serverId || '').trim();
    if (!sid) return null;
    const row = db.prepare('SELECT * FROM servers WHERE id = ?').get(sid);
    return formatServerRow(row);
  }

  function isServerMember(serverId, uid) {
    const sid = String(serverId || '').trim();
    const cleanUid = String(uid || '').trim();
    if (!sid || !cleanUid) return false;
    if (sid === 'main') return true;
    return Boolean(db.prepare('SELECT 1 FROM server_members WHERE server_id = ? AND uid = ?').get(sid, cleanUid));
  }

  function listUserServers(uid) {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return [];
    const rows = db.prepare(`
      SELECT s.*
      FROM servers s
      LEFT JOIN server_members sm ON sm.server_id = s.id AND sm.uid = ?
      WHERE s.id = 'main' OR sm.uid IS NOT NULL
      ORDER BY s.is_default DESC, s.created_at ASC
    `).all(cleanUid);
    return rows.map((r) => ({ ...formatServerRow(r), is_member: true }));
  }

  function listPublicServers(uid) {
    const cleanUid = String(uid || '').trim();
    const admin = cleanUid ? isGlobalAdmin(cleanUid) : false;
    const rows = admin
      ? db.prepare('SELECT * FROM servers ORDER BY is_default DESC, created_at ASC').all()
      : db.prepare("SELECT * FROM servers WHERE visibility = 'public' ORDER BY is_default DESC, created_at ASC").all();
    return rows.map((r) => ({
      ...formatServerRow(r),
      is_member: cleanUid ? isServerMember(r.id, cleanUid) : false,
    }));
  }

  function slugifyServerName(raw) {
    const s = String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return s || 'server';
  }

  function createServer({
    name,
    slug = '',
    visibility = 'private',
    owner_uid = '',
    description = '',
    max_upload_mb = 50,
    bot_access_enabled = 0,
    icon_url = '',
  } = {}) {
    const cleanName = String(name || '').trim().slice(0, 48);
    if (cleanName.length < 2) return { ok: false, error: 'Server name must be 2–48 characters.' };
    const id = 'srv_' + crypto.randomBytes(4).toString('hex');
    const baseSlug = slugifyServerName(slug || cleanName);
    let finalSlug = baseSlug;
    let suffix = 1;
    while (db.prepare('SELECT 1 FROM servers WHERE slug = ? COLLATE NOCASE').get(finalSlug)) {
      suffix += 1;
      finalSlug = `${baseSlug.slice(0, 34)}-${suffix}`;
    }
    const vis = visibility === 'public' ? 'public' : 'private';
    const maxUploadMb = clampInt(max_upload_mb, 5, 2048, 50);
    const botAccess = bot_access_enabled ? 1 : 0;
    const cleanIcon = sanitizeRoleIconUrl(icon_url);
    const cleanDesc = String(description || '').trim().slice(0, 400);
    const cleanOwnerUid = String(owner_uid || '').trim();
    const ownerExists = cleanOwnerUid && Boolean(db.prepare('SELECT 1 FROM users WHERE uid = ?').get(cleanOwnerUid));
    const finalOwnerUid = ownerExists ? cleanOwnerUid : '';
    const now = Date.now();

    const welcomeId = `${id}_welcome`;
    const generalId = `${id}_general`;
    const loungeId = `${id}_lounge`;
    const afkId = `${id}_afk`;

    const ownerRoleId = `${id}_owner`;
    const adminRoleId = `${id}_admin`;
    const memberRoleId = `${id}_member`;

    const allServerPerms = Object.fromEntries(SERVER_ROLE_ALLOWED_PERMS.map((k) => [k, true]));
    const adminServerPerms = {
      manage_channels: true,
      manage_roles: true,
      manage_invites: true,
      manage_reports: true,
      manage_emojis: true,
      kick_members: true,
      mute_members: true,
      timeout_members: true,
      ban_members: true,
      move_members: true,
      pin_messages: true,
      delete_messages: true,
      priority_speaker: true,
      join_locked: true,
    };

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO servers (
          id, name, slug, icon_url, description, owner_uid, visibility, is_default,
          welcome_message, community_rules, auto_afk_mins, auto_afk_channel_id,
          max_upload_mb, bot_access_enabled, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, '', '', 0, ?, ?, ?, ?)
      `).run(id, cleanName, finalSlug, cleanIcon, cleanDesc, finalOwnerUid, vis, afkId, maxUploadMb, botAccess, now);

      const insCh = db.prepare(`
        INSERT INTO channels (
          id, parent_id, name, kind, divider_style, topic, codec, bitrate, max_users,
          password_hash, is_locked, is_default, sort_order, is_temp_generator, temp_template,
          temp_max_users, is_temp, temp_owner_uid, banner_card_json, slowmode_sec, needed_join_power, server_id
        ) VALUES (?, NULL, ?, ?, '', ?, 'opus', ?, 0, NULL, 0, ?, ?, 0, '{user}''s Room', 0, 0, '', '', 0, 0, ?)
      `);
      insCh.run(welcomeId, 'Welcome', 'info', `Welcome to ${cleanName}`, 0, 0, 10, id);
      insCh.run(generalId, 'General', 'voice', 'Main voice lobby', 64000, 1, 20, id);
      insCh.run(loungeId, 'Lounge', 'voice', 'Casual voice chat', 64000, 0, 30, id);
      insCh.run(afkId, 'AFK', 'voice', 'Away from keyboard', 48000, 0, 40, id);

      const insRole = db.prepare(`
        INSERT INTO roles (id, name, category, icon_key, color, permissions_json, sort_order, scope, server_id, icon_url)
        VALUES (?, ?, 'power', ?, ?, ?, ?, 'server', ?, '')
      `);
      insRole.run(ownerRoleId, 'Server Owner', '72', '#eab308', JSON.stringify(allServerPerms), 10, id);
      insRole.run(adminRoleId, 'Server Admin', '15', '#6b93c8', JSON.stringify(adminServerPerms), 20, id);
      insRole.run(memberRoleId, 'Member', '16', '#8b94a3', '{}', 90, id);

      if (finalOwnerUid) {
        db.prepare('INSERT OR IGNORE INTO server_members (server_id, uid, joined_at) VALUES (?, ?, ?)').run(id, finalOwnerUid, now);
        db.prepare('INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, ?)').run(finalOwnerUid, ownerRoleId);
      }
      db.exec('COMMIT');
      invalidateChannelCache();
      invalidateUserRolesCache();
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }

    return getServer(id);
  }

  function updateServerGlobal(serverId, patch = {}) {
    const sid = String(serverId || '').trim();
    const cur = db.prepare('SELECT * FROM servers WHERE id = ?').get(sid);
    if (!cur) return null;
    const nextName = patch.name !== undefined ? (String(patch.name).trim().slice(0, 48) || cur.name) : cur.name;
    const nextDesc = patch.description !== undefined ? String(patch.description).trim().slice(0, 400) : cur.description;
    const nextVis = patch.visibility !== undefined ? (patch.visibility === 'public' ? 'public' : 'private') : cur.visibility;
    const nextMaxMb = patch.max_upload_mb !== undefined ? clampInt(patch.max_upload_mb, 5, 2048, cur.max_upload_mb) : cur.max_upload_mb;
    const nextBot = patch.bot_access_enabled !== undefined ? (patch.bot_access_enabled ? 1 : 0) : cur.bot_access_enabled;
    const nextIcon = patch.icon_url !== undefined ? sanitizeRoleIconUrl(patch.icon_url) : cur.icon_url;
    let nextOwner = cur.owner_uid;
    if (patch.owner_uid !== undefined) {
      const candidate = String(patch.owner_uid || '').trim();
      if (!candidate) {
        nextOwner = '';
      } else if (db.prepare('SELECT 1 FROM users WHERE uid = ?').get(candidate)) {
        nextOwner = candidate;
      }
    }

    db.exec('BEGIN');
    try {
      db.prepare(`
        UPDATE servers
        SET name = ?, description = ?, visibility = ?, owner_uid = ?, max_upload_mb = ?, bot_access_enabled = ?, icon_url = ?
        WHERE id = ?
      `).run(nextName, nextDesc, nextVis, nextOwner, nextMaxMb, nextBot, nextIcon, sid);

      if (nextOwner && nextOwner !== cur.owner_uid) {
        db.prepare('INSERT OR IGNORE INTO server_members (server_id, uid, joined_at) VALUES (?, ?, ?)').run(sid, nextOwner, Date.now());
        if (sid !== 'main') {
          db.prepare('INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, ?)').run(nextOwner, `${sid}_owner`);
          invalidateUserRolesCache(nextOwner);
        }
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    return getServer(sid);
  }

  function updateServerOwnerConfig(serverId, patch = {}) {
    const sid = String(serverId || 'main').trim() || 'main';
    const cur = db.prepare('SELECT * FROM servers WHERE id = ?').get(sid);
    if (!cur) return null;
    // Strictly allowlist only owner-editable overview fields
    const nextName = patch.name !== undefined ? (String(patch.name).trim().slice(0, 48) || cur.name) : cur.name;
    const nextWelcome = patch.welcome_message !== undefined ? String(patch.welcome_message).slice(0, 500) : cur.welcome_message;
    const nextRules = patch.community_rules !== undefined ? String(patch.community_rules).slice(0, 4000) : cur.community_rules;
    const nextAfkMins = patch.auto_afk_mins !== undefined ? clampInt(patch.auto_afk_mins, 0, 240, 0) : cur.auto_afk_mins;
    const nextAfkCh = patch.auto_afk_channel_id !== undefined ? String(patch.auto_afk_channel_id || '').trim().slice(0, 64) : cur.auto_afk_channel_id;
    const nextIcon = patch.icon_url !== undefined ? sanitizeRoleIconUrl(patch.icon_url) : cur.icon_url;
    const nextNameStyle = patch.name_style !== undefined ? String(patch.name_style || '').trim().slice(0, 32) : String(cur.name_style || '');

    db.prepare(`
      UPDATE servers
      SET name = ?, welcome_message = ?, community_rules = ?, auto_afk_mins = ?, auto_afk_channel_id = ?, icon_url = ?, name_style = ?
      WHERE id = ?
    `).run(nextName, nextWelcome, nextRules, nextAfkMins, nextAfkCh, nextIcon, nextNameStyle, sid);

    if (sid === 'main') {
      const mirror = db.prepare('INSERT INTO server_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      mirror.run('server_name', nextName);
      mirror.run('welcome_message', nextWelcome);
      mirror.run('community_rules', nextRules);
      mirror.run('auto_afk_mins', String(nextAfkMins));
      mirror.run('auto_afk_channel_id', nextAfkCh);
    }
    return getServer(sid);
  }

  function deleteServer(serverId) {
    const sid = String(serverId || '').trim();
    if (!sid) return { ok: false, error: 'Missing server ID.' };
    const row = db.prepare('SELECT id, is_default FROM servers WHERE id = ?').get(sid);
    if (!row) return { ok: false, error: 'Server not found.' };
    if (sid === 'main' || row.is_default) {
      return { ok: false, error: 'Cannot delete the default main server.' };
    }
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM channel_permissions WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?)').run(sid);
      db.prepare('DELETE FROM channels WHERE server_id = ?').run(sid);
      db.prepare("DELETE FROM user_roles WHERE role_id IN (SELECT id FROM roles WHERE scope = 'server' AND server_id = ?)").run(sid);
      db.prepare("DELETE FROM channel_permissions WHERE role_id IN (SELECT id FROM roles WHERE scope = 'server' AND server_id = ?)").run(sid);
      db.prepare("DELETE FROM roles WHERE scope = 'server' AND server_id = ?").run(sid);
      db.prepare('DELETE FROM server_invites WHERE server_id = ?').run(sid);
      db.prepare('DELETE FROM user_reports WHERE server_id = ?').run(sid);
      db.prepare('DELETE FROM moderation_cases WHERE server_id = ?').run(sid);
      db.prepare('DELETE FROM custom_emojis WHERE server_id = ?').run(sid);
      db.prepare('DELETE FROM server_bans WHERE server_id = ?').run(sid);
      db.prepare('DELETE FROM server_members WHERE server_id = ?').run(sid);
      db.prepare('DELETE FROM servers WHERE id = ?').run(sid);
      db.exec('COMMIT');
      invalidateChannelPermsCache();
      invalidateUserRolesCache();
      return { ok: true };
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  function joinServer(serverId, uid) {
    const sid = String(serverId || '').trim();
    const cleanUid = String(uid || '').trim();
    if (!sid || !cleanUid) return { ok: false, error: 'Invalid server or user.' };
    const srv = db.prepare('SELECT id FROM servers WHERE id = ?').get(sid);
    if (!srv) return { ok: false, error: 'Server not found.' };
    if (isServerBanned(sid, cleanUid)) return { ok: false, error: 'You are banned from this server.' };
    db.prepare('INSERT OR IGNORE INTO server_members (server_id, uid, joined_at) VALUES (?, ?, ?)').run(sid, cleanUid, Date.now());
    return { ok: true, server: getServer(sid) };
  }

  function leaveServer(serverId, uid) {
    const sid = String(serverId || '').trim();
    const cleanUid = String(uid || '').trim();
    if (!sid || !cleanUid) return { ok: false, error: 'Invalid server or user.' };
    if (sid === 'main') return { ok: false, error: 'Cannot leave the main server.' };
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM server_members WHERE server_id = ? AND uid = ?').run(sid, cleanUid);
      db.prepare("DELETE FROM user_roles WHERE uid = ? AND role_id IN (SELECT id FROM roles WHERE scope = 'server' AND server_id = ?)").run(cleanUid, sid);
      db.exec('COMMIT');
      invalidateUserRolesCache(cleanUid);
      return { ok: true };
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  function listServerMembers(serverId = 'main') {
    const sid = String(serverId || 'main').trim() || 'main';
    const rows = db.prepare(`
      SELECT u.*, sm.joined_at AS srv_joined_at,
             sm.server_muted AS srv_muted, sm.server_deafened AS srv_deafened, sm.timeout_until AS srv_timeout_until
      FROM server_members sm
      JOIN users u ON u.uid = sm.uid
      WHERE sm.server_id = ?
      ORDER BY u.last_seen DESC
    `).all(sid);
    return rows.map((r) => ({
      ...formatUser(r),
      joined_at: r.srv_joined_at,
      server_muted: Boolean(r.srv_muted),
      server_deafened: Boolean(r.srv_deafened),
      timeout_until: Number(r.srv_timeout_until || 0),
    }));
  }

  function createServerBan({ server_id, target_uid, target_name = '', reason = '', banned_by, duration_mins = 0 } = {}) {
    const sid = String(server_id || '').trim();
    const tUid = String(target_uid || '').trim();
    if (!sid || !tUid) return null;
    const id = 'sban-' + crypto.randomUUID().slice(0, 10);
    const now = Date.now();
    const rawMins = Number(duration_mins);
    const expires_at = duration_mins && Number.isFinite(rawMins) && rawMins > 0
      ? now + Math.min(rawMins, 5256000) * 60_000
      : null;
    const user = db.prepare('SELECT nickname FROM users WHERE uid = ?').get(tUid);
    const resolvedName = String(target_name || user?.nickname || tUid).slice(0, 64);
    db.prepare(`
      INSERT INTO server_bans (id, server_id, target_uid, target_name, reason, banned_by, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, sid, tUid, resolvedName, String(reason || 'Banned from server').slice(0, 200), String(banned_by || ''), expires_at, now);
    return db.prepare('SELECT * FROM server_bans WHERE id = ?').get(id);
  }

  function listServerBans(serverId) {
    const sid = String(serverId || 'main').trim() || 'main';
    const now = Date.now();
    db.prepare('DELETE FROM server_bans WHERE server_id = ? AND expires_at IS NOT NULL AND expires_at < ?').run(sid, now);
    return db.prepare('SELECT * FROM server_bans WHERE server_id = ? ORDER BY created_at DESC').all(sid);
  }

  function unbanServerBan(serverId, banId) {
    const sid = String(serverId || '').trim();
    const res = db.prepare('DELETE FROM server_bans WHERE server_id = ? AND id = ?').run(sid, String(banId || ''));
    return res.changes > 0;
  }

  function isServerBanned(serverId, uid) {
    const sid = String(serverId || '').trim();
    const cleanUid = String(uid || '').trim();
    if (!sid || !cleanUid) return false;
    const now = Date.now();
    db.prepare('DELETE FROM server_bans WHERE server_id = ? AND expires_at IS NOT NULL AND expires_at < ?').run(sid, now);
    return Boolean(
      db.prepare('SELECT 1 FROM server_bans WHERE server_id = ? AND target_uid = ? LIMIT 1').get(sid, cleanUid)
    );
  }

  function getServerMember(serverId, uid) {
    const sid = String(serverId || 'main').trim() || 'main';
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return null;
    const row = db.prepare(
      'SELECT server_id, uid, joined_at, server_muted, server_deafened, timeout_until FROM server_members WHERE server_id = ? AND uid = ?'
    ).get(sid, cleanUid);
    if (!row) return null;
    return {
      server_id: row.server_id,
      uid: row.uid,
      joined_at: Number(row.joined_at || 0),
      server_muted: Boolean(row.server_muted),
      server_deafened: Boolean(row.server_deafened),
      timeout_until: Number(row.timeout_until || 0),
    };
  }

  function setServerMemberVoiceMod(serverId, uid, { server_muted, server_deafened, timeout_until } = {}) {
    const sid = String(serverId || 'main').trim() || 'main';
    const cleanUid = String(uid || '').trim();
    const cur = db.prepare('SELECT * FROM server_members WHERE server_id = ? AND uid = ?').get(sid, cleanUid);
    if (!cur) return null;
    const nextMuted = server_muted !== undefined ? (server_muted ? 1 : 0) : cur.server_muted;
    const nextDeaf = server_deafened !== undefined ? (server_deafened ? 1 : 0) : cur.server_deafened;
    const nextTimeout = timeout_until !== undefined ? Math.max(0, Number(timeout_until) || 0) : Number(cur.timeout_until || 0);
    db.prepare(
      'UPDATE server_members SET server_muted = ?, server_deafened = ?, timeout_until = ? WHERE server_id = ? AND uid = ?'
    ).run(nextMuted, nextDeaf, nextTimeout, sid, cleanUid);
    return {
      server_id: sid,
      uid: cleanUid,
      server_muted: Boolean(nextMuted),
      server_deafened: Boolean(nextDeaf),
      timeout_until: nextTimeout,
    };
  }

  function setGlobalRole(uid, roleId, assign = true, durationDays = 0) {
    const cleanUid = String(uid || '').trim();
    const cleanRoleId = String(roleId || '').trim();
    if (!cleanUid || !cleanRoleId) return { ok: false, error: 'Invalid user or role.' };
    const role = db.prepare('SELECT id, scope FROM roles WHERE id = ?').get(cleanRoleId);
    if (!role || role.scope !== 'global') return { ok: false, error: 'Role is not a global role.' };
    const userRow = db.prepare('SELECT uid, is_vip, vip_until, vip_plus_until FROM users WHERE uid = ?').get(cleanUid);
    if (!userRow) return { ok: false, error: 'User not found.' };
    const now = Date.now();
    const rawDays = Number(durationDays);
    const addMs = Number.isFinite(rawDays) && rawDays > 0 ? Math.round(Math.min(rawDays, 3650) * 86_400_000) : 0;
    if (assign) {
      db.prepare('INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, ?)').run(cleanUid, cleanRoleId);
      if (cleanRoleId === '320') {
        const base = Number(userRow.vip_until || 0) > now ? Number(userRow.vip_until) : now;
        const nextUntil = addMs > 0 ? base + addMs : 0;
        db.prepare('UPDATE users SET is_vip = 1, vip_until = ? WHERE uid = ?').run(nextUntil, cleanUid);
      } else if (cleanRoleId === '324') {
        const base = Number(userRow.vip_plus_until || 0) > now ? Number(userRow.vip_plus_until) : now;
        const nextUntil = addMs > 0 ? base + addMs : 0;
        db.prepare('UPDATE users SET is_vip = 1, vip_plus_until = ? WHERE uid = ?').run(nextUntil, cleanUid);
      }
    } else {
      db.prepare('DELETE FROM user_roles WHERE uid = ? AND role_id = ?').run(cleanUid, cleanRoleId);
      if (cleanRoleId === '320') {
        const hasPlus = Boolean(db.prepare("SELECT 1 FROM user_roles WHERE uid = ? AND role_id = '324'").get(cleanUid));
        const plusActive = hasPlus && (Number(userRow.vip_plus_until || 0) === 0 || Number(userRow.vip_plus_until) > now);
        db.prepare('UPDATE users SET is_vip = ?, vip_until = 0 WHERE uid = ?').run(plusActive ? 1 : 0, cleanUid);
      } else if (cleanRoleId === '324') {
        const hasVip = Boolean(db.prepare("SELECT 1 FROM user_roles WHERE uid = ? AND role_id = '320'").get(cleanUid));
        const vipActive = hasVip && (Number(userRow.vip_until || 0) === 0 || Number(userRow.vip_until) > now);
        db.prepare('UPDATE users SET is_vip = ?, vip_plus_until = 0 WHERE uid = ?').run(vipActive ? 1 : 0, cleanUid);
      }
    }
    invalidateUserRolesCache(cleanUid);
    return { ok: true, user: getUser(cleanUid) };
  }

  function getChannelWidgetState(channelId) {
    const chId = String(channelId || '');
    const polls = {};
    for (const r of db.prepare(
      'SELECT poll_id, uid, option_idx FROM channel_poll_votes WHERE channel_id = ?'
    ).all(chId)) {
      if (!polls[r.poll_id]) polls[r.poll_id] = { counts: {}, voters: {} };
      const optKey = String(r.option_idx);
      polls[r.poll_id].counts[optKey] = (polls[r.poll_id].counts[optKey] || 0) + 1;
      polls[r.poll_id].voters[r.uid] = r.option_idx;
    }
    const signups = {};
    for (const r of db.prepare(
      'SELECT widget_id, uid, role_tag, joined_at FROM channel_banner_signups WHERE channel_id = ? ORDER BY joined_at ASC'
    ).all(chId)) {
      if (!signups[r.widget_id]) signups[r.widget_id] = [];
      signups[r.widget_id].push({ uid: r.uid, role_tag: r.role_tag || '', joined_at: r.joined_at });
    }
    return { polls, signups };
  }

  function getAllWidgetStates() {
    const out = {};
    const chIds = new Set();
    for (const r of db.prepare('SELECT DISTINCT channel_id FROM channel_poll_votes').all()) chIds.add(r.channel_id);
    for (const r of db.prepare('SELECT DISTINCT channel_id FROM channel_banner_signups').all()) chIds.add(r.channel_id);
    for (const cid of chIds) out[cid] = getChannelWidgetState(cid);
    return out;
  }

  function parseBannerCard(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function sanitizeBannerCard(card) {
    if (card === null || card === '') return '';
    if (typeof card === 'string') {
      const parsed = parseBannerCard(card);
      if (!parsed) return '';
      card = parsed;
    }
    if (!card || typeof card !== 'object') return '';
    const widgets = Array.isArray(card.widgets)
      ? card.widgets.slice(0, 6).map((w) => {
          if (!w || typeof w !== 'object') return null;
          const type = ['rules', 'poll', 'lfg_signup', 'stats', 'links'].includes(w.type) ? w.type : 'rules';
          const out = {
            id: String(w.id || ('w-' + crypto.randomUUID().slice(0, 8))).slice(0, 48),
            type,
          };
          if (w.title !== undefined) out.title = String(w.title).slice(0, 120);
          if (w.question !== undefined) out.question = String(w.question).slice(0, 240);
          if (Array.isArray(w.options)) out.options = w.options.slice(0, 8).map((o) => String(o).slice(0, 80));
          if (Array.isArray(w.items)) out.items = w.items.slice(0, 16).map((it) => String(it).slice(0, 240));
          if (Array.isArray(w.links)) out.links = w.links.slice(0, 8).map((l) => {
            const rawUrl = String(l?.url || '').trim().slice(0, 250);
            const safeUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
            return { label: String(l?.label || '').slice(0, 48), url: safeUrl };
          });
          if (w.max_slots !== undefined) out.max_slots = clampInt(w.max_slots, 0, 100, 6);
          return out;
        }).filter(Boolean)
      : [];
    const safe = {
      title: String(card.title || '').slice(0, 120),
      subtitle: String(card.subtitle || '').slice(0, 180),
      ascii: '',
      markdown: String(card.markdown || '').slice(0, 4000),
      theme: String(card.theme || 'amber').slice(0, 32),
      image_url: UPLOAD_IMAGE_URL_RE.test(String(card.image_url || '').trim())
        ? String(card.image_url).trim().slice(0, 300)
        : '',
      widgets,
    };
    return JSON.stringify(safe);
  }

  function getChannelBannerCard(channelId) {
    const chId = String(channelId || '');
    const row = db.prepare('SELECT banner_card_json FROM channels WHERE id = ?').get(chId);
    if (row) return parseBannerCard(row.banner_card_json) || null;
    const cfgRow = db.prepare('SELECT value FROM server_config WHERE key = ?').get(`banner_card:${chId}`);
    if (cfgRow) return parseBannerCard(cfgRow.value);
    return null;
  }

  function setChannelBannerCard(channelId, bannerCard) {
    const chId = String(channelId || '');
    const json = sanitizeBannerCard(bannerCard);
    const exists = db.prepare('SELECT id FROM channels WHERE id = ?').get(chId);
    if (exists) {
      db.prepare('UPDATE channels SET banner_card_json = ? WHERE id = ?').run(json, chId);
      invalidateChannelCache();
    } else {
      db.prepare('INSERT INTO server_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
        `banner_card:${chId}`,
        json
      );
    }
    return parseBannerCard(json);
  }

  function voteChannelPoll(channelId, pollId, uid, optionIdx) {
    const chId = String(channelId || '');
    const pId = String(pollId || '').slice(0, 64);
    const uId = String(uid || '');
    const idx = clampInt(optionIdx, 0, 15, 0);
    if (!chId || !pId || !uId) return null;
    const existing = db.prepare(
      'SELECT option_idx FROM channel_poll_votes WHERE channel_id = ? AND poll_id = ? AND uid = ?'
    ).get(chId, pId, uId);
    if (existing && Number(existing.option_idx) === idx) {
      db.prepare('DELETE FROM channel_poll_votes WHERE channel_id = ? AND poll_id = ? AND uid = ?').run(chId, pId, uId);
    } else {
      db.prepare(`
        INSERT INTO channel_poll_votes (channel_id, poll_id, uid, option_idx, voted_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(channel_id, poll_id, uid) DO UPDATE SET option_idx = excluded.option_idx, voted_at = excluded.voted_at
      `).run(chId, pId, uId, idx, Date.now());
    }
    invalidateChannelCache();
    return getChannelWidgetState(chId);
  }

  function toggleBannerSignup(channelId, widgetId, uid, roleTag = '') {
    const chId = String(channelId || '');
    const wId = String(widgetId || '').slice(0, 64);
    const uId = String(uid || '');
    if (!chId || !wId || !uId) return null;
    const existing = db.prepare(
      'SELECT 1 FROM channel_banner_signups WHERE channel_id = ? AND widget_id = ? AND uid = ?'
    ).get(chId, wId, uId);
    if (existing) {
      db.prepare('DELETE FROM channel_banner_signups WHERE channel_id = ? AND widget_id = ? AND uid = ?').run(chId, wId, uId);
    } else {
      db.prepare(
        'INSERT INTO channel_banner_signups (channel_id, widget_id, uid, role_tag, joined_at) VALUES (?, ?, ?, ?, ?)'
      ).run(chId, wId, uId, String(roleTag || '').trim().slice(0, 32), Date.now());
    }
    invalidateChannelCache();
    return getChannelWidgetState(chId);
  }

  function listChannels(serverId = 'main') {
    const sid = String(serverId || 'main').trim() || 'main';
    ensureChannelsLoaded();
    return (_channelsByServer.get(sid) || []).slice();
  }

  function getChannelPasswordHash(id) {
    const r = db.prepare('SELECT password_hash FROM channels WHERE id = ?').get(id);
    return r ? r.password_hash : null;
  }

  function getUserRoles(uid) {
    const k = String(uid || '');
    if (!k) return [];
    let cached = _userRolesCache.get(k);
    if (cached) return cached;
    cached = db.prepare('SELECT role_id FROM user_roles WHERE uid = ?').all(k).map((r) => r.role_id);
    _userRolesCache.set(k, cached);
    return cached;
  }

  function getUserPowerProfile(uid) {
    const k = String(uid || '');
    if (k && _userPowerCache.has(k)) return _userPowerCache.get(k);
    const rows = db.prepare(`
      SELECT r.id, r.category, r.permissions_json
      FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.uid = ? AND r.category = 'power'
    `).all(k);
    const merged = {};
    for (const k of ROLE_BOOL_PERM_KEYS) merged[k] = false;
    for (const k of LEGACY_BOOL_PERM_KEYS) merged[k] = false;
    for (const k of ROLE_POWER_KEYS) merged[k] = 0;

    let isOwner = Boolean(ownerEnv && uid === ownerEnv);
    for (const row of rows) {
      if (row.id === '72') isOwner = true;
      const p = parseJson(row.permissions_json, {});
      for (const k of ROLE_BOOL_PERM_KEYS) {
        if (p[k]) merged[k] = true;
      }
      for (const k of LEGACY_BOOL_PERM_KEYS) {
        if (p[k]) merged[k] = true;
      }
      for (const k of ROLE_POWER_KEYS) {
        const val = clampInt(p[k], 0, 100, 0);
        if (val > merged[k]) merged[k] = val;
      }
    }

    // Legacy <-> granular flag harmonization
    if (merged.owner) isOwner = true;
    if (merged.admin) {
      merged.manageServer = true;
      merged.manageChannels = true;
      merged.manageRoles = true;
      merged.manageBans = true;
    }
    if (merged.kickBan) {
      merged.kick = true;
      merged.manageBans = true;
      merged.serverMute = true;
      merged.serverDeafen = true;
      merged.timeout = true;
      merged.warn = true;
      merged.purgeChat = true;
    }
    if (merged.moveUsers) merged.move = true;
    if (merged.move) merged.moveUsers = true;
    if (merged.joinLocked) merged.bypassChannelCap = true;
    if (merged.bypassChannelCap) merged.joinLocked = true;
    if (merged.kick && merged.manageBans && merged.serverMute && merged.serverDeafen && merged.timeout && merged.warn && merged.purgeChat) {
      merged.kickBan = true;
    }

    if (isOwner) {
      merged.owner = true;
      for (const k of ROLE_BOOL_PERM_KEYS) merged[k] = true;
      for (const k of LEGACY_BOOL_PERM_KEYS) merged[k] = true;
      for (const k of ROLE_POWER_KEYS) merged[k] = 100;
    }

    if (k) _userPowerCache.set(k, merged);
    return merged;
  }

  function getUserPermissions(uid) {
    return getUserPowerProfile(uid);
  }

  function isUserVip(uid) {
    const u = db.prepare('SELECT is_vip, vip_until, vip_plus_until FROM users WHERE uid = ?').get(uid);
    if (!u) return false;
    const now = Date.now();
    const vipUntil = Number(u.vip_until || 0);
    const vipPlusUntil = Number(u.vip_plus_until || 0);
    const roles = getUserRoles(uid);
    const plusActive = roles.includes('324') && (vipPlusUntil === 0 || vipPlusUntil > now);
    const vipActive = (roles.includes('320') || Boolean(u.is_vip)) && (vipUntil === 0 || vipUntil > now);
    return plusActive || vipActive;
  }

  function nextFriendCode() {
    const rows = db.prepare("SELECT friend_code FROM users WHERE friend_code LIKE 'DLP-%'").all();
    let maxNum = 999;
    for (const r of rows) {
      const m = /^DLP-(\d+)$/i.exec(String(r.friend_code || '').trim());
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `DLP-${maxNum + 1}`;
  }

  function sanitizePrivacy(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      dm: ['everyone', 'friends', 'none'].includes(src.dm) ? src.dm : 'everyone',
      friendReq: ['everyone', 'none'].includes(src.friendReq) ? src.friendReq : 'everyone',
      poke: ['everyone', 'friends', 'none'].includes(src.poke) ? src.poke : 'friends',
    };
  }

  function formatUser(row, { includePrivate = false } = {}) {
    if (!row) return null;
    const now = Date.now();
    const vipUntil = Number(row.vip_until || 0);
    const vipPlusUntil = Number(row.vip_plus_until || 0);
    let roles = getUserRoles(row.uid);
    const vipExpired = vipUntil > 0 && vipUntil <= now;
    const plusExpired = vipPlusUntil > 0 && vipPlusUntil <= now;
    if (vipExpired && roles.includes('320')) roles = roles.filter((r) => r !== '320');
    if (plusExpired && roles.includes('324')) roles = roles.filter((r) => r !== '324');
    const isVipPlus = roles.includes('324');
    const vipActive = (Boolean(row.is_vip) && !vipExpired) || roles.includes('320') || isVipPlus;
    const vip = vipActive;
    const out = {
      uid: row.uid,
      nickname: row.nickname,
      friend_code: row.friend_code || '',
      privacy: sanitizePrivacy(parseJson(row.privacy_json, {})),
      tagline: row.tagline || '',
      tagline_style: parseJson(row.tagline_style_json, {}),
      bio: row.bio || '',
      avatar_kind: row.avatar_kind || 'hero',
      avatar_value: row.avatar_value || '47',
      avatar_nobg: Boolean(row.avatar_nobg),
      banner_value: row.banner_value || 'linear-gradient(135deg,#21242e,#14161c)',
      banner_effect: row.banner_effect || 'none',
      name_style: parseJson(row.name_style_json, {}),
      bio_style: parseJson(row.bio_style_json, {}),
      fav_friends: parseJson(row.fav_friends_json, []),
      steam_id: row.steam_id || '',
      steam_rank_sgid: row.steam_rank_sgid || '',
      website_linked: Boolean(row.website_linked),
      is_vip: vip,
      is_vip_plus: isVipPlus,
      vip_until: vipUntil > now ? vipUntil : 0,
      vip_plus_until: vipPlusUntil > now ? vipPlusUntil : 0,
      server_muted: Boolean(row.server_muted),
      server_deafened: Boolean(row.server_deafened),
      timeout_until: Number(row.timeout_until || 0),
      has_password: Boolean(row.password_hash),
      status_mode: ['online', 'idle', 'dnd', 'invisible'].includes(row.status_mode) ? row.status_mode : 'online',
      activity: parseJson(row.activity_json, {}),
      roles,
      permissions: getUserPermissions(row.uid),
      created_at: row.created_at,
      last_seen: row.last_seen,
    };
    if (includePrivate) {
      out.hwid = row.hwid || '';
      out.last_ip = row.last_ip || '';
    }
    return out;
  }

  function getUser(uid, opts) {
    const row = db.prepare('SELECT * FROM users WHERE uid = ?').get(uid);
    return formatUser(row, opts);
  }

  function listUsers(opts) {
    return db.prepare('SELECT * FROM users ORDER BY last_seen DESC').all().map((r) => formatUser(r, opts));
  }

  function listSeedTestUsers() {
    return db.prepare("SELECT uid FROM users WHERE uid LIKE 'test_seed_%'").all().map((r) => r.uid);
  }

  function normalizeNickname(raw) {
    return String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 32);
  }

  function isNicknameTaken(nickname, excludeUid = '') {
    const clean = normalizeNickname(nickname);
    if (!clean) return false;
    const row = db.prepare('SELECT uid FROM users WHERE nickname = ? COLLATE NOCASE AND uid != ?').get(clean, String(excludeUid || ''));
    return Boolean(row);
  }

  function makeUniqueNickname(raw, { forceSuffix = false } = {}) {
    const clean = normalizeNickname(raw) || 'Player';
    if (!forceSuffix && !isNicknameTaken(clean)) return clean;
    const stem = clean.slice(0, 26);
    for (let i = 0; i < 60; i++) {
      const candidate = `${stem}-${crypto.randomInt(1000, 9999)}`.slice(0, 32);
      if (!isNicknameTaken(candidate)) return candidate;
    }
    return `${clean.slice(0, 22)}-${crypto.randomBytes(3).toString('hex')}`.slice(0, 32);
  }

  function hasUserKey(uid, publicKey) {
    const cleanKey = String(publicKey || '').trim();
    if (!cleanKey) return false;
    return Boolean(db.prepare('SELECT 1 FROM user_keys WHERE uid = ? AND public_key = ?').get(String(uid), cleanKey));
  }

  function addUserKey(uid, publicKey, fingerprint = '', label = '') {
    const cleanKey = String(publicKey || '').trim();
    if (!cleanKey) return false;
    const now = Date.now();
    const safeLabel = String(label || 'Device').trim().slice(0, 48) || 'Device';
    db.prepare(`
      INSERT INTO user_keys (uid, public_key, fingerprint, label, created_at, last_seen)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(uid, public_key) DO UPDATE SET last_seen = excluded.last_seen,
        fingerprint = CASE WHEN excluded.fingerprint != '' THEN excluded.fingerprint ELSE user_keys.fingerprint END
    `).run(String(uid), cleanKey, String(fingerprint || '').trim(), safeLabel, now, now);
    // Backfill primary public_key column if empty so legacy checks stay consistent
    db.prepare(`
      UPDATE users SET public_key = CASE WHEN public_key = '' THEN ? ELSE public_key END,
        public_fingerprint = CASE WHEN public_key = '' THEN ? ELSE public_fingerprint END
      WHERE uid = ?
    `).run(cleanKey, String(fingerprint || '').trim(), String(uid));
    return true;
  }

  function listUserKeys(uid) {
    return db.prepare(`
      SELECT public_key, fingerprint, label, created_at, last_seen
      FROM user_keys WHERE uid = ? ORDER BY last_seen DESC
    `).all(String(uid));
  }

  function revokeUserKey(uid, publicKey) {
    const cleanUid = String(uid);
    const cleanKey = String(publicKey || '').trim();
    if (!cleanKey) return { ok: false, error: 'Missing device key.' };
    const total = db.prepare('SELECT COUNT(*) AS n FROM user_keys WHERE uid = ?').get(cleanUid)?.n || 0;
    if (total <= 1) return { ok: false, error: 'Cannot remove your only active device key.' };
    const info = db.prepare('DELETE FROM user_keys WHERE uid = ? AND public_key = ?').run(cleanUid, cleanKey);
    if (!info.changes) return { ok: false, error: 'Device key not found.' };
    const userRow = db.prepare('SELECT public_key FROM users WHERE uid = ?').get(cleanUid);
    if (userRow && userRow.public_key === cleanKey) {
      const next = db.prepare('SELECT public_key, fingerprint FROM user_keys WHERE uid = ? ORDER BY last_seen DESC LIMIT 1').get(cleanUid);
      if (next) {
        db.prepare('UPDATE users SET public_key = ?, public_fingerprint = ? WHERE uid = ?').run(next.public_key, next.fingerprint, cleanUid);
      }
    }
    return { ok: true, keys: listUserKeys(cleanUid) };
  }

  function setUserPassword(uid, newPassword) {
    const cleanUid = String(uid);
    const pw = String(newPassword || '');
    if (pw.length < 6) return { ok: false, error: 'Password must be at least 6 characters.' };
    if (pw.length > 128) return { ok: false, error: 'Password must be 128 characters or fewer.' };
    const row = db.prepare('SELECT uid FROM users WHERE uid = ?').get(cleanUid);
    if (!row) return { ok: false, error: 'Account not found.' };
    db.prepare('UPDATE users SET password_hash = ? WHERE uid = ?').run(hashPassword(pw), cleanUid);
    return { ok: true, has_password: true };
  }

  function setWebsiteLinked(uid, linked = true, steamId = undefined) {
    const cleanUid = String(uid);
    const val = linked ? 1 : 0;
    const cleanSteam = steamId !== undefined ? (String(steamId || '').replace(/\D/g, '').slice(0, 20) || '') : undefined;
    if (cleanSteam) {
      db.prepare('UPDATE users SET website_linked = ?, steam_id = ? WHERE uid = ?').run(val, cleanSteam, cleanUid);
      db.prepare("INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, '70')").run(cleanUid);
    } else {
      db.prepare('UPDATE users SET website_linked = ? WHERE uid = ?').run(val, cleanUid);
    }
    if (val) {
      db.prepare("INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, '323')").run(cleanUid);
    } else {
      db.prepare("DELETE FROM user_roles WHERE uid = ? AND role_id = '323'").run(cleanUid);
    }
    invalidateUserRolesCache(cleanUid);
    // Never attach last_ip/hwid to user objects returned for public broadcast
    return getUser(cleanUid, { includePrivate: false });
  }

  function verifyUserLogin(nickname, password) {
    const cleanNick = normalizeNickname(nickname);
    const pw = String(password || '');
    if (!cleanNick || !pw) return { ok: false, error: 'Invalid name or password.' };
    const row = db.prepare('SELECT * FROM users WHERE nickname = ? COLLATE NOCASE').get(cleanNick);
    if (!row || !row.password_hash) {
      // Run a dummy scrypt check to equalize timing against missing/no-password accounts
      try { crypto.scryptSync(pw, '00000000000000000000000000000000', 32); } catch {}
      return { ok: false, error: 'Invalid name or password.' };
    }
    const check = verifyPassword(pw, row.password_hash);
    if (!check.ok) return { ok: false, error: 'Invalid name or password.' };
    return { ok: true, user: row };
  }

  function upsertUserOnAuth({ uid, nickname, public_key, public_fingerprint, hwid, ip, isOwnerBootstrap = false, autoUniqueNick = false, keyLabel = 'Device' }) {
    const now = Date.now();
    const cleanPubKey = String(public_key || '').trim();
    const cleanFp = String(public_fingerprint || '').trim();
    const existing = db.prepare('SELECT * FROM users WHERE uid = ?').get(uid);
    if (existing) {
      const keyKnown = hasUserKey(uid, cleanPubKey);
      if (!keyKnown) {
        if (existing.public_key) {
          if (!cleanPubKey || existing.public_key !== cleanPubKey) {
            return { ok: false, error: 'Public key mismatch. Use Log In with your name and password to link this device.' };
          }
        } else {
          // Allow binding when operator reset both columns; lock pre-upgrade rows that still carry a legacy fingerprint
          const isReset = !existing.public_fingerprint;
          const fpMatches = Boolean(existing.public_fingerprint && cleanFp && existing.public_fingerprint === cleanFp);
          if (!isReset && !fpMatches && !isOwnerBootstrap) {
            return { ok: false, error: 'Legacy account requires operator key reset or recovery before Ed25519 login.' };
          }
        }
      }
      db.prepare(`
        UPDATE users
        SET public_fingerprint = CASE WHEN public_key = '' THEN ? ELSE public_fingerprint END,
            public_key = CASE WHEN public_key = '' THEN ? ELSE public_key END,
            hwid = CASE WHEN ? != '' THEN ? ELSE hwid END,
            last_ip = ?,
            last_seen = ?
        WHERE uid = ?
      `).run(cleanFp, cleanPubKey, hwid || '', hwid || '', ip || '', now, uid);
      addUserKey(uid, cleanPubKey, cleanFp, keyLabel);
    } else {
      const baseNick = normalizeNickname(nickname) || 'Player';
      const wantSuffix = Boolean(autoUniqueNick) || baseNick.toLowerCase() === 'player';
      const safeNick = makeUniqueNickname(baseNick, { forceSuffix: wantSuffix });
      db.exec('BEGIN');
      try {
        db.prepare(`
          INSERT INTO users (uid, public_key, public_fingerprint, nickname, hwid, last_ip, friend_code, created_at, last_seen)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(uid, cleanPubKey, cleanFp, safeNick, hwid || '', ip || '', nextFriendCode(), now, now);

        if (cleanPubKey) {
          db.prepare(`
            INSERT OR IGNORE INTO user_keys (uid, public_key, fingerprint, label, created_at, last_seen)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(uid, cleanPubKey, cleanFp, String(keyLabel || 'Primary Device').slice(0, 48), now, now);
        }

        const insRole = db.prepare('INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, ?)');
        insRole.run(uid, '16');  // Normal
        insRole.run(uid, '18');  // DeadLock
        insRole.run(uid, '325'); // Plus (default for everyone)

        // Auto-enroll new user into default main server
        db.prepare("INSERT OR IGNORE INTO server_members (server_id, uid, joined_at) VALUES ('main', ?, ?)").run(uid, now);

        // Grant Owner strictly via configured DLP_OWNER_UID or one-time bootstrap token.
        if ((ownerEnv && uid === ownerEnv) || isOwnerBootstrap) {
          insRole.run(uid, 'global_owner'); // Global Owner
          insRole.run(uid, '72');  // Owner
          insRole.run(uid, '15');  // Server-Admin
          insRole.run(uid, '320'); // VIP
          db.prepare('UPDATE users SET is_vip = 1 WHERE uid = ?').run(uid);
          logAudit(uid, safeNick, 'BOOTSTRAP_OWNER', uid, isOwnerBootstrap ? 'Assigned Owner via bootstrap token' : 'Assigned Owner via DLP_OWNER_UID');
        }
        db.exec('COMMIT');
        invalidateUserRolesCache(uid);
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch {}
        throw e;
      }
    }
    return { ok: true, user: getUser(uid, { includePrivate: true }), is_new: !existing };
  }

  function hasUserRecord(uid) {
    return Boolean(db.prepare('SELECT 1 FROM users WHERE uid = ?').get(String(uid || '')));
  }

  function pruneStalePasswordlessAccountsByIp(ip, onlineUids, keepUid) {
    const cleanIp = String(ip || '').trim();
    if (!cleanIp || cleanIp === '127.0.0.1' || cleanIp === '::1') return [];
    const cutoff = Date.now() - 5 * 60_000;
    const rows = db.prepare(`
      SELECT uid, password_hash, website_linked, is_vip, last_seen
      FROM users
      WHERE last_ip = ? AND uid != ?
    `).all(cleanIp, String(keepUid || ''));
    const protectedRoles = new Set(['72', '15', '113', '112', '111', '106', '320', '324']);
    const removed = [];
    for (const r of rows) {
      if (onlineUids && onlineUids.has(r.uid)) continue;
      if (String(r.password_hash || '').length > 0) continue;
      if (Number(r.website_linked) === 1 || Number(r.is_vip) === 1) continue;
      if (Number(r.last_seen || 0) > cutoff) continue;
      const rIds = db.prepare('SELECT role_id FROM user_roles WHERE uid = ?').all(r.uid).map((x) => String(x.role_id));
      if (rIds.some((id) => protectedRoles.has(id))) continue;
      if (deleteUserAccount(r.uid)) removed.push(r.uid);
    }
    return removed;
  }

  function recordUploadMeta({ filename, owner_uid = '', size_bytes = 0, is_temp = 0, expires_at = 0, bot_id = '', server_id = 'main', original_name = '', mime_type = '' }) {
    db.prepare(`
      INSERT INTO uploads_meta (filename, owner_uid, size_bytes, is_temp, expires_at, bot_id, server_id, original_name, mime_type, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(filename) DO UPDATE SET
        owner_uid = excluded.owner_uid,
        size_bytes = excluded.size_bytes,
        is_temp = excluded.is_temp,
        expires_at = excluded.expires_at,
        bot_id = excluded.bot_id,
        server_id = excluded.server_id,
        original_name = CASE WHEN excluded.original_name != '' THEN excluded.original_name ELSE uploads_meta.original_name END,
        mime_type = CASE WHEN excluded.mime_type != '' THEN excluded.mime_type ELSE uploads_meta.mime_type END
    `).run(
      String(filename),
      String(owner_uid || ''),
      Number(size_bytes || 0),
      is_temp ? 1 : 0,
      Number(expires_at || 0),
      String(bot_id || ''),
      String(server_id || 'main'),
      String(original_name || '').slice(0, 140),
      String(mime_type || '').slice(0, 80),
      Date.now()
    );
  }

  function getUserUploadBytes(ownerUid) {
    const row = db.prepare(
      "SELECT COALESCE(SUM(size_bytes), 0) AS total FROM uploads_meta WHERE owner_uid = ? AND is_temp = 0 AND bot_id = ''"
    ).get(String(ownerUid || ''));
    return Number(row?.total || 0);
  }

  function getBotAudioBytes(botId) {
    const row = db.prepare(
      'SELECT COALESCE(SUM(size_bytes), 0) AS total FROM uploads_meta WHERE bot_id = ?'
    ).get(String(botId || ''));
    return Number(row?.total || 0);
  }

  function deleteUploadMeta(filename) {
    db.prepare('DELETE FROM uploads_meta WHERE filename = ?').run(String(filename || ''));
  }

  function listExpiredTempUploads(now = Date.now(), minAgeMs = 5 * 60_000) {
    const maxCreated = Number(now) - Math.max(0, Number(minAgeMs) || 0);
    return db.prepare(
      'SELECT filename FROM uploads_meta WHERE is_temp = 1 AND expires_at > 0 AND expires_at <= ? AND created_at <= ?'
    ).all(Number(now), maxCreated).map((r) => r.filename);
  }

  function ensureUploadTempExpiry(filename, expiresAt) {
    const clean = String(filename || '').trim();
    if (!clean) return;
    db.prepare(
      'UPDATE uploads_meta SET is_temp = 1, expires_at = ? WHERE filename = ?'
    ).run(Number(expiresAt || 0), clean);
  }

  function getUploadMeta(filename) {
    return db.prepare('SELECT * FROM uploads_meta WHERE filename = ?').get(String(filename || '').trim()) || null;
  }

  function updateProfile(uid, patch, { allowRankSync = false } = {}) {
    const existing = db.prepare('SELECT * FROM users WHERE uid = ?').get(uid);
    if (!existing) return null;
    const requestedNick = patch.nickname !== undefined ? normalizeNickname(patch.nickname) : '';
    const nickname = requestedNick || existing.nickname;
    if (patch.nickname !== undefined && nickname.toLowerCase() !== String(existing.nickname || '').toLowerCase()) {
      if (nickname.length < 2) return { error: 'Name must be at least 2 characters.' };
      if (isNicknameTaken(nickname, uid)) return { error: 'That name is already taken.' };
    }
    const tagline = patch.tagline !== undefined
      ? String(patch.tagline).replace(/\r?\n/g, ' ').slice(0, 32)
      : (existing.tagline || '');
    const bio = patch.bio !== undefined ? String(patch.bio).slice(0, 220) : existing.bio;
    let avatar_kind = existing.avatar_kind || 'hero';
    let avatar_value = existing.avatar_value || '47';
    if (patch.avatar_kind !== undefined || patch.avatar_value !== undefined) {
      const wantKind = patch.avatar_kind !== undefined ? String(patch.avatar_kind) : avatar_kind;
      const wantVal = patch.avatar_value !== undefined ? String(patch.avatar_value).trim() : avatar_value;
      if (wantKind === 'hero' && HERO_IDS.concat(['18', '23', '47']).includes(wantVal)) {
        avatar_kind = 'hero';
        avatar_value = wantVal;
      } else if (wantKind === 'upload' && UPLOAD_IMAGE_URL_RE.test(wantVal)) {
        avatar_kind = 'upload';
        avatar_value = wantVal;
      }
    }
    const banner_value = patch.banner_value !== undefined
      ? sanitizeBannerValue(patch.banner_value, existing.banner_value)
      : existing.banner_value;
    const tierCfg = getServerConfig().cosmetic_tiers;
    const userPerms = getUserPermissions(uid);
    const userRoleList = getUserRoles(uid);
    const userTierRank = (userPerms.owner || userPerms.admin || userRoleList.includes('324'))
      ? TIER_RANK.vip_plus
      : ((existing.is_vip || userRoleList.includes('320')) ? TIER_RANK.vip : TIER_RANK.free);
    const allowItem = (bucket, id) => {
      const req = tierCfg?.[bucket]?.[String(id)] || DEFAULT_COSMETIC_TIERS[bucket]?.[String(id)] || 'free';
      return userTierRank >= (TIER_RANK[req] ?? 0);
    };
    const filterStyleByTier = (nextStyle, prevRaw) => {
      const prev = parseJson(prevRaw, {});
      const out = { ...nextStyle };
      if (out.font && !allowItem('font', out.font)) out.font = prev.font && allowItem('font', prev.font) ? prev.font : 'default';
      if (out.effect && !allowItem('effect', out.effect)) out.effect = prev.effect && allowItem('effect', prev.effect) ? prev.effect : 'none';
      if (out.color && !allowItem('color', out.color)) out.color = prev.color && allowItem('color', prev.color) ? prev.color : '#f2f3f5';
      if (out.anim && !allowItem('anim', out.anim)) out.anim = prev.anim && allowItem('anim', prev.anim) ? prev.anim : 'none';
      return out;
    };

    const avatar_nobg = patch.avatar_nobg !== undefined
      ? (userTierRank >= TIER_RANK.vip && Boolean(patch.avatar_nobg) ? 1 : 0)
      : (userTierRank >= TIER_RANK.vip ? Number(existing.avatar_nobg || 0) : 0);

    const banner_effect = patch.banner_effect !== undefined
      ? (ALLOWED_BANNER_FX.has(String(patch.banner_effect)) && allowItem('banner_fx', patch.banner_effect)
        ? String(patch.banner_effect)
        : existing.banner_effect)
      : existing.banner_effect;
    const name_style_json = patch.name_style !== undefined
      ? JSON.stringify(filterStyleByTier(sanitizeTextStyle(patch.name_style), existing.name_style_json))
      : existing.name_style_json;
    const tagline_style_json = patch.tagline_style !== undefined
      ? JSON.stringify(filterStyleByTier(sanitizeTextStyle(patch.tagline_style), existing.tagline_style_json || '{}'))
      : (existing.tagline_style_json || '{}');
    const bio_style_json = patch.bio_style !== undefined
      ? JSON.stringify(filterStyleByTier(sanitizeTextStyle(patch.bio_style), existing.bio_style_json))
      : existing.bio_style_json;
    const fav_friends_json = patch.fav_friends !== undefined
      ? JSON.stringify((Array.isArray(patch.fav_friends) ? patch.fav_friends : []).map(String).filter((x) => x.length <= 64).slice(0, 3))
      : existing.fav_friends_json;
    const privacy_json = patch.privacy !== undefined
      ? JSON.stringify(sanitizePrivacy({ ...parseJson(existing.privacy_json, {}), ...(patch.privacy || {}) }))
      : (existing.privacy_json || '{}');
    const steam_id = patch.steam_id !== undefined ? (String(patch.steam_id).replace(/\D/g, '').slice(0, 20) || null) : existing.steam_id;
    // Never let clients self-assign steam_rank_sgid (only trusted server rank sync may pass allowRankSync).
    const steam_rank_sgid = allowRankSync && patch.steam_rank_sgid !== undefined
      ? (RANK_IDS.includes(String(patch.steam_rank_sgid).trim()) ? String(patch.steam_rank_sgid).trim() : null)
      : existing.steam_rank_sgid;
    const website_linked = allowRankSync && patch.website_linked !== undefined ? (patch.website_linked ? 1 : 0) : existing.website_linked;

    db.exec('BEGIN');
    try {
      db.prepare(`
        UPDATE users
        SET nickname=?, tagline=?, bio=?, avatar_kind=?, avatar_value=?, avatar_nobg=?, banner_value=?, banner_effect=?,
            name_style_json=?, tagline_style_json=?, bio_style_json=?, fav_friends_json=?, privacy_json=?, steam_id=?, steam_rank_sgid=?, website_linked=?
        WHERE uid=?
      `).run(
        nickname, tagline, bio, avatar_kind, avatar_value, avatar_nobg, banner_value, banner_effect,
        name_style_json, tagline_style_json, bio_style_json, fav_friends_json, privacy_json, steam_id, steam_rank_sgid, website_linked, uid
      );

      if (allowRankSync && steam_rank_sgid && RANK_IDS.includes(steam_rank_sgid)) {
        const delRank = db.prepare(`DELETE FROM user_roles WHERE uid = ? AND role_id IN (${RANK_IDS.map(() => '?').join(',')})`);
        delRank.run(uid, ...RANK_IDS);
        db.prepare('INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, ?)').run(uid, steam_rank_sgid);
        invalidateUserRolesCache(uid);
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    return getUser(uid);
  }

  function addUserConnectedSeconds(uid, deltaSec) {
    const clean = Math.max(0, Math.floor(Number(deltaSec) || 0));
    if (!uid || clean <= 0) return;
    db.prepare('UPDATE users SET lifetime_connected_sec = COALESCE(lifetime_connected_sec, 0) + ? WHERE uid = ?').run(clean, uid);
  }

  function getUserLifetimeSeconds(uid) {
    const row = db.prepare('SELECT lifetime_connected_sec FROM users WHERE uid = ?').get(uid);
    return Number(row?.lifetime_connected_sec || 0);
  }

  function deleteUserAccount(uid) {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return { ok: false, error: 'Invalid UID.' };
    const existing = getUser(cleanUid);
    if (!existing) return { ok: false, error: 'Account not found.' };
    const power = getUserPowerProfile(cleanUid);
    if (power.owner) {
      return { ok: false, error: 'Owner accounts cannot be self-deleted.' };
    }
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM user_keys WHERE uid = ?').run(cleanUid);
      db.prepare('DELETE FROM user_roles WHERE uid = ?').run(cleanUid);
      db.prepare('DELETE FROM friends WHERE uid_a = ? OR uid_b = ?').run(cleanUid, cleanUid);
      db.prepare('DELETE FROM friend_requests WHERE from_uid = ? OR to_uid = ?').run(cleanUid, cleanUid);
      db.prepare('DELETE FROM user_blocks WHERE blocker_uid = ? OR blocked_uid = ?').run(cleanUid, cleanUid);
      db.prepare('DELETE FROM friend_notes WHERE owner_uid = ? OR target_uid = ?').run(cleanUid, cleanUid);
      db.prepare('DELETE FROM users WHERE uid = ?').run(cleanUid);
      db.exec('COMMIT');
      invalidateUserRolesCache(cleanUid);
      return { ok: true };
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  function validateAndSetRoles(uid, roleIds, { heroesOnly = false, actorIsGlobalAdmin = true, serverId = null } = {}) {
    const existingRoles = getUserRoles(uid);
    const vip = isUserVip(uid) || (!heroesOnly && actorIsGlobalAdmin && roleIds.includes('320'));
    const cfg = getServerConfig();
    const heroMax = vip ? cfg.hero_cap_vip : cfg.hero_cap_free;
    const funMax = vip ? cfg.fun_cap_vip : cfg.fun_cap_free;

    const clean = [...new Set(roleIds.map(String))];
    const heroes = clean.filter((id) => HERO_IDS.includes(id));
    if (heroes.length > heroMax) {
      return { ok: false, error: `Maximum ${heroMax} hero roles allowed.` };
    }

    if (heroesOnly) {
      const keep = existingRoles.filter((id) => !HERO_IDS.includes(id));
      const next = [...new Set([...keep, ...heroes])];
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM user_roles WHERE uid = ?').run(uid);
        const ins = db.prepare('INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, ?)');
        for (const id of next) ins.run(uid, id);
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch {}
        throw e;
      }
      invalidateUserRolesCache(uid);
      return { ok: true, user: getUser(uid) };
    }

    const ranks = clean.filter((id) => RANK_IDS.includes(id));
    if (ranks.length > 1) {
      return { ok: false, error: 'Only 1 Rank role is allowed.' };
    }
    const funs = clean.filter((id) => FUN_IDS.includes(id));
    if (funs.length > funMax) {
      return { ok: false, error: `Maximum ${funMax} Fun roles allowed.` };
    }

    const allRoleRows = db.prepare('SELECT id, scope, server_id FROM roles').all();
    const validIds = new Set(allRoleRows.map((r) => r.id));
    const roleById = new Map(allRoleRows.map((r) => [r.id, r]));
    const globalRoleIds = new Set(allRoleRows.filter((r) => r.scope === 'global').map((r) => r.id));
    let filtered = clean.filter((id) => validIds.has(id));
    // Always preserve dedicated global event/status roles (managed strictly via global_role:assign with timers).
    const protectedGlobal = new Set(['320', '324', '321', '322', '323', '325', '326']);
    if (!actorIsGlobalAdmin) {
      // Non-global callers can ONLY mutate roles belonging to their active `serverId`,
      // never global roles or roles from other servers.
      const scopedSid = serverId ? String(serverId) : 'main';
      const isMutable = (id) => {
        const r = roleById.get(id);
        return Boolean(r && r.scope !== 'global' && String(r.server_id || 'main') === scopedSid && id !== `${scopedSid}_owner` && id !== '72');
      };
      const preserved = existingRoles.filter((id) => !isMutable(id));
      filtered = [...new Set([...filtered.filter((id) => isMutable(id)), ...preserved])];
    } else {
      const preservedEvents = existingRoles.filter((id) => protectedGlobal.has(id));
      filtered = [...new Set([...filtered.filter((id) => !protectedGlobal.has(id)), ...preservedEvents])];
    }
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM user_roles WHERE uid = ?').run(uid);
      const ins = db.prepare('INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, ?)');
      for (const id of filtered) ins.run(uid, id);
      db.prepare('UPDATE users SET is_vip = ? WHERE uid = ?').run(filtered.includes('320') ? 1 : 0, uid);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    invalidateUserRolesCache(uid);
    return { ok: true, user: getUser(uid) };
  }

  function setUserVip(uid, vip) {
    db.prepare('UPDATE users SET is_vip = ? WHERE uid = ?').run(vip ? 1 : 0, uid);
    if (vip) {
      db.prepare("INSERT OR IGNORE INTO user_roles (uid, role_id) VALUES (?, '320')").run(uid);
    } else {
      db.prepare("DELETE FROM user_roles WHERE uid = ? AND role_id = '320'").run(uid);
    }
    invalidateUserRolesCache(uid);
    return getUser(uid);
  }

  function setUserVoiceModeration(uid, { server_muted, server_deafened, timeout_until } = {}) {
    const existing = db.prepare('SELECT * FROM users WHERE uid = ?').get(uid);
    if (!existing) return null;
    const nextMuted = server_muted !== undefined ? (server_muted ? 1 : 0) : existing.server_muted;
    const nextDeaf = server_deafened !== undefined ? (server_deafened ? 1 : 0) : existing.server_deafened;
    const nextTimeout = timeout_until !== undefined ? Math.max(0, Number(timeout_until) || 0) : Number(existing.timeout_until || 0);
    db.prepare(
      'UPDATE users SET server_muted = ?, server_deafened = ?, timeout_until = ? WHERE uid = ?'
    ).run(nextMuted, nextDeaf, nextTimeout, uid);
    return getUser(uid);
  }

  // ---------- Messages, Reactions, Per-Channel Pins ----------
  function getReactionsForMessages(msgIds) {
    const map = {};
    if (!msgIds.length) return map;
    const placeholders = msgIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT message_id, emoji, uid FROM message_reactions WHERE message_id IN (${placeholders})`).all(...msgIds);
    for (const r of rows) {
      if (!map[r.message_id]) map[r.message_id] = {};
      if (!map[r.message_id][r.emoji]) map[r.message_id][r.emoji] = [];
      map[r.message_id][r.emoji].push(r.uid);
    }
    return map;
  }

  function formatMessageRow(r, reacts = {}) {
    return {
      id: r.id,
      channel_id: r.channel_id,
      sender_uid: r.sender_uid,
      content: r.content,
      reply_to_id: r.reply_to_id,
      attachments: parseJson(r.attachments_json || '[]', []),
      edited_at: r.edited_at,
      created_at: r.created_at,
      reactions: reacts[r.id] || {},
    };
  }

  function getChannelMessages(channelId, limit = 80) {
    const rows = db.prepare(`
      SELECT * FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT ?
    `).all(channelId, limit).reverse();
    const reacts = getReactionsForMessages(rows.map((r) => r.id));
    return rows.map((r) => formatMessageRow(r, reacts));
  }

  function getMessageById(messageId) {
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(String(messageId || ''));
    if (!row) return null;
    const reacts = getReactionsForMessages([row.id]);
    return formatMessageRow(row, reacts);
  }

  function getChannelServerId(channelId) {
    const chId = String(channelId || '').trim();
    if (!chId || chId === 'all' || chId === '9' || chId === 'support' || chId === 'announcements') return 'main';
    if (chId.startsWith('all:')) return chId.slice(4) || 'main';
    return String(getChannelById(chId)?.server_id || 'main');
  }

  function searchMessages({ q, channelId, senderUid, pinnedOnly, limit = 50, requesterUid } = {}) {
    const where = [];
    const params = [];
    const cleanQ = String(q || '').trim();
    const cleanCh = String(channelId || '').trim();
    const cleanSender = String(senderUid || '').trim();
    const safeLimit = clampInt(limit, 1, 100, 40);

    if (cleanCh) {
      if (cleanCh.startsWith('dm:')) {
        const parts = parseDmChannel(cleanCh);
        if (!parts || (requesterUid && parts[0] !== requesterUid && parts[1] !== requesterUid)) {
          return [];
        }
      }
      where.push('m.channel_id = ?');
      params.push(cleanCh);
    } else if (requesterUid) {
      // Never leak other users' DMs in global search (escape LIKE wildcards in requesterUid)
      const escUid = escapeLike(requesterUid);
      where.push("(m.channel_id NOT LIKE 'dm:%' OR m.channel_id LIKE ? ESCAPE '\\' OR m.channel_id LIKE ? ESCAPE '\\')");
      params.push(`dm:${escUid}:%`, `dm:%:${escUid}`);
    } else {
      where.push("m.channel_id NOT LIKE 'dm:%'");
    }

    if (cleanQ) {
      const escaped = escapeLike(cleanQ);
      where.push("lower(m.content) LIKE lower(?) ESCAPE '\\'");
      params.push(`%${escaped}%`);
    }
    if (cleanSender) {
      where.push('m.sender_uid = ?');
      params.push(cleanSender);
    }
    const joinSql = pinnedOnly
      ? 'INNER JOIN pinned_messages p ON p.channel_id = m.channel_id AND p.message_id = m.id'
      : '';
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    let rows = db.prepare(`
      SELECT m.* FROM messages m ${joinSql} ${whereSql} ORDER BY m.created_at DESC LIMIT ?
    `).all(...params, safeLimit);
    if (requesterUid) {
      const isGlobal = isGlobalAdmin(requesterUid);
      rows = rows.filter((r) => {
        const chId = String(r.channel_id);
        if (chId.startsWith('dm:')) return true;
        const srvId = chId.startsWith('all:') ? chId.slice(4) : getChannelServerId(chId);
        if (!isGlobal && srvId !== 'main' && (!isServerMember(srvId, requesterUid) || isServerBanned(srvId, requesterUid))) {
          return false;
        }
        return chId === 'all' || chId === '9' || chId.startsWith('all:') || evaluateChannelPerm(requesterUid, chId, 'view') !== 'deny';
      });
    }
    const reacts = getReactionsForMessages(rows.map((r) => r.id));
    return rows.map((r) => formatMessageRow(r, reacts));
  }

  function getChannelPins(channelId) {
    return db.prepare(`
      SELECT p.channel_id, p.message_id, p.pinned_by, p.pinned_at
      FROM pinned_messages p WHERE p.channel_id = ? ORDER BY p.pinned_at DESC
    `).all(channelId);
  }

  function getAllPinsByChannel(requesterUid = '') {
    const out = {};
    const isGlobal = requesterUid ? isGlobalAdmin(requesterUid) : false;
    for (const r of db.prepare('SELECT channel_id, message_id, pinned_by, pinned_at FROM pinned_messages ORDER BY pinned_at DESC').all()) {
      const chId = String(r.channel_id);
      if (chId.startsWith('dm:')) {
        const parts = parseDmChannel(chId);
        if (!requesterUid || !parts || (parts[0] !== requesterUid && parts[1] !== requesterUid)) {
          continue;
        }
      } else if (requesterUid) {
        const srvId = chId.startsWith('all:') ? chId.slice(4) : getChannelServerId(chId);
        if (!isGlobal && srvId !== 'main' && (!isServerMember(srvId, requesterUid) || isServerBanned(srvId, requesterUid))) {
          continue;
        }
        if (chId !== 'all' && chId !== '9' && !chId.startsWith('all:') && evaluateChannelPerm(requesterUid, chId, 'view') === 'deny') {
          continue;
        }
      }
      if (!out[chId]) out[chId] = [];
      out[chId].push(r);
    }
    return out;
  }

  function addMessage({ channel_id, sender_uid, content, reply_to_id, attachments = [] }) {
    const id = 'm-' + crypto.randomUUID().slice(0, 12);
    const created_at = Date.now();
    const clean = String(content || '').trim().slice(0, 2000);
    const safeAtt = Array.isArray(attachments)
      ? attachments.map((a) => {
        if (typeof a === 'string') return a.trim();
        if (a && typeof a === 'object' && typeof a.url === 'string' && a.url.trim()) {
          return {
            url: a.url.trim(),
            name: String(a.name || '').slice(0, 120),
            size: Math.max(0, Math.round(Number(a.size) || 0)),
            mime: String(a.mime || '').slice(0, 80),
            kind: String(a.kind || 'file').slice(0, 16),
            ...(a.expires_at ? { expires_at: Number(a.expires_at) } : {}),
          };
        }
        return null;
      }).filter(Boolean).slice(0, 4)
      : [];
    if (!clean && safeAtt.length === 0) return null;
    db.prepare(
      'INSERT INTO messages (id, channel_id, sender_uid, content, reply_to_id, attachments_json, edited_at, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)'
    ).run(id, channel_id, sender_uid, clean, reply_to_id || null, JSON.stringify(safeAtt), created_at);
    return {
      id,
      channel_id,
      sender_uid,
      content: clean,
      reply_to_id: reply_to_id || null,
      attachments: safeAtt,
      edited_at: null,
      created_at,
      reactions: {},
    };
  }

  function editMessage(messageId, actorUid, newContent) {
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
    if (!row) return { ok: false, error: 'Message not found.' };
    if (row.sender_uid !== actorUid) return { ok: false, error: 'You can only edit your own messages.' };
    const clean = String(newContent || '').trim().slice(0, 2000);
    if (!clean) return { ok: false, error: 'Message cannot be empty.' };
    const edited_at = Date.now();
    db.prepare('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?').run(clean, edited_at, messageId);
    return { ok: true, message_id: messageId, channel_id: row.channel_id, content: clean, edited_at };
  }

  function deleteMessage(messageId, actorUid, isAdmin) {
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
    if (!row) return { ok: false, error: 'Message not found.' };
    if (row.sender_uid !== actorUid && !isAdmin) return { ok: false, error: 'Permission denied.' };
    db.prepare('DELETE FROM messages WHERE id = ?').run(messageId);
    return { ok: true, message_id: messageId, channel_id: row.channel_id };
  }

  function toggleReaction(messageId, emoji, uid) {
    const msg = db.prepare('SELECT channel_id FROM messages WHERE id = ?').get(messageId);
    if (!msg) return null;
    const exists = db.prepare('SELECT 1 FROM message_reactions WHERE message_id=? AND emoji=? AND uid=?').get(messageId, emoji, uid);
    if (exists) {
      db.prepare('DELETE FROM message_reactions WHERE message_id=? AND emoji=? AND uid=?').run(messageId, emoji, uid);
    } else {
      db.prepare('INSERT INTO message_reactions (message_id, emoji, uid) VALUES (?, ?, ?)').run(messageId, emoji, uid);
    }
    const reacts = getReactionsForMessages([messageId])[messageId] || {};
    return { message_id: messageId, channel_id: msg.channel_id, reactions: reacts };
  }

  function togglePin(channelId, messageId, actorUid) {
    const msg = db.prepare('SELECT channel_id FROM messages WHERE id = ?').get(messageId);
    if (!msg || msg.channel_id !== channelId) return null;
    const exists = db.prepare('SELECT 1 FROM pinned_messages WHERE channel_id=? AND message_id=?').get(channelId, messageId);
    if (exists) {
      db.prepare('DELETE FROM pinned_messages WHERE channel_id=? AND message_id=?').run(channelId, messageId);
    } else {
      db.prepare('INSERT INTO pinned_messages (channel_id, message_id, pinned_by, pinned_at) VALUES (?, ?, ?, ?)').run(
        channelId, messageId, actorUid, Date.now()
      );
    }
    return { channel_id: channelId, pins: getChannelPins(channelId) };
  }

  // ---------- Friends & Requests ----------
  function areFriends(a, b) {
    const [x, y] = friendPair(a, b);
    return Boolean(db.prepare('SELECT 1 FROM friends WHERE uid_a=? AND uid_b=?').get(x, y));
  }

  function listFriends(uid) {
    const rows = db.prepare('SELECT uid_a, uid_b FROM friends WHERE uid_a=? OR uid_b=?').all(uid, uid);
    return rows.map((r) => (r.uid_a === uid ? r.uid_b : r.uid_a));
  }

  function listFriendRequests(uid) {
    return db.prepare(
      "SELECT * FROM friend_requests WHERE (from_uid=? OR to_uid=?) AND status='pending' ORDER BY created_at DESC"
    ).all(uid, uid);
  }

  function createFriendRequest(fromUid, targetQuery) {
    const q = String(targetQuery || '').trim();
    if (!q) return { ok: false, error: 'Enter a nickname or DLP code.' };
    const codeQ = /^\d{4,}$/.test(q) ? `DLP-${q}` : q;
    const target = db.prepare('SELECT uid, nickname, privacy_json FROM users WHERE uid = ? OR lower(friend_code) = lower(?) OR lower(nickname) = lower(?) LIMIT 1').get(q, codeQ, q);
    if (!target) return { ok: false, error: 'User not found.' };
    if (target.uid === fromUid) return { ok: false, error: 'Cannot add yourself.' };
    if (isBlocked(fromUid, target.uid)) return { ok: false, error: 'Cannot send friend request.' };
    const targetPrivacy = sanitizePrivacy(parseJson(target.privacy_json, {}));
    if (targetPrivacy.friendReq === 'none') return { ok: false, error: 'This user is not accepting friend requests.' };
    if (areFriends(fromUid, target.uid)) return { ok: false, error: 'Already friends.' };

    const dup = db.prepare(
      "SELECT id FROM friend_requests WHERE ((from_uid=? AND to_uid=?) OR (from_uid=? AND to_uid=?)) AND status='pending'"
    ).get(fromUid, target.uid, target.uid, fromUid);
    if (dup) return { ok: false, error: 'Friend request already pending.' };

    const id = 'fr-' + crypto.randomUUID().slice(0, 10);
    const created_at = Date.now();
    db.prepare(
      "INSERT INTO friend_requests (id, from_uid, to_uid, status, created_at) VALUES (?, ?, ?, 'pending', ?)"
    ).run(id, fromUid, target.uid, created_at);
    return { ok: true, request: { id, from_uid: fromUid, to_uid: target.uid, status: 'pending', created_at } };
  }

  function respondFriendRequest(requestId, actorUid, accept) {
    const req = db.prepare("SELECT * FROM friend_requests WHERE id=? AND status='pending'").get(requestId);
    if (!req) return { ok: false, error: 'Request not found.' };
    if (req.to_uid !== actorUid) return { ok: false, error: 'Only the recipient can respond.' };
    db.prepare('UPDATE friend_requests SET status=? WHERE id=?').run(accept ? 'accepted' : 'declined', requestId);
    if (accept) {
      const [a, b] = friendPair(req.from_uid, req.to_uid);
      db.prepare('INSERT OR IGNORE INTO friends (uid_a, uid_b, created_at) VALUES (?, ?, ?)').run(a, b, Date.now());
    }
    return { ok: true, request: { ...req, status: accept ? 'accepted' : 'declined' } };
  }

  function removeFriend(uidA, uidB) {
    const [a, b] = friendPair(uidA, uidB);
    db.prepare('DELETE FROM friends WHERE uid_a=? AND uid_b=?').run(a, b);
  }

  // ---------- Bans (UID | UID+HWID | UID+HWID+IP) ----------
  function checkBan({ uid, hwid, ip }) {
    const now = Date.now();
    db.prepare('DELETE FROM bans WHERE expires_at IS NOT NULL AND expires_at < ?').run(now);
    const rows = db.prepare('SELECT * FROM bans').all();
    for (const b of rows) {
      if (b.target_uid && b.target_uid === uid) return b;
      if ((b.scope === 'uid_hwid' || b.scope === 'uid_hwid_ip') && hwid && b.target_hwid && b.target_hwid === hwid) {
        return b;
      }
      if (b.scope === 'uid_hwid_ip' && ip && b.target_ip && b.target_ip === ip) {
        return b;
      }
    }
    return null;
  }

  function createBan({ target_uid, scope, reason, duration_mins, banned_by }) {
    const allowedScopes = ['uid', 'uid_hwid', 'uid_hwid_ip'];
    const cleanScope = allowedScopes.includes(scope) ? scope : 'uid';
    const user = db.prepare('SELECT * FROM users WHERE uid=?').get(target_uid);
    const id = 'ban-' + crypto.randomUUID().slice(0, 10);
    const now = Date.now();
    const rawMins = Number(duration_mins);
    const expires_at = duration_mins && Number.isFinite(rawMins) && rawMins > 0
      ? now + Math.min(rawMins, 5256000) * 60_000
      : null;
    db.prepare(`
      INSERT INTO bans (id, scope, target_uid, target_hwid, target_ip, target_name, reason, banned_by, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      cleanScope,
      target_uid,
      cleanScope === 'uid' ? '' : (user?.hwid || ''),
      cleanScope === 'uid_hwid_ip' ? (user?.last_ip || '') : '',
      user?.nickname || target_uid,
      String(reason || 'Banned by administrator').slice(0, 200),
      banned_by,
      expires_at,
      now
    );
    return db.prepare('SELECT * FROM bans WHERE id=?').get(id);
  }

  function removeBan(banId) {
    db.prepare('DELETE FROM bans WHERE id=?').run(banId);
  }

  function listBans() {
    const now = Date.now();
    return db.prepare('SELECT * FROM bans ORDER BY created_at DESC').all().filter((b) => !b.expires_at || b.expires_at >= now);
  }

  function listAudit(limit = 60) {
    return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit);
  }

  function queryAudit({ action, actor, target, q, limit, offset } = {}) {
    const where = [];
    const params = [];
    const cleanAction = String(action || '').trim();
    const cleanActor = String(actor || '').trim();
    const cleanTarget = String(target || '').trim();
    const cleanQ = String(q || '').trim();
    if (cleanAction) {
      where.push('action = ?');
      params.push(cleanAction);
    }
    if (cleanActor) {
      where.push("(lower(actor_name) LIKE lower(?) ESCAPE '\\' OR lower(actor_uid) LIKE lower(?) ESCAPE '\\')");
      const like = `%${escapeLike(cleanActor)}%`;
      params.push(like, like);
    }
    if (cleanTarget) {
      where.push("lower(target) LIKE lower(?) ESCAPE '\\'");
      params.push(`%${escapeLike(cleanTarget)}%`);
    }
    if (cleanQ) {
      where.push("(lower(action) LIKE lower(?) ESCAPE '\\' OR lower(actor_name) LIKE lower(?) ESCAPE '\\' OR lower(target) LIKE lower(?) ESCAPE '\\' OR lower(detail) LIKE lower(?) ESCAPE '\\')");
      const like = `%${escapeLike(cleanQ)}%`;
      params.push(like, like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const safeLimit = clampInt(limit, 1, 200, 50);
    const safeOffset = Math.max(0, Math.round(Number(offset) || 0));
    const total = db.prepare(`SELECT COUNT(*) AS c FROM audit_log ${whereSql}`).get(...params).c;
    const rows = db.prepare(`SELECT * FROM audit_log ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, safeLimit, safeOffset);
    const actions = db.prepare('SELECT DISTINCT action FROM audit_log ORDER BY action ASC').all().map((r) => r.action);
    return { rows, total, actions };
  }

  function createModerationCase({ case_type, target_uid, target_name, actor_uid, actor_name, reason, duration_mins, server_id = 'main' } = {}) {
    const created_at = Date.now();
    const sid = String(server_id || 'main').trim() || 'main';
    const info = db.prepare(`
      INSERT INTO moderation_cases (case_type, target_uid, target_name, actor_uid, actor_name, reason, duration_mins, server_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(case_type || 'note').slice(0, 32),
      String(target_uid || ''),
      String(target_name || target_uid || '').slice(0, 64),
      String(actor_uid || ''),
      String(actor_name || '').slice(0, 64),
      String(reason || '').slice(0, 400),
      Math.max(0, Math.round(Number(duration_mins) || 0)),
      sid,
      created_at
    );
    return db.prepare('SELECT * FROM moderation_cases WHERE id = ?').get(info.lastInsertRowid);
  }

  function listModerationCases({ target_uid, limit, server_id } = {}) {
    const lim = clampInt(limit, 1, 500, 80);
    const uid = String(target_uid || '').trim();
    const sid = server_id !== undefined && server_id !== null && String(server_id).trim() ? String(server_id).trim() : '';
    const where = [];
    const params = [];
    if (uid) { where.push('target_uid = ?'); params.push(uid); }
    if (sid) { where.push('server_id = ?'); params.push(sid); }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return db.prepare(`SELECT * FROM moderation_cases ${whereSql} ORDER BY id DESC LIMIT ?`).all(...params, lim);
  }

  function purgeMessages({ channel_id, count, target_uid } = {}) {
    const chId = String(channel_id || '');
    const lim = clampInt(count, 1, 100, 10);
    const uid = String(target_uid || '').trim();
    const rows = uid
      ? db.prepare('SELECT id FROM messages WHERE channel_id = ? AND sender_uid = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(chId, uid, lim)
      : db.prepare('SELECT id FROM messages WHERE channel_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(chId, lim);
    const deleted_ids = rows.map((r) => r.id);
    if (deleted_ids.length) {
      const ph = deleted_ids.map(() => '?').join(',');
      db.prepare(`DELETE FROM messages WHERE id IN (${ph})`).run(...deleted_ids);
    }
    return { channel_id: chId, deleted_ids };
  }

  function exportServerTemplate() {
    return {
      schema: 'dlp-server-template-v1',
      exported_at: Date.now(),
      server_config: getServerConfig(),
      roles: listRoles(),
      channels: listChannels().filter((c) => !c.is_temp),
    };
  }

  function importServerTemplate(tpl) {
    if (!tpl || tpl.schema !== 'dlp-server-template-v1') {
      return { ok: false, error: 'Invalid server template schema.' };
    }
    db.exec('BEGIN');
    try {
      if (tpl.server_config && typeof tpl.server_config === 'object') {
        const entries = sanitizeConfigEntries(tpl.server_config);
        const stmt = db.prepare('INSERT INTO server_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
        for (const [k, v] of entries) stmt.run(k, v);
      }
      if (Array.isArray(tpl.roles)) {
        const upRole = db.prepare(`
          INSERT INTO roles (id, name, category, icon_key, color, permissions_json, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            category = excluded.category,
            icon_key = excluded.icon_key,
            color = excluded.color,
            permissions_json = excluded.permissions_json,
            sort_order = excluded.sort_order
        `);
        for (const r of tpl.roles) {
          if (!r || r.id === undefined) continue;
          const cat = String(r.category || 'fun');
          const permsJson = cat === 'power' ? JSON.stringify(sanitizeRolePermissions(r.permissions || {})) : '{}';
          upRole.run(
            String(r.id),
            String(r.name || 'Role').slice(0, 40),
            cat,
            String(r.icon_key || '18'),
            String(r.color || '#8b94a3'),
            permsJson,
            Number(r.sort_order || 0)
          );
        }
      }
      if (Array.isArray(tpl.channels)) {
        db.exec('DELETE FROM channel_permissions WHERE channel_id IN (SELECT id FROM channels WHERE is_temp = 0)');
        db.exec('DELETE FROM channels WHERE is_temp = 0');
        const insCh = db.prepare(`
          INSERT INTO channels (id, parent_id, name, kind, divider_style, topic, codec, bitrate, max_users, password_hash, is_locked, is_default, sort_order, is_temp_generator, temp_template, temp_max_users, is_temp, temp_owner_uid)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, '')
        `);
        const insPerm = db.prepare(
          'INSERT OR REPLACE INTO channel_permissions (channel_id, role_id, perm_key, mode) VALUES (?, ?, ?, ?)'
        );
        for (const c of tpl.channels) {
          if (!c || !c.id || c.is_temp) continue;
          const kind = ['voice', 'text', 'divider', 'info'].includes(c.kind) ? c.kind : 'voice';
          insCh.run(
            String(c.id),
            c.parent_id ? String(c.parent_id) : null,
            String(c.name || 'Channel').trim().slice(0, 64),
            kind,
            String(c.divider_style || ''),
            String(c.topic || '').slice(0, 250),
            String(c.codec || 'opus'),
            Number(c.bitrate || (kind === 'voice' ? 96000 : 0)),
            Number(c.max_users || 0),
            c.is_locked ? 1 : 0,
            c.is_default ? 1 : 0,
            Number(c.sort_order || 0),
            c.is_temp_generator ? 1 : 0,
            String(c.temp_template || "{user}'s Room").slice(0, 64),
            clampInt(c.temp_max_users, 0, 200, 0)
          );
          if (Array.isArray(c.permission_overrides)) {
            for (const o of c.permission_overrides) {
              if (!o) continue;
              const roleId = String(o.role_id || '').trim();
              const permKey = String(o.perm_key || '').trim();
              const mode = String(o.mode || '').trim();
              if (!roleId || !VALID_PERM_KEYS.has(permKey) || !VALID_PERM_MODES.has(mode)) continue;
              insPerm.run(String(c.id), roleId, permKey, mode);
            }
          }
        }
      }
      db.exec('COMMIT');
      invalidateChannelPermsCache();
      invalidateUserRolesCache();
      return { ok: true };
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      return { ok: false, error: e?.message || 'Template import failed.' };
    }
  }

  function getDbCounts() {
    return {
      total_users: db.prepare('SELECT COUNT(*) AS c FROM users').get().c,
      total_messages: db.prepare('SELECT COUNT(*) AS c FROM messages').get().c,
      active_bans: listBans().length,
      active_cases: db.prepare('SELECT COUNT(*) AS c FROM moderation_cases').get().c,
      temp_channels: db.prepare('SELECT COUNT(*) AS c FROM channels WHERE is_temp = 1').get().c,
    };
  }

  // ---------- Admin Channel & Role CRUD ----------
  function createChannel(payload) {
    const sid = String(payload.server_id || 'main').trim() || 'main';
    // Always generate a server-side channel ID to prevent hijacking reserved virtual IDs ('all', 'support', 'announcements')
    const id = 'ch-' + crypto.randomUUID().slice(0, 8);
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM channels WHERE server_id = ?').get(sid).m;
    const kind = ['voice', 'text', 'divider', 'info'].includes(payload.kind) ? payload.kind : 'voice';
    const cfg = getServerConfig();
    db.prepare(`
      INSERT INTO channels (id, parent_id, name, kind, divider_style, topic, codec, bitrate, max_users, password_hash, is_locked, is_default, sort_order, is_temp_generator, temp_template, temp_max_users, is_temp, temp_owner_uid, banner_card_json, slowmode_sec, needed_join_power, auto_expand, auto_expand_min, auto_expand_template, server_id)
      VALUES (?, ?, ?, ?, ?, ?, 'opus', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      payload.parent_id || null,
      String(payload.name || 'New Channel').trim().slice(0, 64),
      kind,
      payload.divider_style || '',
      String(payload.topic || '').slice(0, 250),
      Number(payload.bitrate || (kind === 'voice' ? (/music/i.test(String(payload.name || '')) ? 96000 : cfg.default_bitrate_bps) : 0)),
      Number(payload.max_users || 0),
      payload.password ? hashPassword(payload.password) : null,
      payload.is_locked ? 1 : 0,
      Number(payload.sort_order ?? maxSort + 10),
      payload.is_temp_generator ? 1 : 0,
      payload.temp_template !== undefined ? String(payload.temp_template).slice(0, 64) : "{user}'s Room",
      clampInt(payload.temp_max_users, 0, 200, 0),
      payload.is_temp ? 1 : 0,
      String(payload.temp_owner_uid || ''),
      payload.banner_card_json !== undefined ? sanitizeBannerCard(payload.banner_card_json) : (payload.banner_card !== undefined ? sanitizeBannerCard(payload.banner_card) : ''),
      clampInt(payload.slowmode_sec, 0, 3600, 0),
      clampInt(payload.needed_join_power, 0, 100, 0),
      payload.auto_expand ? 1 : 0,
      clampInt(payload.auto_expand_min, 1, 25, 1),
      String(payload.auto_expand_template || '').trim().slice(0, 64),
      sid
    );
    invalidateChannelCache();
    return getChannelById(id);
  }

  function updateChannel(id, patch) {
    const cur = db.prepare('SELECT * FROM channels WHERE id=?').get(id);
    if (!cur) return null;
    const pwHash = patch.password === undefined ? cur.password_hash : (patch.password ? hashPassword(patch.password) : null);
    const nextBanner = patch.banner_card_json !== undefined
      ? sanitizeBannerCard(patch.banner_card_json)
      : (patch.banner_card !== undefined ? sanitizeBannerCard(patch.banner_card) : (cur.banner_card_json || ''));
    db.prepare(`
      UPDATE channels
      SET name=?, kind=?, divider_style=?, topic=?, bitrate=?, max_users=?, password_hash=?, is_locked=?, parent_id=?,
          is_temp_generator=?, temp_template=?, temp_max_users=?, is_temp=?, temp_owner_uid=?,
          banner_card_json=?, slowmode_sec=?, needed_join_power=?,
          auto_expand=?, auto_expand_min=?, auto_expand_template=?
      WHERE id=?
    `).run(
      patch.name !== undefined ? String(patch.name).trim().slice(0, 64) : cur.name,
      patch.kind !== undefined ? patch.kind : cur.kind,
      patch.divider_style !== undefined ? patch.divider_style : cur.divider_style,
      patch.topic !== undefined ? String(patch.topic).slice(0, 250) : cur.topic,
      patch.bitrate !== undefined ? Number(patch.bitrate) : cur.bitrate,
      patch.max_users !== undefined ? Number(patch.max_users) : cur.max_users,
      pwHash,
      patch.is_locked !== undefined ? (patch.is_locked ? 1 : 0) : cur.is_locked,
      patch.parent_id !== undefined ? patch.parent_id : cur.parent_id,
      patch.is_temp_generator !== undefined ? (patch.is_temp_generator ? 1 : 0) : cur.is_temp_generator,
      patch.temp_template !== undefined ? String(patch.temp_template).slice(0, 64) : cur.temp_template,
      patch.temp_max_users !== undefined ? clampInt(patch.temp_max_users, 0, 200, 0) : cur.temp_max_users,
      patch.is_temp !== undefined ? (patch.is_temp ? 1 : 0) : cur.is_temp,
      patch.temp_owner_uid !== undefined ? String(patch.temp_owner_uid || '') : cur.temp_owner_uid,
      nextBanner,
      patch.slowmode_sec !== undefined ? clampInt(patch.slowmode_sec, 0, 3600, 0) : clampInt(cur.slowmode_sec, 0, 3600, 0),
      patch.needed_join_power !== undefined ? clampInt(patch.needed_join_power, 0, 100, 0) : clampInt(cur.needed_join_power, 0, 100, 0),
      patch.auto_expand !== undefined ? (patch.auto_expand ? 1 : 0) : (cur.auto_expand ? 1 : 0),
      patch.auto_expand_min !== undefined ? clampInt(patch.auto_expand_min, 1, 25, 1) : clampInt(cur.auto_expand_min, 1, 25, 1),
      patch.auto_expand_template !== undefined ? String(patch.auto_expand_template || '').trim().slice(0, 64) : String(cur.auto_expand_template || ''),
      id
    );
    invalidateChannelCache();
    return getChannelById(id);
  }

  function createAutoExpandChannel(srcId, { name, divider_style } = {}) {
    const src = db.prepare('SELECT * FROM channels WHERE id = ?').get(String(srcId));
    if (!src) return null;
    const sid = src.server_id || 'main';
    const newId = 'ch-' + crypto.randomUUID().slice(0, 8);
    const nextName = String(name || src.name).trim().slice(0, 64);
    const nextStyle = divider_style !== undefined ? String(divider_style || '') : String(src.divider_style || '');
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE channels SET sort_order = sort_order + 1 WHERE server_id = ? AND sort_order > ?').run(sid, src.sort_order);
      db.prepare(`
        INSERT INTO channels (id, parent_id, name, kind, divider_style, topic, codec, bitrate, max_users, password_hash, is_locked, is_default, sort_order, is_temp_generator, temp_template, temp_max_users, is_temp, temp_owner_uid, banner_card_json, slowmode_sec, needed_join_power, auto_expand, auto_expand_min, auto_expand_template, server_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, '{user}''s Room', 0, 0, '', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        newId,
        src.parent_id,
        nextName,
        src.kind,
        nextStyle,
        src.topic,
        src.codec,
        src.bitrate,
        src.max_users,
        src.password_hash,
        src.is_locked,
        Number(src.sort_order || 0) + 1,
        src.banner_card_json || '',
        clampInt(src.slowmode_sec, 0, 3600, 0),
        clampInt(src.needed_join_power, 0, 100, 0),
        src.auto_expand ? 1 : 0,
        clampInt(src.auto_expand_min, 1, 25, 1),
        String(src.auto_expand_template || ''),
        sid
      );
      const perms = db.prepare('SELECT role_id, perm_key, mode FROM channel_permissions WHERE channel_id = ?').all(src.id);
      const insPerm = db.prepare('INSERT INTO channel_permissions (channel_id, role_id, perm_key, mode) VALUES (?, ?, ?, ?)');
      for (const p of perms) insPerm.run(newId, p.role_id, p.perm_key, p.mode);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    invalidateChannelPermsCache();
    return getChannelById(newId);
  }

  function cloneChannel(id) {
    const src = db.prepare('SELECT * FROM channels WHERE id = ?').get(String(id));
    if (!src) return null;
    const sid = src.server_id || 'main';
    const newId = 'ch-' + crypto.randomUUID().slice(0, 8);
    const newName = `${src.name} (Copy)`.slice(0, 64);
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE channels SET sort_order = sort_order + 1 WHERE server_id = ? AND sort_order > ?').run(sid, src.sort_order);
      db.prepare(`
        INSERT INTO channels (id, parent_id, name, kind, divider_style, topic, codec, bitrate, max_users, password_hash, is_locked, is_default, sort_order, is_temp_generator, temp_template, temp_max_users, is_temp, temp_owner_uid, banner_card_json, slowmode_sec, needed_join_power, server_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, '', ?, ?, ?, ?)
      `).run(
        newId,
        src.parent_id,
        newName,
        src.kind,
        src.divider_style,
        src.topic,
        src.codec,
        src.bitrate,
        src.max_users,
        src.password_hash,
        src.is_locked,
        src.sort_order + 1,
        src.is_temp_generator ? 1 : 0,
        src.temp_template || "{user}'s Room",
        Number(src.temp_max_users || 0),
        src.banner_card_json || '',
        clampInt(src.slowmode_sec, 0, 3600, 0),
        clampInt(src.needed_join_power, 0, 100, 0),
        sid
      );
      const perms = db.prepare('SELECT role_id, perm_key, mode FROM channel_permissions WHERE channel_id = ?').all(src.id);
      const insPerm = db.prepare('INSERT INTO channel_permissions (channel_id, role_id, perm_key, mode) VALUES (?, ?, ?, ?)');
      for (const p of perms) insPerm.run(newId, p.role_id, p.perm_key, p.mode);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    invalidateChannelPermsCache();
    return getChannelById(newId);
  }

  function createTempChannel(generatorCh, ownerUser) {
    if (!generatorCh) return null;
    const sid = generatorCh.server_id || 'main';
    const ownerName = (ownerUser?.nickname || 'Player').trim() || 'Player';
    const ownerUid = ownerUser?.uid || '';
    const template = generatorCh.temp_template || "{user}'s Room";
    const name = template.replace('{user}', ownerName).slice(0, 48) || `${ownerName}'s Room`.slice(0, 48);
    const id = 'tmp-' + crypto.randomUUID().slice(0, 8);
    const bitrate = Number(generatorCh.bitrate || getServerConfig().default_bitrate_bps || 48000);
    const maxUsers = Number(generatorCh.temp_max_users || 0);
    const genSort = Number(generatorCh.sort_order || 0);
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE channels SET sort_order = sort_order + 1 WHERE server_id = ? AND sort_order > ?').run(sid, genSort);
      db.prepare(`
        INSERT INTO channels (id, parent_id, name, kind, divider_style, topic, codec, bitrate, max_users, password_hash, is_locked, is_default, sort_order, is_temp_generator, temp_template, temp_max_users, is_temp, temp_owner_uid, server_id)
        VALUES (?, ?, ?, 'voice', '', ?, 'opus', ?, ?, NULL, 0, 0, ?, 0, '', 0, 1, ?, ?)
      `).run(
        id,
        generatorCh.parent_id || null,
        name,
        `Temporary room owned by ${ownerName}`.slice(0, 250),
        bitrate,
        maxUsers,
        genSort + 1,
        ownerUid,
        sid
      );
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    invalidateChannelCache();
    return getChannelById(id);
  }

  function deleteTempChannel(id) {
    const chId = String(id || '');
    const res = db.prepare('DELETE FROM channels WHERE id = ? AND is_temp = 1').run(chId);
    if (res.changes > 0) {
      db.prepare('DELETE FROM channel_permissions WHERE channel_id = ?').run(chId);
      invalidateChannelPermsCache();
      return true;
    }
    return false;
  }

  function deleteChannel(id) {
    const cur = db.prepare('SELECT is_default FROM channels WHERE id=?').get(id);
    if (!cur) return { ok: false, error: 'Channel not found.' };
    if (cur.is_default) return { ok: false, error: 'Cannot delete the default entrance channel.' };
    db.prepare('DELETE FROM channel_permissions WHERE channel_id=?').run(id);
    db.prepare('DELETE FROM channels WHERE id=?').run(id);
    invalidateChannelPermsCache();
    return { ok: true };
  }

  function reorderChannels(orderIds, serverId = null) {
    if (!Array.isArray(orderIds)) return;
    db.exec('BEGIN');
    try {
      const stmt = serverId
        ? db.prepare('UPDATE channels SET sort_order=? WHERE id=? AND server_id=?')
        : db.prepare('UPDATE channels SET sort_order=? WHERE id=?');
      let sort = 10;
      for (const id of orderIds) {
        if (serverId) stmt.run(sort, String(id), String(serverId));
        else stmt.run(sort, String(id));
        sort += 10;
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    invalidateChannelCache();
  }

  function sanitizeMainRolePerms(raw) {
    return {
      ...sanitizeRolePermissions(raw),
      ...sanitizeServerScopedPerms(raw),
    };
  }

  function createRole(payload) {
    const maxId = db.prepare('SELECT COALESCE(MAX(CAST(id AS INTEGER)), 399) AS m FROM roles').get().m;
    const id = payload.id ? String(payload.id).replace(/[^0-9a-zA-Z_-]/g, '').slice(0, 24) : String(Math.max(400, Number(maxId) + 1));
    const category = String(payload.category || 'fun');
    const scope = payload.scope === 'global' ? 'global' : 'server';
    const serverId = scope === 'global' ? '' : (String(payload.server_id || 'main').trim() || 'main');
    const iconUrl = sanitizeRoleIconUrl(payload.icon_url);
    const perms = category === 'power'
      ? (scope === 'server' && serverId !== 'main'
          ? sanitizeServerScopedPerms(payload.permissions || {})
          : sanitizeMainRolePerms(payload.permissions || {}))
      : {};
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM roles').get().m;
    const safeColor = HEX_COLOR_RE.test(String(payload.color || '').trim()) ? String(payload.color).trim() : '#8b94a3';
    db.prepare(
      'INSERT INTO roles (id, name, category, icon_key, icon_url, color, permissions_json, sort_order, scope, server_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, String(payload.name || 'New Role').slice(0, 40), category, String(payload.icon_key || '18'), iconUrl, safeColor, JSON.stringify(perms), maxSort + 1, scope, serverId);
    invalidateUserRolesCache();
    return listRoles(null, { includeHiddenGlobal: true }).find((r) => r.id === id);
  }

  function updateRole(id, patch) {
    const cur = db.prepare('SELECT * FROM roles WHERE id=?').get(id);
    if (!cur) return null;
    const category = patch.category !== undefined ? String(patch.category) : cur.category;
    const scope = cur.scope || 'server';
    const serverId = cur.server_id ?? 'main';
    const iconUrl = patch.icon_url !== undefined ? sanitizeRoleIconUrl(patch.icon_url) : (cur.icon_url || '');
    let permsJson = '{}';
    if (category === 'power') {
      const rawPerms = patch.permissions !== undefined ? patch.permissions : parseJson(cur.permissions_json, {});
      permsJson = JSON.stringify(
        scope === 'server' && serverId !== 'main'
          ? sanitizeServerScopedPerms(rawPerms)
          : sanitizeMainRolePerms(rawPerms)
      );
    }
    const nextColor = patch.color !== undefined
      ? (HEX_COLOR_RE.test(String(patch.color).trim()) ? String(patch.color).trim() : (cur.color || '#8b94a3'))
      : cur.color;
    db.prepare(
      'UPDATE roles SET name=?, category=?, color=?, icon_url=?, permissions_json=? WHERE id=?'
    ).run(
      patch.name !== undefined ? String(patch.name).slice(0, 40) : cur.name,
      category,
      nextColor,
      iconUrl,
      permsJson,
      id
    );
    invalidateUserRolesCache();
    return listRoles(null, { includeHiddenGlobal: true }).find((r) => r.id === id);
  }

  function deleteRole(id) {
    const cleanId = String(id);
    if (['72', '16', '17', 'global_owner', 'global_admin', '320', '324', '325', '326'].includes(cleanId) || cleanId.endsWith('_owner')) {
      return { ok: false, error: 'Cannot delete core or server-owner role.' };
    }
    db.prepare('DELETE FROM channel_permissions WHERE role_id=?').run(cleanId);
    db.prepare('DELETE FROM roles WHERE id=?').run(cleanId);
    invalidateChannelPermsCache();
    invalidateUserRolesCache();
    return { ok: true };
  }

  // ---------- User Blocks ----------
  function listBlockedUids(uid) {
    return db.prepare('SELECT blocked_uid FROM user_blocks WHERE blocker_uid = ? ORDER BY created_at DESC')
      .all(String(uid)).map((r) => r.blocked_uid);
  }

  function blockUser(blockerUid, blockedUid) {
    const b = String(blockerUid || '');
    const t = String(blockedUid || '');
    if (!b || !t || b === t) return listBlockedUids(b);
    db.prepare('INSERT OR IGNORE INTO user_blocks (blocker_uid, blocked_uid, created_at) VALUES (?, ?, ?)')
      .run(b, t, Date.now());
    return listBlockedUids(b);
  }

  function unblockUser(blockerUid, blockedUid) {
    const b = String(blockerUid || '');
    const t = String(blockedUid || '');
    db.prepare('DELETE FROM user_blocks WHERE blocker_uid = ? AND blocked_uid = ?').run(b, t);
    return listBlockedUids(b);
  }

  function isBlocked(uidA, uidB) {
    const a = String(uidA || '');
    const b = String(uidB || '');
    if (!a || !b) return false;
    return Boolean(
      db.prepare('SELECT 1 FROM user_blocks WHERE (blocker_uid = ? AND blocked_uid = ?) OR (blocker_uid = ? AND blocked_uid = ?) LIMIT 1')
        .get(a, b, b, a)
    );
  }

  // ---------- Friend Notes (Private per owner) ----------
  function listFriendNotes(ownerUid) {
    const out = {};
    for (const r of db.prepare('SELECT target_uid, note FROM friend_notes WHERE owner_uid = ?').all(String(ownerUid))) {
      if (r.note) out[r.target_uid] = r.note;
    }
    return out;
  }

  function setFriendNote(ownerUid, targetUid, note) {
    const o = String(ownerUid || '');
    const t = String(targetUid || '');
    if (!o || !t) return listFriendNotes(o);
    const clean = String(note || '').trim().slice(0, 300);
    if (!clean) {
      db.prepare('DELETE FROM friend_notes WHERE owner_uid = ? AND target_uid = ?').run(o, t);
    } else {
      db.prepare(`
        INSERT INTO friend_notes (owner_uid, target_uid, note, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(owner_uid, target_uid) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at
      `).run(o, t, clean, Date.now());
    }
    return listFriendNotes(o);
  }

  // ---------- User Reports ----------
  function createReport({ reporter_uid, reporter_name, target_uid, target_name, channel_id, message_id, message_excerpt, reason, server_id = 'main' }) {
    const cleanReason = String(reason || '').trim().slice(0, 400);
    if (!cleanReason) return { ok: false, error: 'Reason is required.' };
    const sid = String(server_id || 'main').trim() || 'main';
    const created_at = Date.now();
    const info = db.prepare(`
      INSERT INTO user_reports (reporter_uid, reporter_name, target_uid, target_name, channel_id, message_id, message_excerpt, reason, status, resolved_by, resolution_note, server_id, created_at, resolved_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', '', '', ?, ?, 0)
    `).run(
      String(reporter_uid || ''),
      String(reporter_name || '').slice(0, 64),
      String(target_uid || ''),
      String(target_name || '').slice(0, 64),
      String(channel_id || '').slice(0, 64),
      String(message_id || '').slice(0, 64),
      String(message_excerpt || '').slice(0, 240),
      cleanReason,
      sid,
      created_at
    );
    return { ok: true, report: db.prepare('SELECT * FROM user_reports WHERE id = ?').get(info.lastInsertRowid) };
  }

  function listReports({ status, limit = 100, server_id } = {}) {
    const lim = clampInt(limit, 1, 500, 100);
    const sid = server_id !== undefined && server_id !== null && String(server_id).trim() ? String(server_id).trim() : '';
    const where = [];
    const params = [];
    if (status && ['open', 'resolved', 'dismissed'].includes(status)) {
      where.push('status = ?');
      params.push(status);
    }
    if (sid) {
      where.push('server_id = ?');
      params.push(sid);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return db.prepare(`SELECT * FROM user_reports ${whereSql} ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, id DESC LIMIT ?`).all(...params, lim);
  }

  function resolveReport(id, resolvedBy, resolutionNote = '', status = 'resolved', serverId = null) {
    const nextStatus = status === 'dismissed' ? 'dismissed' : 'resolved';
    const numId = Number(id);
    if (!Number.isFinite(numId)) return null;
    if (serverId) {
      const res = db.prepare(`
        UPDATE user_reports SET status = ?, resolved_by = ?, resolution_note = ?, resolved_at = ? WHERE id = ? AND server_id = ?
      `).run(nextStatus, String(resolvedBy || '').slice(0, 64), String(resolutionNote || '').slice(0, 300), Date.now(), numId, String(serverId));
      if (!res.changes) return null;
    } else {
      db.prepare(`
        UPDATE user_reports SET status = ?, resolved_by = ?, resolution_note = ?, resolved_at = ? WHERE id = ?
      `).run(nextStatus, String(resolvedBy || '').slice(0, 64), String(resolutionNote || '').slice(0, 300), Date.now(), numId);
    }
    return db.prepare('SELECT * FROM user_reports WHERE id = ?').get(numId);
  }

  // ---------- Server Invites ----------
  function createInvite({ created_by, creator_name, channel_id = '', role_id = '', max_uses = 0, expires_in_mins = 0, server_id = 'main' }) {
    const code = crypto.randomBytes(12).toString('base64url');
    const sid = String(server_id || 'main').trim() || 'main';
    const now = Date.now();
    const expires_at = expires_in_mins && Number(expires_in_mins) > 0
      ? now + clampInt(expires_in_mins, 1, 525600, 1440) * 60_000
      : 0;
    const maxUses = clampInt(max_uses, 0, 10000, 0);
    db.prepare(`
      INSERT INTO server_invites (code, created_by, creator_name, channel_id, role_id, max_uses, uses, expires_at, server_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(
      code,
      String(created_by || ''),
      String(creator_name || '').slice(0, 64),
      String(channel_id || '').slice(0, 64),
      String(role_id || '').slice(0, 32),
      maxUses,
      expires_at,
      sid,
      now
    );
    return db.prepare('SELECT * FROM server_invites WHERE code = ?').get(code);
  }

  function listInvites(serverId = 'main') {
    const sid = serverId !== undefined && serverId !== null && String(serverId).trim() ? String(serverId).trim() : '';
    if (sid) {
      return db.prepare('SELECT * FROM server_invites WHERE server_id = ? ORDER BY created_at DESC LIMIT 200').all(sid);
    }
    return db.prepare('SELECT * FROM server_invites ORDER BY created_at DESC LIMIT 200').all();
  }

  function getInvite(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return null;
    const row = db.prepare('SELECT * FROM server_invites WHERE upper(code) = ?').get(clean);
    if (!row) return null;
    const now = Date.now();
    const expired = row.expires_at > 0 && row.expires_at < now;
    const exhausted = row.max_uses > 0 && row.uses >= row.max_uses;
    return { ...row, valid: !expired && !exhausted, expired, exhausted };
  }

  function revokeInvite(code) {
    const clean = String(code || '').trim().toUpperCase();
    const res = db.prepare('DELETE FROM server_invites WHERE upper(code) = ?').run(clean);
    return res.changes > 0;
  }

  function consumeInvite(code) {
    const inv = getInvite(code);
    if (!inv || !inv.valid) return null;
    db.prepare('UPDATE server_invites SET uses = uses + 1 WHERE code = ?').run(inv.code);
    return { ...inv, uses: inv.uses + 1 };
  }

  // ---------- Scheduled Announcements ----------
  function listScheduledAnnouncements() {
    return db.prepare('SELECT * FROM scheduled_announcements ORDER BY created_at DESC').all().map((r) => ({
      ...r,
      enabled: Boolean(r.enabled),
    }));
  }

  function createScheduledAnnouncement({ channel_id = 'all', message, interval_mins = 60, created_by = '' }) {
    const cleanMsg = String(message || '').trim().slice(0, 1000);
    if (!cleanMsg) return { ok: false, error: 'Announcement message is required.' };
    const id = 'sch-' + crypto.randomUUID().slice(0, 8);
    const interval = clampInt(interval_mins, 1, 10080, 60);
    const now = Date.now();
    const next_run_at = now + interval * 60_000;
    db.prepare(`
      INSERT INTO scheduled_announcements (id, channel_id, message, interval_mins, next_run_at, enabled, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, String(channel_id || 'all').slice(0, 64), cleanMsg, interval, next_run_at, String(created_by || ''), now);
    const row = db.prepare('SELECT * FROM scheduled_announcements WHERE id = ?').get(id);
    return { ok: true, announcement: { ...row, enabled: Boolean(row.enabled) } };
  }

  function toggleScheduledAnnouncement(id, enabled) {
    const row = db.prepare('SELECT * FROM scheduled_announcements WHERE id = ?').get(String(id || ''));
    if (!row) return null;
    const nextEnabled = enabled !== undefined ? (enabled ? 1 : 0) : (row.enabled ? 0 : 1);
    const nextRun = nextEnabled && row.next_run_at < Date.now()
      ? Date.now() + row.interval_mins * 60_000
      : row.next_run_at;
    db.prepare('UPDATE scheduled_announcements SET enabled = ?, next_run_at = ? WHERE id = ?').run(nextEnabled, nextRun, row.id);
    const updated = db.prepare('SELECT * FROM scheduled_announcements WHERE id = ?').get(row.id);
    return { ...updated, enabled: Boolean(updated.enabled) };
  }

  function deleteScheduledAnnouncement(id) {
    const res = db.prepare('DELETE FROM scheduled_announcements WHERE id = ?').run(String(id || ''));
    return res.changes > 0;
  }

  function getDueScheduledAnnouncements(now = Date.now()) {
    return db.prepare('SELECT * FROM scheduled_announcements WHERE enabled = 1 AND next_run_at <= ?').all(now);
  }

  function advanceScheduledAnnouncement(id, now = Date.now()) {
    const row = db.prepare('SELECT interval_mins FROM scheduled_announcements WHERE id = ?').get(String(id));
    if (!row) return;
    db.prepare('UPDATE scheduled_announcements SET next_run_at = ? WHERE id = ?').run(
      now + Math.max(1, Number(row.interval_mins) || 60) * 60_000,
      String(id)
    );
  }

  // ---------- Community Events & RSVPs ----------
  function listEvents() {
    const rsvpsByEvent = {};
    for (const r of db.prepare('SELECT event_id, uid, status, updated_at FROM event_rsvps').all()) {
      if (!rsvpsByEvent[r.event_id]) rsvpsByEvent[r.event_id] = [];
      rsvpsByEvent[r.event_id].push({ uid: r.uid, status: r.status, updated_at: r.updated_at });
    }
    return db.prepare('SELECT * FROM community_events ORDER BY starts_at ASC').all().map((e) => ({
      ...e,
      rsvps: rsvpsByEvent[e.id] || [],
    }));
  }

  function createEvent({ title, description = '', channel_id = '', starts_at, max_attendees = 0, created_by, creator_name }) {
    const cleanTitle = String(title || '').trim().slice(0, 100);
    if (!cleanTitle) return { ok: false, error: 'Event title is required.' };
    const id = 'evt-' + crypto.randomUUID().slice(0, 8);
    const startMs = Number(starts_at) > 0 ? Math.round(Number(starts_at)) : (Date.now() + 3600_000);
    const now = Date.now();
    db.prepare(`
      INSERT INTO community_events (id, title, description, channel_id, starts_at, max_attendees, created_by, creator_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      cleanTitle,
      String(description || '').slice(0, 1000),
      String(channel_id || '').slice(0, 64),
      startMs,
      clampInt(max_attendees, 0, 500, 0),
      String(created_by || ''),
      String(creator_name || '').slice(0, 64),
      now
    );
    return { ok: true, event: listEvents().find((e) => e.id === id) };
  }

  function rsvpEvent(eventId, uid, status = 'going') {
    const ev = db.prepare('SELECT * FROM community_events WHERE id = ?').get(String(eventId || ''));
    if (!ev) return { ok: false, error: 'Event not found.' };
    const cleanStatus = ['going', 'maybe', 'declined', 'none'].includes(status) ? status : 'going';
    if (cleanStatus === 'none') {
      db.prepare('DELETE FROM event_rsvps WHERE event_id = ? AND uid = ?').run(ev.id, String(uid));
    } else {
      if (cleanStatus === 'going' && ev.max_attendees > 0) {
        const curGoing = db.prepare("SELECT COUNT(*) AS c FROM event_rsvps WHERE event_id = ? AND status = 'going' AND uid != ?").get(ev.id, String(uid)).c;
        if (curGoing >= ev.max_attendees) return { ok: false, error: 'Event is full.' };
      }
      db.prepare(`
        INSERT INTO event_rsvps (event_id, uid, status, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(event_id, uid) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
      `).run(ev.id, String(uid), cleanStatus, Date.now());
    }
    return { ok: true, events: listEvents() };
  }

  function deleteEvent(eventId) {
    db.prepare('DELETE FROM event_rsvps WHERE event_id = ?').run(String(eventId || ''));
    const res = db.prepare('DELETE FROM community_events WHERE id = ?').run(String(eventId || ''));
    return res.changes > 0;
  }

  // ---------- LFG Posts ----------
  function listLfgPosts() {
    const now = Date.now();
    db.prepare('DELETE FROM lfg_posts WHERE expires_at > 0 AND expires_at < ?').run(now);
    return db.prepare('SELECT * FROM lfg_posts ORDER BY created_at DESC LIMIT 100').all().map((p) => ({
      ...p,
      members: parseJson(p.members_json, []),
    }));
  }

  function createLfgPost({ creator_uid, creator_name, title, rank_tier = 'Any', region = 'EU / IR', channel_id = '', max_slots = 6, expires_in_mins = 120 }) {
    const cleanTitle = String(title || '').trim().slice(0, 100);
    if (!cleanTitle) return { ok: false, error: 'LFG title is required.' };
    const id = 'lfg-' + crypto.randomUUID().slice(0, 8);
    const now = Date.now();
    const expires_at = now + clampInt(expires_in_mins, 10, 1440, 120) * 60_000;
    const maxSlots = clampInt(max_slots, 2, 12, 6);
    const members = [{ uid: String(creator_uid), nickname: String(creator_name || 'Player').slice(0, 32), joined_at: now }];
    db.prepare(`
      INSERT INTO lfg_posts (id, creator_uid, creator_name, title, rank_tier, region, channel_id, max_slots, members_json, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      String(creator_uid || ''),
      String(creator_name || '').slice(0, 64),
      cleanTitle,
      String(rank_tier || 'Any').slice(0, 32),
      String(region || 'EU / IR').slice(0, 32),
      String(channel_id || '').slice(0, 64),
      maxSlots,
      JSON.stringify(members),
      now,
      expires_at
    );
    return { ok: true, post: listLfgPosts().find((p) => p.id === id) };
  }

  function joinLfgPost(id, user) {
    const row = db.prepare('SELECT * FROM lfg_posts WHERE id = ?').get(String(id || ''));
    if (!row) return { ok: false, error: 'LFG post not found.' };
    const members = parseJson(row.members_json, []);
    if (members.some((m) => m.uid === user.uid)) {
      return { ok: true, posts: listLfgPosts() };
    }
    if (members.length >= row.max_slots) {
      return { ok: false, error: 'LFG group is full.' };
    }
    members.push({ uid: user.uid, nickname: String(user.nickname || 'Player').slice(0, 32), joined_at: Date.now() });
    db.prepare('UPDATE lfg_posts SET members_json = ? WHERE id = ?').run(JSON.stringify(members), row.id);
    return { ok: true, posts: listLfgPosts() };
  }

  function leaveLfgPost(id, uid) {
    const row = db.prepare('SELECT * FROM lfg_posts WHERE id = ?').get(String(id || ''));
    if (!row) return { ok: false, error: 'LFG post not found.' };
    const members = parseJson(row.members_json, []).filter((m) => m.uid !== uid);
    db.prepare('UPDATE lfg_posts SET members_json = ? WHERE id = ?').run(JSON.stringify(members), row.id);
    return { ok: true, posts: listLfgPosts() };
  }

  function closeLfgPost(id, actorUid, isAdmin) {
    const row = db.prepare('SELECT * FROM lfg_posts WHERE id = ?').get(String(id || ''));
    if (!row) return { ok: false, error: 'LFG post not found.' };
    if (row.creator_uid !== actorUid && !isAdmin) return { ok: false, error: 'Only the creator or an admin can close this LFG.' };
    db.prepare('DELETE FROM lfg_posts WHERE id = ?').run(row.id);
    return { ok: true, posts: listLfgPosts() };
  }

  // ---------- Soundboard Clips ----------
  function listSoundboardClips() {
    return db.prepare('SELECT * FROM soundboard_clips ORDER BY category ASC, created_at ASC').all();
  }

  function createSoundboardClip({ name, category = 'Custom', synth_key = '', audio_url = '', created_by = 'system' }) {
    const cleanName = String(name || '').trim().slice(0, 48);
    if (!cleanName) return { ok: false, error: 'Clip name is required.' };
    const cleanAudio = String(audio_url || '').trim();
    const cleanSynth = String(synth_key || '').trim().slice(0, 32);
    if (!cleanAudio && !cleanSynth) return { ok: false, error: 'Provide an audio URL or synth key.' };
    if (cleanAudio && !/^\.\/uploads\/[a-f0-9-]{8,64}\.(ogg|mp3|webm|mp4)$/i.test(cleanAudio)) {
      return { ok: false, error: 'Invalid soundboard audio URL.' };
    }
    const id = 'snd-' + crypto.randomUUID().slice(0, 8);
    const created_at = Date.now();
    db.prepare(`
      INSERT INTO soundboard_clips (id, name, category, synth_key, audio_url, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, cleanName, String(category || 'Custom').slice(0, 32), cleanSynth, cleanAudio, String(created_by || ''), created_at);
    return { ok: true, clip: db.prepare('SELECT * FROM soundboard_clips WHERE id = ?').get(id) };
  }

  function deleteSoundboardClip(id) {
    const res = db.prepare('DELETE FROM soundboard_clips WHERE id = ?').run(String(id || ''));
    return res.changes > 0;
  }

  // ---------- Recovery Code (HMAC-SHA256 blind index + scrypt with legacy cap) ----------
  function getRecoveryHmacSecret() {
    const row = db.prepare("SELECT value FROM server_config WHERE key = '_recovery_hmac_secret'").get();
    if (row && row.value) return row.value;
    const secret = crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT OR IGNORE INTO server_config (key, value) VALUES ('_recovery_hmac_secret', ?)").run(secret);
    const check = db.prepare("SELECT value FROM server_config WHERE key = '_recovery_hmac_secret'").get();
    return check ? check.value : secret;
  }

  function recoveryLookupKey(code) {
    return crypto.createHmac('sha256', getRecoveryHmacSecret()).update(String(code)).digest('hex');
  }

  function hashRecoveryCode(code) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(code), salt, 32).toString('hex');
    return `scrypt$${salt}$${derived}`;
  }

  function verifyRecoveryCode(code, stored) {
    if (!stored) return false;
    if (stored.startsWith('scrypt$')) {
      const parts = stored.split('$');
      if (parts.length !== 3) return false;
      const [, salt, expectedHex] = parts;
      if (!salt || !expectedHex) return false;
      const actual = crypto.scryptSync(String(code), salt, 32);
      const expected = Buffer.from(expectedHex, 'hex');
      if (actual.length !== expected.length) return false;
      return crypto.timingSafeEqual(actual, expected);
    }
    if (!stored.includes(':')) return false;
    const [salt, expectedHex] = stored.split(':');
    if (!salt || !expectedHex) return false;
    const actualHex = crypto.createHash('sha256').update(`${salt}:${String(code)}`).digest('hex');
    const a = Buffer.from(actualHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  function setRecoveryCodeHash(uid, recoveryCode) {
    const clean = String(recoveryCode || '').trim();
    if (clean.length < 6) return { ok: false, error: 'Recovery code must be at least 6 characters.' };
    const stored = hashRecoveryCode(clean);
    const lookup = recoveryLookupKey(clean);
    db.prepare('UPDATE users SET recovery_code_hash = ?, recovery_lookup = ? WHERE uid = ?').run(stored, lookup, String(uid));
    return { ok: true };
  }

  function findUserByRecoveryCode(recoveryCode) {
    const clean = String(recoveryCode || '').trim();
    if (clean.length < 6) return null;
    const lookup = recoveryLookupKey(clean);
    const indexed = db.prepare("SELECT uid, nickname, recovery_code_hash FROM users WHERE recovery_lookup = ?").all(lookup);
    for (const row of indexed) {
      if (verifyRecoveryCode(clean, row.recovery_code_hash)) {
        return { uid: row.uid, nickname: row.nickname };
      }
    }
    // Bounded legacy fallback for pre-migration rows lacking recovery_lookup (max 20 rows prevents event-loop DoS)
    const legacy = db.prepare("SELECT uid, nickname, recovery_code_hash FROM users WHERE recovery_lookup = '' AND recovery_code_hash != '' LIMIT 20").all();
    for (const row of legacy) {
      if (verifyRecoveryCode(clean, row.recovery_code_hash)) {
        db.prepare('UPDATE users SET recovery_lookup = ? WHERE uid = ?').run(lookup, row.uid);
        return { uid: row.uid, nickname: row.nickname };
      }
    }
    return null;
  }

  // ---------- Presence & Activity + Force Rename ----------
  function updateUserPresence(uid, statusMode, activity) {
    const cur = db.prepare('SELECT status_mode, activity_json FROM users WHERE uid = ?').get(String(uid));
    if (!cur) return null;
    const nextStatus = statusMode !== undefined && ['online', 'idle', 'dnd', 'invisible'].includes(statusMode)
      ? statusMode
      : cur.status_mode;
    let nextActivityJson = cur.activity_json || '{}';
    if (activity !== undefined) {
      if (!activity || typeof activity !== 'object') {
        nextActivityJson = '{}';
      } else {
        const cleanAct = {
          type: String(activity.type || '').slice(0, 24),
          name: String(activity.name || '').slice(0, 80),
          detail: String(activity.detail || '').slice(0, 120),
          started_at: Number(activity.started_at || 0) || 0,
        };
        nextActivityJson = cleanAct.name || cleanAct.type ? JSON.stringify(cleanAct) : '{}';
      }
    }
    db.prepare('UPDATE users SET status_mode = ?, activity_json = ? WHERE uid = ?').run(nextStatus, nextActivityJson, String(uid));
    return {
      status_mode: nextStatus,
      activity: parseJson(nextActivityJson, {}),
    };
  }

  function forceRenameUser(uid, newNickname) {
    const clean = normalizeNickname(newNickname);
    if (!clean || clean.length < 2) return null;
    const exists = db.prepare('SELECT uid FROM users WHERE uid = ?').get(String(uid));
    if (!exists) return null;
    const unique = isNicknameTaken(clean, String(uid)) ? makeUniqueNickname(clean) : clean;
    db.prepare('UPDATE users SET nickname = ? WHERE uid = ?').run(unique, String(uid));
    return getUser(String(uid));
  }

  // ---------- SQLite Backups (VACUUM INTO + PRAGMA integrity_check) ----------
  function verifyBackup(filePath) {
    let testDb;
    try {
      testDb = new DatabaseSync(filePath, { readOnly: true });
      const row = testDb.prepare('PRAGMA integrity_check').get();
      const ok = Boolean(row && (row.integrity_check === 'ok' || Object.values(row)[0] === 'ok'));
      return { ok, detail: ok ? 'ok' : JSON.stringify(row) };
    } catch (e) {
      return { ok: false, detail: e?.message || 'integrity_check failed' };
    } finally {
      try { testDb?.close(); } catch {}
    }
  }

  function createBackup(backupsDir, label = 'manual') {
    fs.mkdirSync(backupsDir, { recursive: true });
    const safeLabel = String(label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'manual';
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `backup-${ts}-${safeLabel}.sqlite`;
    const fullPath = path.join(backupsDir, filename);
    const escapedPath = fullPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escapedPath}';`);
    const check = verifyBackup(fullPath);
    if (!check.ok) {
      try { fs.unlinkSync(fullPath); } catch {}
      return { ok: false, error: `Backup integrity check failed: ${check.detail}` };
    }
    const stat = fs.statSync(fullPath);
    return {
      ok: true,
      backup: {
        filename,
        size: stat.size,
        created_at: stat.mtimeMs,
        integrity: 'ok',
      },
    };
  }

  function listBackups(backupsDir) {
    if (!fs.existsSync(backupsDir)) return [];
    const files = fs.readdirSync(backupsDir)
      .filter((f) => /^backup-[a-zA-Z0-9._-]+\.(sqlite|db)$/.test(f))
      .map((filename) => {
        const full = path.join(backupsDir, filename);
        const stat = fs.statSync(full);
        return { filename, size: stat.size, created_at: Math.round(stat.mtimeMs) };
      })
      .sort((a, b) => b.created_at - a.created_at);
    return files;
  }

  function deleteBackup(backupsDir, filename) {
    const clean = path.basename(String(filename || ''));
    if (!/^backup-[a-zA-Z0-9._-]+\.(sqlite|db)$/.test(clean)) return false;
    const full = path.join(backupsDir, clean);
    if (!isInsideDir(backupsDir, full) || !fs.existsSync(full)) return false;
    fs.unlinkSync(full);
    return true;
  }

  function pruneBackups(backupsDir, keepCount = 14) {
    const list = listBackups(backupsDir);
    let removed = 0;
    for (let i = keepCount; i < list.length; i++) {
      if (deleteBackup(backupsDir, list[i].filename)) removed++;
    }
    return removed;
  }

  function restoreBackup(backupsDir, filename, targetDbPath) {
    const clean = path.basename(String(filename || ''));
    if (!/^backup-[a-zA-Z0-9._-]+\.(sqlite|db)$/.test(clean)) {
      return { ok: false, error: 'Invalid backup filename.' };
    }
    const full = path.join(backupsDir, clean);
    if (!isInsideDir(backupsDir, full) || !fs.existsSync(full)) {
      return { ok: false, error: 'Backup file not found.' };
    }
    const check = verifyBackup(full);
    if (!check.ok) {
      return { ok: false, error: `Backup failed integrity check: ${check.detail}` };
    }
    // Create a safety backup before overwriting
    try { createBackup(backupsDir, 'pre-restore'); } catch {}
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {}
    const restoreStage = `${targetDbPath}.restore_tmp`;
    fs.copyFileSync(full, restoreStage);
    return { ok: true, staged_path: restoreStage, filename: clean };
  }

  function listCustomEmojis(serverId = 'main') {
    const sid = serverId !== undefined && serverId !== null && String(serverId).trim() ? String(serverId).trim() : '';
    if (sid) {
      return db.prepare('SELECT id, name, kind, url, created_by, server_id, created_at FROM custom_emojis WHERE server_id = ? ORDER BY kind ASC, name ASC').all(sid);
    }
    return db.prepare('SELECT id, name, kind, url, created_by, server_id, created_at FROM custom_emojis ORDER BY kind ASC, name ASC').all();
  }

  function addCustomEmoji({ name, kind = 'emoji', url, created_by = '', server_id = 'main' }) {
    const cleanName = String(name || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24);
    const cleanKind = kind === 'sticker' ? 'sticker' : 'emoji';
    const cleanUrl = String(url || '').trim();
    const sid = String(server_id || 'main').trim() || 'main';
    if (!cleanName || cleanName.length < 2) return { ok: false, error: 'Name must be 2–24 letters, numbers, or underscores.' };
    if (!cleanUrl) return { ok: false, error: 'Missing uploaded image URL.' };
    const exists = db.prepare('SELECT id FROM custom_emojis WHERE name = ? COLLATE NOCASE').get(cleanName);
    if (exists) return { ok: false, error: `:${cleanName}: already exists.` };
    const id = 'em-' + crypto.randomUUID().slice(0, 12);
    const created_at = Date.now();
    db.prepare('INSERT INTO custom_emojis (id, name, kind, url, created_by, server_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, cleanName, cleanKind, cleanUrl, String(created_by || ''), sid, created_at);
    return { ok: true, emoji: { id, name: cleanName, kind: cleanKind, url: cleanUrl, created_by: String(created_by || ''), server_id: sid, created_at } };
  }

  function deleteCustomEmoji(id, serverId = null) {
    const info = serverId
      ? db.prepare('DELETE FROM custom_emojis WHERE id = ? AND server_id = ?').run(String(id || ''), String(serverId))
      : db.prepare('DELETE FROM custom_emojis WHERE id = ?').run(String(id || ''));
    return info.changes > 0;
  }

  // -------- Statistics & Telemetry (Constructor-only analytics) --------
  const FEEDBACK_ALLOWED_TAGS = new Set([
    'great_audio', 'lag', 'robot_voice', 'disconnect', 'echo', 'quiet_mic', 'screen_lag',
  ]);
  const VOICE_DISCONNECT_REASONS = new Set(['leave', 'kicked', 'network_drop', 'server_switch', 'server_restart']);

  function computeVoiceQualityScore({ avg_rtt_ms = 0, avg_loss_pct = 0, avg_jitter_ms = 0, disconnect_reason = 'leave' }) {
    let score = 100;
    if (avg_rtt_ms > 60) score -= Math.min(40, (avg_rtt_ms - 60) * 0.2);
    if (avg_loss_pct > 1) score -= Math.min(45, (avg_loss_pct - 1) * 5);
    if (avg_jitter_ms > 20) score -= Math.min(25, (avg_jitter_ms - 20) * 0.5);
    if (disconnect_reason === 'network_drop') score -= 20;
    return Math.max(0, Math.min(100, Math.round(score)));
  }

  function openUserSession({ uid, server_id = 'main', client_type = 'desktop' } = {}) {
    if (!uid) return null;
    const id = `us_${crypto.randomBytes(12).toString('hex')}`;
    const now = Date.now();
    const cleanType = client_type === 'web' ? 'web' : 'desktop';
    db.prepare(
      'INSERT INTO user_sessions (id, uid, server_id, client_type, started_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, String(uid), String(server_id || 'main'), cleanType, now);
    return id;
  }

  function updateUserSessionPing(sessionId, { ping_ms, server_id, had_lag_spike } = {}) {
    if (!sessionId) return false;
    const row = db.prepare(
      'SELECT avg_ping_ms, max_ping_ms, ping_samples, server_id, had_lag_spike FROM user_sessions WHERE id = ?'
    ).get(String(sessionId));
    if (!row) return false;
    let avg = Number(row.avg_ping_ms || 0);
    let max = Number(row.max_ping_ms || 0);
    let samples = Number(row.ping_samples || 0);
    if (typeof ping_ms === 'number' && Number.isFinite(ping_ms) && ping_ms >= 0) {
      const clamped = Math.min(10000, ping_ms);
      avg = ((avg * samples) + clamped) / (samples + 1);
      max = Math.max(max, clamped);
      samples += 1;
    }
    const nextServerId = server_id ? String(server_id) : String(row.server_id || 'main');
    const nextLag = (row.had_lag_spike || had_lag_spike) ? 1 : 0;
    db.prepare(
      'UPDATE user_sessions SET avg_ping_ms = ?, max_ping_ms = ?, ping_samples = ?, server_id = ?, had_lag_spike = ? WHERE id = ?'
    ).run(avg, max, samples, nextServerId, nextLag, String(sessionId));
    return true;
  }

  function closeUserSession(sessionId) {
    if (!sessionId) return false;
    const row = db.prepare('SELECT started_at, ended_at FROM user_sessions WHERE id = ?').get(String(sessionId));
    if (!row || row.ended_at > 0) return false;
    const endedAt = Date.now();
    const durationSec = Math.max(0, Math.round((endedAt - Number(row.started_at || endedAt)) / 1000));
    db.prepare('UPDATE user_sessions SET ended_at = ?, duration_sec = ? WHERE id = ? AND ended_at = 0')
      .run(endedAt, durationSec, String(sessionId));
    return true;
  }

  function openVoiceSession({ uid, server_id = 'main', channel_id, transport = 'sfu' } = {}) {
    if (!uid || !channel_id) return null;
    const id = `vs_${crypto.randomBytes(12).toString('hex')}`;
    const now = Date.now();
    const cleanTransport = transport === 'p2p' || transport === 'mesh' ? 'p2p' : 'sfu';
    db.prepare(
      'INSERT INTO voice_sessions (id, uid, server_id, channel_id, transport, started_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, String(uid), String(server_id || 'main'), String(channel_id), cleanTransport, now);
    return id;
  }

  function updateVoiceSessionTelemetry(sessionId, { rtt_ms, loss_pct, jitter_ms, had_screen_share, transport } = {}) {
    if (!sessionId) return false;
    const row = db.prepare(
      'SELECT avg_rtt_ms, p95_rtt_ms, avg_loss_pct, avg_jitter_ms, telemetry_samples, had_screen_share, transport, disconnect_reason, quality_score FROM voice_sessions WHERE id = ?'
    ).get(String(sessionId));
    if (!row) return false;
    let avgRtt = Number(row.avg_rtt_ms || 0);
    let p95Rtt = Number(row.p95_rtt_ms || 0);
    let avgLoss = Number(row.avg_loss_pct || 0);
    let avgJitter = Number(row.avg_jitter_ms || 0);
    let samples = Number(row.telemetry_samples || 0);
    const hasMetrics =
      (typeof rtt_ms === 'number' && Number.isFinite(rtt_ms)) ||
      (typeof loss_pct === 'number' && Number.isFinite(loss_pct)) ||
      (typeof jitter_ms === 'number' && Number.isFinite(jitter_ms));
    let quality = Number(row.quality_score ?? 100);
    if (hasMetrics) {
      const rtt = typeof rtt_ms === 'number' && Number.isFinite(rtt_ms) ? Math.max(0, Math.min(10000, rtt_ms)) : avgRtt;
      const loss = typeof loss_pct === 'number' && Number.isFinite(loss_pct) ? Math.max(0, Math.min(100, loss_pct)) : avgLoss;
      const jitter = typeof jitter_ms === 'number' && Number.isFinite(jitter_ms) ? Math.max(0, Math.min(5000, jitter_ms)) : avgJitter;
      avgRtt = ((avgRtt * samples) + rtt) / (samples + 1);
      p95Rtt = Math.max(p95Rtt, rtt);
      avgLoss = ((avgLoss * samples) + loss) / (samples + 1);
      avgJitter = ((avgJitter * samples) + jitter) / (samples + 1);
      samples += 1;
      quality = computeVoiceQualityScore({
        avg_rtt_ms: avgRtt,
        avg_loss_pct: avgLoss,
        avg_jitter_ms: avgJitter,
        disconnect_reason: row.disconnect_reason,
      });
    }
    const nextShare = (row.had_screen_share || had_screen_share) ? 1 : 0;
    const nextTransport = (transport === 'p2p' || transport === 'mesh' || transport === 'sfu')
      ? (transport === 'mesh' ? 'p2p' : transport)
      : String(row.transport || 'sfu');
    db.prepare(
      'UPDATE voice_sessions SET avg_rtt_ms = ?, p95_rtt_ms = ?, avg_loss_pct = ?, avg_jitter_ms = ?, telemetry_samples = ?, had_screen_share = ?, transport = ?, quality_score = ? WHERE id = ?'
    ).run(avgRtt, p95Rtt, avgLoss, avgJitter, samples, nextShare, nextTransport, quality, String(sessionId));
    return true;
  }

  function closeVoiceSession(sessionId, { disconnect_reason = 'leave' } = {}) {
    if (!sessionId) return false;
    const row = db.prepare(
      'SELECT started_at, ended_at, avg_rtt_ms, avg_loss_pct, avg_jitter_ms, quality_score FROM voice_sessions WHERE id = ?'
    ).get(String(sessionId));
    if (!row || row.ended_at > 0) return false;
    const endedAt = Date.now();
    const durationSec = Math.max(0, Math.round((endedAt - Number(row.started_at || endedAt)) / 1000));
    const reason = VOICE_DISCONNECT_REASONS.has(String(disconnect_reason)) ? String(disconnect_reason) : 'leave';
    const baseScore = Number(row.quality_score ?? 100);
    const finalScore = reason === 'network_drop' ? Math.max(0, Math.round(baseScore - 20)) : Math.max(0, Math.min(100, Math.round(baseScore)));
    db.prepare(
      'UPDATE voice_sessions SET ended_at = ?, duration_sec = ?, disconnect_reason = ?, quality_score = ? WHERE id = ? AND ended_at = 0'
    ).run(endedAt, durationSec, reason, finalScore, String(sessionId));
    return true;
  }

  function recordHealthSnapshot({
    online_users = 0,
    voice_users = 0,
    sfu_users = 0,
    host_cpu_pct = 0,
    host_tx_mbps = 0,
    host_mem_avail_mb = 0,
    sfu_shed_active = 0,
    shed_rooms = 0,
    lag_event = 0,
  } = {}) {
    const now = Date.now();
    db.prepare(
      `INSERT OR REPLACE INTO server_health_snapshots
        (ts, online_users, voice_users, sfu_users, host_cpu_pct, host_tx_mbps, host_mem_avail_mb, sfu_shed_active, shed_rooms, lag_event)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      now,
      Math.max(0, Math.round(Number(online_users) || 0)),
      Math.max(0, Math.round(Number(voice_users) || 0)),
      Math.max(0, Math.round(Number(sfu_users) || 0)),
      Math.max(0, Number(host_cpu_pct) || 0),
      Math.max(0, Number(host_tx_mbps) || 0),
      Math.max(0, Number(host_mem_avail_mb) || 0),
      sfu_shed_active ? 1 : 0,
      Math.max(0, Math.round(Number(shed_rooms) || 0)),
      lag_event ? 1 : 0,
    );
    const cutoff = now - (90 * 86400 * 1000);
    db.prepare('DELETE FROM server_health_snapshots WHERE ts < ?').run(cutoff);
    return now;
  }

  function addServerFeedback({ uid, server_id = 'main', voice_session_id = '', rating, tags = [], comment = '' } = {}) {
    if (!uid) return { ok: false, error: 'Missing user id.' };
    const r = Number(rating);
    if (!Number.isInteger(r) || r < 1 || r > 5) {
      return { ok: false, error: 'Rating must be an integer between 1 and 5.' };
    }
    const cleanTags = [];
    if (Array.isArray(tags)) {
      const seen = new Set();
      for (const raw of tags) {
        const t = String(raw || '').trim();
        if (FEEDBACK_ALLOWED_TAGS.has(t) && !seen.has(t)) {
          seen.add(t);
          cleanTags.push(t);
        }
      }
    }
    const cleanComment = String(comment || '').trim().slice(0, 300);
    const info = db.prepare(
      'INSERT INTO server_feedback (uid, server_id, voice_session_id, rating, tags_json, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      String(uid),
      String(server_id || 'main'),
      String(voice_session_id || '').slice(0, 64),
      r,
      JSON.stringify(cleanTags),
      cleanComment,
      Date.now(),
    );
    return { ok: true, id: Number(info.lastInsertRowid) };
  }

  return {
    listCustomEmojis,
    addCustomEmoji,
    deleteCustomEmoji,
    openUserSession,
    updateUserSessionPing,
    closeUserSession,
    openVoiceSession,
    updateVoiceSessionTelemetry,
    closeVoiceSession,
    recordHealthSnapshot,
    addServerFeedback,
    db,
    hashPassword,
    verifyPassword,
    verifyChannelPassword,
    logAudit,
    getServerConfig,
    updateServerConfig,
    getBotConfig,
    updateBotConfig,
    listChannelPermissions,
    setChannelPermissions,
    evaluateChannelPerm,
    listRoles,
    isGlobalOwner,
    isGlobalAdmin,
    isServerOwner,
    getServerPermissions,
    hasServerPerm,
    setGlobalRole,
    listServers,
    listUserServers,
    listPublicServers,
    getServer,
    createServer,
    updateServerGlobal,
    updateServerOwnerConfig,
    deleteServer,
    joinServer,
    leaveServer,
    isServerMember,
    listServerMembers,
    getServerUploadUsageBytes,
    createServerBan,
    listServerBans,
    unbanServerBan,
    isServerBanned,
    getServerMember,
    setServerMemberVoiceMod,
    getChannelById,
    listChannels,
    getChannelPasswordHash,
    getUser,
    getUserRoles,
    getUserPermissions,
    getUserPowerProfile,
    listUsers,
    listSeedTestUsers,
    isNicknameTaken,
    makeUniqueNickname,
    hasUserKey,
    addUserKey,
    listUserKeys,
    revokeUserKey,
    setUserPassword,
    setWebsiteLinked,
    verifyUserLogin,
    upsertUserOnAuth,
    updateProfile,
    validateAndSetRoles,
    setUserVip,
    setUserVoiceModeration,
    updateUserPresence,
    forceRenameUser,
    getChannelMessages,
    getMessageById,
    searchMessages,
    getChannelPins,
    getAllPinsByChannel,
    addMessage,
    editMessage,
    deleteMessage,
    purgeMessages,
    toggleReaction,
    togglePin,
    getChannelBannerCard,
    setChannelBannerCard,
    voteChannelPoll,
    toggleBannerSignup,
    getChannelWidgetState,
    getAllWidgetStates,
    areFriends,
    listFriends,
    listFriendRequests,
    createFriendRequest,
    nextFriendCode,
    respondFriendRequest,
    removeFriend,
    listBlockedUids,
    blockUser,
    unblockUser,
    isBlocked,
    listFriendNotes,
    setFriendNote,
    createReport,
    listReports,
    resolveReport,
    createInvite,
    listInvites,
    getInvite,
    revokeInvite,
    consumeInvite,
    listScheduledAnnouncements,
    createScheduledAnnouncement,
    toggleScheduledAnnouncement,
    deleteScheduledAnnouncement,
    getDueScheduledAnnouncements,
    advanceScheduledAnnouncement,
    listEvents,
    createEvent,
    rsvpEvent,
    deleteEvent,
    listLfgPosts,
    createLfgPost,
    joinLfgPost,
    leaveLfgPost,
    closeLfgPost,
    listSoundboardClips,
    createSoundboardClip,
    deleteSoundboardClip,
    setRecoveryCodeHash,
    findUserByRecoveryCode,
    createBackup,
    listBackups,
    deleteBackup,
    pruneBackups,
    verifyBackup,
    restoreBackup,
    checkBan,
    createBan,
    removeBan,
    listBans,
    listAudit,
    queryAudit,
    createModerationCase,
    listModerationCases,
    exportServerTemplate,
    importServerTemplate,
    getDbCounts,
    getChannelServerId,
    createChannel,
    updateChannel,
    cloneChannel,
    createAutoExpandChannel,
    createTempChannel,
    deleteTempChannel,
    deleteChannel,
    reorderChannels,
    createRole,
    updateRole,
    deleteRole,
    isUserVip,
    deleteUserAccount,
    hasUserRecord,
    pruneStalePasswordlessAccountsByIp,
    recordUploadMeta,
    getUserUploadBytes,
    getBotAudioBytes,
    deleteUploadMeta,
    listExpiredTempUploads,
    ensureUploadTempExpiry,
    getUploadMeta,
    addUserConnectedSeconds,
    getUserLifetimeSeconds,
  };
}
