// Native DeadlockPersian Bot Engine
// Zero external dependencies — replaces SinusBot scripts natively inside voice-server:
//   - dlp-bridge.js  (chat commands, OTP hub login, rank sync, CCM match room manager)
//   - welcome.js     (first-connect DM or poke greeting)
//   - advertising.js (rotating timed announcements to #all)
//   - sticky-channel.js (snaps virtual bots back to home channel after 1.5s)
//   - followme.js    (DLP Bot follows configured UIDs across voice rooms)
//   - rememberChannel.js (tracks last known channel per user UID in-memory)

import crypto from 'node:crypto';
import { GROUP_NAMES, RANK_IDS, TS3_BOTS } from './lib/ts3-catalog.mjs';

const BOT_UID = 'bot:dlp';
const BOT_NAME = 'DLP Bot';
const OTP_CALLBACK_URL = process.env.DLP_OTP_CALLBACK_URL || 'http://127.0.0.1:48080/api/auth/ts/bot-callback';
const WEBSITE_TS_API_BASE = (process.env.DLP_WEBSITE_TS_API_URL || 'https://deadlockpersian.ir/api/teamspeak').replace(/\/+$/, '');
const WEBSITE_TS_BOT_KEY = (process.env.DLP_TS_BOT_KEY || '').trim();
const WEBSITE_SITE_API_KEY = (process.env.DLP_SITE_API_KEY || '').trim();
const WEBSITE_SITE_BASE_URL = (process.env.DLP_SITE_URL || 'https://deadlockpersian.ir').replace(/\/+$/, '');
const BOT_SECRET = (process.env.DLP_BOT_SECRET || '').trim();
const OTP_MAX_FAILS = 5;
const OTP_WINDOW_MS = 10 * 60 * 1000;
const CMD_COOLDOWN_MS = 1200;
const STICKY_SNAP_MS = 1500;
const CCM_WAITING_ROOM_ID = '60';
const MAX_REMEMBERED_CHANNELS = 5000;

function dmKey(a, b) {
  return a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`;
}

function parseDmChannel(chId) {
  const s = String(chId || '');
  if (!s.startsWith('dm:')) return null;
  const tokens = s.slice(3).match(/bot:[^:]+|[^:]+/g);
  return tokens && tokens.length === 2 ? tokens : null;
}

function sanitizeMatchId(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
}

function formatUptime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${rem}s`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

export function createBotEngine({
  store,
  clients,
  broadcast,
  presenceSnapshot,
  isAdminUser,
  hasPerm,
  fetchSteamRank,
  moveHumanToChannel,
  startedAt,
}) {
  // Per-bot runtime state (virtual presence only — NEVER inserted into `clients` Map)
  const bots = new Map();
  const dmAutoReplyCooldown = new Map();

  function syncBotsFromConfig() {
    const cfg = getConfig();
    const profiles = cfg.bot_profiles || {};
    const keepIds = new Set(Object.keys(profiles));
    for (const id of [...bots.keys()]) {
      if (!keepIds.has(id)) {
        clearSnapTimer(bots.get(id));
        bots.delete(id);
      }
    }
    for (const [id, p] of Object.entries(profiles)) {
      const prev = bots.get(id);
      const prevHome = prev?.homeCid;
      if (prev) {
        prev.name = p.name;
        prev.role = p.role;
        prev.homeCid = String(p.home_cid);
        prev.statusText = p.status_text || 'Ready';
        prev.mode = p.status_text || 'Ready';
        prev.fn = p.fn || 'utility';
        prev.manualOnline = Boolean(p.enabled);
        prev.sticky = p.sticky !== false;
        prev.follow = Boolean(p.follow);
        prev.prioritySpeaker = Boolean(p.priority_speaker);
        prev.muted = Boolean(p.muted);
        prev.deafened = Boolean(p.deafened);
        prev.commandsEnabled = Boolean(p.commands_enabled);
        prev.dmAutoReply = String(p.dm_auto_reply || '');
        prev.avatarKind = p.avatar_kind || 'hero';
        prev.avatarValue = p.avatar_value || '23';
        prev.isCustom = Boolean(p.is_custom);
        if (prevHome !== prev.homeCid && !prev.followingUid && prev.sticky) {
          prev.channelId = prev.homeCid;
        }
      } else {
        bots.set(id, {
          id,
          uid: `bot:${id}`,
          name: p.name,
          role: p.role,
          homeCid: String(p.home_cid),
          channelId: String(p.home_cid),
          ping: '2 ms',
          statusText: p.status_text || 'Ready',
          mode: p.status_text || 'Ready',
          fn: p.fn || 'utility',
          loop: p.fn === 'music',
          manualOnline: Boolean(p.enabled),
          sticky: p.sticky !== false,
          follow: Boolean(p.follow),
          prioritySpeaker: Boolean(p.priority_speaker),
          muted: Boolean(p.muted),
          deafened: Boolean(p.deafened),
          commandsEnabled: Boolean(p.commands_enabled),
          dmAutoReply: String(p.dm_auto_reply || ''),
          avatarKind: p.avatar_kind || 'hero',
          avatarValue: p.avatar_value || '23',
          isCustom: Boolean(p.is_custom),
          snapTimer: null,
          followingUid: null,
        });
      }
    }
  }
  syncBotsFromConfig();

  // Remember last channel per user UID (rememberChannel.js behavior)
  const rememberedChannels = new Map();
  // Rate-limit maps
  const cmdCooldownMap = new Map();
  const otpFailMap = new Map();
  const rankSyncInFlight = new Set();
  // Advertising timer state
  let adsTimer = null;
  let adsIndex = 0;

  function pruneMaps() {
    const now = Date.now();
    for (const [k, ts] of cmdCooldownMap.entries()) {
      if (now - ts > 60_000) cmdCooldownMap.delete(k);
    }
    for (const [k, arr] of otpFailMap.entries()) {
      const kept = arr.filter((t) => now - t < OTP_WINDOW_MS);
      if (kept.length === 0) otpFailMap.delete(k);
      else otpFailMap.set(k, kept);
    }
  }
  const pruneInterval = setInterval(pruneMaps, 5 * 60_000);
  pruneInterval.unref?.();

  function getConfig() {
    return store.getBotConfig();
  }

  function isBotEnabledGlobal() {
    return getConfig().bot_bots_enabled === '1';
  }

  function getFollowUidSet() {
    const raw = getConfig().bot_follow_uids || '';
    return new Set(
      raw
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }

  function getEffectiveOnline(bot) {
    return isBotEnabledGlobal() && Boolean(bot.manualOnline);
  }

  function getChannelFast(chId) {
    const id = String(chId || '').trim();
    if (!id) return null;
    if (typeof store.getChannelById === 'function') return store.getChannelById(id);
    return store.listChannels('main').find((c) => c.id === id) || null;
  }

  function isValidMainVoiceChannel(chId) {
    const ch = getChannelFast(chId);
    return Boolean(ch && (ch.server_id || 'main') === 'main' && ch.kind === 'voice');
  }

  function resolveBotChannelId(bot) {
    if (bot.channelId && getChannelFast(bot.channelId)) return bot.channelId;
    if (bot.homeCid && getChannelFast(bot.homeCid)) return bot.homeCid;
    const fallback = store.listChannels('main').find((c) => c.is_default && c.kind === 'voice')?.id
      || store.listChannels('main').find((c) => c.kind === 'voice')?.id
      || bot.homeCid;
    return String(fallback || '');
  }

  function listBots() {
    const channels = new Map(store.listChannels().map((c) => [c.id, c.name]));
    const musicMap = getConfig().bot_music || {};
    return [...bots.values()].map((b) => {
      const music = musicMap[b.id] || null;
      const isPlaying = Boolean(getEffectiveOnline(b) && music && music.enabled && music.track_url);
      return {
        id: b.id,
        uid: b.uid,
        name: b.name,
        role: b.role,
        cid: b.channelId,
        home_cid: b.homeCid,
        ch: channels.get(b.channelId) || b.channelId,
        ping: b.ping,
        mode: isPlaying ? (music.loop ? '24/7 Loop' : 'Playing') : (b.statusText || b.mode),
        status_text: b.statusText || b.mode,
        fn: b.fn || 'utility',
        loop: music ? Boolean(music.loop) : b.loop,
        online: getEffectiveOnline(b),
        enabled: Boolean(b.manualOnline),
        sticky: Boolean(b.sticky),
        follow: Boolean(b.follow),
        priority_speaker: Boolean(b.prioritySpeaker),
        muted: Boolean(b.muted),
        deafened: Boolean(b.deafened),
        commands_enabled: Boolean(b.commandsEnabled),
        dm_auto_reply: b.dmAutoReply || '',
        avatar_kind: b.avatarKind || 'hero',
        avatar_value: b.avatarValue || '23',
        is_custom: Boolean(b.isCustom),
        following_uid: b.followingUid || null,
        is_bot: true,
        music,
      };
    });
  }

  function getPresenceEntries() {
    if (!isBotEnabledGlobal()) return [];
    const musicMap = getConfig().bot_music || {};
    const list = [];
    for (const b of bots.values()) {
      if (!b.manualOnline) continue;
      const music = musicMap[b.id] || null;
      const isPlaying = Boolean(music && music.enabled && music.track_url);
      const validChannelId = resolveBotChannelId(b);
      if (validChannelId && validChannelId !== b.channelId) {
        b.channelId = validChannelId;
        b.followingUid = null;
      }
      list.push({
        uid: b.uid,
        nickname: b.name,
        channel_id: validChannelId,
        muted: Boolean(b.muted),
        deafened: Boolean(b.deafened),
        afk: false,
        speaking: isPlaying,
        client_type: 'bot',
        connected_at: startedAt,
        priority_speaker: Boolean(b.prioritySpeaker),
        priority_active: false,
        server_muted: false,
        server_deafened: false,
        timeout_until: 0,
        status_mode: 'online',
        activity: { type: 'bot', name: b.followingUid ? 'Following' : (isPlaying ? (music.loop ? '24/7 Loop' : 'Playing') : (b.statusText || b.mode)) },
        is_bot: true,
        bot_id: b.id,
        bot_role: b.role,
        avatar_kind: b.avatarKind || 'hero',
        avatar_value: b.avatarValue || '23',
      });
    }
    return list;
  }

  function pickBotByFn(fn, fallbackId = 'dlp') {
    for (const b of bots.values()) {
      if (getEffectiveOnline(b) && b.fn === fn) return b;
    }
    return bots.get(fallbackId) || [...bots.values()][0] || { uid: BOT_UID, name: BOT_NAME, avatarKind: 'hero', avatarValue: '18' };
  }

  function makeBotMessage(channelId, content, bot = null) {
    const b = bot || bots.get('dlp') || { uid: BOT_UID, name: BOT_NAME };
    return {
      id: 'bot-' + crypto.randomUUID().slice(0, 12),
      channel_id: String(channelId || 'all'),
      sender_uid: b.uid || BOT_UID,
      sender_name: b.name || BOT_NAME,
      is_bot: true,
      content: String(content || '').slice(0, 2000),
      reply_to_id: null,
      attachments: [],
      edited_at: null,
      created_at: Date.now(),
      reactions: {},
    };
  }

  function replyPrivate(client, channelId, content, bot = null) {
    const msg = makeBotMessage(channelId, content, bot);
    client.conn.sendJson({ type: 'chat:message', message: msg });
  }

  function replyChannel(channelId, content, { persist = false, bot = null } = {}) {
    const b = bot || bots.get('dlp') || { uid: BOT_UID, name: BOT_NAME };
    const chId = String(channelId || 'all');
    let msg;
    if (persist) {
      const saved = store.addMessage({
        channel_id: chId,
        sender_uid: b.uid || BOT_UID,
        content: String(content || '').slice(0, 2000),
      });
      if (!saved) return;
      msg = { ...saved, sender_name: b.name || BOT_NAME, is_bot: true };
    } else {
      msg = makeBotMessage(chId, content, b);
    }
    if (chId.startsWith('dm:')) {
      const parts = parseDmChannel(chId);
      if (!parts) return;
      const [a, bUid] = parts;
      broadcast({ type: 'chat:message', message: msg }, (c) => c.uid === a || c.uid === bUid);
    } else {
      broadcast({ type: 'chat:message', message: msg });
    }
  }

  function clearSnapTimer(bot) {
    if (bot.snapTimer) {
      clearTimeout(bot.snapTimer);
      bot.snapTimer = null;
    }
  }

  function broadcastPresence() {
    broadcast({ type: 'presence:update', online: presenceSnapshot() });
  }

  function scheduleStickySnap(bot) {
    clearSnapTimer(bot);
    const cfg = getConfig();
    if (cfg.bot_sticky_enabled !== '1' || !bot.sticky) return;
    if (bot.channelId === bot.homeCid) return;
    const delayMs = Math.max(500, Math.min(60000, Number(cfg.bot_sticky_delay_ms) || STICKY_SNAP_MS));
    bot.snapTimer = setTimeout(() => {
      bot.snapTimer = null;
      if (getConfig().bot_sticky_enabled !== '1' || !bot.sticky) return;
      if (bot.followingUid) return;
      if (bot.channelId !== bot.homeCid) {
        bot.channelId = bot.homeCid;
        broadcastPresence();
      }
    }, delayMs);
    bot.snapTimer.unref?.();
  }

  function moveBotByAdmin(botIdOrUid, targetChannelId) {
    const id = String(botIdOrUid || '').replace(/^bot:/, '');
    const bot = bots.get(id);
    if (!bot) return { ok: false, error: 'Virtual bot not found.' };
    const dest = getChannelFast(targetChannelId);
    if (!dest || dest.kind !== 'voice') return { ok: false, error: 'Destination voice channel not found.' };
    bot.followingUid = null;
    bot.channelId = dest.id;
    broadcastPresence();
    if (dest.id !== bot.homeCid) {
      scheduleStickySnap(bot);
    } else {
      clearSnapTimer(bot);
    }
    return {
      ok: true,
      sticky_snap: getConfig().bot_sticky_enabled === '1' && dest.id !== bot.homeCid,
      bot: listBots().find((x) => x.id === bot.id),
    };
  }

  function handleBotAction({ botId, action, channelId, bot: botPayload }) {
    const act = String(action || '').toLowerCase();
    if (act === 'create') {
      const cfg = getConfig();
      const profiles = { ...(cfg.bot_profiles || {}) };
      const rawName = String(botPayload?.name || 'New Bot').trim().slice(0, 48) || 'New Bot';
      const slug = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 16) || 'bot';
      let id = slug.length >= 2 ? slug : `bot-${crypto.randomUUID().slice(0, 6)}`;
      while (Object.hasOwn(profiles, id) || id in Object.prototype) {
        id = `${slug.slice(0, 12)}-${crypto.randomBytes(2).toString('hex')}`;
      }
      profiles[id] = {
        id,
        name: rawName,
        role: String(botPayload?.role || '').trim().slice(0, 80),
        home_cid: String(botPayload?.home_cid || channelId || '14'),
        status_text: String(botPayload?.status_text || 'Ready').trim().slice(0, 40),
        fn: botPayload?.fn || 'utility',
        enabled: true,
        sticky: true,
        follow: false,
        priority_speaker: false,
        muted: false,
        deafened: false,
        commands_enabled: false,
        dm_auto_reply: '',
        avatar_kind: 'hero',
        avatar_value: '23',
        is_custom: true,
      };
      store.updateBotConfig({ bot_profiles: profiles });
      syncBotsFromConfig();
      broadcastPresence();
      return { ok: true, id, bot: listBots().find((x) => x.id === id) };
    }
    const id = String(botId || '').replace(/^bot:/, '');
    const bot = bots.get(id);
    if (!bot) return { ok: false, error: 'Bot not found.' };
    if (act === 'delete') {
      if (!bot.isCustom) return { ok: false, error: 'Built-in bots cannot be deleted.' };
      const cfg = getConfig();
      const profiles = { ...(cfg.bot_profiles || {}) };
      delete profiles[id];
      const music = { ...(cfg.bot_music || {}) };
      delete music[id];
      store.updateBotConfig({ bot_profiles: profiles, bot_music: music });
      syncBotsFromConfig();
      broadcastPresence();
      return { ok: true, deleted: id };
    }
    if (act === 'move') {
      const dest = getChannelFast(channelId);
      if (!dest || dest.kind !== 'voice') return { ok: false, error: 'Destination voice channel not found.' };
      clearSnapTimer(bot);
      bot.followingUid = null;
      bot.channelId = dest.id;
      broadcastPresence();
      return { ok: true, bot: listBots().find((x) => x.id === bot.id) };
    }
    if (act === 'spawn' || act === 'despawn' || act === 'reset_home') {
      const cfg = getConfig();
      const profiles = { ...(cfg.bot_profiles || {}) };
      if (act === 'spawn') {
        bot.manualOnline = true;
        if (profiles[id]) profiles[id] = { ...profiles[id], enabled: true };
        const validCh = getChannelFast(bot.channelId);
        if (!validCh || validCh.kind !== 'voice') bot.channelId = resolveBotChannelId({ ...bot, channelId: bot.homeCid });
      } else if (act === 'despawn') {
        clearSnapTimer(bot);
        bot.manualOnline = false;
        bot.followingUid = null;
        if (profiles[id]) profiles[id] = { ...profiles[id], enabled: false };
      } else {
        clearSnapTimer(bot);
        bot.manualOnline = true;
        bot.followingUid = null;
        bot.channelId = bot.homeCid;
        if (profiles[id]) profiles[id] = { ...profiles[id], enabled: true };
      }
      store.updateBotConfig({ bot_profiles: profiles });
      broadcastPresence();
      return { ok: true, bot: listBots().find((x) => x.id === bot.id) };
    }
    return { ok: false, error: 'Unknown bot action.' };
  }

  function sendAsBot({ botId, targetType, targetId, message }) {
    const id = String(botId || '').replace(/^bot:/, '');
    const bot = bots.get(id);
    if (!bot) return { ok: false, error: 'Bot not found.' };
    const text = String(message || '').trim().slice(0, 2000);
    if (!text) return { ok: false, error: 'Message is empty.' };
    const tType = String(targetType || 'channel').toLowerCase();
    if (tType === 'poke') {
      const target = clients.get(String(targetId || ''));
      if (!target) return { ok: false, error: 'Target user is offline.' };
      target.conn.sendJson({
        type: 'user:poked',
        from_uid: bot.uid,
        from_name: bot.name,
        from_avatar_kind: bot.avatarKind || 'hero',
        from_avatar_value: bot.avatarValue || '23',
        message: text.slice(0, 140),
        timestamp: Date.now(),
      });
      return { ok: true };
    }
    if (tType === 'dm') {
      const uid = String(targetId || '');
      if (!uid) return { ok: false, error: 'Select a user.' };
      replyChannel(dmKey(uid, bot.uid), text, { persist: true, bot });
      return { ok: true };
    }
    const chId = String(targetId || 'all');
    replyChannel(chId, text, { persist: true, bot });
    return { ok: true };
  }

  // -------- advertising.js loop --------
  function stopAdsLoop() {
    if (adsTimer) {
      clearInterval(adsTimer);
      adsTimer = null;
    }
  }

  function restartAdsLoop() {
    stopAdsLoop();
    const cfg = getConfig();
    if (cfg.bot_ads_enabled !== '1') return;
    const lines = String(cfg.bot_ads_lines || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return;
    const intervalSec = Math.min(86400, Math.max(30, Number(cfg.bot_ads_interval_sec) || 900));
    adsTimer = setInterval(() => {
      const curCfg = getConfig();
      if (curCfg.bot_ads_enabled !== '1') {
        stopAdsLoop();
        return;
      }
      const curLines = String(curCfg.bot_ads_lines || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (!curLines.length) return;
      const line = curLines[adsIndex % curLines.length];
      adsIndex = (adsIndex + 1) % curLines.length;
      replyChannel('all', line, { persist: true, bot: pickBotByFn('announcer') });
    }, intervalSec * 1000);
    adsTimer.unref?.();
  }

  function saveConfig(patch) {
    const config = store.updateBotConfig(patch);
    syncBotsFromConfig();
    restartAdsLoop();
    // Re-evaluate sticky channel timers
    if (config.bot_sticky_enabled === '1') {
      for (const b of bots.values()) {
        if (b.sticky && !b.followingUid && b.channelId !== b.homeCid) {
          scheduleStickySnap(b);
        }
      }
    } else {
      for (const b of bots.values()) clearSnapTimer(b);
    }
    // Sync followme state immediately
    syncFollowMe();
    broadcastPresence();
    return { config, bots: listBots() };
  }

  // -------- followme.js + rememberChannel.js hooks --------
  function syncFollowMe() {
    const followSet = getFollowUidSet();
    let target = null;
    for (const fUid of followSet) {
      const c = clients.get(fUid);
      if (c && c.channelId && isValidMainVoiceChannel(c.channelId)) {
        target = c;
        break;
      }
    }
    let changed = false;
    for (const b of bots.values()) {
      if (!getEffectiveOnline(b)) continue;
      if (!b.follow || !target) {
        if (b.followingUid) {
          b.followingUid = null;
          if (b.sticky && b.channelId !== b.homeCid) b.channelId = resolveBotChannelId({ ...b, channelId: b.homeCid });
          changed = true;
        } else if (b.channelId && !getChannelFast(b.channelId)) {
          b.channelId = resolveBotChannelId(b);
          changed = true;
        }
        continue;
      }
      clearSnapTimer(b);
      if (b.channelId !== target.channelId || b.followingUid !== target.uid) {
        b.followingUid = target.uid;
        b.channelId = target.channelId;
        changed = true;
      }
    }
    if (changed) broadcastPresence();
  }

  function onUserVoiceChanged(uid, channelId) {
    if (channelId) {
      rememberedChannels.delete(uid);
      rememberedChannels.set(uid, channelId);
      while (rememberedChannels.size > MAX_REMEMBERED_CHANNELS) {
        const oldest = rememberedChannels.keys().next().value;
        rememberedChannels.delete(oldest);
      }
    }
    const followSet = getFollowUidSet();
    if (followSet.has(uid)) {
      syncFollowMe();
    }
    const u = store.getUser ? store.getUser(uid) : null;
    if (u?.website_linked) {
      queueWebsitePresence(uid, true, channelId === CCM_WAITING_ROOM_ID);
    }
  }

  // -------- welcome.js hook (fires once per session on auth:hello) --------
  function onUserConnected(client) {
    const u = store.getUser ? store.getUser(client.uid) : null;
    if (u?.website_linked) {
      queueWebsitePresence(client.uid, true, client.channelId === CCM_WAITING_ROOM_ID);
    }
    const cfg = getConfig();
    if (cfg.bot_welcome_enabled !== '1') return;
    const template = String(cfg.bot_welcome_msg || '').trim();
    if (!template) return;
    const text = template.replace(/%n/g, () => client.nickname || 'Player');
    const greeter = pickBotByFn('greeter');
    if (cfg.bot_welcome_mode === 'poke') {
      client.conn.sendJson({
        type: 'user:poked',
        from_uid: greeter.uid,
        from_name: greeter.name,
        from_avatar_kind: greeter.avatarKind || 'hero',
        from_avatar_value: greeter.avatarValue || '18',
        message: text.slice(0, 140),
        timestamp: Date.now(),
      });
    } else {
      const dmChannel = dmKey(client.uid, greeter.uid);
      const msg = makeBotMessage(dmChannel, text, greeter);
      client.conn.sendJson({ type: 'chat:message', message: msg });
    }
  }

  function handleDmMessage(client, channelId, text) {
    if (!String(channelId || '').startsWith('dm:')) return;
    const parts = parseDmChannel(channelId);
    if (!parts) return;
    const targetUid = parts[0] === client.uid ? parts[1] : parts[0];
    if (!targetUid.startsWith('bot:')) return;
    const bot = bots.get(targetUid.slice(4));
    if (!bot || !getEffectiveOnline(bot)) return;
    const trimmed = String(text || '').trim();
    if (!trimmed) return;
    if (bot.dmAutoReply) {
      const ck = `${client.uid}:${bot.id}`;
      const now = Date.now();
      if (now - (dmAutoReplyCooldown.get(ck) || 0) < 4000) return;
      dmAutoReplyCooldown.set(ck, now);
      if (dmAutoReplyCooldown.size > 2000) {
        for (const [k, ts] of dmAutoReplyCooldown.entries()) {
          if (now - ts >= 4000) dmAutoReplyCooldown.delete(k);
        }
      }
      const reply = bot.dmAutoReply.replace(/%n/g, () => client.nickname || 'Player');
      replyPrivate(client, channelId, reply, bot);
    }
  }

  // -------- OTP Verification helper (strict timeout & uid+ip lockout, zero PII leakage) --------
  function isOtpKeyLocked(key, maxFails) {
    const now = Date.now();
    const hits = (otpFailMap.get(key) || []).filter((t) => now - t < OTP_WINDOW_MS);
    if (hits.length) otpFailMap.set(key, hits);
    else otpFailMap.delete(key);
    return hits.length >= maxFails;
  }

  function recordOtpKeyFailure(key) {
    const now = Date.now();
    const hits = (otpFailMap.get(key) || []).filter((t) => now - t < OTP_WINDOW_MS);
    hits.push(now);
    otpFailMap.set(key, hits);
  }

  function isOtpLockedOut(uid, ip = '') {
    if (isOtpKeyLocked(`uid:${uid}`, OTP_MAX_FAILS)) return true;
    if (ip && isOtpKeyLocked(`ip:${ip}`, OTP_MAX_FAILS * 2)) return true;
    return false;
  }

  function recordOtpFailure(uid, ip = '') {
    recordOtpKeyFailure(`uid:${uid}`);
    if (ip) recordOtpKeyFailure(`ip:${ip}`);
  }

  const pendingPresence = new Map();
  let presenceBatchTimer = null;

  function queueWebsitePresence(clientUid, isOnline, inWaitingRoom = false) {
    if (!WEBSITE_TS_BOT_KEY || !clientUid || String(clientUid).startsWith('bot:')) return;
    pendingPresence.set(String(clientUid), {
      ts_client_uid: String(clientUid),
      is_ts_online: Boolean(isOnline),
      ts_in_waiting_room: Boolean(inWaitingRoom),
    });
    if (presenceBatchTimer) return;
    presenceBatchTimer = setTimeout(() => {
      presenceBatchTimer = null;
      flushWebsitePresence();
    }, 4000);
    presenceBatchTimer.unref?.();
  }

  async function flushWebsitePresence() {
    if (pendingPresence.size === 0 || !WEBSITE_TS_BOT_KEY) return;
    const updates = [...pendingPresence.values()];
    pendingPresence.clear();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      await fetch(`${WEBSITE_TS_API_BASE}/update-status`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'X-TS-BOT-KEY': WEBSITE_TS_BOT_KEY,
        },
        body: JSON.stringify({ updates }),
        signal: ctrl.signal,
      });
    } catch {
      // Drop transient failures; next connect/voice change resyncs
    } finally {
      clearTimeout(timer);
    }
  }

  async function verifyWebsiteOtpForUser(client, code) {
    if (isOtpLockedOut(client.uid, client.ip)) {
      return { ok: false, message: 'Too many failed verification attempts. Try again in 10 minutes.' };
    }
    const cleanCode = String(code || '').trim().replace(/[^a-zA-Z0-9]/g, '');
    if (!/^[a-zA-Z0-9]{4,10}$/.test(cleanCode)) {
      recordOtpFailure(client.uid, client.ip);
      return { ok: false, message: 'Invalid OTP format. Enter the 6-digit code from deadlockpersian.ir.' };
    }
    if (!WEBSITE_TS_BOT_KEY) {
      return { ok: false, message: 'Website bot key (DLP_TS_BOT_KEY) is not configured on this server.' };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const r = await fetch(`${WEBSITE_TS_API_BASE}/verify-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json, text/plain, */*',
          'X-TS-BOT-KEY': WEBSITE_TS_BOT_KEY,
        },
        body: JSON.stringify({
          otp: cleanCode,
          otp_code: cleanCode,
          ts_client_uid: client.uid,
          ts_nickname: client.nickname,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      let data = null;
      try { data = await r.json(); } catch {}
      if (r.status === 200 && data && data.success) {
        otpFailMap.delete(`uid:${client.uid}`);
        const normSteam64 = (raw) => {
          const digits = String(raw ?? '').replace(/\D/g, '');
          if (!digits) return '';
          try {
            const base = 76561197960265728n;
            const n = BigInt(digits);
            if (n > 0n && n < 4294967295n) return String(base + n);
            if (n > 76600000000000000n) {
              const rec = n - base;
              return String(rec < 4294967295n ? base + rec : rec);
            }
            return digits.slice(0, 20);
          } catch { return ''; }
        };
        const uObj = data.user || data.data || {};
        let steamId = normSteam64(uObj.steam_id || uObj.steam_id64 || uObj.account_id || data.steam_id || data.steam_id64 || data.account_id);
        if (!steamId && WEBSITE_SITE_API_KEY && (uObj.user_id || uObj.id || uObj.username)) {
          const payload = (uObj.user_id || uObj.id)
            ? { user_id: uObj.user_id || uObj.id }
            : { username: String(uObj.username) };
          const infoCtrl = new AbortController();
          const infoTimer = setTimeout(() => infoCtrl.abort(), 5000);
          try {
            const ir = await fetch(`${WEBSITE_SITE_BASE_URL}/api/get-user-info`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'X-API-Key': WEBSITE_SITE_API_KEY,
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              },
              body: JSON.stringify(payload),
              signal: infoCtrl.signal,
            });
            if (ir.ok) {
              const info = await ir.json();
              const infoData = info?.data || info || {};
              steamId = normSteam64(infoData.steam_id || infoData.steam_id64 || infoData.account_id);
            }
          } catch {} finally { clearTimeout(infoTimer); }
        }
        const updated = store.setWebsiteLinked ? store.setWebsiteLinked(client.uid, true, steamId || undefined) : null;
        if (updated) broadcast({ type: 'user:updated', user: updated });
        queueWebsitePresence(client.uid, true, client.channelId === CCM_WAITING_ROOM_ID);
        const siteUser = uObj.username ? ` (${uObj.username})` : '';
        const steamNote = steamId ? ' Steam linked.' : '';
        return { ok: true, user: updated, message: `Connected to deadlockpersian.ir${siteUser}! DLP Linked role granted.${steamNote}` };
      }
      recordOtpFailure(client.uid, client.ip);
      if (r.status === 410) return { ok: false, status: 410, message: 'OTP code expired. Request a new code on deadlockpersian.ir.' };
      if (r.status === 404) return { ok: false, status: 404, message: 'OTP code not found. Double-check the code from deadlockpersian.ir.' };
      return { ok: false, status: r.status, message: data?.message || `Verification rejected (status ${r.status}).` };
    } catch {
      clearTimeout(timer);
      recordOtpFailure(client.uid, client.ip);
      return { ok: false, message: 'Could not reach deadlockpersian.ir right now. Please try again shortly.' };
    }
  }

  async function verifyOtpForUser(client, code) {
    if (isOtpLockedOut(client.uid, client.ip)) {
      return { ok: false, message: 'Too many failed verification attempts. Try again in 10 minutes.' };
    }
    const cleanCode = String(code || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanCode || cleanCode.length < 4 || cleanCode.length > 32) {
      recordOtpFailure(client.uid, client.ip);
      return { ok: false, message: 'Enter a valid OTP code.' };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (BOT_SECRET) headers['X-Bot-Secret'] = BOT_SECRET;
      const r = await fetch(OTP_CALLBACK_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          otp: cleanCode,
          ts_uid: client.uid,
          nickname: client.nickname,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!r.ok) {
        recordOtpFailure(client.uid, client.ip);
        return { ok: false, status: r.status, message: r.status === 400 ? 'Invalid or expired hub OTP code.' : `Verification rejected (status ${r.status}).` };
      }
      otpFailMap.delete(`uid:${client.uid}`);
      return { ok: true, message: 'DLPHub verification complete!' };
    } catch {
      clearTimeout(timer);
      recordOtpFailure(client.uid, client.ip);
      return { ok: false, message: 'Verification service is unreachable right now. Please try again shortly.' };
    }
  }

  async function handleOtpCommand(client, chId, code, { isWebsite = false } = {}) {
    const res = isWebsite ? await verifyWebsiteOtpForUser(client, code) : await verifyOtpForUser(client, code);
    replyPrivate(client, chId, res.ok ? `✅ ${res.message}` : `❌ ${res.message}`);
  }

  // -------- CCM Match Room helpers --------
  function createMatchRooms(rawId, actorName) {
    const lobbyId = sanitizeMatchId(rawId);
    if (!lobbyId) return { ok: false, error: 'Usage: `!match start <lobby_id>` (alphanumeric ID).' };
    const divId = `ccm-div-${lobbyId}`;
    const t1Id = `ccm-t1-${lobbyId}`;
    const t2Id = `ccm-t2-${lobbyId}`;
    const existing = store.listChannels();
    if (existing.some((c) => c.id === divId || c.id === t1Id || c.id === t2Id)) {
      return { ok: false, error: `CCM #${lobbyId} already exists.` };
    }
    const anchor = existing.find((c) => c.id === CCM_WAITING_ROOM_ID) || existing.find((c) => c.id === '171') || existing.find((c) => c.id === 'div-ccm');
    const baseSort = anchor ? Number(anchor.sort_order || 82) + 1 : 90;

    store.createChannel({
      id: divId,
      parent_id: 'div-ccm',
      name: `── CCM #${lobbyId} ──`,
      kind: 'divider',
      divider_style: 'thin',
      sort_order: baseSort,
      is_temp: true,
    });
    store.createChannel({
      id: t1Id,
      parent_id: 'div-ccm',
      name: `Team 1 · Hidden King (#${lobbyId})`,
      kind: 'voice',
      topic: `CCM #${lobbyId} — Hidden King (created by ${actorName})`,
      max_users: 6,
      sort_order: baseSort + 1,
      is_temp: true,
    });
    store.createChannel({
      id: t2Id,
      parent_id: 'div-ccm',
      name: `Team 2 · Arch Mother (#${lobbyId})`,
      kind: 'voice',
      topic: `CCM #${lobbyId} — Arch Mother (created by ${actorName})`,
      max_users: 6,
      sort_order: baseSort + 2,
      is_temp: true,
    });
    broadcast({ type: 'channels:update', channels: store.listChannels() });
    return { ok: true, lobbyId, divId, t1Id, t2Id };
  }

  function cleanupMatchRooms(rawId = '') {
    const cleanId = sanitizeMatchId(rawId);
    const allChannels = store.listChannels();
    const targets = cleanId
      ? allChannels.filter((c) => c.id === `ccm-div-${cleanId}` || c.id === `ccm-t1-${cleanId}` || c.id === `ccm-t2-${cleanId}`)
      : allChannels.filter((c) => c.id.startsWith('ccm-div-') || c.id.startsWith('ccm-t1-') || c.id.startsWith('ccm-t2-'));

    if (targets.length === 0) {
      return { ok: false, error: cleanId ? `No CCM match channels found for #${cleanId}.` : 'No active CCM match channels found.' };
    }

    const targetIds = new Set(targets.map((c) => c.id));
    const hasWaitingRoom = allChannels.some((c) => c.id === CCM_WAITING_ROOM_ID && c.kind === 'voice');
    const recallDest = hasWaitingRoom ? CCM_WAITING_ROOM_ID : (allChannels.find((c) => c.is_default && c.kind === 'voice')?.id || '14');
    let movedCount = 0;

    for (const c of [...clients.values()]) {
      if (c.channelId && targetIds.has(c.channelId)) {
        moveHumanToChannel(c, recallDest, 'Recalled to Waiting Room by DLP Bot.');
        movedCount++;
      }
    }

    let deletedCount = 0;
    for (const ch of targets) {
      const remaining = [...clients.values()].filter((c) => c.channelId === ch.id).length;
      if (remaining === 0) {
        const res = store.deleteChannel(ch.id);
        if (res.ok) deletedCount++;
      }
    }
    broadcast({ type: 'channels:update', channels: store.listChannels() });
    broadcastPresence();
    return { ok: true, movedCount, deletedCount, recallDest };
  }

  // -------- Chat Command Interceptor --------
  function handleChatCommand(client, channelId, rawText) {
    const text = String(rawText || '').trim();
    if (!text || (text[0] !== '!' && text[0] !== '/')) return { handled: false };

    const parts = text.slice(1).trim().split(/\s+/);
    const cmd = (parts[0] || '').toLowerCase();
    const args = parts.slice(1);
    const KNOWN = new Set([
      'help', 'me', 'sync', 'ranksync', 'cid', 'channels', 'whois',
      'match', 'recall', 'login', 'hub', 'verify', 'clean', 'botinfo',
    ]);
    if (!KNOWN.has(cmd)) return { handled: false };
    const canonicalCmd = cmd === 'ranksync' ? 'sync' : (cmd === 'verify' ? 'login' : cmd);
    const disabled = new Set(getConfig().bot_disabled_cmds || []);
    if (disabled.has(canonicalCmd)) return { handled: false };
    if (channelId.startsWith('dm:')) {
      const parts = parseDmChannel(channelId);
      const other = parts && (parts[0] === client.uid ? parts[1] : parts[0]);
      if (other && other.startsWith('bot:')) {
        const targetBot = bots.get(other.slice(4));
        if (targetBot && !targetBot.commandsEnabled) return { handled: false };
      }
    }

    const isAdmin = isAdminUser(client.uid);
    const can = (perm) => (typeof hasPerm === 'function' ? hasPerm(client.uid, perm) : isAdmin);
    const now = Date.now();
    // Anti-spam cooldown (admins bypass normal command cooldown; OTP has its own lockout)
    if (!isAdmin && cmd !== 'login' && cmd !== 'hub' && cmd !== 'verify') {
      const last = Number(cmdCooldownMap.get(client.uid) || 0);
      if (now - last < CMD_COOLDOWN_MS) {
        replyPrivate(client, channelId, '⏳ Please wait a moment before using another command.');
        return { handled: true };
      }
      cmdCooldownMap.set(client.uid, now);
    }

    // Run command (async commands fire without blocking WS loop)
    switch (cmd) {
      case 'help': {
        const lines = [
          '🤖 **DLP Bot Commands:**',
          '`!help` — Show this command list',
          '`!me` — Your profile, rank, VIP & Steam link summary',
          '`!sync` / `!ranksync` — Sync your Deadlock rank from Steam',
          '`!cid` — Current channel ID, slowmode, join power & occupants',
          '`!login <code>` / `!hub <code>` / `!verify <code>` — Verify OTP link',
          '`!botinfo` — Bot engine uptime, scripts & RSS memory',
        ];
        if (isAdmin) {
          lines.push(
            '',
            '🛡️ **Admin Commands:**',
            '`!channels` — List channel IDs & names',
            '`!whois <name>` — Lookup user stats, rank, VIP & warnings',
            '`!match start <lobby_id>` — Create CCM match channels',
            '`!match end <id>` / `!recall` — Recall users to Waiting Room & clean up',
            '`!clean` — Purge recent messages in this channel'
          );
        }
        replyPrivate(client, channelId, lines.join('\n'));
        return { handled: true };
      }

      case 'me': {
        const u = store.getUser(client.uid, { includePrivate: true });
        if (!u) return { handled: true };
        const rankId = (u.roles || []).find((r) => RANK_IDS.includes(r)) || u.steam_rank_sgid || '';
        const rankName = rankId ? (GROUP_NAMES[rankId] || `SGID ${rankId}`) : 'Unranked';
        const lines = [
          `👤 **${u.nickname}**`,
          `• UID: \`${u.uid}\``,
          `• Rank: **${rankName}**`,
          `• VIP: ${u.is_vip ? 'Yes 💎' : 'No'}`,
          `• Steam: ${u.steam_id ? `Linked (\`${u.steam_id}\`)` : 'Not linked'}`,
          `• Roles: ${(u.roles || []).length}`,
        ];
        replyPrivate(client, channelId, lines.join('\n'));
        return { handled: true };
      }

      case 'sync':
      case 'ranksync': {
        if (rankSyncInFlight.has(client.uid)) {
          replyPrivate(client, channelId, '⏳ Rank sync is already running for your account.');
          return { handled: true };
        }
        const u = store.getUser(client.uid, { includePrivate: true });
        if (!u || !u.steam_id) {
          replyPrivate(client, channelId, '⚠️ No Steam ID linked yet. Link your Steam ID in **Profile** first.');
          return { handled: true };
        }
        rankSyncInFlight.add(client.uid);
        replyPrivate(client, channelId, '🔄 Syncing your Deadlock rank from Steam...');
        Promise.resolve(fetchSteamRank(u.steam_id))
          .then((res) => {
            if (!res || !res.ok) {
              replyPrivate(client, channelId, `❌ Rank sync failed: ${res?.error || 'Unknown error'}`);
              return;
            }
            const updated = store.updateProfile(client.uid, { steam_rank_sgid: res.sgid }, { allowRankSync: true });
            if (updated) {
              broadcast({ type: 'user:updated', user: updated });
            }
            replyPrivate(client, channelId, `✅ Rank synced: **${res.badge_name}** (SGID \`${res.sgid}\`).`);
          })
          .catch(() => {
            replyPrivate(client, channelId, '❌ Rank sync failed due to a network error.');
          })
          .finally(() => {
            rankSyncInFlight.delete(client.uid);
          });
        return { handled: true };
      }

      case 'cid': {
        const targetId = client.channelId || channelId;
        const ch = store.listChannels().find((c) => c.id === targetId);
        if (!ch) {
          replyPrivate(client, channelId, `📍 Channel ID: \`${targetId}\` (Virtual chat tab)`);
          return { handled: true };
        }
        const humans = [...clients.values()].filter((c) => c.channelId === ch.id).length;
        const lines = [
          `📍 **${ch.name}** (\`${ch.id}\`)`,
          `• Kind: ${ch.kind} | Slowmode: ${ch.slowmode_sec || 0}s | Join Power: ${ch.needed_join_power || 0}`,
          `• Occupants: ${humans} human${humans === 1 ? '' : 's'}${ch.max_users > 0 ? ` / ${ch.max_users}` : ''}`,
        ];
        replyPrivate(client, channelId, lines.join('\n'));
        return { handled: true };
      }

      case 'channels': {
        if (!isAdmin) {
          replyPrivate(client, channelId, '⛔ Admin permission required.');
          return { handled: true };
        }
        const chs = store.listChannels().filter((c) => c.kind !== 'divider');
        const rows = chs.map((c) => `\`${c.id}\` · ${c.name} (${c.kind})`);
        let body = `📋 **Channels (${chs.length}):**\n` + rows.join('\n');
        if (body.length > 1900) body = body.slice(0, 1890) + '\n…';
        replyPrivate(client, channelId, body);
        return { handled: true };
      }

      case 'whois': {
        if (!isAdmin) {
          replyPrivate(client, channelId, '⛔ Admin permission required.');
          return { handled: true };
        }
        const query = args.join(' ').trim().toLowerCase();
        if (!query) {
          replyPrivate(client, channelId, 'Usage: `!whois <name or uid>`');
          return { handled: true };
        }
        const all = store.listUsers({ includePrivate: true });
        const found = all.find((u) => u.uid.toLowerCase() === query || u.nickname.toLowerCase() === query)
          || all.find((u) => u.nickname.toLowerCase().includes(query) || u.uid.toLowerCase().includes(query));
        if (!found) {
          replyPrivate(client, channelId, `❌ No user found matching \`${args.join(' ')}\`.`);
          return { handled: true };
        }
        const rankId = (found.roles || []).find((r) => RANK_IDS.includes(r)) || found.steam_rank_sgid || '';
        const rankName = rankId ? (GROUP_NAMES[rankId] || `SGID ${rankId}`) : 'Unranked';
        const cases = store.listModerationCases({ target_uid: found.uid, limit: 500 });
        const warnCount = cases.filter((c) => c.case_type === 'warn').length;
        const online = clients.has(found.uid);
        const lines = [
          `🔎 **Whois: ${found.nickname}** (${online ? 'Online' : 'Offline'})`,
          `• UID: \`${found.uid}\``,
          `• Rank: **${rankName}** | VIP: ${found.is_vip ? 'Yes' : 'No'}`,
          `• Steam: ${found.steam_id ? `Linked (\`${found.steam_id}\`)` : 'Not linked'}`,
          `• Roles: ${(found.roles || []).length} | Warnings: ${warnCount} | Cases: ${cases.length}`,
        ];
        replyPrivate(client, channelId, lines.join('\n'));
        return { handled: true };
      }

      case 'match': {
        if (!can('manageChannels')) {
          replyPrivate(client, channelId, '⛔ Manage Channels permission required.');
          return { handled: true };
        }
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'start') {
          const res = createMatchRooms(args[1], client.nickname);
          if (!res.ok) {
            replyPrivate(client, channelId, `❌ ${res.error}`);
            return { handled: true };
          }
          store.logAudit(client.uid, client.nickname, 'CCM_MATCH_START', `CCM #${res.lobbyId}`, 'Created match rooms via DLP Bot');
          replyChannel(channelId, `⚔️ **CCM #${res.lobbyId}** created! Channels: \`Team 1 · Hidden King\` & \`Team 2 · Arch Mother\`.`, { persist: false });
          return { handled: true };
        }
        if (sub === 'end') {
          const res = cleanupMatchRooms(args[1] || '');
          if (!res.ok) {
            replyPrivate(client, channelId, `❌ ${res.error}`);
            return { handled: true };
          }
          store.logAudit(client.uid, client.nickname, 'CCM_MATCH_END', args[1] || 'all', `Moved ${res.movedCount}, deleted ${res.deletedCount}`);
          replyChannel(channelId, `🏁 CCM ended! Moved ${res.movedCount} player(s) to Waiting Room and cleaned ${res.deletedCount} channel(s).`, { persist: false });
          return { handled: true };
        }
        replyPrivate(client, channelId, 'Usage: `!match start <lobby_id>` or `!match end <id>`');
        return { handled: true };
      }

      case 'recall': {
        if (!can('moveUsers') && !can('move')) {
          replyPrivate(client, channelId, '⛔ Move Users permission required.');
          return { handled: true };
        }
        const res = cleanupMatchRooms('');
        if (!res.ok) {
          replyPrivate(client, channelId, `ℹ️ ${res.error}`);
          return { handled: true };
        }
        store.logAudit(client.uid, client.nickname, 'CCM_RECALL', 'Waiting Room', `Moved ${res.movedCount}, deleted ${res.deletedCount}`);
        replyChannel(channelId, `↩️ Recalled ${res.movedCount} player(s) to Waiting Room and removed ${res.deletedCount} match channel(s).`, { persist: false });
        return { handled: true };
      }

      case 'login':
      case 'verify': {
        handleOtpCommand(client, channelId, args[0] || '', { isWebsite: true });
        return { handled: true };
      }
      case 'hub': {
        handleOtpCommand(client, channelId, args[0] || '', { isWebsite: false });
        return { handled: true };
      }

      case 'clean': {
        if (!can('purgeChat')) {
          replyPrivate(client, channelId, '⛔ Purge Chat permission required.');
          return { handled: true };
        }
        const res = store.purgeMessages({ channel_id: channelId, count: 50 });
        if (channelId.startsWith('dm:')) {
          const parts = parseDmChannel(channelId);
          if (parts) {
            const [a, b] = parts;
            broadcast({ type: 'chat:purged', channel_id: channelId, deleted_ids: res.deleted_ids }, (c) => c.uid === a || c.uid === b);
          }
        } else {
          broadcast({ type: 'chat:purged', channel_id: channelId, deleted_ids: res.deleted_ids });
        }
        store.logAudit(client.uid, client.nickname, 'CHAT_PURGE', channelId, `!clean deleted ${res.deleted_ids.length} message(s)`);
        replyChannel(channelId, `🧹 Purged ${res.deleted_ids.length} message(s).`, { persist: false });
        return { handled: true };
      }

      case 'botinfo': {
        const cfg = getConfig();
        const activeBots = listBots().filter((b) => b.online).length;
        const rssMb = Math.round((process.memoryUsage().rss / 1048576) * 10) / 10;
        const scripts = [
          cfg.bot_welcome_enabled === '1' ? 'welcome' : null,
          cfg.bot_ads_enabled === '1' ? 'advertising' : null,
          cfg.bot_sticky_enabled === '1' ? 'sticky-channel' : null,
          getFollowUidSet().size > 0 ? 'followme' : null,
          'dlp-bridge',
          'rememberChannel',
        ].filter(Boolean);
        const lines = [
          '🤖 **DLP Native Bot Engine**',
          `• Uptime: **${formatUptime((Date.now() - startedAt) / 1000)}**`,
          `• Active virtual bots: **${activeBots}/${bots.size}**`,
          `• Scripts: ${scripts.map((s) => `\`${s}\``).join(', ')}`,
          `• Server RSS: **${rssMb} MB**`,
        ];
        replyPrivate(client, channelId, lines.join('\n'));
        return { handled: true };
      }

      default:
        return { handled: false };
    }
  }

  function destroy() {
    stopAdsLoop();
    clearInterval(pruneInterval);
    if (presenceBatchTimer) { clearTimeout(presenceBatchTimer); presenceBatchTimer = null; }
    for (const b of bots.values()) clearSnapTimer(b);
  }

  // Start advertising loop on boot if enabled
  restartAdsLoop();

  return {
    BOT_UID,
    BOT_NAME,
    getConfig,
    saveConfig,
    listBots,
    getPresenceEntries,
    moveBotByAdmin,
    handleBotAction,
    sendAsBot,
    handleDmMessage,
    onUserConnected,
    onUserVoiceChanged,
    handleChatCommand,
    verifyOtpForUser,
    verifyWebsiteOtpForUser,
    queueWebsitePresence,
    getRememberedChannel: (uid) => rememberedChannels.get(uid) || null,
    destroy,
  };
}
