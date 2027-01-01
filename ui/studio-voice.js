// DeadlockPersian Voice & Social Studio Controller (ui/studio-voice.js)
// Wires every Voice, Chat, Profile, Friends, Auth, Server Management, Settings,
// Connection Info, Context Menu, Hover Card, Poke, and Ctrl+K element in ui/index.html
// to the live WebSocket voice server, Tauri Rust IPC, and DlpVoiceEngine.
(function () {
  'use strict';

  const IS_WEB = window.DLP_CLIENT_MODE === 'web' || !window.__TAURI__;
  const WEB_ID_KEY = 'dlp_web_identity_v1';
  const WEB_ED25519_KEY = 'dlp_web_ed25519_v1';
  const ONBOARDED_KEY = 'dlp_onboarded_v1';
  const CAT = window.DLP_TS3_CATALOG;
  const SVG = CAT.SVG_ICONS;
  const WS_STORAGE_KEY = 'dlp_voice_ws_url_v2';
  const AUDIO_STORAGE_KEY = 'dlp_voice_audio_prefs_v1';
  const HOTKEYS_STORAGE_KEY = 'dlp_voice_hotkeys_v1';
  const LAST_VOICE_KEY = 'dlp_last_voice_ch_v1';
  const LOCAL_MUTE_KEY = 'dlp_local_mutes_v1';
  const UI_PREFS_KEY = 'dlp_ui_prefs_v1';
  const CHAT_DRAFTS_KEY = 'dlp_chat_drafts_v1';
  const CH_MUTES_KEY = 'dlp_ch_mutes_v1';
  const BANNER_COLLAPSED_KEY = 'dlp_banner_collapsed_v1';
  const BANNER_RULES_KEY = 'dlp_banner_rules_v1';
  const REC_CODE_KEY = 'dlp_rec_code_v1';
  const ONBOARDING_KEY = 'dlp_onboarding_done_v1';
  const VALID_NS_ENGINES = new Set(['none', 'webrtc', 'dlp_spectral', 'rnnoise', 'deepfilter']);
  const VALID_CAPTURE_PROFILES = new Set(['auto', 'wasapi', 'directsound']);

  const ASCII_PRESETS = {
    frame: '╔══════════════════════════════════╗\n║   DEADLOCK PERSIAN · OFFICIAL    ║\n╚══════════════════════════════════╝',
    sword: '◆═══════ ▸ RANKED LOBBY ◂ ═══════◆',
    wave:  '~~^~~^~~ VOICE SIGNAL LIVE ~~^~~^~~',
    grid:  '╬──[TEAM A]──╬─── VS ───╬──[TEAM B]──╬',
  };

  const ROLE_PERM_GROUPS = [
    {
      label: 'Core & Server Administration',
      items: [
        { key: 'admin', label: 'Administrator (Full Access)' },
        { key: 'manageServer', label: 'Manage Server Config' },
        { key: 'manageChannels', label: 'Manage Channels & Dividers' },
        { key: 'manageRoles', label: 'Manage Server Groups & VIP' },
        { key: 'manageBanners', label: 'Manage Channel Banners' },
        { key: 'manageInvites', label: 'Manage Invite Links' },
        { key: 'manageEvents', label: 'Manage Community Events' },
        { key: 'manageBans', label: 'Manage Bans & Appeals' },
      ],
    },
    {
      label: 'Moderation & Discipline',
      items: [
        { key: 'kick', label: 'Kick Users' },
        { key: 'move', label: 'Move Users Between Channels' },
        { key: 'serverMute', label: 'Server Mute' },
        { key: 'serverDeafen', label: 'Server Deafen' },
        { key: 'timeout', label: 'Timeout Users' },
        { key: 'warn', label: 'Issue Warnings & Notes' },
        { key: 'forceRename', label: 'Force Rename Users' },
        { key: 'purgeChat', label: 'Purge Chat Messages' },
        { key: 'pinMessages', label: 'Pin / Unpin Messages' },
        { key: 'bypassAutomod', label: 'Bypass Auto-Mod' },
      ],
    },
    {
      label: 'Voice & Community Access',
      items: [
        { key: 'prioritySpeaker', label: 'Priority Speaker (Ducking)' },
        { key: 'whisperAll', label: 'Whisper Across Channels' },
        { key: 'bypassChannelCap', label: 'Bypass Channel Caps / Locks' },
        { key: 'createTemp', label: 'Create Temporary Channels' },
        { key: 'soundboard', label: 'Use Soundboard Clips' },
        { key: 'uploadMedia', label: 'Upload Images & Media' },
      ],
    },
  ];

  const ROLE_POWER_FIELDS = [
    { key: 'power_level', label: 'Power Level' },
    { key: 'join_power', label: 'Join Power' },
    { key: 'modify_power', label: 'Modify Power' },
    { key: 'kick_power', label: 'Kick Power' },
    { key: 'ban_power', label: 'Ban Power' },
  ];

  function computeWebWsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const base = location.pathname.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
    return `${proto}//${location.host}${base}/ws`;
  }

  function randomBase64(bytesLen) {
    const arr = new Uint8Array(bytesLen);
    crypto.getRandomValues(arr);
    let bin = '';
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }

  function randomHex(bytesLen) {
    const arr = new Uint8Array(bytesLen);
    crypto.getRandomValues(arr);
    return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function loadOrCreateWebEd25519({ rotate = false } = {}) {
    const ed = window.DLP_ED25519;
    if (!ed) return null;
    if (!rotate) {
      try {
        const saved = JSON.parse(localStorage.getItem(WEB_ED25519_KEY) || 'null');
        if (saved?.seedB64 && saved?.publicKeyB64) return saved;
      } catch {}
    }
    const kp = ed.generateKeypair();
    const stored = { seedB64: kp.seedB64, publicKeyB64: kp.publicKeyB64 };
    try { localStorage.setItem(WEB_ED25519_KEY, JSON.stringify(stored)); } catch {}
    return stored;
  }

  function createWebIdentity(nickname = 'Player', { rotateKey = false } = {}) {
    const kp = loadOrCreateWebEd25519({ rotate: rotateKey });
    const id = {
      format: 'DLPID-V2',
      uid: randomBase64(20),
      public_key: kp?.publicKeyB64 || '',
      public_fingerprint: randomHex(16),
      nickname: (nickname || 'Player').slice(0, 32),
      source: 'web',
      hwid: '',
      steam_id: null,
      website_friend_code: null,
    };
    try { localStorage.setItem(WEB_ID_KEY, JSON.stringify(id)); } catch {}
    return id;
  }

  function loadOrCreateWebIdentity() {
    const kp = loadOrCreateWebEd25519();
    try {
      const saved = JSON.parse(localStorage.getItem(WEB_ID_KEY) || 'null');
      if (saved && typeof saved.uid === 'string' && saved.uid.length >= 12) {
        if (!saved.public_fingerprint) saved.public_fingerprint = randomHex(16);
        if (kp?.publicKeyB64) saved.public_key = kp.publicKeyB64;
        return saved;
      }
    } catch {}
    return createWebIdentity('Player');
  }

  function hexToBytes(hex) {
    const clean = String(hex || '').trim();
    if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) return null;
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
  }

  function exportWebIdentityBackup() {
    const ed = window.DLP_ED25519;
    const kp = loadOrCreateWebEd25519();
    const seedHex = kp?.seedB64 && ed ? ed.bytesToHex(ed.b64ToBytes(kp.seedB64)) : '';
    return JSON.stringify({
      format: 'DLPID-V2',
      uid: st.identity?.uid || '',
      source: 'web',
      nickname: st.self?.nickname || st.identity?.nickname || 'Player',
      ed25519_seed_hex: seedHex,
      ed25519_pub_b64: kp?.publicKeyB64 || '',
      public_fingerprint: st.identity?.public_fingerprint || '',
      steam_id: st.identity?.steam_id || null,
      created_at: Date.now(),
    }, null, 2);
  }

  function importWebIdentityBackup(payload) {
    const parsed = JSON.parse(payload);
    if (!parsed || typeof parsed.uid !== 'string' || parsed.uid.length < 12) {
      throw new Error('Invalid .dlp-id backup file.');
    }
    const ed = window.DLP_ED25519;
    if (parsed.ed25519_seed_hex && ed) {
      const seedBytes = hexToBytes(parsed.ed25519_seed_hex);
      if (!seedBytes || seedBytes.length !== 32) throw new Error('Invalid Ed25519 seed in backup.');
      const pubBytes = ed.publicKeyFromSeed(seedBytes);
      const pubB64 = ed.bytesToB64(pubBytes);
      if (parsed.ed25519_pub_b64 && parsed.ed25519_pub_b64 !== pubB64) {
        throw new Error('Identity backup public key mismatch.');
      }
      const storedKp = { seedB64: ed.bytesToB64(seedBytes), publicKeyB64: pubB64 };
      try { localStorage.setItem(WEB_ED25519_KEY, JSON.stringify(storedKp)); } catch {}
      parsed.public_key = pubB64;
    }
    const nextId = {
      format: 'DLPID-V2',
      uid: parsed.uid.trim(),
      public_key: parsed.public_key || loadOrCreateWebEd25519()?.publicKeyB64 || '',
      public_fingerprint: parsed.public_fingerprint || randomHex(16),
      nickname: (parsed.nickname || 'Player').slice(0, 32),
      source: 'web',
      hwid: '',
      steam_id: parsed.steam_id || null,
      website_friend_code: null,
    };
    saveWebIdentity(nextId);
    try { localStorage.setItem(ONBOARDED_KEY, '1'); } catch {}
    return nextId;
  }

  function saveWebIdentity(id) {
    if (!id) return;
    try { localStorage.setItem(WEB_ID_KEY, JSON.stringify(id)); } catch {}
  }

  const UI_SVG = {
    shield: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    priority: '<svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    srvMuted: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><circle cx="19" cy="5" r="3" fill="currentColor" stroke="none"/></svg>',
    srvDeaf: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3z"/><path d="M3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>',
    timeout: '<svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
    whisper: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9.2 4.2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6zm0 11.4c4 0 7.2 1.9 7.2 4.2a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 19.8c0-2.3 3.2-4.2 7.2-4.2zm7.1-7.8a1.1 1.1 0 0 1 1.5.3 4.8 4.8 0 0 1 0 5.4 1.1 1.1 0 1 1-1.8-1.2 2.6 2.6 0 0 0 0-3 1.1 1.1 0 0 1 .3-1.5zm3-1.9a1.1 1.1 0 0 1 1.5.2 8.2 8.2 0 0 1 0 9.4 1.1 1.1 0 1 1-1.7-1.3 6 6 0 0 0 0-6.8 1.1 1.1 0 0 1 .2-1.5z"/></svg>',
    chat: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    poke: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
    userPlus: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>',
    user: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
    move: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="16"/></svg>',
    kick: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
    ban: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><line x1="5.6" y1="5.6" x2="18.4" y2="18.4"/></svg>',
    vol: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
    edit: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    trash: '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9.5 2.8h5a1.5 1.5 0 0 1 1.46 1.15L16.3 5.2H20a1.1 1.1 0 1 1 0 2.2H4a1.1 1.1 0 1 1 0-2.2h3.7l.34-1.25A1.5 1.5 0 0 1 9.5 2.8zm-4.1 6.1h13.2l-.86 10.6A2.4 2.4 0 0 1 15.35 21.7H8.65a2.4 2.4 0 0 1-2.39-2.2L5.4 8.9zm4.35 2.8a1 1 0 0 0-1 1v4.7a1 1 0 1 0 2 0v-4.7a1 1 0 0 0-1-1zm4.5 0a1 1 0 0 0-1 1v4.7a1 1 0 1 0 2 0v-4.7a1 1 0 0 0-1-1z"/></svg>',
    plus: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="20 6 9 17 4 12"/></svg>',
    react: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM8.5 8.2a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8zm7 0a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8zm-7.9 5.9a1.1 1.1 0 0 1 1.5.2 3.8 3.8 0 0 0 5.8 0 1.1 1.1 0 1 1 1.7 1.4 6 6 0 0 1-9.2 0 1.1 1.1 0 0 1 .2-1.6z"/></svg>',
    warn: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    note: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
    history: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><polyline points="12 7 12 12 15 15"/></svg>',
    clone: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    broadcast: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l18-5v12L3 13v-2z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg>',
    lock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    flag: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>',
    volumeMute: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
    bellOff: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.2 2.2a1.15 1.15 0 0 1 1.63 0l16.97 16.97a1.15 1.15 0 0 1-1.63 1.63l-2.54-2.55H4.66a1.1 1.1 0 0 1-.88-1.75l1.42-1.9v-3.9c0-1.35.4-2.61 1.09-3.68L3.2 3.83a1.15 1.15 0 0 1 0-1.63zm8.8 19.6a2.6 2.6 0 0 1-2.48-1.85h4.96A2.6 2.6 0 0 1 12 21.8zm6.8-7.2v-3.9a6.8 6.8 0 0 0-5.5-6.68V3.5a1.3 1.3 0 0 0-2.6 0v.52c-.9.18-1.75.53-2.5 1.02l10.6 10.6v-1.04z"/></svg>',
    bell: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.2a1.3 1.3 0 0 1 1.3 1.3v.52a6.8 6.8 0 0 1 5.5 6.68v3.9l1.42 1.9a1.1 1.1 0 0 1-.88 1.75H4.66a1.1 1.1 0 0 1-.88-1.75l1.42-1.9v-3.9a6.8 6.8 0 0 1 5.5-6.68V3.5A1.3 1.3 0 0 1 12 2.2zm0 19.6a2.6 2.6 0 0 1-2.48-1.85h4.96A2.6 2.6 0 0 1 12 21.8z"/></svg>',
    image: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M4.5 3h15A2.5 2.5 0 0 1 22 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 18.5v-13A2.5 2.5 0 0 1 4.5 3zm4.25 4.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5zM19.5 18v-3.2l-3.7-3.7a1.1 1.1 0 0 0-1.56 0L10.5 14.8l-1.9-1.9a1.1 1.1 0 0 0-1.56 0L4.5 15.44V18a.5.5 0 0 0 .5.5h14a.5.5 0 0 0 .5-.5z"/></svg>',
    close: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5.4 5.4a1.75 1.75 0 0 1 2.48 0L12 9.52l4.12-4.12a1.75 1.75 0 0 1 2.48 2.48L14.48 12l4.12 4.12a1.75 1.75 0 0 1-2.48 2.48L12 14.48l-4.12 4.12a1.75 1.75 0 0 1-2.48-2.48L9.52 12 5.4 7.88a1.75 1.75 0 0 1 0-2.48z"/></svg>',
    play: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>',
    copy: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  };

  const HOTKEY_DEFS = [
    { key: 'ptt', label: 'Push-To-Talk' },
    { key: 'push_to_mute', label: 'Push-To-Mute' },
    { key: 'whisper', label: 'Whisper Hold' },
    { key: 'toggle_mute', label: 'Toggle Mute' },
    { key: 'toggle_deafen', label: 'Toggle Deafen' },
  ];

  const APP_SHORTCUT_DEFS = [
    { key: 'cmdk', label: 'Quick Jump', def: 'Ctrl+K' },
    { key: 'search', label: 'Search Chat', def: 'Ctrl+F' },
    { key: 'rename', label: 'Rename Selected', def: 'F2' },
  ];

  function getAppShortcut(key) {
    const map = st.uiPrefs?.appShortcuts || {};
    const def = APP_SHORTCUT_DEFS.find((d) => d.key === key)?.def || '';
    return String(map[key] || def);
  }

  function eventToCombo(e) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    const k = e.key;
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null;
    parts.push(k.length === 1 ? k.toUpperCase() : k);
    return parts.join('+');
  }

  function matchesAppShortcut(e, key) {
    const target = getAppShortcut(key).toLowerCase();
    const combo = eventToCombo(e);
    return Boolean(combo && combo.toLowerCase() === target);
  }

  const PERM_DEFS = [
    { key: 'owner', label: 'Owner (Full Access)' },
    { key: 'joinLocked', label: 'Join Locked / Full Channels' },
    { key: 'kickBan', label: 'Kick, Ban & Voice Moderation' },
    { key: 'createTemp', label: 'Create Temporary Channels' },
    { key: 'moveUsers', label: 'Move Users Between Channels' },
    { key: 'manageRoles', label: 'Manage Server Groups & VIP' },
    { key: 'manageChannels', label: 'Manage Channels & Dividers' },
    { key: 'prioritySpeaker', label: 'Priority Speaker (-15 dB Duck)' },
  ];

  const CH_OVERRIDE_PERMS = [
    { key: 'view', label: 'View Channel' },
    { key: 'join', label: 'Join Channel' },
    { key: 'speak', label: 'Speak in Voice' },
    { key: 'send_message', label: 'Send Messages' },
    { key: 'bypass_cap', label: 'Bypass User Limit' },
  ];

  const BANNER_PRESETS = [
    'preset:matte-graphite',
    'preset:deadlock-brass',
  ];

  // ---------- Storage Loaders ----------
  function loadAudioPrefs() {
    const defaults = {
      inputDeviceId: '',
      outputDeviceId: '',
      captureMode: 'vad',
      vadMode: 'volume',
      thresholdDb: -36,
      releaseDelayEnabled: false,
      releaseDelaySec: 0.1,
      pttAddVad: false,
      noiseSuppression: true,
      nsEngine: 'webrtc',
      noiseStrength: 45,
      echoCancellation: true,
      typingAttenuation: false,
      playbackDucking: false,
      duckDb: 15,
      prioritySpeakerDucking: true,
      outputVolume: 1.0,
      uiSounds: true,
      uiSoundVolume: 0.35,
      autoRejoinVoice: true,
      captureModeProfile: 'auto',
      soundboardMuted: false,
      soundboardVolume: 0.55,
    };
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(AUDIO_STORAGE_KEY) || '{}') || {}; } catch {}
    const merged = Object.assign(defaults, saved);
    if (!VALID_NS_ENGINES.has(merged.nsEngine)) {
      merged.nsEngine = saved.noiseSuppression === false ? 'none' : 'webrtc';
    }
    if (!VALID_CAPTURE_PROFILES.has(merged.captureModeProfile)) {
      merged.captureModeProfile = 'auto';
    }
    merged.noiseSuppression = merged.nsEngine !== 'none';
    merged.thresholdDb = Math.max(-60, Math.min(0, Number(merged.thresholdDb ?? -36)));
    merged.outputVolume = Math.max(0, Math.min(2, Number(merged.outputVolume ?? 1.0)));
    merged.uiSoundVolume = Math.max(0, Math.min(1, Number(merged.uiSoundVolume ?? 0.35)));
    merged.soundboardVolume = Math.max(0, Math.min(1, Number(merged.soundboardVolume ?? 0.55)));
    merged.pttReleaseDelayEnabled = Boolean(merged.releaseDelayEnabled);
    merged.pttReleaseDelayMs = Math.round(Math.max(0, Math.min(5, Number(merged.releaseDelaySec ?? 0.1))) * 1000);
    merged.pttWithVad = Boolean(merged.pttAddVad);
    return merged;
  }

  function loadJsonStorage(key, fallback) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || 'null');
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJsonStorage(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }

  function loadUiPrefs() {
    return Object.assign({
      defaultStatus: 'online',
      highContrast: false,
      pauseUnfocused: true,
      compactChat: false,
    }, loadJsonStorage(UI_PREFS_KEY, {}));
  }

  function loadHotkeys() {
    const defaults = {
      ptt: IS_WEB ? { code: 'KeyV', vk: 86, label: 'V' } : { code: 'Mouse5', vk: 6, label: 'MOUSE BUTTON 5' },
      push_to_mute: null,
      whisper: null,
      toggle_mute: null,
      toggle_deafen: null,
    };
    try {
      const saved = JSON.parse(localStorage.getItem(HOTKEYS_STORAGE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return defaults;
      const out = { ...defaults };
      for (const def of HOTKEY_DEFS) {
        const val = saved[def.key];
        if (val === null) out[def.key] = null;
        else if (val && typeof val === 'object' && Number(val.vk) > 0) {
          out[def.key] = {
            code: String(val.code || ''),
            vk: Number(val.vk),
            label: String(val.label || val.code || `VK_${val.vk}`),
          };
        }
      }
      return out;
    } catch {
      return defaults;
    }
  }

  function loadLocalMutes() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LOCAL_MUTE_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  // ---------- Central State ----------
  const st = {
    ws: null,
    wsUrl: IS_WEB ? computeWebWsUrl() : (localStorage.getItem(WS_STORAGE_KEY) || 'wss://deadlockpersian.com/voice/ws'),
    wsBlocked: false,
    wsReconnectTimer: null,
    connected: false,
    identity: null,
    pendingLogin: null,
    createRandomName: false,
    authPublicKey: '',
    userKeys: [],
    self: null,
    activeServerId: 'main',
    voiceServerId: null,
    activeServer: null,
    servers: [],
    serverPerms: null,
    serverDirectory: [],
    globalServers: [],
    serverBans: [],
    pendingInviteCode: (() => {
      try { return new URLSearchParams(window.location.search).get('invite') || ''; } catch { return ''; }
    })(),
    channels: [],
    roles: [],
    bots: [],
    users: new Map(),
    online: new Map(),
    messages: new Map(),
    pins: new Map(),
    friends: [],
    friendRequests: [],
    bans: [],
    auditLog: [],
    auditRows: [],
    auditTotal: 0,
    auditActions: [],
    serverConfig: {
      server_name: 'DeadlockPersian',
      welcome_message: 'Welcome to DeadlockPersian!',
      community_rules: '',
      default_bitrate_bps: 96000,
      max_slots: 64,
      hero_cap_free: 3,
      hero_cap_vip: 6,
      fun_cap_free: 3,
      fun_cap_vip: 6,
      lockdown_enabled: false,
      maintenance_mode: false,
      maintenance_message: '',
      broadcast_banner: '',
    },
    healthTimer: null,
    healthData: null,
    cmDraftOverrides: [],
    cmPermRoleId: '17',
    casesModalUid: null,
    ts3Icons: {},
    collapsedDivs: {},
    collapsedRoleCats: {},
    selectedItems: new Set(),
    selectedChannelId: null,
    joinedChannelId: null,
    voiceChannelMeta: null,
    serverUiCache: new Map(),
    downloadedMediaUrls: new Set(),
    openTabs: ['all'],
    activeChatTab: 'all',
    replyTo: null,
    editingMsgId: null,
    searchQuery: '',
    infoBarOpen: false,
    muted: false,
    deafened: false,
    afk: false,
    micStatus: 'idle',
    micErrorDetail: '',
    _joinSafetyTimer: null,
    _voiceMsgQueue: Promise.resolve(),
    priorityActive: true,
    serverMod: { serverMuted: false, serverDeafened: false, timeoutUntil: 0 },
    whispering: false,
    whisperList: (() => {
      try {
        const arr = JSON.parse(localStorage.getItem('dlp_whisper_list') || '[]');
        return Array.isArray(arr) ? arr.map(String) : [];
      } catch { return []; }
    })(),
    activeWhisperUids: [],
    whisperTargetsCount: 0,
    incomingWhispers: new Map(),
    topology: { topology: 'mesh', peer_count: 0, recommended_bitrate_bps: 48000, sfu_threshold: 2, sfu_url: null },
    clipping: false,
    didAutoRejoin: false,
    manualLeavePending: false,
    ptmActive: false,
    ptmWasMuted: false,
    timeoutTimer: null,
    hotkeys: loadHotkeys(),
    listeningHotkey: null,
    audio: loadAudioPrefs(),
    localMutes: loadLocalMutes(),
    voiceEngine: null,
    hoverTimer: null,
    hoverHideTimer: null,
    hoverTargetUid: null,
    connInfoUid: null,
    connInfoTab: 'total',
    connInfoTimer: null,
    friendsTab: 'all',
    friendsFilter: 'all',
    pokeTargetUid: null,
    pokeFromUid: null,
    editingChannelId: null,
    selectedRoleId: '72',
    profileDraft: null,
    cmdkExtra: [],
    toastTimer: null,
    dragChId: null,
    dpChId: null,
    dpFamily: 'all',
    dpSelectedStyle: '',
    dpShowNum: true,
    dpCustomNum: '',
    dpColor: '',
    dpTrailPos: 'after',
    stTargetBucket: 'name_style',
    stActiveCat: 'font',
    bnMediaTab: 'bg',
    bnFxCat: 'all',
    smTierCat: 'banner_fx',
    smTierDraft: null,
    devicesLoaded: false,
    // Track 3B extensions
    modalStack: [],
    uiPrefs: loadUiPrefs(),
    chatDrafts: loadJsonStorage(CHAT_DRAFTS_KEY, {}),
    chMutes: loadJsonStorage(CH_MUTES_KEY, {}),
    bannerCollapsed: loadJsonStorage(BANNER_COLLAPSED_KEY, {}),
    bannerRulesChecked: loadJsonStorage(BANNER_RULES_KEY, {}),
    bannerCards: {},
    widgetStates: {},
    blockedUids: new Set(),
    friendNotes: {},
    soundboardClips: [],
    events: [],
    lfgPosts: [],
    invites: [],
    reports: [],
    reportFilter: 'open',
    memberFilter: 'all',
    scheduled: [],
    backups: [],
    typingMap: new Map(), // `${chId}:${uid}` -> { nickname, timer }
    lastTypingSentAt: 0,
    pendingAttachments: [], // [{ url, name }]
    unreadCounts: new Map(),
    profSnapshotJson: '',
    profActiveSec: 'main',
    reportTarget: null,
    obStep: 1,
    obHeroes: [],
    lastDiagSummary: '',
    deadlockRunning: false,
    chHoverTimer: null,
    chHoverHideTimer: null,
    chHoverId: null,
    ieState: null,
    bannerTickerTimer: null,
    clickLedTimer: null,
    cmBannerMediaFile: null,
    searchResults: null,
    // Track D: zero-flicker caches, bots config & multi-share AV1/VP9 screen share state
    botsConfig: {},
    activeStreams: new Map(),
    watchingStreams: new Map(), // uid -> { stream, muted, volume, stats, isSelf }
    focusedStreamUid: null,
    ssPinned: false,
    ssPopout: null,
    ssPopoutPinned: true,
    ssFloatRect: null, // { left, top, width, height } remembered while floating inside #pane-chat
    ssDrawMode: false,
    ssToolboxOpen: false,
    ssOpenFlyout: null, // null | 'shapes' | 'colors' | 'size'
    ssDrawTool: 'pen', // 'cursor' | 'pen' | 'highlighter' | 'marker' | 'arrow' | 'rect' | 'ellipse' | 'line'
    ssLastShape: 'arrow',
    ssDrawColor: '#f43f5e',
    ssDrawSize: 4, // actual px thickness (2..20)
    ssDrawFade: true, // true=auto-fade 4.5s, false=sticky until cleared
    ssDesktopOverlayOpen: false,
    ssDrawStrokes: new Map(), // streamerUid -> Array<{ id, ownerUid, tool, color, size, points, fade, ts }>
    ssDrawPreview: new Map(), // streamerUid -> active shape preview stroke while dragging
    ssDrawUndoStack: new Map(), // streamerUid -> Array<strokeId>
    ssDrawRafId: 0,
    screenSharing: false,
    screenVoiceMutedForViewers: false,
    viewerMuteVoiceChat: false,
    _lastTreeKey: '',
    _lastSelfAvKey: '',
    _lastMicKey: '',
    _lastDeafKey: '',
    _lastTabsKey: '',
    _lastBannerKey: '',
    _ieRafId: 0,
  };

  // ---------- Utility Helpers ----------
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function httpBase() {
    if (IS_WEB) {
      const base = location.pathname.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
      return `${location.origin}${base}`;
    }
    try {
      const u = new URL(st.wsUrl);
      const proto = u.protocol === 'wss:' ? 'https:' : 'http:';
      const path = u.pathname.replace(/\/ws\/?$/i, '').replace(/\/+$/, '');
      return `${proto}//${u.host}${path}`;
    } catch {
      return 'https://deadlockpersian.com/voice';
    }
  }

  function isSafeUrl(url) {
    const s = String(url || '').trim();
    if (!s) return false;
    if (/^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|gif);base64,|\.\/)/i.test(s)) return true;
    if (s.startsWith('/') && !s.startsWith('//')) return true;
    return false;
  }

  const MEDIA_CACHE_NAME = 'dlp-media-cache-v1';
  const VC_HIST_PREFIX = 'dlp_vc_hist_v1:';
  const VC_HIST_MAX = 200;
  const IMG_AUTODL_MAX = 5 * 1024 * 1024;
  const VID_AUTODL_MAX = 15 * 1024 * 1024;
  const FILE_AUTODL_MAX = 5 * 1024 * 1024;
  const SAFE_MEDIA_EXT_RE = /\.(png|jpg|jpeg|webp|gif|mp4|webm|ogg|mp3|wav|pdf|txt|zip|7z|rar)$/i;

  function vcHistKey(serverId, chId) {
    return `${VC_HIST_PREFIX}${serverId || 'main'}:${chId}`;
  }

  function loadLocalVoiceHistory(chId, serverId = st.activeServerId) {
    if (!chId) return [];
    try {
      const raw = localStorage.getItem(vcHistKey(serverId, chId));
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.slice(-VC_HIST_MAX) : [];
    } catch { return []; }
  }

  function saveLocalVoiceHistory(chId, msgs, serverId = st.activeServerId) {
    if (!chId) return;
    try {
      const clean = (Array.isArray(msgs) ? msgs : []).filter((m) => m && !m.pending).slice(-VC_HIST_MAX);
      localStorage.setItem(vcHistKey(serverId, chId), JSON.stringify(clean));
    } catch {}
  }

  function fmtBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1048576).toFixed(1)} MB`;
  }

  async function cacheMediaUrlLocally(url) {
    if (!url || typeof caches === 'undefined') return null;
    try {
      const cache = await caches.open(MEDIA_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return hit;
      const res = await fetch(url);
      if (res.ok) {
        await cache.put(url, res.clone());
        return res;
      }
    } catch {}
    return null;
  }

  async function fetchOrLoadCachedMedia(url, fallbackName = 'download') {
    if (!url) return null;
    try {
      let res = null;
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(MEDIA_CACHE_NAME);
        res = await cache.match(url);
        if (!res) {
          const net = await fetch(url);
          if (!net.ok) throw new Error(`HTTP ${net.status}`);
          await cache.put(url, net.clone());
          res = net;
        }
      } else {
        res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }
      st.downloadedMediaUrls.add(url);
      const blob = await res.blob();
      return { blob, objectUrl: URL.createObjectURL(blob), name: fallbackName };
    } catch (err) {
      toast(err?.message || 'Download failed.', 'err');
      return null;
    }
  }

  function triggerBlobDownload(blob, filename) {
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = filename || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 5000);
  }

  function resolveMediaUrl(url) {
    const s = String(url || '').trim();
    if (!s) return '';
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
    if (/^\.\/uploads\/[a-f0-9-]{8,64}\.(png|jpg|jpeg|webp|gif|mp4|webm|ogg|mp3|wav|pdf|txt|zip|7z|rar)$/i.test(s)) {
      return `${httpBase()}/${s.slice(2)}`;
    }
    if (/^(?:\/voice)?\/uploads\/[a-f0-9-]{8,64}\.(png|jpg|jpeg|webp|gif|mp4|webm|ogg|mp3|wav|pdf|txt|zip|7z|rar)$/i.test(s)) {
      const cleanPath = s.replace(/^\/voice/i, '');
      return `${httpBase()}${cleanPath}`;
    }
    try {
      const baseOrigin = new URL(httpBase()).origin;
      const parsed = new URL(s);
      if (parsed.origin === baseOrigin && /^(?:\/voice)?\/uploads\/[a-f0-9-]{8,64}\.(png|jpg|jpeg|webp|gif|mp4|webm|ogg|mp3|wav|pdf|txt|zip|7z|rar)$/i.test(parsed.pathname)) {
        // Strip query/hash to prevent CSS url('...') breakout in style attributes
        return `${parsed.origin}${parsed.pathname}`;
      }
    } catch {}
    return '';
  }

  function attMetaOf(a) {
    if (typeof a === 'string') {
      const url = a.trim();
      const ext = (url.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
      const isImg = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
      const isVid = ['mp4', 'webm'].includes(ext);
      const isAud = ['ogg', 'mp3', 'wav'].includes(ext);
      return { url, name: url.split('/').pop() || 'file', size: 0, mime: '', kind: isImg ? 'image' : isVid ? 'video' : isAud ? 'audio' : 'file', expires_at: 0 };
    }
    const url = String(a?.url || '').trim();
    const ext = (url.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    const inferred = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext) ? 'image'
      : ['mp4', 'webm'].includes(ext) ? 'video'
        : ['ogg', 'mp3', 'wav'].includes(ext) ? 'audio' : 'file';
    return {
      url,
      name: String(a?.name || url.split('/').pop() || 'file'),
      size: Math.max(0, Number(a?.size) || 0),
      mime: String(a?.mime || ''),
      kind: a?.kind || inferred,
      expires_at: Number(a?.expires_at) || 0,
    };
  }

  function canSelfSendFiles() {
    const me = st.self;
    if (!me) return false;
    return isGlobalAdmin() || Boolean(me.is_vip || me.is_vip_plus || userHasRole(me, '320') || userHasRole(me, '324'));
  }

  function canSelfShareScreen() {
    const me = st.self;
    if (!me) return false;
    return isGlobalAdmin() || userHasRole(me, '326');
  }

  function uploadLargeMediaFile(file, { tempVoice = false, onProgress = null, onCancelRef = null } = {}) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      if (onCancelRef) onCancelRef.abort = () => { try { xhr.abort(); } catch {} };
      const startedAt = Date.now();
      xhr.open('POST', `${httpBase()}/api/upload-large`, true);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Server-Id', st.activeServerId || 'main');
      xhr.setRequestHeader('X-Temp-Voice', tempVoice ? '1' : '0');
      xhr.setRequestHeader('X-Original-Name', encodeURIComponent(file.name || 'file'));
      if (st.uploadToken) xhr.setRequestHeader('X-Upload-Token', st.uploadToken);
      xhr.upload.onprogress = (ev) => {
        if (!onProgress || !ev.lengthComputable) return;
        const pct = Math.min(100, Math.round((ev.loaded / Math.max(1, ev.total)) * 100));
        const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
        const speedBps = ev.loaded / elapsedSec;
        onProgress({ loaded: ev.loaded, total: ev.total, pct, speedBps });
      };
      xhr.onload = () => {
        if (xhr.status === 401) send({ type: 'auth:refresh_upload_token' });
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
        if (xhr.status < 200 || xhr.status >= 300 || !data.ok || !data.url) {
          reject(new Error(data.error || `Upload failed (HTTP ${xhr.status})`));
          return;
        }
        resolve({
          url: String(data.url).trim(),
          name: String(data.name || file.name || 'file'),
          size: Number(data.size || file.size || 0),
          mime: String(data.mime || file.type || ''),
          kind: data.kind || (file.type?.startsWith('video/') ? 'video' : file.type?.startsWith('image/') ? 'image' : file.type?.startsWith('audio/') ? 'audio' : 'file'),
          expires_at: Number(data.expires_at) || 0,
        });
      };
      xhr.onerror = () => reject(new Error('Upload server unreachable — check your connection.'));
      xhr.onabort = () => reject(new Error('Upload cancelled.'));
      xhr.send(file);
    });
  }

  async function uploadMediaBlob(kind, mime, dataBase64) {
    const cleanB64 = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 20000) : null;
    const tempVoice = kind === 'chat' && isVoiceChannel(st.activeChatTab);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (st.uploadToken) headers['X-Upload-Token'] = st.uploadToken;
      headers['X-Server-Id'] = st.activeServerId || 'main';
      if (tempVoice) headers['X-Temp-Voice'] = '1';
      const res = await fetch(`${httpBase()}/api/upload`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          uid: st.self?.uid || st.identity?.uid || '',
          kind,
          mime,
          dataBase64: cleanB64,
          ...(tempVoice ? { ephemeral: true, channel_kind: 'voice' } : {}),
        }),
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      if (res.status === 401) {
        send({ type: 'auth:refresh_upload_token' });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.url) {
        throw new Error(data.error || `Upload failed (HTTP ${res.status})`);
      }
      // Keep canonical relative URL (./uploads/...) so server validation & DB storage stay portable.
      return String(data.url).trim();
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error('Upload timed out after 20s — try a smaller file.');
      }
      if (err instanceof TypeError) {
        throw new Error('Upload server unreachable — check your connection.');
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function renderMarkdown(rawText) {
    const raw = String(rawText ?? '').replace(/\x00/g, '');
    if (!raw) return '';
    // Escape ALL HTML first so XSS is impossible
    const tokens = [];
    const stash = (html) => {
      const idx = tokens.length;
      tokens.push(html);
      return `\x00TK${idx}\x00`;
    };
    let s = esc(raw);
    // Extract fenced code blocks first
    s = s.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, _lang, code) =>
      stash(`<pre class="md-code-block"><code>${code.replace(/\n$/, '')}</code></pre>`)
    );
    // Inline code
    s = s.replace(/`([^`\n]+)`/g, (_, code) =>
      stash(`<code class="md-inline-code">${code}</code>`)
    );
    // Tokenize http/https links BEFORE @mentions so URLs containing @ are never mangled
    s = s.replace(/(https?:\/\/[^\s<>"')]+)/g, (m) => {
      const clean = m.replace(/&amp;/g, '&');
      return stash(`<a class="md-link" href="${esc(clean)}" target="_blank" rel="noopener noreferrer">${m}</a>`);
    });
    // Spoilers ||text||
    s = s.replace(/\|\|([^|\n]+?)\|\|/g, '<span class="md-spoiler" tabindex="0" role="button" title="Click to reveal spoiler">$1</span>');
    // Bold, Italic, Strike
    s = s.replace(/\*\*([^\n*]+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^\s*][^*]*?)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/~~([^\n~]+?)~~/g, '<del>$1</del>');
    // @mentions
    const myNick = String(st.self?.nickname || '').toLowerCase();
    s = s.replace(/(^|[\s(])@([A-Za-z0-9_.-]{2,32})/g, (full, pre, name) => {
      const isMe = myNick && name.toLowerCase() === myNick;
      const isRole = ['everyone', 'here', 'admin', 'staff', 'vip'].includes(name.toLowerCase());
      if (isMe || isRole) return `${pre}<span class="md-mention ${isMe ? 'is-me' : ''}">@${name}</span>`;
      return `${pre}<span class="md-mention">@${name}</span>`;
    });
    // Custom server emojis :name:
    if (Array.isArray(st.customEmojis) && st.customEmojis.length) {
      s = s.replace(/:([a-zA-Z0-9_]{2,24}):/g, (full, name) => {
        const lower = name.toLowerCase();
        const em = st.customEmojis.find((e) => e.kind === 'emoji' && String(e.name).toLowerCase() === lower);
        if (!em) return full;
        const url = resolveMediaUrl(em.url);
        if (!url) return full;
        return stash(`<img class="custom-emoji" src="${esc(url)}" alt=":${esc(em.name)}:" title=":${esc(em.name)}:" loading="lazy" />`);
      });
    }
    // Line breaks
    s = s.replace(/\n/g, '<br>');
    // Restore code blocks and links
    s = s.replace(/\x00TK(\d+)\x00/g, (_, i) => tokens[Number(i)] || '');
    return s;
  }

  function formatCountdown(targetVal) {
    if (!targetVal) {
      // Live Tehran UTC+3:30 clock fallback
      try {
        return 'Tehran ' + new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Tehran',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).format(new Date());
      } catch {
        return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      }
    }
    const targetMs = typeof targetVal === 'number' ? targetVal : Date.parse(targetVal);
    if (!Number.isFinite(targetMs)) return String(targetVal);
    const diff = targetMs - Date.now();
    if (diff <= 0) return 'LIVE NOW';
    const totalSec = Math.floor(diff / 1000);
    const d = Math.floor(totalSec / 86400);
    const h = Math.floor((totalSec % 86400) / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const sec = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return d > 0 ? `${d}d ${pad(h)}h ${pad(m)}m ${pad(sec)}s` : `${pad(h)}h ${pad(m)}m ${pad(sec)}s`;
  }

  function applyUiPrefs() {
    const p = st.uiPrefs || {};
    p.pauseUnfocused = true;
    const app = $('app-root') || document.querySelector('.app');
    if (app) {
      app.classList.remove('high-contrast', 'compact-chat');
    }
    saveJsonStorage(UI_PREFS_KEY, p);
  }

  function invoke(cmd, args) {
    const inv = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke || window.__TAURI__?.invoke;
    if (!inv) return Promise.reject(new Error('Tauri IPC unavailable'));
    return inv(cmd, args);
  }

  function send(obj) {
    if (st.ws && st.ws.readyState === WebSocket.OPEN) {
      st.ws.send(JSON.stringify(obj));
    }
  }

  function toast(msg, kind = 'info') {
    const el = $('toast');
    if (!el) return;
    el.textContent = String(msg ?? '');
    el.className = `toast toast-${['ok', 'warn', 'err', 'error', 'info'].includes(kind) ? (kind === 'error' ? 'err' : kind) : 'info'}`;
    el.classList.remove('hidden');
    clearTimeout(st.toastTimer);
    st.toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function iconUri(id) {
    const entry = st.ts3Icons[String(id)];
    return entry ? (entry.uri || entry) : '';
  }

  function hasRtl(text) {
    return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(String(text || ''));
  }

  const ALLOWED_TEXT_FONTS = new Set((CAT.TEXT_FONTS || []).map(([id]) => id));
  const ALLOWED_TEXT_EFFECTS = new Set((CAT.TEXT_EFFECTS || []).map(([id]) => id));
  const ALLOWED_TEXT_ANIMS = new Set((CAT.TEXT_ANIMS || []).map(([id]) => id));
  const PER_CHAR_ANIMS = new Set(['wave', 'bubble', 'dissolve', 'melt', 'warmup', 'float']);
  const CLIP_TEXT_EFFECTS = new Set(['chrome', 'goldleaf', 'prismfoil']);
  const PLATE_EFFECTS = new Set(['highlight', 'brassplate', 'cyberplate', 'crimsonplate', 'frostglass']);
  const CLIP_TEXT_ANIMS = new Set(['shimmer', 'rainbow']);
  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const SAFE_GRADIENT_RE = /^linear-gradient\(\s*(?:\d{1,3}deg|to\s+(?:top|bottom|left|right)(?:\s+(?:top|bottom|left|right))?)\s*(?:,\s*(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))(?:\s+\d{1,3}%)?){2,5}\s*\)$/;

  function styleAttrs(styleObj) {
    if (!styleObj || typeof styleObj !== 'object') return { cls: '', css: '' };
    const font = String(styleObj.font || '');
    const effect = String(styleObj.effect || '');
    const anim = String(styleObj.anim || '');
    const color = String(styleObj.color || '').trim();
    const isPlateWithClipAnim = PLATE_EFFECTS.has(effect) && CLIP_TEXT_ANIMS.has(anim);
    const isClipFxWithPerChar = CLIP_TEXT_EFFECTS.has(effect) && PER_CHAR_ANIMS.has(anim);
    // Avoid stacking background-clip:text on top of plate backgrounds or per-char transform spans
    const cls = [
      font && font !== 'default' && ALLOWED_TEXT_FONTS.has(font) ? `tf-${esc(font)}` : '',
      effect && effect !== 'none' && ALLOWED_TEXT_EFFECTS.has(effect) ? `te-${esc(effect)}` : '',
      isClipFxWithPerChar ? 'ta-ch-host' : '',
      anim && anim !== 'none' && ALLOWED_TEXT_ANIMS.has(anim) && !isPlateWithClipAnim ? `ta-${esc(anim)}` : '',
    ].filter(Boolean).join(' ');
    const safeCol = HEX_COLOR_RE.test(color) ? esc(color) : '';
    const css = safeCol ? `color:${safeCol};--st-col:${safeCol};` : '';
    return { cls, css };
  }

  function styledTextInnerHtml(text, styleObj) {
    const raw = String(text ?? '');
    const effect = String(styleObj?.effect || '');
    const anim = String(styleObj?.anim || '');
    if (PLATE_EFFECTS.has(effect) && CLIP_TEXT_ANIMS.has(anim)) {
      return `<span class="ta-inner-fx ta-${esc(anim)}">${esc(raw)}</span>`;
    }
    if (!PER_CHAR_ANIMS.has(anim) || hasRtl(raw)) return esc(raw);
    const chars = Array.from(raw);
    return chars.map((ch, i) => (
      `<span class="ta-ch" style="--ci:${i};--cc:${chars.length}">${ch === ' ' ? '&nbsp;' : esc(ch)}</span>`
    )).join('');
  }

  function safeBannerBgStyle(raw) {
    const val = String(raw || '').trim();
    const preset = window.DLP_BANNER_FX?.getPreset(val);
    if (preset) {
      if (preset.img) return `background-image:url('${esc(preset.img)}');background-size:cover;background-position:center;`;
      return `background:${preset.css};`;
    }
    if (SAFE_GRADIENT_RE.test(val) || HEX_COLOR_RE.test(val)) {
      return `background:${esc(val)};`;
    }
    const url = resolveMediaUrl(val);
    if (url && !/['"();\\]/.test(url)) {
      return `background-image:url('${esc(url)}');`;
    }
    const def = window.DLP_BANNER_FX?.getPreset(BANNER_PRESETS[0]);
    return `background:${def ? def.css : 'linear-gradient(135deg,#21242e,#14161c)'};`;
  }

  function buildFxHtml(fxId, opts) {
    return window.DLP_BANNER_FX ? window.DLP_BANNER_FX.buildFxHtml(fxId, opts) : '';
  }

  function avatarSrc(u) {
    if (!u) return '';
    if (u.avatar_kind === 'logo') return 'assets/logo.png';
    if (u.avatar_kind === 'upload' && u.avatar_value) return resolveMediaUrl(u.avatar_value);
    if (u.avatar_kind === 'hero' && u.avatar_value) return iconUri(u.avatar_value);
    return '';
  }

  function isHeroAv(u) {
    return u?.avatar_kind === 'hero' || u?.avatar_kind === 'logo' || (u?.avatar_kind === 'upload' && Boolean(u?.avatar_nobg));
  }

  function avatarInnerHtml(u) {
    const src = avatarSrc(u);
    const letter = esc((Array.from(u?.nickname || st.identity?.nickname || '?')[0] || '?').toUpperCase());
    return src ? `<img src="${esc(src)}" alt="" />` : letter;
  }

  function formatDividerText(name, style) {
    const clean = String(name || 'Category').trim();
    switch (style) {
      case 'box': return `╔══ ${clean} ══╗`;
      case 'diamond': return `◆── ${clean} ──◆`;
      case 'ornate': return `◈═ ${clean} ═◈`;
      case 'cross': return `╬─ ${clean} ─╬`;
      case 'arrows': return `▸── ${clean} ──◂`;
      case 'pipe': return `╠── ${clean} ──╣`;
      default: return clean;
    }
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
  }

  function formatUptime(ms) {
    const total = Math.max(0, Math.floor(Number(ms || 0) / 1000));
    const h = String(Math.floor(total / 3600)).padStart(2, '0');
    const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const s = String(total % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }

  function myPerms() {
    const raw = st.self?.permissions || {};
    if (IS_WEB) {
      return raw.prioritySpeaker ? { prioritySpeaker: true } : {};
    }
    return raw;
  }

  function isGlobalAdmin() {
    if (IS_WEB) return false;
    return Boolean(st.serverPerms?.isGlobalAdmin || st.self?.permissions?.owner);
  }

  function isAdmin() {
    if (IS_WEB) return false;
    if (st.serverPerms?.isGlobalAdmin || st.serverPerms?.isServerAdmin || st.serverPerms?.isServerOwner) return true;
    const p = myPerms();
    return Boolean(
      p.owner || p.admin || p.manageServer || p.manageRoles || p.manageChannels ||
      p.manageBans || p.manageInvites || p.manageBanners || p.kickBan || p.kick ||
      p.moveUsers || p.move || p.forceRename
    );
  }

  function canPrioritySpeaker() {
    const p = st.self?.permissions || {};
    return Boolean(p.prioritySpeaker || p.owner || p.admin);
  }

  function isTimedOut() {
    return Number(st.serverMod.timeoutUntil || 0) > Date.now();
  }

  function isMicLocked() {
    return Boolean(st.serverMod.serverMuted || st.serverMod.serverDeafened || isTimedOut());
  }

  function isDeafLocked() {
    return Boolean(st.serverMod.serverDeafened);
  }

  function formatTimeoutLeft(untilTs) {
    const ms = Number(untilTs || 0) - Date.now();
    if (ms <= 0) return '';
    const mins = Math.ceil(ms / 60000);
    if (mins >= 60) {
      const hrs = Math.floor(mins / 60);
      const rem = mins % 60;
      return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
    }
    return `${mins}m`;
  }

  function lockReasonText() {
    if (st.serverMod.serverDeafened) return 'Server Deafened by administrator';
    if (st.serverMod.serverMuted) return 'Server Muted by administrator';
    if (isTimedOut()) return `Timed out (${formatTimeoutLeft(st.serverMod.timeoutUntil)} remaining)`;
    return '';
  }

  function scheduleTimeoutRefresh() {
    clearTimeout(st.timeoutTimer);
    const ms = Number(st.serverMod.timeoutUntil || 0) - Date.now();
    if (ms > 0) {
      st.timeoutTimer = setTimeout(() => {
        st.voiceEngine?.setServerModeration({
          serverMuted: st.serverMod.serverMuted,
          serverDeafened: st.serverMod.serverDeafened,
          timeoutUntil: st.serverMod.timeoutUntil,
        });
        renderSelfBar();
        renderTree();
      }, Math.min(ms + 250, 2147483000));
    }
  }

  function syncPrioritySpeakers() {
    const prio = [];
    for (const p of st.online.values()) {
      if (p.priority_speaker && p.priority_active !== false) prio.push(p.uid);
    }
    st.voiceEngine?.setPrioritySpeakers(prio);
  }

  function userHasRole(u, rid) {
    return Array.isArray(u?.roles) && u.roles.includes(String(rid));
  }

  function userRankRole(u) {
    if (!u?.roles) return null;
    return u.roles.find((r) => CAT.RANK_IDS.includes(String(r))) || null;
  }

  function isUserBot(u) {
    return Boolean(u?.is_bot || userHasRole(u, '114'));
  }

  function roleEmoji(rid) {
    return (CAT.ROLE_EMOJIS && CAT.ROLE_EMOJIS[String(rid)]) || '';
  }

  function roleIconAndEmojiHtml(rid, size = 14) {
    const rObj = st.roles.find((r) => String(r.id) === String(rid));
    const customIcon = rObj?.icon_url ? resolveMediaUrl(rObj.icon_url) : '';
    if (customIcon) return `<img src="${esc(customIcon)}" class="role-ic-img" style="width:${size}px;height:${size}px;object-fit:contain;flex-shrink:0;" alt="" />`;
    const uri = iconUri(rid);
    if (uri) return `<img src="${esc(uri)}" class="role-ic-img" style="width:${size}px;height:${size}px;object-fit:contain;flex-shrink:0;" alt="" />`;
    if (String(rid) === '324') {
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#fbbf24" style="flex-shrink:0;" aria-hidden="true"><path d="M3 18h18l-1.5-9-4.5 3.5L12 6l-3 6.5L4.5 9 3 18zm0 2.5h18V22H3v-1.5z"/></svg>`;
    }
    return '<span class="role-dot"></span>';
  }

  function getUserOrBot(uid, presFallback) {
    if (!uid) return null;
    const real = st.users.get(uid);
    if (real) return real;
    const pres = presFallback || st.online.get(uid);
    if (pres?.is_bot) {
      const botMeta = (st.bots || []).find((b) => b.uid === uid || `bot:${b.id}` === uid);
      return {
        uid,
        nickname: botMeta?.name || pres.nickname || 'Bot',
        is_bot: true,
        bot_id: pres.bot_id || botMeta?.id || '',
        bot_role: botMeta?.role || pres.bot_role || '',
        roles: ['114'],
        avatar_kind: botMeta?.avatar_kind || pres.avatar_kind || 'hero',
        avatar_value: botMeta?.avatar_value || pres.avatar_value || '23',
      };
    }
    return null;
  }

  function humanOnlineCount() {
    let cnt = 0;
    for (const p of st.online.values()) {
      if (!p?.is_bot) cnt += 1;
    }
    return cnt;
  }

  function humanTotalCount() {
    let cnt = 0;
    for (const u of st.users.values()) {
      if (u && !isUserBot(u)) cnt += 1;
    }
    return Math.max(cnt, humanOnlineCount());
  }

  function onlineRatioLabel() {
    return `${humanOnlineCount()}/${humanTotalCount()}`;
  }

  function isUserStreaming(uid, pres) {
    if (!st.joinedChannelId) return false;
    const presCh = pres?.channel_id != null ? String(pres.channel_id) : '';
    if (presCh && presCh !== String(st.joinedChannelId)) return false;
    const meta = st.activeStreams.get(uid);
    if (meta) {
      const metaCh = String(meta.channel_id || meta.channelId || '');
      if (!metaCh || metaCh === String(st.joinedChannelId)) return true;
      return false;
    }
    return Boolean(pres?.is_streaming && presCh === String(st.joinedChannelId));
  }

  function computeProfileHdrSub(u) {
    if (!u || !Array.isArray(u.roles) || !u.roles.length) return '';
    const parts = [];
    const rankId = userRankRole(u);
    if (rankId) {
      const rankName = CAT.GROUP_NAMES[String(rankId)];
      if (rankName) parts.push(rankName);
    }
    const powerPriority = ['72', '15', '113', '112', '111', '106', '114', '320', '16', '17'];
    const highestPower = powerPriority.find((rid) => u.roles.includes(rid));
    if (highestPower && highestPower !== '16' && highestPower !== '17') {
      const rObj = st.roles.find((r) => String(r.id) === highestPower);
      const pName = rObj?.name || CAT.GROUP_NAMES[highestPower];
      if (pName) parts.push(pName);
    } else if (!parts.length && highestPower) {
      const rObj = st.roles.find((r) => String(r.id) === highestPower);
      const pName = rObj?.name || CAT.GROUP_NAMES[highestPower];
      if (pName) parts.push(pName);
    }
    return parts.join(' · ');
  }

  function powerIconBehindName(u) {
    if (userHasRole(u, '72')) return `<span class="u-adm" title="Owner">${SVG.owner}</span>`;
    if (userHasRole(u, '15') || userHasRole(u, '113')) return `<span class="u-adm" title="Admin">${SVG.admin}</span>`;
    return '';
  }

  function userBadgeStripHtml(u) {
    if (!u?.roles) return '';
    const heroes = u.roles.filter((r) => CAT.HERO_IDS.includes(String(r))).slice(0, 3);
    const funs = u.roles.filter((r) => CAT.FUN_IDS.includes(String(r))).slice(0, 2);
    const rank = userRankRole(u);
    const ids = [...heroes, ...funs, ...(rank ? [rank] : [])];
    return ids.map((id) => {
      const uri = iconUri(id);
      if (!uri) return '';
      return `<img src="${esc(uri)}" class="sg-icon" title="${esc(CAT.GROUP_NAMES[id] || id)}" alt="" />`;
    }).join('');
  }

  function statusIconsAfterName(pres) {
    if (!pres) return '';
    let out = '';
    const timedOut = Number(pres.timeout_until || 0) > Date.now();
    if (pres.priority_speaker && pres.priority_active !== false) {
      out += `<span class="u-status priority" title="Priority Speaker">${UI_SVG.priority}</span>`;
    }
    if (timedOut) {
      out += `<span class="u-status timeout" title="Timed out (${esc(formatTimeoutLeft(pres.timeout_until))})">${UI_SVG.timeout}</span>`;
    }
    if (pres.afk) out += `<span class="u-status afk" title="AFK">${SVG.afk}</span>`;
    if (pres.server_deafened) {
      out += `<span class="u-status server-mod" title="Server Deafened">${UI_SVG.srvDeaf}</span>`;
    } else if (pres.deafened) {
      out += `<span class="u-status deaf" title="Deafened">${SVG.deafened}</span>`;
    } else if (pres.server_muted) {
      out += `<span class="u-status server-mod" title="Server Muted">${UI_SVG.srvMuted}</span>`;
    } else if (pres.muted) {
      out += `<span class="u-status muted" title="Muted">${SVG.muted}</span>`;
    }
    return out;
  }

  function dmKey(a, b) {
    return a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`;
  }

  function parseDmChannel(chId) {
    const s = String(chId || '');
    if (!s.startsWith('dm:')) return null;
    const tokens = s.slice(3).match(/bot:[^:]+|[^:]+/g);
    return tokens && tokens.length === 2 ? tokens : null;
  }

  function chDisplayName(ch) {
    return ch ? String(ch.name || '') : '';
  }

  function chInlineVecHtml(ch) {
    if (!ch || ch.is_temp || !window.DLP_DIVIDERS) return '';
    const count = [...st.online.values()].filter((p) => p.channel_id === ch.id).length;
    return window.DLP_DIVIDERS.renderInner(ch.name, ch.divider_style, { count, max: ch.max_users || 0 }) || '';
  }

  function tabLabel(chId) {
    if (chId === 'all') return 'All Chat';
    if (chId === 'support') return 'Support';
    if (String(chId).startsWith('dm:')) {
      const parts = parseDmChannel(chId);
      if (!parts) return 'Direct Message';
      const [a, b] = parts;
      const otherUid = a === st.self?.uid ? b : a;
      return getUserOrBot(otherUid)?.nickname || 'Direct Message';
    }
    const ch = st.channels.find((c) => c.id === chId);
    return ch ? chDisplayName(ch) : `#${chId}`;
  }

  function setConnDot(mode) {
    const dot = $('conn-dot');
    if (!dot) return;
    dot.className = 'conn-dot ' + (mode || 'offline');
    dot.title = mode === 'online' ? 'Voice server connected' : mode === 'connecting' ? 'Connecting to voice server…' : 'Voice server disconnected';
  }

  function getLocalMute(uid) {
    return Boolean(st.localMutes[uid]);
  }

  function toggleLocalMute(uid) {
    const prev = getLocalMute(uid);
    if (prev) {
      const restore = st.localMutes[`__vol_${uid}`] ?? 100;
      delete st.localMutes[uid];
      delete st.localMutes[`__vol_${uid}`];
      st.voiceEngine?.setPeerVolume(uid, restore);
    } else {
      st.localMutes[`__vol_${uid}`] = st.voiceEngine?.getPeerVolume(uid) ?? 100;
      st.localMutes[uid] = true;
      st.voiceEngine?.setPeerVolume(uid, 0);
    }
    try { localStorage.setItem(LOCAL_MUTE_KEY, JSON.stringify(st.localMutes)); } catch {}
    toast(prev ? 'User unmuted locally.' : 'User muted locally.');
  }

  function buildEngineAudioPayload() {
    const a = st.audio;
    const rawNs = Number(a.noiseStrength ?? 45);
    const ns01 = rawNs > 1 ? Math.max(0, Math.min(1, rawNs / 100)) : Math.max(0, Math.min(1, rawNs));
    return {
      ...a,
      noiseStrength: ns01,
      pttReleaseDelayEnabled: Boolean(a.releaseDelayEnabled),
      pttReleaseDelayMs: Math.round(Math.max(0, Math.min(5, Number(a.releaseDelaySec ?? 0.1))) * 1000),
      pttWithVad: Boolean(a.pttAddVad),
      captureModeProfile: VALID_CAPTURE_PROFILES.has(a.captureModeProfile) ? a.captureModeProfile : 'auto',
      soundboardMuted: Boolean(a.soundboardMuted),
      soundboardVolume: Math.max(0, Math.min(1, Number(a.soundboardVolume ?? 0.55))),
    };
  }

  function saveAudioPrefs() {
    try { localStorage.setItem(AUDIO_STORAGE_KEY, JSON.stringify(st.audio)); } catch {}
    st.voiceEngine?.updateSettings(buildEngineAudioPayload());
  }

  function saveHotkeys() {
    try { localStorage.setItem(HOTKEYS_STORAGE_KEY, JSON.stringify(st.hotkeys)); } catch {}
    pushHotkeysToRust();
  }

  function pushHotkeysToRust() {
    const config = {
      ptt: st.hotkeys.ptt?.vk || null,
      push_to_mute: st.hotkeys.push_to_mute?.vk || null,
      whisper: st.hotkeys.whisper?.vk || null,
      toggle_mute: st.hotkeys.toggle_mute?.vk || null,
      toggle_deafen: st.hotkeys.toggle_deafen?.vk || null,
    };
    invoke('set_voice_hotkeys_cmd', { config }).catch(() => {});
  }

  // ---------- Modal / Drawer / Tab Core ----------
  function focusModalPrimary(id) {
    setTimeout(() => {
      if (id === 'poke-send-modal') {
        const inp = $('poke-msg-in');
        if (inp) { inp.focus(); inp.select?.(); }
      } else if (id === 'poke-notif-modal') {
        $('btn-poke-back')?.focus();
      } else if (id === 'ch-modal') {
        $('cm-name')?.focus();
      } else if (id === 'report-modal') {
        $('rep-reason')?.focus();
      } else if (id === 'cmdk-modal') {
        $('cmdk-in')?.focus();
      } else if (id === 'friends-drawer' && st.friendsTab === 'add') {
        $('fr-add-input')?.focus();
      }
    }, 15);
  }

  function openModal(id) {
    const el = $(id);
    if (!el) return;
    if (isMobileViewport() && (id === 'friends-drawer' || id === 'profile-modal')) {
      const other = id === 'friends-drawer' ? 'profile-modal' : 'friends-drawer';
      const otherEl = $(other);
      if (otherEl && !otherEl.classList.contains('hidden')) {
        otherEl.classList.add('hidden');
        st.modalStack = st.modalStack.filter((x) => x !== other);
      }
      setMobileView(id === 'friends-drawer' ? 'friends' : 'profile', true);
    }
    el.classList.remove('hidden');
    st.modalStack = st.modalStack.filter((x) => x !== id);
    st.modalStack.push(id);
    focusModalPrimary(id);
  }

  function closeModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.add('hidden');
    st.modalStack = st.modalStack.filter((x) => x !== id);
    if (isMobileViewport() && (id === 'friends-drawer' || id === 'profile-modal')) {
      const curView = $('app-root')?.dataset.mobileView;
      if ((id === 'friends-drawer' && curView === 'friends') || (id === 'profile-modal' && curView === 'profile')) {
        setMobileView(st._lastMobileMainView || 'channels', true);
      }
    }
    if (id === 'settings-modal') {
      stopVadTest();
      st.listeningHotkey = null;
      st.voiceEngine?.setMeterActive(false);
      if (!st._settingsSaved && st._settingsSnapshot) {
        try {
          const snap = JSON.parse(st._settingsSnapshot);
          if (snap.audio) st.audio = snap.audio;
          if (snap.hotkeys) st.hotkeys = snap.hotkeys;
          st.voiceEngine?.updateSettings(buildEngineAudioPayload());
          pushHotkeysToRust();
        } catch {}
      }
      st._settingsSnapshot = null;
      st._settingsSaved = false;
    }
    if (id === 'conn-info-modal') {
      clearInterval(st.connInfoTimer);
      st.connInfoTimer = null;
    }
    if (id === 'srv-mgmt-modal') {
      stopHealthPolling();
    }
    if (id === 'img-editor-modal') {
      if (st._ieRafId) {
        cancelAnimationFrame(st._ieRafId);
        st._ieRafId = 0;
      }
      st.ieState = null;
    }
  }

  function closeMenus() {
    $('ctx-menu')?.classList.add('hidden');
    $('ctx-sub')?.classList.add('hidden');
    $('rx-pop')?.classList.add('hidden');
  }

  function switchTab(tab) {
    const valid = IS_WEB ? ['chat'] : ['chat', 'graphic', 'latency', 'lan'];
    const target = valid.includes(tab) ? tab : 'chat';
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      const isAct = btn.dataset.tab === target;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    ['chat', 'graphic', 'latency', 'lan'].forEach((t) => {
      const pane = $(`pane-${t}`);
      if (pane) pane.classList.toggle('hidden', t !== target);
    });
  }

  // Lightweight dynamic dialog (used for channel password prompt, bulk move, ban reason, role editor quick actions)
  function showQuickDialog({ title, bodyHtml, onMount, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, onConfirm, onCancel }) {
    $('dlp-quick-modal')?.remove();
    const bg = document.createElement('div');
    bg.id = 'dlp-quick-modal';
    bg.className = 'modal-bg';
    bg.setAttribute('role', 'dialog');
    bg.setAttribute('aria-modal', 'true');
    bg.innerHTML = `
      <div class="modal-box modal-sm">
        <div class="modal-hdr">
          <div class="modal-title">${esc(title)}</div>
          <button type="button" class="ic-btn" data-qclose="1" aria-label="Close">${SVG.close}</button>
        </div>
        <div class="modal-body stack-md">${bodyHtml}</div>
        <div class="modal-ftr">
          <button type="button" class="btn btn-sm" data-qclose="1">${esc(cancelLabel)}</button>
          <button type="button" class="btn btn-sm ${danger ? 'btn-danger-solid' : 'btn-primary'}" id="dlp-q-ok">${esc(confirmLabel)}</button>
        </div>
      </div>`;
    ($('app-root') || document.body).appendChild(bg);
    const close = () => bg.remove();
    const cancel = () => {
      close();
      if (typeof onCancel === 'function') onCancel();
    };
    let qDownOnBg = false;
    bg.addEventListener('mousedown', (e) => { qDownOnBg = e.target === bg; });
    bg.addEventListener('click', (e) => {
      if (e.target === bg && qDownOnBg) cancel();
      qDownOnBg = false;
    });
    bg.querySelectorAll('[data-qclose]').forEach((b) => { b.onclick = cancel; });
    if (typeof onMount === 'function') onMount(bg, close);
    const okBtn = $('dlp-q-ok');
    if (okBtn) {
      okBtn.onclick = () => {
        if (typeof onConfirm === 'function') {
          const keepOpen = onConfirm(bg, close) === false;
          if (!keepOpen) close();
        } else {
          close();
        }
      };
    }
  }

  // ---------- Frameless Window Controls & Dragging ----------
  function getTauriWindow() {
    return window.__TAURI__?.window?.getCurrentWindow?.() || null;
  }

  function wireWindowControls() {
    if (IS_WEB) return;
    const win = getTauriWindow();
    const minBtn = $('win-min');
    const maxBtn = $('win-max');
    const closeBtn = $('win-close');
    if (minBtn) minBtn.onclick = () => win?.minimize?.();
    if (maxBtn) maxBtn.onclick = () => win?.toggleMaximize?.();
    if (closeBtn) closeBtn.onclick = () => win?.close?.();

    const shouldSkipDrag = (el) => Boolean(
      el.closest('button, input, select, textarea, a, label, .win-ctls, [data-tauri-drag-region="false"]')
    );
    document.querySelectorAll('.topbar, .srv-bar').forEach((bar) => {
      bar.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || shouldSkipDrag(e.target)) return;
        win?.startDragging?.();
      });
      bar.addEventListener('dblclick', (e) => {
        if (shouldSkipDrag(e.target)) return;
        win?.toggleMaximize?.();
      });
    });
  }

  // ---------- Self Bar & Voice Bar ----------
  function renderClippingBadges() {
    $('vf-clip-badge')?.classList.toggle('hidden', !st.clipping);
    $('vo-clip-badge')?.classList.toggle('hidden', !st.clipping);
  }

  function renderWhisperBanner() {
    const banner = $('whisper-banner');
    if (!banner) return;
    const incNames = [...st.incomingWhispers.values()].map((x) => x.from_name).filter(Boolean);
    if (st.whispering) {
      const targetNames = st.activeWhisperUids
        .map((id) => st.users.get(id)?.nickname || st.online.get(id)?.nickname || 'User')
        .filter(Boolean);
      banner.className = 'whisper-banner';
      banner.innerHTML = `<span class="row-gap-sm">${UI_SVG.whisper}<span>Whispering to <strong>${esc(targetNames.join(', ') || 'Whisper List')}</strong></span></span><button type="button" class="btn btn-xs" id="btn-wb-stop">Stop</button>`;
      const stopBtn = $('btn-wb-stop');
      if (stopBtn) stopBtn.onclick = stopWhisperAction;
    } else if (incNames.length > 0) {
      banner.className = 'whisper-banner';
      banner.innerHTML = `<span class="row-gap-sm">${UI_SVG.whisper}<span>Incoming Whisper from <strong>${esc(incNames.join(', '))}</strong></span></span>`;
    } else {
      banner.className = 'whisper-banner hidden';
      banner.innerHTML = '';
    }
    const wBtn = $('btn-vf-whisper');
    const wLbl = $('vf-whisper-lbl');
    if (wBtn) {
      wBtn.classList.toggle('active', st.whispering);
      wBtn.disabled = isMicLocked();
      wBtn.title = st.whisperList.length > 0
        ? `Hold to Whisper (${st.whisperList.length} in list)`
        : 'Hold to Whisper (Right-click users to add)';
    }
    if (wLbl) wLbl.textContent = st.whispering ? 'Whispering…' : 'Whisper';
  }

  function renderSelfBar() {
    const u = st.self;
    const av = $('self-av');
    const nameEl = $('hdr-profile-name');
    const subEl = $('self-status');
    const adminBtn = $('btn-open-srv-mgmt');
    if (adminBtn) adminBtn.classList.toggle('hidden', !isAdmin());

    if (av) {
      const src = avatarSrc(u);
      const letter = esc((Array.from(u?.nickname || st.identity?.nickname || '?')[0] || '?').toUpperCase());
      const stMode = u?.status_mode || st.uiPrefs?.defaultStatus || 'online';
      let dotCls = 'self-dot-badge';
      if (!st.connected || isMicLocked()) dotCls = 'self-dot-badge is-red';
      else if (stMode === 'dnd') dotCls = 'self-dot-badge is-dnd';
      else if (stMode === 'afk' || st.afk) dotCls = 'self-dot-badge is-afk';
      const avKey = `${src}|${letter}`;
      av.classList.toggle('is-hero-av', isHeroAv(u));
      if (st._lastSelfAvKey !== avKey || !$('pb-dot')) {
        st._lastSelfAvKey = avKey;
        av.innerHTML = `${src ? `<img class="self-av-img" src="${esc(src)}" alt="" />` : letter}<span id="pb-dot" class="${dotCls}"></span>`;
      } else {
        const dotEl = $('pb-dot');
        if (dotEl && dotEl.className !== dotCls) dotEl.className = dotCls;
      }
    }
    if (nameEl) {
      const nick = u?.nickname || st.identity?.nickname || 'Connecting…';
      const ns = u?.name_style ? styleAttrs(u.name_style) : { cls: '', css: '' };
      const sig = `${nick}|${ns.cls}|${ns.css}|${u?.name_style?.anim || ''}`;
      if (st._lastSelfNameSig !== sig) {
        st._lastSelfNameSig = sig;
        nameEl.className = `self-name truncate${ns.cls ? ` ${ns.cls}` : ''}`;
        nameEl.style.cssText = ns.css;
        nameEl.innerHTML = u?.name_style ? styledTextInnerHtml(nick, u.name_style) : esc(nick);
      }
    }
    const tagEl = $('self-tagline');
    if (tagEl) {
      const t = String(u?.tagline || '').trim();
      const ts = u?.tagline_style ? styleAttrs(u.tagline_style) : { cls: '', css: '' };
      const sig = `${t}|${ts.cls}|${ts.css}|${u?.tagline_style?.anim || ''}`;
      tagEl.classList.toggle('hidden', !t);
      if (t && st._lastSelfTagSig !== sig) {
        st._lastSelfTagSig = sig;
        tagEl.className = `self-sub truncate${ts.cls ? ` ${ts.cls}` : ''}`;
        tagEl.style.cssText = ts.css;
        tagEl.innerHTML = u?.tagline_style ? styledTextInnerHtml(t, u.tagline_style) : esc(t);
      } else if (!t) {
        st._lastSelfTagSig = '';
        tagEl.textContent = '';
      }
    }
    const profHdrSub = $('prof-hdr-sub');
    if (profHdrSub) profHdrSub.textContent = computeProfileHdrSub(u);
    if (subEl) {
      const ch = st.channels.find((c) => c.id === st.joinedChannelId)
        || (st.voiceChannelMeta?.id === st.joinedChannelId ? st.voiceChannelMeta : null);
      const isStatusOverride = isTimedOut() || st.serverMod.serverDeafened || st.serverMod.serverMuted || !st.connected;
      if (isStatusOverride) {
        subEl.classList.remove('is-vec');
        st._lastSubVecSig = '';
        if (isTimedOut()) subEl.textContent = `Timed out (${formatTimeoutLeft(st.serverMod.timeoutUntil)})`;
        else if (st.serverMod.serverDeafened) subEl.textContent = 'Server Deafened';
        else if (st.serverMod.serverMuted) subEl.textContent = 'Server Muted';
        else subEl.textContent = 'Offline';
      } else if (ch) {
        const vecHtml = chInlineVecHtml(ch);
        if (vecHtml) {
          subEl.classList.add('is-vec');
          if (st._lastSubVecSig !== vecHtml) {
            st._lastSubVecSig = vecHtml;
            subEl.innerHTML = vecHtml;
          }
        } else {
          subEl.classList.remove('is-vec');
          st._lastSubVecSig = '';
          subEl.textContent = ch.name;
        }
      } else {
        subEl.classList.remove('is-vec');
        st._lastSubVecSig = '';
        subEl.textContent = st.afk ? 'AFK / Away' : 'Online';
      }
    }

    const micLocked = isMicLocked();
    const deafLocked = isDeafLocked();
    const noMic = Boolean(!micLocked && st.joinedChannelId && st.micStatus && st.micStatus !== 'ok' && st.micStatus !== 'idle');
    const micBtn = $('btn-mic');
    if (micBtn) {
      const micKey = micLocked ? 'srv' : (noMic ? `nomic:${st.micStatus}` : (st.muted ? 'muted' : 'on'));
      if (st._lastMicKey !== micKey) {
        st._lastMicKey = micKey;
        micBtn.innerHTML = micLocked ? UI_SVG.srvMuted : ((noMic || st.muted) ? SVG.muted : SVG.mic);
      }
      micBtn.dataset.micStatus = st.micStatus || 'idle';
      micBtn.classList.toggle('muted', st.muted || micLocked || noMic);
      micBtn.classList.toggle('mod-locked', micLocked);
      micBtn.classList.toggle('listen-only', noMic);
      const noMicTitles = {
        no_device: 'Listen-Only · No Mic (click to retry)',
        denied: 'Mic Blocked (click to retry)',
        busy: 'Mic Busy (click to retry)',
        insecure_context: 'Mic Unavailable · HTTPS required (click to retry)',
        error: 'Mic Error (click to retry)',
      };
      micBtn.title = micLocked
        ? `Locked: ${lockReasonText()}`
        : (noMic ? (noMicTitles[st.micStatus] || 'Listen-Only (click to retry)') : (st.muted ? 'Unmute Mic' : 'Mute Mic'));
    }
    const deafBtn = $('btn-deaf');
    if (deafBtn) {
      const deafKey = deafLocked ? 'srv' : (st.deafened ? 'deaf' : 'on');
      if (st._lastDeafKey !== deafKey) {
        st._lastDeafKey = deafKey;
        deafBtn.innerHTML = deafLocked ? UI_SVG.srvDeaf : (st.deafened ? SVG.deafened : SVG.headphones);
      }
      deafBtn.classList.toggle('muted', st.deafened || deafLocked);
      deafBtn.classList.toggle('mod-locked', deafLocked);
      deafBtn.title = deafLocked ? 'Locked: Server Deafened by administrator' : (st.deafened ? 'Undeafen' : 'Deafen');
    }
    $('btn-afk')?.classList.toggle('afk-on', st.afk);

    const pendingIn = st.friendRequests.filter((r) => r.to_uid === st.self?.uid && r.status === 'pending').length;
    const fb = $('friends-badge');
    if (fb) {
      fb.textContent = String(pendingIn);
      fb.classList.toggle('hidden', pendingIn === 0);
    }
    const mfb = $('mob-friends-badge');
    if (mfb) {
      mfb.textContent = String(pendingIn);
      mfb.classList.toggle('hidden', pendingIn === 0);
    }

    const vb = $('voice-bar');
    if (vb) {
      const isVoiceLoading = Boolean(st.joinedChannelId && st.joiningChannelId === st.joinedChannelId);
      vb.classList.toggle('hidden', !st.joinedChannelId);
      vb.classList.toggle('is-connecting', isVoiceLoading);
      const vfState = vb.querySelector('.vf-state');
      if (vfState) vfState.textContent = isVoiceLoading ? 'Connecting…' : 'Voice Connected';
      const ch = st.channels.find((c) => c.id === st.joinedChannelId)
        || (st.voiceChannelMeta?.id === st.joinedChannelId ? st.voiceChannelMeta : null);
      const vfCh = $('vf-ch');
      if (vfCh) {
        const vecHtml = ch ? chInlineVecHtml(ch) : '';
        if (vecHtml) {
          vfCh.classList.add('is-vec');
          if (st._lastVfVecSig !== vecHtml) {
            st._lastVfVecSig = vecHtml;
            vfCh.innerHTML = vecHtml;
          }
        } else {
          vfCh.classList.remove('is-vec');
          st._lastVfVecSig = '';
          vfCh.textContent = ch ? ch.name : '—';
        }
      }
      const topoBtn = $('vf-topo');
      if (topoBtn) {
        topoBtn.title = 'Connection Details';
      }
      const scrBtn = $('btn-vf-screen');
      if (scrBtn) {
        scrBtn.classList.toggle('active', Boolean(st.screenSharing));
        scrBtn.title = st.screenSharing ? 'Stop Screen Share' : 'Share Screen';
      }
      const scrVmBtn = $('btn-vf-screen-vmute');
      if (scrVmBtn) {
        scrVmBtn.classList.toggle('hidden', !st.screenSharing);
        scrVmBtn.classList.toggle('active', Boolean(st.screenSharing && st.screenVoiceMutedForViewers));
        scrVmBtn.title = st.screenVoiceMutedForViewers
          ? 'Voice Chat Muted for Stream Viewers (Click to restore)'
          : 'Mute Voice Chat for Stream Viewers';
      }
    }

    renderClippingBadges();
    renderWhisperBanner();
    updateChatPurgeBtn();
    renderServerBanner();
  }

  function updateChatPurgeBtn() {
    const p = myPerms();
    const canPurge = Boolean(p.kickBan || p.owner);
    $('btn-chat-purge')?.classList.toggle('hidden', !canPurge);
  }

  function renderServerBanner() {
    const el = $('server-banner');
    if (!el) return;
    const cfg = st.serverConfig || {};
    const rows = [];
    if (cfg.lockdown_enabled) {
      rows.push(`<div class="server-banner-item is-lockdown"><span class="row-gap-sm">${UI_SVG.lock}<span><strong>LOCKDOWN ACTIVE</strong> — New channel joins and changes are temporarily restricted by staff.</span></span></div>`);
    }
    if (cfg.maintenance_mode) {
      const mTxt = cfg.maintenance_message || 'Scheduled server maintenance in progress.';
      rows.push(`<div class="server-banner-item is-maint"><span class="row-gap-sm">${UI_SVG.warn}<span><strong>MAINTENANCE</strong> — ${esc(mTxt)}</span></span></div>`);
    }
    if (cfg.broadcast_banner) {
      rows.push(`<div class="server-banner-item is-broadcast"><span class="row-gap-sm">${UI_SVG.broadcast}<span>${esc(cfg.broadcast_banner)}</span></span></div>`);
    }
    if (!rows.length) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }
    el.innerHTML = rows.join('');
    el.classList.remove('hidden');
  }

  function applyServerConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    st.serverConfig = { ...st.serverConfig, ...cfg };
    if ($('srv-name-lbl') && st.serverConfig.server_name) {
      applyServerNameLabel(st.activeServer?.name || st.serverConfig.server_name, st.activeServer?.name_style || '');
    }
    renderServerBanner();
    if (!$('srv-mgmt-modal')?.classList.contains('hidden')) {
      renderSmOverview();
    }
  }

  function downloadFile(filename, content, mime = 'application/json') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function formatDurationShort(secs) {
    const s = Math.max(0, Math.floor(Number(secs || 0)));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m ${s % 60}s`;
  }

  function stopHealthPolling() {
    clearInterval(st.healthTimer);
    st.healthTimer = null;
  }

  function startHealthPolling() {
    stopHealthPolling();
    const modal = $('srv-mgmt-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    send({ type: 'admin:health' });
    st.healthTimer = setInterval(() => {
      if (document.hidden) return;
      const m = $('srv-mgmt-modal');
      const ov = $('sm-pane-overview');
      if (!m || m.classList.contains('hidden') || !ov || ov.classList.contains('hidden')) {
        stopHealthPolling();
        return;
      }
      send({ type: 'admin:health' });
    }, 5000);
  }

  // ---------- Channel Tree (Zero-Flicker Surgical Patching) ----------
  function findUserRowEl(uid) {
    const tree = $('channel-tree');
    if (!tree || !uid) return null;
    const escAttr = (typeof CSS !== 'undefined' && CSS.escape)
      ? CSS.escape(String(uid))
      : String(uid).replace(/(["\\])/g, '\\$1');
    return tree.querySelector(`.u-row[data-uid="${escAttr}"]`);
  }

  function computeTreeTopologyKey() {
    const baseOrdered = [...st.channels].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const nonDivById = new Map(baseOrdered.filter((c) => c.kind !== 'divider').map((c) => [c.id, c]));
    // Group sub-channels directly underneath their parent non-divider channel
    const subChildren = new Map();
    const ordered = [];
    for (const c of baseOrdered) {
      if (c.kind !== 'divider' && c.parent_id && nonDivById.has(c.parent_id)) {
        if (!subChildren.has(c.parent_id)) subChildren.set(c.parent_id, []);
        subChildren.get(c.parent_id).push(c);
      }
    }
    const pushWithSubs = (c, depth = 0) => {
      ordered.push({ ...c, _subDepth: depth });
      if (depth < 3 && subChildren.has(c.id)) {
        for (const sub of subChildren.get(c.id)) pushWithSubs(sub, depth + 1);
      }
    };
    for (const c of baseOrdered) {
      if (c.kind !== 'divider' && c.parent_id && nonDivById.has(c.parent_id)) continue;
      pushWithSubs(c, 0);
    }
    const canManage = Boolean(myPerms().manageChannels);
    const chMembers = new Map();
    for (const p of st.online.values()) {
      if (!p?.channel_id) continue;
      if (!chMembers.has(p.channel_id)) chMembers.set(p.channel_id, []);
      chMembers.get(p.channel_id).push(String(p.uid));
    }
    const chParts = ordered.map((ch) => {
      if (ch.kind === 'divider') {
        return `D:${ch.id}:${ch.divider_style || ''}:${ch.name}:${st.collapsedDivs[ch.id] ? 1 : 0}`;
      }
      const mList = (chMembers.get(ch.id) || []).sort().join(',');
      return `C:${ch.id}:${ch.kind}:${ch.divider_style || ''}:${ch.name}:${ch.max_users || 0}:${ch.is_locked ? 1 : 0}:${ch.has_password ? 1 : 0}:${ch.is_temp_generator ? 1 : 0}:${ch.is_temp ? 1 : 0}:[${mList}]`;
    });
    const selItems = [...st.selectedItems].sort().join(',');
    return `${canManage ? 1 : 0}|J:${st.joinedChannelId || ''}|S:${st.selectedChannelId || ''}|X:${selItems}|${chParts.join(';')}`;
  }

  function patchChannelSelectionInTree() {
    const tree = $('channel-tree');
    if (!tree) return;
    tree.querySelectorAll('.ch').forEach((el) => {
      const id = el.dataset.chId;
      const isSelected = st.selectedItems.has(`ch:${id}`) || st.selectedChannelId === id;
      el.classList.toggle('selected', isSelected);
      el.classList.toggle('active', st.joinedChannelId === id);
    });
    st._lastTreeKey = computeTreeTopologyKey();
  }

  function patchPresenceInTree(uid, pres) {
    const oc = $('online-count');
    if (oc) {
      const nextRatio = onlineRatioLabel();
      if (oc.textContent !== nextRatio) oc.textContent = nextRatio;
    }
    const row = findUserRowEl(uid);
    if (!row) return;
    const p = pres || st.online.get(uid);
    const av = row.querySelector('.u-av');
    const inSameVoice = Boolean(st.joinedChannelId && String(p?.channel_id) === String(st.joinedChannelId));
    if (av) av.classList.toggle('speaking', Boolean(p?.speaking && inSameVoice));
    const livePill = row.querySelector('.u-live-pill');
    if (livePill) {
      livePill.classList.toggle('hidden', !isUserStreaming(uid, p));
      livePill.classList.toggle('is-watching', st.watchingStreams.has(uid));
    }
    const statusWrap = row.querySelector('.u-statuses');
    if (statusWrap) {
      const nextHtml = statusIconsAfterName(p);
      if (statusWrap.dataset.sig !== nextHtml) {
        statusWrap.innerHTML = nextHtml;
        statusWrap.dataset.sig = nextHtml;
      }
    }
  }

  function patchAllPresenceInTree() {
    const oc = $('online-count');
    if (oc) {
      const nextRatio = onlineRatioLabel();
      if (oc.textContent !== nextRatio) oc.textContent = nextRatio;
    }
    const tree = $('channel-tree');
    if (!tree) return;
    tree.querySelectorAll('.u-row').forEach((row) => {
      const uid = row.dataset.uid;
      if (!uid) return;
      patchPresenceInTree(uid, st.online.get(uid));
    });
  }

  function renderTree() {
    const oc = $('online-count');
    if (oc) {
      const nextRatio = onlineRatioLabel();
      if (oc.textContent !== nextRatio) oc.textContent = nextRatio;
    }
    const tree = $('channel-tree');
    if (!tree) return;

    const baseOrdered = [...st.channels].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const nonDivById = new Map(baseOrdered.filter((c) => c.kind !== 'divider').map((c) => [c.id, c]));
    // Group sub-channels directly underneath their parent non-divider channel
    const subChildren = new Map();
    const ordered = [];
    for (const c of baseOrdered) {
      if (c.kind !== 'divider' && c.parent_id && nonDivById.has(c.parent_id)) {
        if (!subChildren.has(c.parent_id)) subChildren.set(c.parent_id, []);
        subChildren.get(c.parent_id).push(c);
      }
    }
    const pushWithSubs = (c, depth = 0) => {
      ordered.push({ ...c, _subDepth: depth });
      if (depth < 3 && subChildren.has(c.id)) {
        for (const sub of subChildren.get(c.id)) pushWithSubs(sub, depth + 1);
      }
    };
    for (const c of baseOrdered) {
      if (c.kind !== 'divider' && c.parent_id && nonDivById.has(c.parent_id)) continue;
      pushWithSubs(c, 0);
    }
    const canManage = Boolean(myPerms().manageChannels);
    const canMoveUsers = Boolean(myPerms().moveUsers || myPerms().move || myPerms().owner || myPerms().admin);
    // Pre-group online users by channel_id once (O(C + U) instead of O(C * U))
    const membersByCh = new Map();
    for (const p of st.online.values()) {
      const cid = p.channel_id;
      let arr = membersByCh.get(cid);
      if (!arr) { arr = []; membersByCh.set(cid, arr); }
      arr.push(p);
    }
    let currentDivId = null;
    let catIdx = 0;
    let html = '';

    for (const ch of ordered) {
      if (ch.kind === 'divider') {
        const isThin = ch.divider_style === 'thin' || String(ch.id || '').startsWith('sub-') || Boolean(ch.parent_id);
        if (!isThin) currentDivId = ch.id;
        const collapsed = !isThin && Boolean(st.collapsedDivs[ch.id]);
        if (isThin) {
          if (currentDivId && st.collapsedDivs[currentDivId]) continue;
          const subVecHtml = window.DLP_DIVIDERS?.renderInner(ch.name, ch.divider_style);
          if (subVecHtml) {
            html += `<div class="cat-sub is-vec" draggable="${canManage ? 'true' : 'false'}" data-ch-id="${esc(ch.id)}" data-kind="divider">${subVecHtml}</div>`;
          } else {
            const thinName = window.DLP_DIVIDERS ? window.DLP_DIVIDERS.stripLegacy(ch.name) : ch.name;
            const thinCol = window.DLP_DIVIDERS?.parseStyle(ch.divider_style)?.color || '';
            html += `<div class="cat-sub" draggable="${canManage ? 'true' : 'false'}" data-ch-id="${esc(ch.id)}" data-kind="divider"${thinCol ? ` style="color:${esc(thinCol)};"` : ''}>${esc(thinName)}</div>`;
          }
        } else {
          catIdx++;
          const vecHtml = window.DLP_DIVIDERS?.renderInner(ch.name, ch.divider_style, { idx: catIdx });
          if (vecHtml) {
            html += `<div class="cat is-vec" draggable="${canManage ? 'true' : 'false'}" data-ch-id="${esc(ch.id)}" data-kind="divider">
              <span class="cat-chev">${collapsed ? '▸' : '▾'}</span>
              <span class="cat-vec-wrap">${vecHtml}</span>
              ${canManage ? `<button type="button" class="cat-add" data-cat-add="${esc(ch.id)}" title="Add Channel">${UI_SVG.plus}</button>` : ''}
            </div>`;
          } else {
            const catCol = window.DLP_DIVIDERS?.parseStyle(ch.divider_style)?.color || '';
            html += `<div class="cat" draggable="${canManage ? 'true' : 'false'}" data-ch-id="${esc(ch.id)}" data-kind="divider">
              <span class="cat-chev">${collapsed ? '▸' : '▾'}</span>
              <span class="cat-art"${catCol ? ` style="color:${esc(catCol)};"` : ''}>${esc(ch.name)}</span>
              ${canManage ? `<button type="button" class="cat-add" data-cat-add="${esc(ch.id)}" title="Add Channel">${UI_SVG.plus}</button>` : ''}
            </div>`;
          }
        }
        continue;
      }
      if (currentDivId && st.collapsedDivs[currentDivId]) continue;

      const isJoined = st.joinedChannelId === ch.id;
      const isSelected = st.selectedItems.has(`ch:${ch.id}`) || st.selectedChannelId === ch.id;
      const members = membersByCh.get(ch.id) || [];
      const ic = String(ch.id) === '9'
        ? `${SVG.speaker}${SVG.hash}`
        : (ch.kind === 'voice' ? SVG.speaker : ch.kind === 'text' ? SVG.hash : SVG.info);
      const cap = ch.max_users > 0 ? `${members.length}/${ch.max_users}` : '';
      const chVecHtml = (!ch.is_temp && window.DLP_DIVIDERS)
        ? window.DLP_DIVIDERS.renderInner(ch.name, ch.divider_style, { count: members.length, max: ch.max_users || 0 })
        : '';
      const chCls = ['ch', chVecHtml ? 'is-vec' : '', isJoined ? 'active' : '', isSelected ? 'selected' : '', members.length > 0 ? 'occupied' : '', ch.kind === 'info' ? 'muted-ch' : '', ch._subDepth > 0 ? 'is-sub-ch' : ''].filter(Boolean).join(' ');
      const subPadStyle = ch._subDepth > 0 ? ` style="margin-left:${Math.min(3, ch._subDepth) * 16}px;"` : '';
      const subPrefix = ch._subDepth > 0 ? '<span class="muted-xs" style="opacity:.65;margin-right:3px;">└</span>' : '';

      if (ch.is_temp_generator) {
        html += `<div class="temp-gen-wrap"><button type="button" class="btn btn-sm w-full temp-gen-btn" data-temp-gen="${esc(ch.id)}">${UI_SVG.plus}<span>Create Temp Room</span></button></div>`;
        continue;
      }

      html += `<div class="${chCls}"${subPadStyle} draggable="${canManage ? 'true' : 'false'}" data-ch-id="${esc(ch.id)}" data-kind="${esc(ch.kind)}">
        <span class="ch-left min-w-0">
          ${subPrefix}<span style="display:inline-flex;align-items:center;gap:3px;opacity:0.78;flex-shrink:0;">${ic}</span>
          ${chVecHtml ? `<span class="ch-vec-wrap">${chVecHtml}</span>` : `<span class="ch-name truncate" dir="auto">${esc(ch.name)}</span>`}
          ${ch.is_temp_generator ? '<span class="ch-tag ch-tag-gen">+ CREATE</span>' : ''}
          ${ch.is_temp ? '<span class="ch-tag ch-tag-temp">TEMP</span>' : ''}
          ${ch.is_locked || ch.has_password ? `<span style="display:inline-flex;opacity:0.78;flex-shrink:0;" title="Locked / Password">${SVG.lock}</span>` : ''}
        </span>
        ${cap ? `<span class="ch-lim tabular">${cap}</span>` : ''}
      </div>`;

      for (const pres of members) {
        const u = getUserOrBot(pres.uid, pres);
        if (!u) continue;
        const isMe = u.uid === st.self?.uid;
        const isJoining = isMe && st.joiningChannelId === ch.id;
        const uSel = st.selectedItems.has(`u:${u.uid}`);
        const bot = isUserBot(u);
        const lMuted = !bot && getLocalMute(u.uid);
        const streaming = !bot && isUserStreaming(u.uid, pres);
        const stHtml = statusIconsAfterName(pres);
        const uNs = !bot && u.name_style ? styleAttrs(u.name_style) : { cls: '', css: '' };
        const hasStyled = Boolean(uNs.cls || uNs.css);
        html += `<div class="u-row ${uSel ? 'selected' : ''} ${bot ? 'is-bot' : ''}" draggable="${canMoveUsers && !bot ? 'true' : 'false'}" data-uid="${esc(u.uid)}" data-ch-id="${esc(ch.id)}">
          <span class="u-left min-w-0">
            <span class="u-av ${isHeroAv(u) ? 'is-hero-av' : ''} ${pres.speaking && st.joinedChannelId && String(ch.id) === String(st.joinedChannelId) ? 'speaking' : ''}">${avatarInnerHtml(u)}</span>
            ${bot ? '' : powerIconBehindName(u)}
            <span class="u-name-wrap">
              <span class="u-name ${hasStyled ? 'is-styled' : 'truncate'} ${isMe ? 'is-me' : ''} ${uNs.cls}" style="${uNs.css}">${bot ? esc(u.nickname) : styledTextInnerHtml(u.nickname, u.name_style)}</span>
              ${bot ? '' : `<button type="button" class="u-live-pill ${streaming ? '' : 'hidden'} ${st.watchingStreams.has(u.uid) ? 'is-watching' : ''}" data-watch-uid="${esc(u.uid)}" title="${isMe ? 'Preview your share' : 'Watch stream'}">LIVE</button>`}
            </span>
            ${bot ? '<span class="bot-tag">BOT</span>' : ''}
            ${lMuted ? `<span class="u-status muted" title="Locally Muted">${SVG.muted}</span>` : ''}
            ${!bot && st.whisperList.includes(String(u.uid)) ? (st.whispering && st.activeWhisperUids.includes(String(u.uid)) ? `<span class="u-status whisper-on" title="Whispering">${UI_SVG.whisper}</span>` : `<span class="u-status whisper-listed" title="In Whisper List">${UI_SVG.whisper}</span>`) : ''}
            <span class="u-statuses" data-sig="${esc(stHtml)}">${stHtml}</span>
            ${isJoining ? '<span class="sync-spin u-join-spin" title="Connecting to voice…"></span>' : ''}
          </span>
          <span class="sg-strip">${bot ? '' : userBadgeStripHtml(u)}</span>
        </div>`;
      }
    }

    if (!ordered.length) {
      html = `<div class="center-pad muted-xs">${st.connected ? 'No channels configured yet.' : 'Connecting to DeadlockPersian voice server…'}</div>`;
    }

    const prevScroll = tree.scrollTop;
    tree.innerHTML = html;
    tree.scrollTop = prevScroll;
    clearTimeout(st.hoverTimer);
    clearTimeout(st.chHoverTimer);
    st._lastTreeKey = computeTreeTopologyKey();

    // Bulk selection bar
    const bulkUids = [...st.selectedItems].filter((k) => k.startsWith('u:'));
    const bulkChs = [...st.selectedItems].filter((k) => k.startsWith('ch:'));
    const totalBulk = bulkUids.length + bulkChs.length;
    const bulkBar = $('bulk-bar');
    if (bulkBar) {
      bulkBar.classList.toggle('hidden', totalBulk < 2);
      const lbl = $('bulk-lbl');
      if (lbl) lbl.textContent = `${totalBulk} selected`;
      const act = $('btn-bulk-act');
      if (act) {
        const canBulk = isAdmin();
        act.textContent = canBulk ? 'Bulk Action' : 'Clear';
        act.onclick = () => {
          if (canBulk) {
            openBulkActionDialog(
              bulkUids.map((k) => k.slice(2)),
              bulkChs.map((k) => k.slice(3))
            );
          } else {
            st.selectedItems.clear();
            renderTree();
          }
        };
      }
    }

    // Divider collapse & quick add
    tree.querySelectorAll('.cat').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest?.('[data-cat-add]')) return;
        const id = el.dataset.chId;
        st.collapsedDivs[id] = !st.collapsedDivs[id];
        renderTree();
      };
      el.oncontextmenu = (e) => openChannelCtx(e, el.dataset.chId);
    });
    tree.querySelectorAll('.cat-sub').forEach((el) => {
      el.oncontextmenu = (e) => openChannelCtx(e, el.dataset.chId);
    });
    tree.querySelectorAll('[data-cat-add]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        openChannelModal(null, 'voice', btn.dataset.catAdd);
      };
    });
    tree.querySelectorAll('[data-temp-gen]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        joinVoice(btn.dataset.tempGen);
      };
    });

    // Channel click (1st select, 2nd join) — surgical class toggle when only selection changes!
    tree.querySelectorAll('.ch').forEach((el) => {
      const id = el.dataset.chId;
      const kind = el.dataset.kind;
      el.onclick = (e) => {
        if (e.ctrlKey || e.metaKey) {
          if (st.selectedItems.size === 0 && st.selectedChannelId) {
            st.selectedItems.add(`ch:${st.selectedChannelId}`);
          }
          const k = `ch:${id}`;
          if (st.selectedItems.has(k)) {
            st.selectedItems.delete(k);
            if (st.selectedChannelId === id) st.selectedChannelId = null;
          } else {
            st.selectedItems.add(k);
          }
          renderTree();
          return;
        }
        const hadBulk = st.selectedItems.size > 0;
        st.selectedItems.clear();
        st.selectedChannelId = id;
        if (hadBulk) renderTree();
        else patchChannelSelectionInTree();
        if (isMobileViewport()) {
          if (kind === 'voice') joinVoice(id);
          else openChatTab(id);
        }
      };
      el.ondblclick = () => {
        if (kind === 'voice') joinVoice(id);
        else openChatTab(id);
      };
      el.oncontextmenu = (e) => openChannelCtx(e, id);
      el.onmouseenter = () => scheduleChannelHoverCard(el, id);
      el.onmouseleave = scheduleHideChannelHoverCard;
    });

    // Drag-and-drop reorder for channels/dividers (admins) + drag-move users into voice channels
    if (canManage) {
      tree.querySelectorAll('.cat[draggable="true"], .cat-sub[draggable="true"], .ch[draggable="true"]').forEach((el) => {
        el.ondragstart = (e) => {
          st.dragUserIds = null;
          st.dragChId = el.dataset.chId;
          e.dataTransfer.effectAllowed = 'move';
        };
        el.ondragover = (e) => {
          e.preventDefault();
          el.classList.add('drag-over');
        };
        el.ondragleave = () => el.classList.remove('drag-over');
        el.ondrop = (e) => {
          e.preventDefault();
          el.classList.remove('drag-over');
          const targetId = el.dataset.chId;
          if (st.dragUserIds?.length && el.dataset.kind === 'voice') {
            send({ type: 'admin:user_move', target_uids: st.dragUserIds, channel_id: targetId });
            st.dragUserIds = null;
            if (st.selectedItems.size > 1) { st.selectedItems.clear(); renderTree(); }
            return;
          }
          if (!st.dragChId || st.dragChId === targetId) return;
          const ids = ordered.map((c) => c.id);
          const from = ids.indexOf(st.dragChId);
          const to = ids.indexOf(targetId);
          st.dragChId = null;
          if (from < 0 || to < 0) return;
          const [moved] = ids.splice(from, 1);
          ids.splice(to, 0, moved);
          send({ type: 'admin:channel_reorder', order: ids });
        };
      });
    } else if (canMoveUsers) {
      tree.querySelectorAll('.ch[data-kind="voice"]').forEach((el) => {
        el.ondragover = (e) => {
          if (!st.dragUserIds?.length) return;
          e.preventDefault();
          el.classList.add('drag-over');
        };
        el.ondragleave = () => el.classList.remove('drag-over');
        el.ondrop = (e) => {
          e.preventDefault();
          el.classList.remove('drag-over');
          if (!st.dragUserIds?.length) return;
          send({ type: 'admin:user_move', target_uids: st.dragUserIds, channel_id: el.dataset.chId });
          st.dragUserIds = null;
          if (st.selectedItems.size > 1) { st.selectedItems.clear(); renderTree(); }
        };
      });
    }

    // LIVE stream pills inside tree
    tree.querySelectorAll('[data-watch-uid]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        watchUserStream(btn.dataset.watchUid);
      };
    });

    // User rows (supports virtual bots cleanly + normal left-click selection)
    tree.querySelectorAll('.u-row').forEach((el) => {
      const uid = el.dataset.uid;
      el.onclick = (e) => {
        if (e.target.closest?.('[data-watch-uid]') || e.target.closest?.('.inline-rename-in')) return;
        const k = `u:${uid}`;
        if (e.ctrlKey || e.metaKey) {
          st.selectedItems.has(k) ? st.selectedItems.delete(k) : st.selectedItems.add(k);
          renderTree();
          return;
        }
        const hadBulk = st.selectedItems.size > 1;
        st.selectedItems.clear();
        st.selectedItems.add(k);
        st.selectedChannelId = null;
        if (hadBulk) {
          renderTree();
        } else {
          tree.querySelectorAll('.u-row').forEach((r) => r.classList.toggle('selected', r.dataset.uid === uid));
          tree.querySelectorAll('.ch').forEach((c) => c.classList.remove('selected'));
          st._lastTreeKey = computeTreeTopologyKey();
        }
        if (isMobileViewport()) showHoverCard(el, uid);
      };
      el.onmousedown = (e) => {
        if (e.button === 1) e.preventDefault();
      };
      el.onauxclick = (e) => {
        if (e.button === 1) {
          e.preventDefault();
          openConnInfoModal(uid);
        }
      };
      el.onmouseenter = () => scheduleHoverCard(el, uid);
      el.onmouseleave = scheduleHideHoverCard;
      el.oncontextmenu = (e) => openUserCtx(e, uid);
      if (canMoveUsers && !el.classList.contains('is-bot')) {
        el.ondragstart = (e) => {
          st.dragChId = null;
          const key = `u:${uid}`;
          const selUids = [...st.selectedItems].filter((k) => k.startsWith('u:')).map((k) => k.slice(2));
          st.dragUserIds = (st.selectedItems.has(key) && selUids.length > 0) ? selUids : [uid];
          e.dataTransfer.effectAllowed = 'move';
        };
        el.ondragend = () => {
          st.dragUserIds = null;
          tree.querySelectorAll('.drag-over').forEach((n) => n.classList.remove('drag-over'));
        };
      }
    });
  }

  // ---------- Channel Banner Cards, Hover Preview & Mini-Apps ----------
  function getChannelBannerCard(chId) {
    if (!chId) return null;
    if (st.bannerCards && st.bannerCards[chId] && typeof st.bannerCards[chId] === 'object') {
      return st.bannerCards[chId];
    }
    const ch = st.channels.find((c) => c.id === chId);
    if (ch?.banner_card && typeof ch.banner_card === 'object') return ch.banner_card;
    if (ch?.banner_card_json) {
      try {
        const parsed = JSON.parse(ch.banner_card_json);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {}
    }
    return null;
  }

  function renderBannerWidgetHtml(chId, widget, { preview = false } = {}) {
    if (!widget || !widget.type || widget.type === 'none') return '';
    const wState = (st.widgetStates && st.widgetStates[chId]) || {};
    if (widget.type === 'poll') {
      const pollId = widget.id || 'default';
      const opts = Array.isArray(widget.options) ? widget.options : [];
      if (!opts.length) return '';
      const votesObj = (wState.polls && wState.polls[pollId]) || {};
      const total = opts.reduce((acc, _, i) => acc + (Array.isArray(votesObj[String(i)]) ? votesObj[String(i)].length : 0), 0);
      return `<div class="bn-widget bn-poll">
        <div class="row-between"><strong class="strong-xs">${esc(widget.question || 'Quick Poll')}</strong><span class="muted-xs tabular">${total} vote${total === 1 ? '' : 's'}</span></div>
        <div class="stack-xs mt-xs">
          ${opts.map((opt, idx) => {
            const voters = Array.isArray(votesObj[String(idx)]) ? votesObj[String(idx)] : [];
            const pct = total > 0 ? Math.round((voters.length / total) * 100) : 0;
            const voted = voters.includes(st.self?.uid);
            return `<button type="button" class="bn-poll-opt ${voted ? 'voted' : ''}" ${preview ? 'disabled' : ''} data-bn-poll="${esc(chId)}" data-poll-id="${esc(pollId)}" data-poll-idx="${idx}">
              <span class="bn-poll-fill" style="width:${pct}%"></span>
              <span class="bn-poll-lbl">${esc(opt)}</span>
              <span class="bn-poll-pct tabular">${pct}% (${voters.length})</span>
            </button>`;
          }).join('')}
        </div>
      </div>`;
    }
    if (widget.type === 'countdown') {
      return `<div class="bn-widget bn-countdown">
        <span class="muted-xs uppercase">${esc(widget.label || 'Server Clock')}</span>
        <strong class="mono-sm text-hi tabular" data-bn-cd="${esc(widget.target || '')}">${esc(formatCountdown(widget.target || ''))}</strong>
      </div>`;
    }
    if (widget.type === 'rules') {
      const items = Array.isArray(widget.items) ? widget.items : [];
      if (!items.length) return '';
      const checkedMap = st.bannerRulesChecked[chId] || {};
      return `<div class="bn-widget bn-rules">
        <div class="muted-xs uppercase mb-xs">Rules Checklist</div>
        <div class="stack-xs">
          ${items.map((txt, idx) => {
            const on = Boolean(checkedMap[String(idx)]);
            return `<label class="row-gap-sm cursor-pointer bn-rule-row">
              <input type="checkbox" class="chk" ${on ? 'checked' : ''} ${preview ? 'disabled' : ''} data-bn-rule="${esc(chId)}" data-rule-idx="${idx}" />
              <span class="${on ? 'text-muted line-through' : 'strong-xs'}">${esc(txt)}</span>
            </label>`;
          }).join('')}
        </div>
      </div>`;
    }
    if (widget.type === 'lfg') {
      const wId = widget.id || 'lfg';
      const slots = Math.max(2, Math.min(12, Number(widget.slots || 6)));
      const signups = (wState.lfg && Array.isArray(wState.lfg[wId])) ? wState.lfg[wId] : [];
      const joined = signups.some((s) => (typeof s === 'string' ? s : s.uid) === st.self?.uid);
      return `<div class="bn-widget bn-lfg">
        <div class="row-between">
          <span class="strong-xs">Squad Slots <span class="mono-xs tabular text-hi">${signups.length} / ${slots}</span></span>
          <button type="button" class="btn btn-xs ${joined ? '' : 'btn-primary'}" ${preview ? 'disabled' : ''} data-bn-lfg="${esc(chId)}" data-lfg-wid="${esc(wId)}">${joined ? 'Leave Slot' : 'Join Squad'}</button>
        </div>
        <div class="chip-row mt-xs">
          ${signups.map((s) => {
            const sUid = typeof s === 'string' ? s : s.uid;
            const sName = (typeof s === 'object' && s.nickname) ? s.nickname : (st.users.get(sUid)?.nickname || sUid.slice(0, 8));
            return `<span class="stat-pill">${esc(sName)}</span>`;
          }).join('') || '<span class="muted-xs">No players signed up yet.</span>'}
        </div>
      </div>`;
    }
    return '';
  }

  function buildBannerCardInnerHtml(chId, card, { compact = false, preview = false, showActions = false } = {}) {
    if (!card) return '';
    const mediaUrl = resolveMediaUrl(card.media_url || card.mediaUrl || '');
    const mType = String(card.media_type || card.mediaType || 'none');
    let mediaHtml = '';
    if (mediaUrl && (mType === 'image' || mType === 'gif')) {
      mediaHtml = `<div class="bn-media-wrap ${compact ? 'compact' : ''}">
        <img src="${esc(mediaUrl)}" alt="${esc(card.title || 'Banner')}" class="bn-media-img" ${preview || compact ? '' : `data-lb-url="${esc(mediaUrl)}"`} />
      </div>`;
    } else if (mediaUrl && mType === 'video' && !compact) {
      mediaHtml = `<div class="bn-media-wrap">
        <video src="${esc(mediaUrl)}" class="bn-media-video" autoplay loop muted playsinline></video>
        <button type="button" class="ic-btn bn-vid-mute" data-bn-vmute="1" title="Toggle mute">${UI_SVG.volumeMute}</button>
      </div>`;
    }
    const mdTxt = String(card.markdown || '').trim();
    const widget = card.widget && typeof card.widget === 'object' ? card.widget : null;

    return `${mediaHtml}
      <div class="bn-body">
        ${card.title || card.subtitle ? `<div class="bn-head row-between gap-sm">
          <div class="min-w-0">
            ${card.title ? `<strong class="${compact ? 'strong-sm' : 'strong-md'}" dir="auto">${esc(card.title)}</strong>` : ''}
            ${card.subtitle ? `<div class="muted-xs" dir="auto">${esc(card.subtitle)}</div>` : ''}
          </div>
        </div>` : ''}
        ${mdTxt ? `<div class="bn-markdown" dir="auto">${renderMarkdown(mdTxt)}</div>` : ''}
        ${!compact && widget && widget.type !== 'none' ? renderBannerWidgetHtml(chId, widget, { preview }) : ''}
        ${compact && widget && widget.type !== 'none' ? `<span class="badge-blue" style="width:fit-content;">Widget: ${esc(widget.type.toUpperCase())}</span>` : ''}
      </div>`;
  }

  function wireBannerInteractions(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll('[data-lb-url]').forEach((img) => {
      img.onclick = () => openLightbox(img.dataset.lbUrl);
    });
    rootEl.querySelectorAll('[data-bn-vmute]').forEach((btn) => {
      btn.onclick = () => {
        const vid = btn.parentElement?.querySelector('video');
        if (!vid) return;
        vid.muted = !vid.muted;
        btn.innerHTML = vid.muted ? UI_SVG.volumeMute : UI_SVG.vol;
      };
    });
    rootEl.querySelectorAll('[data-bn-poll]').forEach((btn) => {
      btn.onclick = () => {
        send({
          type: 'banner:poll_vote',
          channelId: btn.dataset.bnPoll,
          pollId: btn.dataset.pollId,
          optionIdx: Number(btn.dataset.pollIdx),
        });
      };
    });
    rootEl.querySelectorAll('[data-bn-rule]').forEach((chk) => {
      chk.onchange = () => {
        const cid = chk.dataset.bnRule;
        const rIdx = chk.dataset.ruleIdx;
        if (!st.bannerRulesChecked[cid]) st.bannerRulesChecked[cid] = {};
        st.bannerRulesChecked[cid][rIdx] = Boolean(chk.checked);
        saveJsonStorage(BANNER_RULES_KEY, st.bannerRulesChecked);
        renderTopChannelBanner();
      };
    });
    rootEl.querySelectorAll('[data-bn-lfg]').forEach((btn) => {
      btn.onclick = () => {
        send({
          type: 'banner:lfg_toggle',
          channelId: btn.dataset.bnLfg,
          widgetId: btn.dataset.lfgWid,
          roleTag: '',
        });
      };
    });
    rootEl.querySelectorAll('.md-spoiler').forEach((sp) => {
      sp.onclick = () => sp.classList.toggle('revealed');
      sp.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sp.classList.toggle('revealed'); } };
    });
    if (!IS_WEB) {
      rootEl.querySelectorAll('a.md-link').forEach((a) => {
        a.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const href = a.getAttribute('href') || '';
          if (/^https?:\/\//i.test(href)) {
            invoke('open_download_url', { url: href }).catch(() => toast('Could not open link.', 'err'));
          }
        };
      });
    }
  }

  function startBannerCountdownTicker() {
    clearInterval(st.bannerTickerTimer);
    st.bannerTickerTimer = setInterval(() => {
      if (document.hidden) return;
      const top = $('ch-banner-top');
      if (!top || top.classList.contains('hidden')) return;
      top.querySelectorAll('[data-bn-cd]').forEach((el) => {
        el.textContent = formatCountdown(el.dataset.bnCd || '');
      });
    }, 1000);
  }

  function effectiveBannerCard(chId) {
    const card = getChannelBannerCard(chId);
    const hasCustom = Boolean(card && card.enabled !== false && (card.title || card.subtitle || card.media_url || card.markdown || card.ascii || (card.widget && card.widget.type !== 'none')));
    return hasCustom ? card : null;
  }

  function renderTopChannelBanner() {
    const el = $('ch-banner-top');
    const infoBtn = $('btn-ch-info-toggle');
    if (!el) return;
    const chId = st.activeChatTab;
    const card = effectiveBannerCard(chId);
    const hasCard = Boolean(card);
    const collapsed = hasCard && Boolean(st.bannerCollapsed[chId]);
    if (infoBtn) {
      infoBtn.classList.toggle('active', hasCard && !collapsed);
      infoBtn.setAttribute('aria-pressed', hasCard && !collapsed ? 'true' : 'false');
    }
    const existingInline = $('ch-banner-inline');
    if (existingInline) existingInline.remove();
    if (!hasCard || collapsed) {
      if (!el.classList.contains('hidden')) {
        el.classList.add('hidden');
        el.innerHTML = '';
        st._lastBannerKey = '';
      }
      clearInterval(st.bannerTickerTimer);
      st.bannerTickerTimer = null;
      return;
    }
    const wState = (st.widgetStates && st.widgetStates[chId]) || {};
    const rulesChecked = st.bannerRulesChecked[chId] || {};
    const nextKey = `${chId}|top|${JSON.stringify(card)}|${JSON.stringify(wState)}|${JSON.stringify(rulesChecked)}`;

    el.classList.remove('hidden');
    const isInfoCh = st.channels.find((c) => c.id === chId)?.kind === 'info';
    el.classList.toggle('is-full-info', isInfoCh);
    if (st._lastBannerKey !== nextKey || !el.innerHTML) {
      st._lastBannerKey = nextKey;
      el.innerHTML = buildBannerCardInnerHtml(chId, card, { showActions: false });
      wireBannerInteractions(el);
    }
    if (el.querySelector('[data-bn-cd]')) startBannerCountdownTicker();
    else { clearInterval(st.bannerTickerTimer); st.bannerTickerTimer = null; }
  }

  function buildMinimalChannelPreviewHtml(ch) {
    const kind = String(ch.kind || 'voice').toLowerCase();
    const kindLabel = kind === 'voice' ? 'Voice' : kind === 'info' ? 'Info' : 'Text';
    const members = [...st.online.values()].filter((p) => p.channel_id === ch.id);
    const humanCnt = members.filter((p) => !p.is_bot).length;
    const parts = [kindLabel];
    if (kind === 'voice') {
      if (ch.max_users > 0) parts.push(`${members.length} / ${ch.max_users}`);
      else parts.push(humanCnt > 0 ? `${humanCnt} in room` : 'Empty');
    }
    const slowSec = Number(ch.slowmode_sec || 0);
    if (slowSec > 0) parts.push(`Slowmode ${slowSec}s`);
    if (ch.is_locked || ch.has_password) parts.push('Locked');
    const topic = String(ch.topic || '').trim();
    const memberNames = kind === 'voice' && members.length
      ? members.slice(0, 5).map((p) => esc(getUserOrBot(p.uid, p)?.nickname || p.nickname || 'User')).join(', ') + (members.length > 5 ? ` +${members.length - 5}` : '')
      : '';

    return `<div class="bn-body ch-preview-card">
      <div class="bn-head">
        <strong class="strong-sm truncate ${hasRtl(chDisplayName(ch)) ? 'rtl' : ''}">${esc(chDisplayName(ch))}</strong>
        <div class="ch-preview-meta">${esc(parts.join(' · '))}</div>
      </div>
      ${topic ? `<div class="bn-markdown">${renderMarkdown(topic)}</div>` : ''}
      ${memberNames ? `<div class="ch-preview-members truncate">${memberNames}</div>` : ''}
    </div>`;
  }

  function scheduleChannelHoverCard(anchor, chId) {
    if (isMobileViewport()) return;
    clearTimeout(st.chHoverHideTimer);
    clearTimeout(st.chHoverTimer);
    const ch = st.channels.find((c) => c.id === chId);
    if (!ch || ch.kind === 'divider') return;
    const card = getChannelBannerCard(chId);
    const hasBanner = Boolean(card && card.enabled !== false && (card.title || card.subtitle || card.media_url || card.markdown || card.ascii || (card.widget && card.widget.type !== 'none')));
    st.chHoverTimer = setTimeout(() => {
      if (!anchor || !anchor.isConnected) return;
      const rect = anchor.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const box = $('ch-hover-card');
      if (!box) return;
      st.chHoverId = chId;
      box.innerHTML = hasBanner
        ? buildBannerCardInnerHtml(chId, card, { compact: true })
        : buildMinimalChannelPreviewHtml(ch);
      box.classList.remove('hidden');
      const boxRect = box.getBoundingClientRect();
      const cw = Math.min(boxRect.width || box.offsetWidth || 344, window.innerWidth - 20);
      const chH = Math.min(boxRect.height || box.offsetHeight || 160, window.innerHeight - 20);
      let left = rect.right + 10;
      if (left + cw > window.innerWidth - 10) {
        left = Math.max(10, rect.left - cw - 10);
      }
      if (left + cw > window.innerWidth - 10) {
        left = Math.max(10, window.innerWidth - cw - 10);
      }
      const top = Math.min(window.innerHeight - chH - 10, Math.max(10, rect.top));
      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
      if (!box.classList.contains('is-open')) void box.offsetWidth;
      box.classList.add('is-open');
    }, 140);
  }

  function scheduleHideChannelHoverCard() {
    clearTimeout(st.chHoverTimer);
    clearTimeout(st.chHoverHideTimer);
    st.chHoverHideTimer = setTimeout(() => {
      $('ch-hover-card')?.classList.remove('is-open');
      st.chHoverId = null;
    }, 160);
  }

  // ---------- Image Lightbox & Built-in Canvas Image Editor ----------
  function openLightbox(url) {
    const safe = resolveMediaUrl(url);
    if (!safe) return;
    const lb = $('img-lightbox');
    const img = $('lb-img');
    const dl = $('lb-dl');
    if (!lb || !img) return;
    img.src = safe;
    if (dl) dl.href = safe;
    lb.classList.remove('hidden');
  }

  function closeLightbox() {
    $('img-lightbox')?.classList.add('hidden');
    if ($('lb-img')) $('lb-img').src = '';
  }

  function scheduleDrawImageEditor() {
    if (st._ieRafId) return;
    st._ieRafId = requestAnimationFrame(() => {
      st._ieRafId = 0;
      drawImageEditor();
    });
  }

  function refitImageEditorBase(s, cw, ch) {
    if (!s?.img) return;
    const nw = Math.max(1, s.img.naturalWidth);
    const nh = Math.max(1, s.img.naturalHeight);
    const rotQuarter = Math.abs(Math.round(s.rot / 90)) % 2 === 1;
    const effW = rotQuarter ? nh : nw;
    const effH = rotQuarter ? nw : nh;
    const scale = Math.min(cw / effW, ch / effH);
    s.baseW = nw * scale;
    s.baseH = nh * scale;
  }

  function drawImageEditor() {
    const s = st.ieState;
    const canvas = $('ie-canvas');
    if (!s || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const cw = canvas.width || 600;
    const ch = canvas.height || 360;
    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = '#0d0f14';
    ctx.fillRect(0, 0, cw, ch);

    ctx.save();
    ctx.translate(cw / 2 + s.panX, ch / 2 + s.panY);
    ctx.rotate((s.rot * Math.PI) / 180);
    ctx.scale(s.flipH ? -s.zoom : s.zoom, s.flipV ? -s.zoom : s.zoom);
    ctx.filter = `brightness(${s.bright}%) contrast(${s.contrast}%) saturate(${s.sat}%)`;
    ctx.drawImage(s.img, -s.baseW / 2, -s.baseH / 2, s.baseW, s.baseH);
    ctx.restore();

    const mask = $('ie-crop-mask');
    if (mask) {
      let mw = cw * 0.84;
      let mh = ch * 0.84;
      if (s.aspect === '1:1') {
        const side = Math.min(cw, ch) * 0.84;
        mw = side; mh = side;
      } else if (s.aspect === '16:9') {
        mw = cw * 0.88; mh = mw * (9 / 16);
        if (mh > ch * 0.86) { mh = ch * 0.86; mw = mh * (16 / 9); }
      } else if (s.aspect === '16:5') {
        mw = cw * 0.92; mh = mw * (5 / 16);
        if (mh > ch * 0.86) { mh = ch * 0.86; mw = mh * (16 / 5); }
      }
      const left = (cw - mw) / 2;
      const top = (ch - mh) / 2;
      mask.style.width = `${(mw / cw) * 100}%`;
      mask.style.height = `${(mh / ch) * 100}%`;
      mask.style.left = `${(left / cw) * 100}%`;
      mask.style.top = `${(top / ch) * 100}%`;
      mask.classList.toggle('circle', Boolean(s.circle && s.aspect === '1:1'));
      s.crop = { x: left, y: top, w: mw, h: mh };
    }
    if ($('ie-zoom-lbl')) $('ie-zoom-lbl').textContent = `${Math.round(s.zoom * 100)}%`;
    if ($('ie-bright-lbl')) $('ie-bright-lbl').textContent = `${Math.round(s.bright)}%`;
    if ($('ie-contrast-lbl')) $('ie-contrast-lbl').textContent = `${Math.round(s.contrast)}%`;
    if ($('ie-sat-lbl')) $('ie-sat-lbl').textContent = `${Math.round(s.sat)}%`;
    if ($('ie-meta')) $('ie-meta').textContent = `${s.img.naturalWidth}×${s.img.naturalHeight} → ${Math.round(s.crop.w)}×${Math.round(s.crop.h)} px`;
  }

  function openImageEditor(file, { title = 'Edit Image', kind = 'chat', aspect = 'free', circle = false, onDone } = {}) {
    if (!file || !file.type?.startsWith('image/')) {
      toast('Please choose a valid image file.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => toast('Failed to read selected image file.');
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = $('ie-canvas');
        const cw = canvas?.width || 600;
        const ch = canvas?.height || 360;
        const stateObj = {
          img,
          kind,
          aspect,
          circle,
          onDone,
          baseW: cw,
          baseH: ch,
          zoom: 1,
          panX: 0,
          panY: 0,
          rot: 0,
          flipH: false,
          flipV: false,
          bright: 100,
          contrast: 100,
          sat: 100,
          crop: { x: 0, y: 0, w: cw, h: ch },
        };
        refitImageEditorBase(stateObj, cw, ch);
        st.ieState = stateObj;
        if ($('ie-title')) $('ie-title').textContent = title;
        if ($('ie-zoom')) $('ie-zoom').value = '100';
        if ($('ie-bright')) $('ie-bright').value = '100';
        if ($('ie-contrast')) $('ie-contrast').value = '100';
        if ($('ie-sat')) $('ie-sat').value = '100';
        document.querySelectorAll('#ie-aspect-row [data-aspect]').forEach((b) => {
          b.classList.toggle('active', b.dataset.aspect === aspect);
        });
        openModal('img-editor-modal');
        drawImageEditor();
      };
      img.onerror = () => toast('Failed to decode image.');
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function applyImageEditor() {
    const s = st.ieState;
    const canvas = $('ie-canvas');
    if (!s || !canvas) return;
    const cropRatio = Math.max(0.05, s.crop.w / Math.max(1, s.crop.h));
    let outW;
    let outH;
    if (s.kind === 'avatar') {
      outW = 256;
      outH = 256;
    } else if (s.kind === 'banner') {
      outW = 1280;
      outH = Math.round(outW / cropRatio);
      if (outH > 400) {
        outH = 400;
        outW = Math.round(outH * cropRatio);
      }
      outW = Math.max(160, outW);
      outH = Math.max(64, outH);
    } else {
      const maxSide = 1280;
      if (s.crop.w >= s.crop.h) {
        outW = Math.min(maxSide, Math.max(64, Math.round(s.crop.w * 2.2)));
        outH = Math.max(64, Math.round(outW / cropRatio));
      } else {
        outH = Math.min(maxSide, Math.max(64, Math.round(s.crop.h * 2.2)));
        outW = Math.max(64, Math.round(outH * cropRatio));
      }
    }
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const octx = out.getContext('2d');
    if (!octx) return;

    const scaleX = outW / Math.max(1, s.crop.w);
    const scaleY = outH / Math.max(1, s.crop.h);
    octx.save();
    octx.translate(-s.crop.x * scaleX, -s.crop.y * scaleY);
    octx.scale(scaleX, scaleY);
    octx.translate((canvas.width || 600) / 2 + s.panX, (canvas.height || 360) / 2 + s.panY);
    octx.rotate((s.rot * Math.PI) / 180);
    octx.scale(s.flipH ? -s.zoom : s.zoom, s.flipV ? -s.zoom : s.zoom);
    octx.filter = `brightness(${s.bright}%) contrast(${s.contrast}%) saturate(${s.sat}%)`;
    octx.drawImage(s.img, -s.baseW / 2, -s.baseH / 2, s.baseW, s.baseH);
    octx.restore();

    let mime = 'image/webp';
    let dataUrl = out.toDataURL(mime, 0.86);
    if (!dataUrl.startsWith('data:image/webp')) {
      mime = s.kind === 'avatar' ? 'image/png' : 'image/jpeg';
      dataUrl = out.toDataURL(mime, 0.86);
    }
    const kb = Math.round((dataUrl.length * 0.75) / 1024);
    if ($('ie-meta')) $('ie-meta').textContent = `Uploading ${outW}×${outH} (~${kb} KB)…`;

    const applyBtn = $('ie-apply');
    if (applyBtn) applyBtn.disabled = true;
    try {
      const url = await uploadMediaBlob(s.kind, mime, dataUrl);
      closeModal('img-editor-modal');
      s.onDone?.(url);
      toast(`Uploaded image (${kb} KB).`);
    } catch (err) {
      if (s.kind !== 'chat' && kb <= 350) {
        closeModal('img-editor-modal');
        s.onDone?.(dataUrl);
        toast(`Server upload unavailable — used local image (${kb} KB).`);
      } else {
        toast(`Upload failed: ${err.message || err}`);
      }
    } finally {
      if (applyBtn) applyBtn.disabled = false;
    }
  }

  // ---------- Utility Dialogs: Report, Force Rename ----------
  function openReportModal({ targetUid, targetName, messageId = '' }) {
    st.reportTarget = { targetUid, targetName, messageId };
    if ($('rep-target-lbl')) $('rep-target-lbl').textContent = messageId ? `${targetName} (message)` : targetName;
    if ($('rep-reason')) $('rep-reason').value = '';
    openModal('report-modal');
  }

  function openForceRenameDialog(uid) {
    const u = st.users.get(uid) || { nickname: uid };
    showQuickDialog({
      title: `Force Rename — ${u.nickname}`,
      confirmLabel: 'Rename User',
      bodyHtml: `<div class="stack-xs"><label class="field-label">New Nickname</label><input id="dlp-rn-in" class="field" maxlength="32" value="${esc(u.nickname || '')}" placeholder="Enter new nickname" /></div>`,
      onMount: () => setTimeout(() => { const el = $('dlp-rn-in'); if (el) { el.focus(); el.select?.(); } }, 20),
      onConfirm: () => {
        const nickname = $('dlp-rn-in')?.value.trim();
        if (!nickname) { toast('Nickname cannot be empty.'); return false; }
        send({ type: 'admin:user_rename', target_uid: uid, nickname });
      },
    });
  }

  // ---------- Self-Diagnostics ----------
  function setDiagCard(key, status, text) {
    const card = document.querySelector(`[data-diag="${key}"]`);
    if (!card) return;
    const dot = card.querySelector('.diag-dot');
    const sub = card.querySelector('.muted-xs');
    if (dot) dot.className = `diag-dot ${status || ''}`;
    if (sub) sub.textContent = text;
  }

  async function runDiagnosticsSuite() {
    const btn = $('btn-diag-run');
    if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
    ['mic', 'dsp', 'ws', 'ice', 'perf'].forEach((k) => setDiagCard(k, '', 'Testing…'));

    const lines = [`DeadlockPersian Diagnostics (${new Date().toISOString()})`];
    try {
      const diag = st.voiceEngine ? await st.voiceEngine.runSelfDiagnostics() : {};
      // Mic
      const micSt = diag.micGranted ? 'ok' : (diag.inputCount > 0 ? 'warn' : 'err');
      const micTxt = diag.micGranted
        ? `Live (${diag.inputCount} in / ${diag.outputCount} out)`
        : (diag.inputCount > 0 ? `Devices found (${diag.inputCount} in) — click Test Mic to grant` : 'No microphone detected');
      setDiagCard('mic', micSt, micTxt);
      lines.push(`Microphone: [${micSt.toUpperCase()}] ${micTxt}`);

      // DSP
      const dspSt = diag.workletActive ? 'ok' : (diag.audioCtxState === 'running' ? 'warn' : 'warn');
      const dspTxt = `AudioCtx: ${diag.audioCtxState || 'idle'} · Worklet: ${diag.workletActive ? 'Active' : 'Standby (starts with mic)'}`;
      setDiagCard('dsp', dspSt, dspTxt);
      lines.push(`DSP Worklet: [${dspSt.toUpperCase()}] ${dspTxt}`);

      // WS / HTTP RTT
      let rttMs = null;
      try {
        const t0 = performance.now();
        const r = await fetch(`${httpBase()}/api/health`, { cache: 'no-store' });
        if (r.ok) rttMs = Math.round(performance.now() - t0);
      } catch {}
      const wsSt = !st.connected ? 'err' : (rttMs !== null && rttMs < 150 ? 'ok' : 'warn');
      const wsTxt = st.connected
        ? `Connected${rttMs !== null ? ` · HTTP RTT ${rttMs} ms` : ' · Signaling online'}`
        : 'WebSocket disconnected';
      setDiagCard('ws', wsSt, wsTxt);
      lines.push(`WebSocket RTT: [${wsSt.toUpperCase()}] ${wsTxt}`);

      // ICE / TURN
      const hasRelay = (diag.iceRelay || 0) > 0;
      const hasSrflx = (diag.iceSrflx || 0) > 0;
      const iceSt = hasRelay ? 'ok' : (hasSrflx ? 'warn' : 'err');
      const iceTxt = `host:${diag.iceHost || 0} · srflx:${diag.iceSrflx || 0} · relay:${diag.iceRelay || 0}${diag.iceLatencyMs != null ? ` (${diag.iceLatencyMs} ms)` : ''}`;
      setDiagCard('ice', iceSt, iceTxt);
      lines.push(`ICE/TURN: [${iceSt.toUpperCase()}] ${iceTxt}`);

      // Perf / FPS + Memory
      const fps = await new Promise((resolve) => {
        let frames = 0;
        const t0 = performance.now();
        const step = () => {
          frames += 1;
          if (frames >= 20) {
            const elapsed = Math.max(1, performance.now() - t0);
            resolve(Math.round((frames * 1000) / elapsed));
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      const memMb = performance.memory ? Math.round(performance.memory.usedJSHeapSize / (1024 * 1024)) : null;
      const perfSt = fps >= 45 ? 'ok' : (fps >= 25 ? 'warn' : 'err');
      const perfTxt = `~${fps} FPS${memMb !== null ? ` · JS Heap ${memMb} MB` : ''}`;
      setDiagCard('perf', perfSt, perfTxt);
      lines.push(`Memory & FPS: [${perfSt.toUpperCase()}] ${perfTxt}`);
    } catch (err) {
      lines.push(`Error: ${err.message || err}`);
    } finally {
      st.lastDiagSummary = lines.join('\n');
      if (btn) { btn.disabled = false; btn.textContent = 'Run Full Check'; }
    }
  }

  // ---------- First-Run Onboarding ----------
  function renderOnboardingStep() {
    const step = st.obStep || 1;
    [1, 2, 3].forEach((n) => $(`ob-step-${n}`)?.classList.toggle('hidden', n !== step));
    document.querySelectorAll('[data-ob-pill]').forEach((p) => {
      p.classList.toggle('active', Number(p.dataset.obPill) === step);
    });
    if ($('ob-uid-lbl')) $('ob-uid-lbl').textContent = st.identity?.uid || '—';
    if ($('btn-ob-done')) $('btn-ob-done').textContent = step < 3 ? 'Continue' : 'Finish Setup';

    if (step === 3) {
      const grid = $('ob-hero-grid');
      if ($('ob-hero-cnt')) $('ob-hero-cnt').textContent = `${st.obHeroes.length} / 3 selected`;
      if (grid) {
        grid.innerHTML = CAT.HERO_IDS.map((hid) => {
          const uri = iconUri(hid);
          const on = st.obHeroes.includes(String(hid));
          return `<button type="button" class="sg-toggle-chip ${on ? 'assigned' : ''}" data-ob-hero="${esc(hid)}">${uri ? `<img src="${esc(uri)}" alt="" />` : ''}${esc(CAT.GROUP_NAMES[hid] || hid)}</button>`;
        }).join('');
        grid.querySelectorAll('[data-ob-hero]').forEach((b) => {
          b.onclick = () => {
            const hid = b.dataset.obHero;
            const idx = st.obHeroes.indexOf(hid);
            if (idx >= 0) st.obHeroes.splice(idx, 1);
            else if (st.obHeroes.length < 3) st.obHeroes.push(hid);
            else toast('Pick up to 3 main heroes.');
            renderOnboardingStep();
          };
        });
      }
    }
  }

  function openOnboardingModal() {
    st.obStep = 1;
    st.obHeroes = (st.self?.roles || []).filter((r) => CAT.HERO_IDS.includes(String(r))).slice(0, 3);
    renderOnboardingStep();
    openModal('onboarding-modal');
  }

  function maybeShowFirstRunOnboarding() {
    try {
      if (localStorage.getItem(ONBOARDING_KEY) === '1') return;
    } catch {}
    const nick = String(st.self?.nickname || st.identity?.nickname || '').trim();
    if (!nick || nick === 'Player') {
      openOnboardingModal();
    } else {
      try { localStorage.setItem(ONBOARDING_KEY, '1'); } catch {}
    }
  }

  // ---------- Hover Card ----------
  function buildHoverCardHtml(u, { interactive = false } = {}) {
    const bgStyle = safeBannerBgStyle(u.banner_value);
    const fx = u.banner_effect || 'none';
    const ns = styleAttrs(u.name_style);
    const ts = styleAttrs(u.tagline_style);
    const bs = styleAttrs(u.bio_style);
    const rankId = userRankRole(u);
    const rankUri = rankId ? iconUri(rankId) : '';
    const isMe = u.uid === st.self?.uid;
    const isFriend = st.friends.includes(u.uid);
    const isVipPlus = Boolean(u.is_vip_plus || userHasRole(u, '324'));
    const isVip = Boolean(u.is_vip || userHasRole(u, '320'));
    const dlpLinked = Boolean(u.website_linked || userHasRole(u, '323'));
    const steamLinked = Boolean(u.steam_id || userHasRole(u, '70'));
    const hiddenRoleIds = new Set([...CAT.RANK_IDS, ...CAT.POWER_IDS, 'global_owner', 'global_admin', '320', '324', '323', '70']);
    const heroSet = new Set(CAT.HERO_IDS);
    const visibleRoles = [...new Set((u.roles || []).map((rid) => String(rid)))]
      .filter((rid) => {
        if (hiddenRoleIds.has(rid)) return false;
        if (/^(?:global_|srv_)/i.test(rid)) return false;
        const rObj = st.roles.find((r) => String(r.id) === rid);
        if (rObj && rObj.category === 'power') return false;
        return true;
      });
    const heroRoles = visibleRoles.filter((rid) => heroSet.has(rid));
    const otherRoles = visibleRoles.filter((rid) => !heroSet.has(rid));
    const roles = [...heroRoles, ...otherRoles].slice(0, 20);
    const linkTickSvg = '<svg class="hc-link-mark is-ok" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-label="Linked"><path d="M2.2 6.2L4.9 8.9L9.8 3.1"/></svg>';
    const linkCrossSvg = '<svg class="hc-link-mark is-no" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-label="Not linked"><path d="M2.8 2.8L9.2 9.2M9.2 2.8L2.8 9.2"/></svg>';
    const steamIconSvg = '<svg class="hc-link-ic" viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-9.95 9.07l5.36 2.21a2.83 2.83 0 0 1 1.6-.49l2.38-3.45v-.05a3.78 3.78 0 1 1 3.78 3.78h-.09l-3.4 2.43a2.84 2.84 0 0 1-5.64.61L2.24 14.5A10 10 0 1 0 12 2zm-3.22 15.1-1.22-.5a2.13 2.13 0 1 0 2.02-2.99l1.26.52a1.57 1.57 0 0 1-2.06 2.97zm6.4-5.29a2.52 2.52 0 1 0 0-5.04 2.52 2.52 0 0 0 0 5.04zm0-.93a1.59 1.59 0 1 1 0-3.18 1.59 1.59 0 0 1 0 3.18z"/></svg>';
    const favs = (u.fav_friends || []).slice(0, 3).map((fid) => {
      const fu = st.users.get(fid) || [...st.users.values()].find((x) => x.nickname === fid);
      const online = fu && st.online.has(fu.uid);
      return fu ? `<span class="hc-fav"><span class="hc-fav-dot" style="background:${online ? 'var(--green)' : 'var(--ink-3)'};"></span>${esc(fu.nickname)}</span>` : '';
    }).filter(Boolean).join('');
    const curVol = st.voiceEngine?.getPeerVolume(u.uid) ?? 100;
    const lMuted = getLocalMute(u.uid);

    return `
      <div class="hc-banner" style="${bgStyle}">
        <div class="hc-fx-layer fx-${esc(fx)}">${buildFxHtml(fx)}</div>
      </div>
      <div class="hc-body">
        <div class="row-between hc-top">
          <div class="hc-avatar ${isHeroAv(u) ? 'is-hero-av' : ''}">${avatarInnerHtml(u)}</div>
          <div class="hc-top-right">
            <span class="hc-link-item ${dlpLinked ? 'is-linked' : ''}" title="DeadlockPersian ${dlpLinked ? 'linked' : 'not linked'}">
              <img class="hc-link-ic" src="assets/logo.png" alt="" />
              ${dlpLinked ? linkTickSvg : linkCrossSvg}
            </span>
            <span class="hc-link-item ${steamLinked ? 'is-linked' : ''}" title="Steam ${steamLinked ? 'linked' : 'not linked'}">
              ${steamIconSvg}
              ${steamLinked ? linkTickSvg : linkCrossSvg}
            </span>
            ${isVipPlus ? '<span class="vip-pill">VIP+</span>' : (isVip ? '<span class="vip-pill">VIP</span>' : '')}
            ${rankUri ? `<span class="hc-rank-ic" title="${esc(CAT.GROUP_NAMES[rankId] || '')}"><img src="${esc(rankUri)}" alt="" /></span>` : (rankId ? `<span class="hc-rank">${esc(CAT.GROUP_NAMES[rankId] || '')}</span>` : '')}
          </div>
        </div>
        <div class="row-gap-sm min-w-0">
          <span class="hc-name ${ns.cls}" style="${ns.css}" dir="auto">${styledTextInnerHtml(u.nickname || 'Player', u.name_style)}</span>
          ${powerIconBehindName(u)}
          ${isUserBot(u) ? '<span class="bot-tag">BOT</span>' : ''}
        </div>
        ${u.tagline ? `<div class="hc-tagline ${ts.cls}" style="${ts.css}" dir="auto">${styledTextInnerHtml(u.tagline, u.tagline_style)}</div>` : ''}
        ${u.bio ? `<div class="hc-bio ${bs.cls}" style="${bs.css}" dir="auto">${styledTextInnerHtml(u.bio, u.bio_style)}</div>` : ''}
        ${roles.length ? `<div class="hc-sec"><div class="hc-chips">${roles.map((rid) => {
          const uri = iconUri(rid);
          const cls = heroSet.has(rid) ? 'hc-chip is-hero-role' : 'hc-chip';
          return `<span class="${cls}">${uri ? `<img src="${esc(uri)}" alt="" />` : ''}${esc(CAT.GROUP_NAMES[rid] || rid)}</span>`;
        }).join('')}</div></div>` : ''}
        ${favs ? `<div class="hc-sec"><div class="muted-xs mb-xs uppercase">Favorite Friends</div><div class="hc-favs">${favs}</div></div>` : ''}
        ${interactive && !isMe ? `
          <div class="hc-sec stack-xs">
            <div class="row-between">
              <span class="muted-xs">Local Volume</span>
              <span class="mono-xs tabular" id="hc-vol-lbl">${lMuted ? 'Muted' : `${curVol}%`}</span>
            </div>
            <input type="range" min="0" max="200" value="${lMuted ? 0 : curVol}" class="rng w-full" id="hc-vol-sl" />
            <div class="row-gap-sm mt-xs">
              <button type="button" class="btn btn-xs flex-1" id="hc-btn-lmute">${lMuted ? 'Unmute Locally' : 'Local Mute'}</button>
              ${isFriend ? `<button type="button" class="btn btn-xs btn-primary flex-1" id="hc-btn-poke">Poke</button>` : ''}
            </div>
          </div>` : ''}
      </div>`;
  }

  function scheduleHoverCard(anchor, uid) {
    if (isMobileViewport()) return;
    clearTimeout(st.hoverHideTimer);
    clearTimeout(st.hoverTimer);
    st.hoverTimer = setTimeout(() => showHoverCard(anchor, uid), 180);
  }

  function scheduleHideHoverCard() {
    clearTimeout(st.hoverTimer);
    clearTimeout(st.hoverHideTimer);
    st.hoverHideTimer = setTimeout(() => {
      $('hover-card')?.classList.remove('is-open');
      st.hoverTargetUid = null;
    }, 180);
  }

  function showHoverCard(anchor, uid) {
    if (!anchor || !anchor.isConnected) return;
    const rect = anchor.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const card = $('hover-card');
    const u = getUserOrBot(uid);
    if (!card || !u) return;
    st.hoverTargetUid = uid;
    card.innerHTML = buildHoverCardHtml(u, { interactive: !u.is_bot });
    window.DLP_BANNER_FX?.scan?.(card);
    card.classList.remove('hidden');

    const cw = 344;
    const ch = Math.min(card.offsetHeight || 280, window.innerHeight - 24);
    const left = Math.min(window.innerWidth - cw - 10, rect.right + 10);
    const top = Math.min(window.innerHeight - ch - 10, Math.max(10, rect.top));
    card.style.left = `${Math.max(10, left)}px`;
    card.style.top = `${top}px`;
    if (!card.classList.contains('is-open')) void card.offsetWidth;
    card.classList.add('is-open');

    const sl = $('hc-vol-sl');
    const lbl = $('hc-vol-lbl');
    if (sl) {
      sl.oninput = () => {
        const v = Number(sl.value);
        if (getLocalMute(uid) && v > 0) {
          delete st.localMutes[uid];
          try { localStorage.setItem(LOCAL_MUTE_KEY, JSON.stringify(st.localMutes)); } catch {}
        }
        st.voiceEngine?.setPeerVolume(uid, v);
        if (lbl) lbl.textContent = v === 0 ? 'Muted' : `${v}%`;
      };
    }
    const lmBtn = $('hc-btn-lmute');
    if (lmBtn) {
      lmBtn.onclick = () => {
        toggleLocalMute(uid);
        renderTree();
        showHoverCard(anchor, uid);
      };
    }
    const pokeBtn = $('hc-btn-poke');
    if (pokeBtn) {
      pokeBtn.onclick = () => {
        card.classList.remove('is-open');
        openPokeModal(uid);
      };
    }
  }

  // ---------- Context Menu & Submenu ----------
  function positionFloating(el, x, y, avoidRect) {
    el.classList.remove('hidden');
    const r = el.getBoundingClientRect();
    let left = x;
    if (avoidRect && left + r.width > window.innerWidth - 8) {
      left = avoidRect.left - r.width - 4;
    }
    el.style.left = `${Math.max(8, Math.min(window.innerWidth - r.width - 8, left))}px`;
    el.style.top = `${Math.max(8, Math.min(window.innerHeight - r.height - 8, y))}px`;
  }

  function openCtxMenu(x, y, items) {
    closeMenus();
    const menu = $('ctx-menu');
    if (!menu || !items.length) return;
    menu.innerHTML = '';

    items.forEach((it) => {
      if (it.sep) {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        menu.appendChild(sep);
        return;
      }
      if (it.customEl) {
        menu.appendChild(it.customEl);
        return;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ctx-item ${it.danger ? 'danger' : ''}`;
      if (it.disabled) btn.disabled = true;
      const right = it.submenu
        ? '<span class="muted-xs">▸</span>'
        : (it.hint ? `<span class="muted-xs">${esc(it.hint)}</span>` : '');
      btn.innerHTML = `<span class="ctx-item-left">${it.icon || ''}<span>${esc(it.label)}</span></span>${right}`;
      if (typeof it.submenu === 'function') {
        btn.onmouseenter = () => it.submenu(btn.getBoundingClientRect());
        btn.onclick = (e) => {
          e.stopPropagation();
          it.submenu(btn.getBoundingClientRect());
        };
      } else {
        btn.onmouseenter = () => $('ctx-sub')?.classList.add('hidden');
        btn.onclick = () => {
          if (it.disabled) return;
          closeMenus();
          it.onClick?.();
        };
      }
      menu.appendChild(btn);
    });

    positionFloating(menu, x, y);
  }

  function openUserRoleSubmenu(anchorRect, uid) {
    const sub = $('ctx-sub');
    const u = st.users.get(uid);
    if (!sub || !u) return;
    const assigned = new Set((u.roles || []).map(String));
    const globalAssigned = new Set((u.global_roles || []).map(String));

    const renderSub = () => {
      let html = '';
      if (isGlobalAdmin()) {
        html += `<div class="role-cat-hdr"><span>Global Roles</span><span class="role-cat-badge">Global</span></div><div class="sm-role-grid">`;
        for (const [gid, gLabel] of GLOBAL_ROLE_DEFS) {
          const on = globalAssigned.has(gid) || assigned.has(gid);
          let timerTag = '';
          if (on && (gid === '320' || gid === '324')) {
            const untilMs = Number(gid === '324' ? u.vip_plus_until : u.vip_until) || 0;
            if (untilMs > Date.now()) {
              timerTag = ` · ${Math.ceil((untilMs - Date.now()) / 86_400_000)}d`;
            } else {
              timerTag = ' · ∞';
            }
          }
          html += `<button type="button" class="role-row ${on ? 'assigned' : ''}" data-subgrole="${esc(gid)}" title="${esc(gLabel + timerTag)}">
            <span class="row-gap-sm min-w-0 flex-1">${roleIconAndEmojiHtml(gid, 14)}<span class="truncate">${esc(gLabel + timerTag)}</span></span>
            ${on ? '<span class="role-chk" aria-hidden="true">✓</span>' : ''}
          </button>`;
        }
        html += '</div>';
      }
      for (const cat of CAT.ROLE_CATEGORIES) {
        const isCol = Boolean(st.collapsedRoleCats[`sub:${cat.id}`]);
        html += `<button type="button" class="role-cat-hdr" data-subcat="${esc(cat.id)}">
          <span><span class="role-cat-chev">${isCol ? '▸' : '▾'}</span>${esc(cat.label)}</span>
          ${cat.hasPowers ? '<span class="role-cat-badge">Power</span>' : ''}
        </button>`;
        if (isCol) continue;
        html += '<div class="sm-role-grid">';
        for (const rid of cat.ids) {
          const rObj = st.roles.find((r) => String(r.id) === String(rid));
          const rName = rObj?.name || CAT.GROUP_NAMES[rid] || rid;
          const on = assigned.has(String(rid));
          html += `<button type="button" class="role-row ${on ? 'assigned' : ''}" data-subrole="${esc(rid)}" title="${esc(rName)}">
            <span class="row-gap-sm min-w-0 flex-1">${roleIconAndEmojiHtml(rid, 14)}<span class="truncate">${esc(rName)}</span></span>
            ${on ? '<span class="role-chk" aria-hidden="true">✓</span>' : ''}
          </button>`;
        }
        html += '</div>';
      }
      sub.innerHTML = html;
      sub.querySelectorAll('[data-subgrole]').forEach((b) => {
        b.onclick = (e) => {
          e.stopPropagation();
          const gid = b.dataset.subgrole;
          const nextAssign = !(globalAssigned.has(gid) || assigned.has(gid));
          if (nextAssign && (gid === '320' || gid === '324')) {
            const label = gid === '324' ? 'VIP+' : 'VIP';
            closeMenus();
            showQuickDialog({
              title: `Grant ${label} to ${u.nickname}`,
              confirmLabel: `Grant ${label}`,
              bodyHtml: `
                <div class="stack-xs">
                  <label class="field-label">Duration (days — 0 for permanent)</label>
                  <input id="dlp-vip-days" type="number" min="0" max="3650" step="1" class="field w-full tabular" value="30" />
                  <div class="muted-xs">Matches generated VIP key timing and stacks on existing active time.</div>
                </div>
              `,
              onMount: (bg) => setTimeout(() => bg.querySelector('#dlp-vip-days')?.focus(), 20),
              onConfirm: (bg) => {
                const raw = bg.querySelector('#dlp-vip-days')?.value;
                const days = Math.max(0, Math.min(3650, parseFloat(raw) || 0));
                send({ type: 'global_role:assign', uid, role_id: gid, assign: true, duration_days: days });
                toast(days > 0 ? `Granted ${label} for ${days} day(s).` : `Granted permanent ${label}.`);
              },
            });
            return;
          }
          if (nextAssign) globalAssigned.add(gid);
          else { globalAssigned.delete(gid); assigned.delete(gid); }
          send({ type: 'global_role:assign', uid, role_id: gid, assign: nextAssign });
          renderSub();
        };
      });
      sub.querySelectorAll('[data-subcat]').forEach((b) => {
        b.onclick = (e) => {
          e.stopPropagation();
          const k = `sub:${b.dataset.subcat}`;
          st.collapsedRoleCats[k] = !st.collapsedRoleCats[k];
          renderSub();
        };
      });
      sub.querySelectorAll('[data-subrole]').forEach((b) => {
        b.onclick = (e) => {
          e.stopPropagation();
          const rid = b.dataset.subrole;
          if (assigned.has(rid)) assigned.delete(rid);
          else assigned.add(rid);
          send({ type: 'admin:user_set_roles', target_uid: uid, role_ids: [...assigned] });
          renderSub();
        };
      });
    };

    sub.classList.add('ctx-sub-roles');
    renderSub();
    positionFloating(sub, anchorRect.right + 4, anchorRect.top, anchorRect);
  }

  function openMoveSubmenu(anchorRect, uids) {
    const sub = $('ctx-sub');
    if (!sub) return;
    sub.classList.remove('ctx-sub-roles');
    const voiceChs = st.channels.filter((c) => c.kind === 'voice').sort((a, b) => a.sort_order - b.sort_order);
    sub.innerHTML = voiceChs.map((c) => `
      <button type="button" class="ctx-item" data-mvch="${esc(c.id)}">
        <span class="ctx-item-left">${SVG.speaker}<span class="truncate">${esc(c.name)}</span></span>
      </button>`).join('');
    sub.querySelectorAll('[data-mvch]').forEach((b) => {
      b.onclick = () => {
        send({ type: 'admin:user_move', target_uids: uids, channel_id: b.dataset.mvch });
        closeMenus();
      };
    });
    positionFloating(sub, anchorRect.right + 4, anchorRect.top, anchorRect);
  }

  function openTimeoutSubmenu(anchorRect, uid, timedOut) {
    const sub = $('ctx-sub');
    if (!sub) return;
    sub.classList.remove('ctx-sub-roles');
    const opts = [
      { m: 5, label: '5 minutes' },
      { m: 15, label: '15 minutes' },
      { m: 60, label: '60 minutes' },
    ];
    if (timedOut) opts.push({ m: 0, label: 'Clear Timeout' });
    sub.innerHTML = opts.map((o) => `
      <button type="button" class="ctx-item" data-to-min="${o.m}">
        <span class="ctx-item-left">${o.m ? UI_SVG.timeout : UI_SVG.check}<span>${esc(o.label)}</span></span>
      </button>`).join('');
    sub.querySelectorAll('[data-to-min]').forEach((b) => {
      b.onclick = () => {
        send({ type: 'admin:user_voice_mod', target_uid: uid, timeout_minutes: Number(b.dataset.toMin) });
        closeMenus();
      };
    });
    positionFloating(sub, anchorRect.right + 4, anchorRect.top, anchorRect);
  }

  function openUserCtx(e, uid) {
    e.preventDefault();
    const u = getUserOrBot(uid);
    if (!u) return;
    const pres = st.online.get(uid);
    const isMe = uid === st.self?.uid;
    const isBot = Boolean(u.is_bot);
    const isFriend = st.friends.includes(uid);
    const perms = myPerms();
    const items = [];

    if (!isMe && !isBot && isUserStreaming(uid, pres)) {
      const watching = st.watchingStreams.has(uid);
      items.push({ label: watching ? 'Stop Watching Stream' : 'Watch Stream', icon: UI_SVG.play, onClick: () => watchUserStream(uid) });
      items.push({ sep: true });
    }

    if (!isMe) {
      items.push({ label: 'Open DM', icon: UI_SVG.chat, onClick: () => openChatTab(dmKey(st.self.uid, uid)) });
    }
    if (isBot) {
      const lMuted = getLocalMute(uid);
      const botVol = Math.max(0, Math.min(200, Number(st.localMutes[`__bvol_${uid}`] ?? 100)));
      items.push({
        label: lMuted ? 'Unmute Locally' : 'Local Mute',
        icon: lMuted ? SVG.mic : SVG.muted,
        onClick: () => {
          if (getLocalMute(uid)) {
            delete st.localMutes[uid];
          } else {
            st.localMutes[uid] = true;
          }
          try { localStorage.setItem(LOCAL_MUTE_KEY, JSON.stringify(st.localMutes)); } catch {}
          syncBotMusic();
          renderTree();
          toast(lMuted ? 'Bot unmuted locally.' : 'Bot muted locally.');
        },
      });
      const bVolWrap = document.createElement('div');
      bVolWrap.className = 'ctx-vol-wrap';
      bVolWrap.innerHTML = `
        <div class="row-between">
          <span class="muted-xs row-gap-sm">${UI_SVG.vol}<span>Volume</span></span>
          <span class="row-gap-sm">
            <span class="mono-xs tabular" id="ctx-vol-val">${lMuted ? 0 : botVol}%</span>
            <button type="button" class="btn btn-xs" id="ctx-vol-rst" style="padding:1px 5px;font-size:10px;">Reset</button>
          </span>
        </div>
        <input type="range" min="0" max="200" value="${lMuted ? 0 : botVol}" class="rng w-full" id="ctx-vol-sl" />`;
      bVolWrap.onclick = (ev) => ev.stopPropagation();
      const bSl = bVolWrap.querySelector('#ctx-vol-sl');
      const bLbl = bVolWrap.querySelector('#ctx-vol-val');
      const bRst = bVolWrap.querySelector('#ctx-vol-rst');
      bSl.oninput = () => {
        const val = Number(bSl.value);
        if (getLocalMute(uid) && val > 0) delete st.localMutes[uid];
        st.localMutes[`__bvol_${uid}`] = val;
        try { localStorage.setItem(LOCAL_MUTE_KEY, JSON.stringify(st.localMutes)); } catch {}
        bLbl.textContent = `${val}%`;
        syncBotMusic();
      };
      bRst.onclick = () => {
        delete st.localMutes[uid];
        delete st.localMutes[`__bvol_${uid}`];
        try { localStorage.setItem(LOCAL_MUTE_KEY, JSON.stringify(st.localMutes)); } catch {}
        bSl.value = '100';
        bLbl.textContent = '100%';
        syncBotMusic();
        renderTree();
      };
      items.push({ customEl: bVolWrap });
      if (isAdmin()) {
        items.push({ sep: true });
        items.push({ label: 'Bot Home Channel', icon: UI_SVG.move, onClick: () => send({ type: 'admin:bot_action', botId: u.bot_id || uid, action: 'reset_home' }) });
        items.push({ label: 'Despawn Bot', icon: UI_SVG.kick, danger: true, onClick: () => send({ type: 'admin:bot_action', botId: u.bot_id || uid, action: 'despawn' }) });
      }
      openCtxMenu(e.clientX, e.clientY, items);
      return;
    }
    if (!isBot && canPrioritySpeaker() && pres) {
      const isPrio = Boolean(pres.priority_speaker && pres.priority_active !== false);
      items.push({
        label: isPrio ? 'Remove Priority Speaker' : 'Priority Speaker',
        icon: UI_SVG.priority,
        onClick: () => send({ type: 'voice:set_priority', target_uid: uid, enabled: !isPrio }),
      });
    }

    if (!isMe && !isBot) {
      const inWhisperList = st.whisperList.includes(String(uid));
      items.push({
        label: inWhisperList ? 'Remove from Whisper List' : 'Add to Whisper List',
        icon: UI_SVG.whisper,
        onClick: () => toggleWhisperListUser(uid),
      });
      const lMuted = getLocalMute(uid);
      items.push({
        label: lMuted ? 'Unmute Locally' : 'Local Mute',
        icon: lMuted ? SVG.mic : SVG.muted,
        onClick: () => { toggleLocalMute(uid); renderTree(); },
      });

      const volWrap = document.createElement('div');
      volWrap.className = 'ctx-vol-wrap';
      const curVol = st.voiceEngine?.getPeerVolume(uid) ?? 100;
      volWrap.innerHTML = `
        <div class="row-between">
          <span class="muted-xs row-gap-sm">${UI_SVG.vol}<span>Volume</span></span>
          <span class="row-gap-sm">
            <span class="mono-xs tabular" id="ctx-vol-val">${lMuted ? 0 : curVol}%</span>
            <button type="button" class="btn btn-xs" id="ctx-vol-rst" style="padding:1px 5px;font-size:10px;">Reset</button>
          </span>
        </div>
        <input type="range" min="0" max="200" value="${lMuted ? 0 : curVol}" class="rng w-full" id="ctx-vol-sl" />`;
      volWrap.onclick = (ev) => ev.stopPropagation();
      const vSl = volWrap.querySelector('#ctx-vol-sl');
      const vLbl = volWrap.querySelector('#ctx-vol-val');
      const vRst = volWrap.querySelector('#ctx-vol-rst');
      vSl.oninput = () => {
        const val = Number(vSl.value);
        if (getLocalMute(uid) && val > 0) {
          delete st.localMutes[uid];
          try { localStorage.setItem(LOCAL_MUTE_KEY, JSON.stringify(st.localMutes)); } catch {}
        }
        st.voiceEngine?.setPeerVolume(uid, val);
        vLbl.textContent = `${val}%`;
      };
      vRst.onclick = () => {
        delete st.localMutes[uid];
        try { localStorage.setItem(LOCAL_MUTE_KEY, JSON.stringify(st.localMutes)); } catch {}
        st.voiceEngine?.resetPeerVolume(uid);
        vSl.value = '100';
        vLbl.textContent = '100%';
        renderTree();
      };
      items.push({ customEl: volWrap });

      if (isFriend) {
        items.push({ label: 'Poke', icon: UI_SVG.poke, onClick: () => openPokeModal(uid) });
      } else {
        items.push({ label: 'Add Friend', icon: UI_SVG.userPlus, onClick: () => send({ type: 'friend:request', target: uid }) });
      }
      const isBlocked = st.blockedUids.has(uid);
      items.push({
        label: isBlocked ? 'Unblock User' : 'Block / Ignore',
        icon: UI_SVG.ban,
        danger: !isBlocked,
        onClick: () => {
          send({ type: isBlocked ? 'user:unblock' : 'user:block', targetUid: uid, target_uid: uid });
          toast(isBlocked ? 'User unblocked.' : 'User blocked.');
        },
      });
      items.push({
        label: 'Report User',
        icon: UI_SVG.flag,
        danger: true,
        onClick: () => openReportModal({ targetUid: uid, targetName: u.nickname || uid }),
      });
    }

    if (perms.manageRoles) {
      items.push({ sep: true });
      items.push({ label: 'Set Server Groups', icon: UI_SVG.shield, submenu: (rect) => openUserRoleSubmenu(rect, uid) });
    }
    if (!isMe && perms.moveUsers) {
      const selUids = [...st.selectedItems].filter((k) => k.startsWith('u:')).map((k) => k.slice(2));
      const moveUids = (st.selectedItems.has(`u:${uid}`) && selUids.length > 1) ? selUids : [uid];
      const moveLbl = moveUids.length > 1 ? `Move ${moveUids.length} Users to Channel` : 'Move to Channel';
      items.push({ label: moveLbl, icon: UI_SVG.move, submenu: (rect) => openMoveSubmenu(rect, moveUids) });
    }
    if (!isMe && pres?.channel_id) {
      const targetCh = st.channels.find((c) => c.id === pres.channel_id);
      if (targetCh?.is_temp && targetCh.temp_owner_uid === st.self?.uid) {
        items.push({ sep: true });
        items.push({ label: pres.muted ? 'Unmute in Temp Room' : 'Mute in Temp Room', icon: pres.muted ? SVG.mic : SVG.muted, onClick: () => send({ type: 'temp:mute', channel_id: targetCh.id, target_uid: uid, muted: !pres.muted }) });
        items.push({ label: 'Kick from Temp Room', icon: UI_SVG.kick, onClick: () => send({ type: 'temp:kick', channel_id: targetCh.id, target_uid: uid }) });
        items.push({ label: 'Ban from Temp Room', icon: UI_SVG.ban, danger: true, onClick: () => send({ type: 'temp:ban', channel_id: targetCh.id, target_uid: uid }) });
      }
    }
    if (!isMe && (perms.forceRename || perms.manageRoles || perms.owner || perms.admin)) {
      items.push({
        label: 'Force Rename',
        icon: UI_SVG.edit,
        onClick: () => openForceRenameDialog(uid),
      });
    }
    if (!isMe && (perms.kickBan || perms.owner || perms.admin)) {
      const isServerMuted = Boolean(pres?.server_muted ?? u.server_muted);
      const isServerDeafened = Boolean(pres?.server_deafened ?? u.server_deafened);
      const targetTimeoutUntil = Number(pres?.timeout_until ?? u.timeout_until ?? 0);
      const targetTimedOut = targetTimeoutUntil > Date.now();
      items.push({ sep: true });
      items.push({
        label: isServerMuted ? 'Server Unmute' : 'Server Mute',
        icon: isServerMuted ? SVG.mic : UI_SVG.srvMuted,
        danger: !isServerMuted,
        onClick: () => send({ type: 'admin:user_voice_mod', target_uid: uid, server_muted: !isServerMuted }),
      });
      items.push({
        label: isServerDeafened ? 'Server Undeafen' : 'Server Deafen',
        icon: isServerDeafened ? SVG.headphones : UI_SVG.srvDeaf,
        danger: !isServerDeafened,
        onClick: () => send({ type: 'admin:user_voice_mod', target_uid: uid, server_deafened: !isServerDeafened }),
      });
      items.push({ label: 'Timeout', icon: UI_SVG.timeout, submenu: (rect) => openTimeoutSubmenu(rect, uid, targetTimedOut) });
      items.push({ sep: true });
      items.push({ label: 'Warn User', icon: UI_SVG.warn, onClick: () => openCaseCreateDialog(uid, 'warn') });
      items.push({ label: 'Add Staff Note', icon: UI_SVG.note, onClick: () => openCaseCreateDialog(uid, 'note') });
      items.push({ label: 'Moderation History', icon: UI_SVG.history, onClick: () => openModHistoryModal(uid) });
      items.push({ sep: true });
      items.push({ label: 'Kick from Channel', icon: UI_SVG.kick, danger: true, onClick: () => send({ type: 'admin:user_kick', target_uid: uid, from_channel: true }) });
      items.push({ label: 'Kick from Server', icon: UI_SVG.kick, danger: true, onClick: () => send({ type: 'admin:user_kick', target_uid: uid, from_channel: false }) });
      items.push({ label: 'Ban User', icon: UI_SVG.ban, danger: true, onClick: () => openBanDialog(uid) });
    }
    openCtxMenu(e.clientX, e.clientY, items);
  }

  function openChannelCtx(e, chId) {
    e.preventDefault();
    const ch = st.channels.find((c) => c.id === chId);
    if (!ch) return;
    const perms = myPerms();
    const items = [];
    if (ch.kind === 'voice') items.push({ label: 'Join Channel', icon: SVG.speaker, onClick: () => joinVoice(chId) });
    if (ch.kind !== 'divider' && ch.kind !== 'voice') {
      items.push({ label: 'Open Chat', icon: UI_SVG.chat, onClick: () => openChatTab(chId) });
    }
    const isTempOwner = Boolean(ch.is_temp && ch.temp_owner_uid === st.self?.uid);
    const canEditAdmin = Boolean(perms.manageChannels || perms.manageBanners || perms.admin || perms.owner);
    if (ch.is_temp) {
      if (isTempOwner || canEditAdmin) {
        if (items.length) items.push({ sep: true });
        items.push({ label: 'Edit Channel', icon: UI_SVG.edit, onClick: () => openChannelModal(chId, null, null, 'general') });
        if (canEditAdmin && !ch.is_default) {
          items.push({ label: 'Delete Channel', icon: UI_SVG.trash, danger: true, onClick: () => send({ type: 'admin:channel_delete', id: chId }) });
        }
      }
    } else if (canEditAdmin) {
      if (items.length) items.push({ sep: true });
      items.push({ label: 'Edit Channel', icon: UI_SVG.edit, onClick: () => openChannelModal(chId, null, null, 'general') });
      if (!IS_WEB && !ch.is_temp && (perms.manageChannels || perms.admin || perms.owner)) {
        items.push({ label: 'Divider Style', icon: UI_SVG.edit, onClick: () => openDividerPickerModal(chId) });
      }
      items.push({ label: 'Edit Banner Card', icon: UI_SVG.image, onClick: () => openChannelModal(chId, null, null, 'banner') });
      items.push({ label: 'Clone Channel', icon: UI_SVG.clone, onClick: () => send({ type: 'admin:channel_clone', id: chId }) });
      if (ch.kind !== 'divider') {
        items.push({ label: 'Create Sub-Channel', icon: UI_SVG.plus, onClick: () => openChannelModal(null, ch.kind === 'text' ? 'text' : 'voice', chId) });
      }
      items.push({ label: 'Create Channel', icon: UI_SVG.plus, onClick: () => openChannelModal(null, 'voice') });
      if (!ch.is_default) {
        items.push({ label: 'Delete Channel', icon: UI_SVG.trash, danger: true, onClick: () => send({ type: 'admin:channel_delete', id: chId }) });
      }
    }
    if (items.length) openCtxMenu(e.clientX, e.clientY, items);
  }

  function dpChIdx(chId) {
    const baseOrdered = [...st.channels].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const nonDivById = new Map(baseOrdered.filter((c) => c.kind !== 'divider').map((c) => [c.id, c]));
    // Group sub-channels directly underneath their parent non-divider channel
    const subChildren = new Map();
    const ordered = [];
    for (const c of baseOrdered) {
      if (c.kind !== 'divider' && c.parent_id && nonDivById.has(c.parent_id)) {
        if (!subChildren.has(c.parent_id)) subChildren.set(c.parent_id, []);
        subChildren.get(c.parent_id).push(c);
      }
    }
    const pushWithSubs = (c, depth = 0) => {
      ordered.push({ ...c, _subDepth: depth });
      if (depth < 3 && subChildren.has(c.id)) {
        for (const sub of subChildren.get(c.id)) pushWithSubs(sub, depth + 1);
      }
    };
    for (const c of baseOrdered) {
      if (c.kind !== 'divider' && c.parent_id && nonDivById.has(c.parent_id)) continue;
      pushWithSubs(c, 0);
    }
    let idx = 0;
    for (const c of ordered) {
      if (c.kind === 'divider' && c.divider_style !== 'thin' && !String(c.id || '').startsWith('sub-') && !c.parent_id) {
        idx++;
        if (c.id === chId) return idx;
      }
    }
    return 1;
  }

  function syncDpNumControls() {
    const sw = $('sw-dp-num');
    const inp = $('dp-num-in');
    if (sw) {
      sw.classList.toggle('on', Boolean(st.dpShowNum));
      sw.setAttribute('aria-checked', st.dpShowNum ? 'true' : 'false');
    }
    if (inp) {
      inp.disabled = !st.dpShowNum;
      if (document.activeElement !== inp) inp.value = st.dpCustomNum || '';
    }
  }

  function syncDpColorControls() {
    const col = String(st.dpColor || '').toLowerCase();
    document.querySelectorAll('#dp-color-ctl [data-dp-col]').forEach((b) => {
      b.classList.toggle('active', String(b.dataset.dpCol || '').toLowerCase() === col);
    });
    const inp = $('dp-color-in');
    if (inp && /^#[0-9a-f]{6}$/.test(col)) inp.value = col;
  }

  function syncDpTrailControls() {
    const pos = st.dpTrailPos === 'before' ? 'before' : 'after';
    document.querySelectorAll('#dp-trail-ctl [data-dp-pos]').forEach((b) => {
      b.classList.toggle('active', b.dataset.dpPos === pos);
    });
  }

  function syncDpContextControls() {
    const fam = window.DLP_DIVIDERS?.get(st.dpSelectedStyle)?.family || '';
    $('dp-trail-ctl')?.classList.toggle('hidden', fam !== 'T');
    $('dp-num-ctl')?.classList.toggle('hidden', fam !== 'C');
  }

  function renderDpPreview(styleId) {
    const ch = st.channels.find((c) => c.id === st.dpChId);
    const art = $('dp-preview-art');
    const idEl = $('dp-preview-id');
    const metaEl = $('dp-preview-meta');
    if (!ch || !art) return;
    const dd = window.DLP_DIVIDERS;
    const def = dd?.get(styleId);
    const col = dd?.normalizeColor(st.dpColor) || '';
    const liveCount = ch.kind === 'voice' ? [...st.online.values()].filter((p) => p.channel_id === ch.id).length : undefined;
    const inner = def ? dd.renderInner(ch.name, def.id, { idx: dpChIdx(ch.id), showNum: st.dpShowNum, customNum: st.dpCustomNum, color: col, trailPos: st.dpTrailPos, count: liveCount, max: ch.max_users || 0 }) : '';
    art.innerHTML = inner || `<span class="cat-art"${col ? ` style="color:${esc(col)};"` : ''}>${esc(ch.name)}</span>`;
    if (idEl) {
      const colTag = col ? ` · ${col.toUpperCase()}` : '';
      if (!def) idEl.textContent = `NONE${colTag}`;
      else if (def.family === 'T' && st.dpTrailPos === 'before') idEl.textContent = `${def.id} · BEFORE${colTag}`;
      else if (def.family === 'C' && !st.dpShowNum) idEl.textContent = `${def.id} · NO NUM${colTag}`;
      else if (def.family === 'C' && st.dpCustomNum) idEl.textContent = `${def.id} · #${st.dpCustomNum}${colTag}`;
      else idEl.textContent = `${def.id}${colTag}`;
    }
    if (metaEl) metaEl.textContent = def ? def.name : 'No divider style (plain)';
  }

  function renderDpGrid() {
    const grid = $('dp-grid');
    const ch = st.channels.find((c) => c.id === st.dpChId);
    const dd = window.DLP_DIVIDERS;
    if (!grid || !ch || !dd) return;
    const q = ($('dp-search')?.value || '').trim().toLowerCase();
    const fam = st.dpFamily || 'all';
    const idx = dpChIdx(ch.id);
    const col = dd.normalizeColor(st.dpColor);
    const items = dd.list.filter((d) => {
      if (fam !== 'all' && d.family !== fam) return false;
      if (!q) return true;
      return d.id.toLowerCase().includes(q) || d.name.toLowerCase().includes(q);
    });
    const showNone = fam === 'all' && (!q || 'none'.includes(q) || 'plain'.includes(q));
    if (!items.length && !showNone) {
      grid.innerHTML = '<div class="muted-sm" style="grid-column:1/-1;padding:18px;text-align:center;">No matching styles</div>';
      return;
    }
    const noneCard = showNone
      ? `<button type="button" class="dp-card${!st.dpSelectedStyle ? ' active' : ''}" data-dp-id="">`
        + `<span class="dp-card-top"><span class="dp-card-id">NONE</span><span>No divider style</span></span>`
        + `<span class="dp-card-art"><span class="cat-art"${col ? ` style="color:${esc(col)};"` : ''}>${esc(ch.name)}</span></span>`
        + `</button>`
      : '';
    grid.innerHTML = noneCard + items.map((d) => {
      const act = st.dpSelectedStyle === d.id ? ' active' : '';
      return `<button type="button" class="dp-card${act}" data-dp-id="${esc(d.id)}">`
        + `<span class="dp-card-top"><span class="dp-card-id">${esc(d.id)}</span><span>${esc(d.name)}</span></span>`
        + `<span class="dp-card-art">${dd.renderInner(ch.name, d.id, { idx, showNum: st.dpShowNum, customNum: st.dpCustomNum, color: col, trailPos: st.dpTrailPos })}</span>`
        + `</button>`;
    }).join('');
    grid.querySelectorAll('.dp-card').forEach((btn) => {
      const sid = btn.dataset.dpId;
      btn.addEventListener('mouseenter', () => renderDpPreview(sid));
      btn.addEventListener('mouseleave', () => renderDpPreview(st.dpSelectedStyle));
      btn.addEventListener('click', () => {
        st.dpSelectedStyle = sid;
        grid.querySelectorAll('.dp-card').forEach((b) => b.classList.toggle('active', b.dataset.dpId === sid));
        syncDpContextControls();
        renderDpPreview(sid);
      });
    });
  }

  function openDividerPickerModal(chId) {
    const ch = st.channels.find((c) => c.id === chId);
    if (!ch || !window.DLP_DIVIDERS) return;
    const parsed = window.DLP_DIVIDERS.parseStyle(ch.divider_style);
    st.dpChId = chId;
    st.dpFamily = 'all';
    st.dpSelectedStyle = window.DLP_DIVIDERS.get(parsed.id) ? parsed.id : '';
    st.dpShowNum = parsed.showNum;
    st.dpCustomNum = parsed.customNum;
    st.dpColor = parsed.color || '';
    st.dpTrailPos = parsed.trailPos === 'before' ? 'before' : 'after';
    const titleEl = $('dp-modal-title');
    if (titleEl) titleEl.textContent = `Divider Style — ${window.DLP_DIVIDERS.stripLegacy(ch.name)}`;
    if ($('dp-search')) $('dp-search').value = '';
    document.querySelectorAll('#dp-fam-tabs [data-dp-fam]').forEach((b) => b.classList.toggle('active', b.dataset.dpFam === 'all'));
    syncDpNumControls();
    syncDpColorControls();
    syncDpTrailControls();
    syncDpContextControls();
    renderDpPreview(st.dpSelectedStyle);
    renderDpGrid();
    openModal('div-picker-modal');
    $('dp-grid')?.querySelector('.dp-card.active')?.scrollIntoView({ block: 'center' });
  }

  function openReactPicker(x, y, msgId) {
    closeMenus();
    const pop = $('rx-pop');
    if (!pop) return;
    pop.innerHTML = '';
    CAT.REACTION_EMOJIS.forEach((em) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-xs';
      b.style.padding = '3px 6px';
      b.textContent = em;
      b.onclick = () => {
        closeMenus();
        send({ type: 'chat:react', message_id: msgId, emoji: em });
      };
      pop.appendChild(b);
    });
    positionFloating(pop, x, y);
  }

  // ---------- Connection Info Modal (Client Name, Uptime, Lifetime, Idle, Ping, TS3 Packet Loss) ----------
  function formatLifetime(totalSec) {
    const s = Math.max(0, Math.floor(Number(totalSec) || 0));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(h)}:${pad(m)}:${pad(sec)}`;
  }

  async function renderConnInfo() {
    const uid = st.connInfoUid || st.self?.uid;
    const u = st.users.get(uid) || st.self || { nickname: 'Local Client' };
    const pres = st.online.get(uid);
    const isSelf = !st.self?.uid || uid === st.self.uid;
    if (isSelf && st.connected) {
      const pingMsg = { type: 'conn:ping', ts: performance.now() };
      if (typeof st.wsPingMs === 'number' && Number.isFinite(st.wsPingMs)) {
        pingMsg.rtt_ms = Math.max(0, Math.min(10000, Math.round(st.wsPingMs)));
      }
      send(pingMsg);
    }
    const stats = st.voiceEngine ? await st.voiceEngine.getConnectionStats(isSelf ? null : uid) : null;
    const pingMs = stats?.rttMs != null ? stats.rttMs : (isSelf && st.wsPingMs != null ? st.wsPingMs : null);
    const connectedAt = Number(pres?.connected_at || Date.now());
    const lastActiveAt = isSelf
      ? Math.max(Number(pres?.last_active_at || connectedAt), Number(st.lastUiActivityAt || 0))
      : Number(pres?.last_active_at || connectedAt);
    const lifeSec = Number(pres?.lifetime_connected_sec || 0);

    if ($('ci-title')) $('ci-title').textContent = `Connection Info — ${u.nickname || 'User'}`;
    if ($('ci-name')) $('ci-name').textContent = u.nickname || 'User';
    if ($('ci-uptime')) $('ci-uptime').textContent = formatUptime(Date.now() - connectedAt);
    if ($('ci-lifetime')) $('ci-lifetime').textContent = formatLifetime(lifeSec);
    if ($('ci-idle')) $('ci-idle').textContent = pres?.speaking ? '00:00' : formatUptime(Date.now() - lastActiveAt);
    if ($('ci-ping')) $('ci-ping').textContent = pingMs != null ? `${Math.round(pingMs)} ms` : '—';
    if ($('ci-av')) {
      $('ci-av').classList.toggle('is-hero-av', isHeroAv(u));
      $('ci-av').innerHTML = avatarInnerHtml(u);
    }

    const tbody = $('ci-tbody');
    if (!tbody) return;
    const fmtLoss = (v) => `${Number(v || 0).toFixed(2)}%`;
    const lossTotal = stats?.lossTotalPct ?? 0;
    const lossIn = stats?.lossInPct ?? 0;
    const lossOut = stats?.lossOutPct ?? 0;
    tbody.innerHTML = `<tr><td>Packet Loss</td><td class="tabular">${esc(fmtLoss(lossTotal))}</td><td class="tabular">${esc(fmtLoss(lossIn))}</td><td class="tabular">${esc(fmtLoss(lossOut))}</td></tr>`;
  }

  function openConnInfoModal(uid) {
    st.connInfoUid = uid || st.self?.uid;
    openModal('conn-info-modal');
    renderConnInfo();
    clearInterval(st.connInfoTimer);
    st.connInfoTimer = setInterval(() => {
      const modal = $('conn-info-modal');
      if (!modal || modal.classList.contains('hidden')) {
        clearInterval(st.connInfoTimer);
        st.connInfoTimer = null;
        return;
      }
      if (document.hidden) return;
      renderConnInfo();
    }, 1000);
  }

  // ---------- Voice Controls ----------
  function micStatusToastText(status) {
    switch (status) {
      case 'no_device': return 'Listen-only mode — no microphone detected.';
      case 'denied': return 'Microphone permission denied — check Windows/browser mic settings.';
      case 'busy': return 'Microphone is busy or used by another app.';
      case 'insecure_context': return 'Microphone unavailable — HTTPS or localhost is required.';
      default: return 'Microphone unavailable — check audio settings.';
    }
  }

  function clearJoinPending(revertOptimistic = false) {
    clearTimeout(st._joinSafetyTimer);
    st._joinSafetyTimer = null;
    if (revertOptimistic && st.joiningChannelId && st.self?.uid) {
      const curPres = st.online.get(st.self.uid);
      if (curPres && curPres.channel_id === st.joiningChannelId) {
        curPres.channel_id = st.prevJoinChannelId || null;
      }
    }
    st.joiningChannelId = null;
    st.prevJoinChannelId = null;
  }

  function joinVoice(chId, password = '') {
    if (!chId) return;
    if (!st.ws || st.ws.readyState !== WebSocket.OPEN) {
      toast('Voice server disconnected — reconnecting…', 'warn');
      return;
    }
    if (st.joinedChannelId === chId && !st.joiningChannelId && !password) return;
    st.manualLeavePending = false;
    st.voiceServerId = st.activeServerId || 'main';
    renderVoiceServerPill();
    renderServerSwitcher();
    if (st.self?.uid && st.joiningChannelId !== chId) {
      st.prevJoinChannelId = st.joinedChannelId;
      st.joiningChannelId = chId;
      const curPres = st.online.get(st.self.uid);
      if (curPres) curPres.channel_id = chId;
      else st.online.set(st.self.uid, { uid: st.self.uid, channel_id: chId, nickname: st.self.nickname || 'Player' });
      renderTree();
    }
    clearTimeout(st._joinSafetyTimer);
    st._joinSafetyTimer = setTimeout(() => {
      st._joinSafetyTimer = null;
      if (st.joiningChannelId === chId && st.joinedChannelId !== chId) {
        clearJoinPending(true);
        renderSelfBar();
        renderTree();
        toast('Timed out joining voice channel — please try again.', 'warn');
      }
    }, 15000);
    send({ type: 'voice:join', channel_id: chId, password, sfu_capable: Boolean(window.LivekitClient) });
  }

  // ---------- Multi-Share P2P Screen Share UI (AV1/VP9 + Floating Popout) ----------
  const SS_VOL_ON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M11.6 3.7a1.5 1.5 0 0 1 2.4 1.2v14.2a1.5 1.5 0 0 1-2.4 1.2l-4.5-3.4H4a2 2 0 0 1-2-2V9.1a2 2 0 0 1 2-2h3.1l4.5-3.4z"/><path d="M16.5 8.1a1.25 1.25 0 0 1 1.76.12 5.6 5.6 0 0 1 0 7.56 1.25 1.25 0 0 1-1.88-1.64 3.1 3.1 0 0 0 0-4.28 1.25 1.25 0 0 1 .12-1.76z"/></svg>';
  const SS_VOL_OFF_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M11.6 3.7a1.5 1.5 0 0 1 2.4 1.2v14.2a1.5 1.5 0 0 1-2.4 1.2l-4.5-3.4H4a2 2 0 0 1-2-2V9.1a2 2 0 0 1 2-2h3.1l4.5-3.4z"/><path d="M21.7 9.3a1 1 0 0 0-1.4 0L18.5 11.1l-1.8-1.8a1 1 0 1 0-1.4 1.4l1.8 1.8-1.8 1.8a1 1 0 0 0 1.4 1.4l1.8-1.8 1.8 1.8a1 1 0 0 0 1.4-1.4L19.9 12.5l1.8-1.8a1 1 0 0 0 0-1.4z"/></svg>';
  const SS_EXPAND_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
  const SS_CLOSE_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M18 6L6 18M6 6l12 12"/></svg>';
  const SS_STOP_SVG = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>';

  function getCapKeeper() {
    let el = $('dlp-cap-keeper');
    if (!el) {
      el = document.createElement('div');
      el.id = 'dlp-cap-keeper';
      el.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;overflow:hidden;pointer-events:none;opacity:0;';
      document.body.appendChild(el);
    }
    return el;
  }

  function parkCaptureCanvas() {
    const canvas = st.voiceEngine?.screenPreviewCanvas;
    if (canvas && canvas.parentElement && canvas.parentElement.id !== 'dlp-cap-keeper') {
      getCapKeeper().appendChild(canvas);
    }
  }

  function formatStreamStats(uid, entry) {
    if (entry.isSelf) {
      const opts = st.voiceEngine?._screenOpts;
      return opts ? `Preview · ${opts.height}p · ${opts.fps}f` : 'Preview';
    }
    const s = entry.stats;
    if (!s) {
      const vt = entry.stream?.getVideoTracks?.()[0];
      if (vt && vt.readyState === 'live') {
        const vw = Number(vt.getSettings?.().width) || 0;
        const vh = Number(vt.getSettings?.().height) || 0;
        return vh > 0 ? `Live · ${vh}p · SFU` : 'Live · SFU';
      }
      return 'Connecting…';
    }
    const parts = [];
    if (s.width && s.height) parts.push(`${s.height}p`);
    if (Number.isFinite(Number(s.fps)) && s.fps > 0) parts.push(`${Math.round(s.fps)}f`);
    if (s.codec) parts.push(s.codec);
    if (Number.isFinite(Number(s.bitrateKbps))) parts.push(`${Math.round(s.bitrateKbps)}k`);
    if (s.rttMs != null) parts.push(`${Math.round(s.rttMs)}ms`);
    return parts.length ? parts.join(' · ') : 'Live';
  }

  function getStreamDisplayName(uid, entry) {
    if (entry?.isSelf) return 'Your Screen';
    const meta = st.activeStreams.get(uid);
    const u = getUserOrBot(uid);
    return meta?.nickname || u?.nickname || uid;
  }

  function syncStreamerVoiceMutedState() {
    let hasRemote = false;
    let anyMuted = false;
    for (const [uid, entry] of st.watchingStreams.entries()) {
      if (entry.isSelf) continue;
      hasRemote = true;
      if (st.activeStreams.get(uid)?.voice_muted_for_viewers) anyMuted = true;
    }
    st.voiceEngine?.setStreamerVoiceMutedFlag(hasRemote, anyMuted);
    return { hasRemote, anyMuted };
  }

  function isPopoutAlive() {
    try {
      return Boolean(st.ssPopout && !st.ssPopout.closed);
    } catch {
      return false;
    }
  }

  function updatePinButtonUi() {
    const pinned = isPopoutAlive() ? st.ssPopoutPinned : st.ssPinned;
    const btn = $('btn-ss-pin');
    if (btn) {
      btn.classList.toggle('is-active', Boolean(pinned));
      btn.title = pinned ? 'Unpin from top' : 'Pin on top';
    }
    if (isPopoutAlive()) {
      const pBtn = st.ssPopout.document.getElementById('pop-btn-pin');
      if (pBtn) {
        pBtn.classList.toggle('is-active', Boolean(st.ssPopoutPinned));
        pBtn.title = st.ssPopoutPinned ? 'Unpin from top' : 'Pin on top';
      }
    }
  }

  function applyActiveStreams(streams) {
    st.activeStreams.clear();
    if (Array.isArray(streams)) {
      for (const s of streams) {
        if (s && s.uid) st.activeStreams.set(String(s.uid), s);
      }
    }
    for (const [uid, p] of st.online.entries()) {
      p.is_streaming = st.activeStreams.has(uid);
    }
    let changed = false;
    for (const [uid, entry] of [...st.watchingStreams.entries()]) {
      if (!entry.isSelf && !st.activeStreams.has(uid)) {
        st.watchingStreams.delete(uid);
        if (st.focusedStreamUid === uid) st.focusedStreamUid = null;
        changed = true;
      }
    }
    if (changed && st.watchingStreams.size === 0 && isPopoutAlive()) {
      closeStreamPopout(false);
    }
    syncStreamerVoiceMutedState();
    syncScreenStageUi();
    patchAllPresenceInTree();
  }

  function updateTileStatsDom(uid) {
    const entry = st.watchingStreams.get(uid);
    if (!entry) return;
    const txt = formatStreamStats(uid, entry);
    const escUid = CSS.escape(uid);
    const docs = [document];
    if (isPopoutAlive()) docs.push(st.ssPopout.document);
    for (const doc of docs) {
      doc.querySelectorAll(`[data-ss-stats-uid="${escUid}"]`).forEach((el) => {
        el.textContent = txt;
      });
    }
  }

  function updateTileAudioDom(uid) {
    const entry = st.watchingStreams.get(uid);
    if (!entry || entry.isSelf) return;
    const effectivelyMuted = Boolean(entry.muted || entry.volume === 0);
    const escUid = CSS.escape(uid);
    const docs = [document];
    if (isPopoutAlive()) docs.push(st.ssPopout.document);
    for (const doc of docs) {
      const tile = doc.querySelector(`.ss-tile[data-ss-uid="${escUid}"]`);
      const vid = tile?.querySelector('video');
      if (vid) {
        vid.muted = effectivelyMuted;
        vid.volume = Math.max(0, Math.min(1, Number(entry.volume) / 100));
      }
      const ctlScope = doc.querySelector(`[data-ss-ctl-uid="${escUid}"]`) || tile;
      const btn = ctlScope?.querySelector('[data-ss-act="mute"]');
      if (btn) {
        btn.classList.toggle('is-muted', effectivelyMuted);
        btn.innerHTML = effectivelyMuted ? SS_VOL_OFF_SVG : SS_VOL_ON_SVG;
        btn.title = effectivelyMuted ? 'Unmute this share' : 'Mute this share';
      }
      const rng = ctlScope?.querySelector('input[type="range"]');
      if (rng && doc.activeElement !== rng) rng.value = String(entry.volume);
    }
  }

  function buildStreamControls(doc, uid, entry, { count, isFocused, includeClose = true }) {
    const nodes = [];
    if (!entry.isSelf) {
      const volWrap = doc.createElement('div');
      volWrap.className = 'ss-tile-vol';
      const effMuted = Boolean(entry.muted || entry.volume === 0);
      const mBtn = doc.createElement('button');
      mBtn.type = 'button';
      mBtn.className = `ss-tile-btn${effMuted ? ' is-muted' : ''}`;
      mBtn.dataset.ssAct = 'mute';
      mBtn.title = effMuted ? 'Unmute this share' : 'Mute this share';
      mBtn.innerHTML = effMuted ? SS_VOL_OFF_SVG : SS_VOL_ON_SVG;
      mBtn.onclick = () => {
        entry.muted = !entry.muted;
        if (!entry.muted && entry.volume === 0) entry.volume = 100;
        updateTileAudioDom(uid);
      };
      const rng = doc.createElement('input');
      rng.type = 'range';
      rng.className = 'rng ss-avol';
      rng.min = '0';
      rng.max = '100';
      rng.value = String(entry.volume);
      rng.setAttribute('aria-label', 'Stream volume');
      rng.oninput = (e) => {
        const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
        entry.volume = val;
        if (val > 0 && entry.muted) entry.muted = false;
        updateTileAudioDom(uid);
      };
      volWrap.append(mBtn, rng);
      nodes.push(volWrap);
    } else {
      const stopBtn = doc.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'ss-tile-btn is-muted';
      stopBtn.title = 'Stop sharing your screen';
      stopBtn.innerHTML = SS_STOP_SVG;
      stopBtn.onclick = () => {
        st.voiceEngine?.stopScreenShare();
        toast('Screen share stopped.');
      };
      nodes.push(stopBtn);
    }

    if (count > 1) {
      const focBtn = doc.createElement('button');
      focBtn.type = 'button';
      focBtn.className = `ss-tile-btn${isFocused ? ' is-active' : ''}`;
      focBtn.title = isFocused ? 'Exit focus' : 'Focus stream';
      focBtn.innerHTML = SS_EXPAND_SVG;
      focBtn.onclick = () => {
        st.focusedStreamUid = st.focusedStreamUid === uid ? null : uid;
        syncScreenStageUi();
      };
      nodes.push(focBtn);
    }

    if (includeClose) {
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ss-tile-btn';
      closeBtn.title = entry.isSelf ? 'Hide preview' : 'Close stream';
      closeBtn.innerHTML = SS_CLOSE_SVG;
      closeBtn.onclick = () => stopWatchingStream(uid, !entry.isSelf);
      nodes.push(closeBtn);
    }
    return nodes;
  }

  function renderTilesIntoGrid(doc, grid, { forPopout = false, singleStatsEl = null, singleCtlsEl = null } = {}) {
    if (!grid) return;
    const entries = [...st.watchingStreams.entries()];
    const count = entries.length;
    const mergeSingleHeader = count === 1 && Boolean(singleStatsEl || singleCtlsEl);
    grid.dataset.count = String(count);
    if (!forPopout) parkCaptureCanvas();
    grid.innerHTML = '';

    if (singleStatsEl) {
      singleStatsEl.classList.toggle('hidden', !mergeSingleHeader);
      singleStatsEl.removeAttribute('data-ss-stats-uid');
      if (!mergeSingleHeader) singleStatsEl.textContent = '';
    }
    if (singleCtlsEl) {
      singleCtlsEl.classList.toggle('hidden', !mergeSingleHeader);
      singleCtlsEl.removeAttribute('data-ss-ctl-uid');
      singleCtlsEl.innerHTML = '';
    }

    for (const [uid, entry] of entries) {
      const isFocused = count > 1 && st.focusedStreamUid === uid;
      const tile = doc.createElement('div');
      tile.className = `ss-tile${isFocused ? ' is-focused' : ''}`;
      tile.dataset.ssUid = uid;

      if (mergeSingleHeader) {
        if (singleStatsEl) {
          singleStatsEl.dataset.ssStatsUid = uid;
          singleStatsEl.textContent = formatStreamStats(uid, entry);
        }
        if (singleCtlsEl) {
          singleCtlsEl.dataset.ssCtlUid = uid;
          singleCtlsEl.append(...buildStreamControls(doc, uid, entry, { count, isFocused, includeClose: false }));
        }
      } else {
        const hdr = doc.createElement('div');
        hdr.className = 'ss-tile-hdr';

        const left = doc.createElement('div');
        left.className = 'ss-tile-left';
        const badge = doc.createElement('span');
        badge.className = 'ss-live-tag';
        badge.textContent = 'LIVE';
        const name = doc.createElement('span');
        name.className = 'ss-tile-name';
        name.textContent = getStreamDisplayName(uid, entry);
        const stats = doc.createElement('span');
        stats.className = 'ss-tile-stats mono-xs tabular';
        stats.dataset.ssStatsUid = uid;
        stats.textContent = formatStreamStats(uid, entry);
        left.append(badge, name, stats);

        const right = doc.createElement('div');
        right.className = 'ss-tile-right';
        right.dataset.ssCtlUid = uid;
        right.append(...buildStreamControls(doc, uid, entry, { count, isFocused, includeClose: true }));

        hdr.append(left, right);
        tile.append(hdr);
      }

      const body = doc.createElement('div');
      body.className = 'ss-tile-body';

      // Mount native capture canvas directly inside self tile when docked (zero extra decode lag!).
      const canvas = entry.isSelf && !forPopout && !IS_WEB ? st.voiceEngine?.screenPreviewCanvas : null;
      if (canvas) {
        canvas.className = 'ss-media';
        body.append(canvas);
      } else {
        const vid = doc.createElement('video');
        vid.className = 'ss-media';
        vid.autoplay = true;
        vid.playsInline = true;
        vid.muted = entry.isSelf ? true : Boolean(entry.muted || entry.volume === 0);
        vid.volume = entry.isSelf ? 0 : Math.max(0, Math.min(1, Number(entry.volume) / 100));
        const mediaStream = entry.isSelf ? st.voiceEngine?.screenPreviewStream : entry.stream;
        if (mediaStream) vid.srcObject = mediaStream;
        vid.play?.().catch(() => {});
        body.append(vid);
      }

      tile.append(body);

      const drawCanvas = doc.createElement('canvas');
      drawCanvas.className = 'ss-draw-canvas';
      drawCanvas.dataset.ssDrawUid = uid;
      wireStreamDrawCanvas(drawCanvas, uid);
      const reactLayer = doc.createElement('div');
      reactLayer.className = 'ss-react-layer';
      reactLayer.dataset.ssReactUid = uid;
      body.append(drawCanvas, reactLayer);

      grid.append(tile);
    }
    ensureSsDrawLoop();
  }

  function syncChatLiveButton() {
    const btn = $('btn-chat-live');
    const lbl = $('chat-live-lbl');
    if (!btn) return;
    const liveUids = new Set();
    if (st.screenSharing && st.self?.uid) liveUids.add(st.self.uid);
    for (const uid of st.activeStreams.keys()) liveUids.add(uid);
    const total = liveUids.size;
    btn.classList.toggle('hidden', total === 0);
    btn.classList.toggle('is-active', st.watchingStreams.size > 0);
    if (lbl) lbl.textContent = total > 1 ? `Live · ${total}` : 'Live';
    btn.title = total > 1 ? `${total} live shares — click to watch` : 'Someone is live sharing — click to watch';
  }

  function applySsFloatRect() {
    const stage = $('screen-stage');
    const pane = $('pane-chat');
    if (!stage || !pane || stage.classList.contains('is-fullscreen')) return;
    if (!st.ssFloatRect) {
      stage.style.left = '';
      stage.style.top = '';
      stage.style.right = '';
      stage.style.width = '';
      stage.style.height = '';
      return;
    }
    const pRect = pane.getBoundingClientRect();
    if (pRect.width < 100 || pRect.height < 100) return;
    if (isMobileViewport()) {
      const h = Math.max(190, Math.min(pRect.height - 130, st.ssFloatRect.height || 300));
      const t = Math.max(44, Math.min(pRect.height - h - 78, st.ssFloatRect.top ?? 50));
      stage.style.left = '8px';
      stage.style.right = '8px';
      stage.style.width = 'auto';
      stage.style.top = `${Math.round(t)}px`;
      stage.style.height = `${Math.round(h)}px`;
      return;
    }
    const w = Math.max(280, Math.min(pRect.width - 16, st.ssFloatRect.width || 560));
    const h = Math.max(200, Math.min(pRect.height - 96, st.ssFloatRect.height || 380));
    const l = Math.max(8, Math.min(pRect.width - w - 8, st.ssFloatRect.left ?? (pRect.width - w - 14)));
    const t = Math.max(48, Math.min(pRect.height - h - 56, st.ssFloatRect.top ?? 52));
    stage.style.right = 'auto';
    stage.style.left = `${Math.round(l)}px`;
    stage.style.top = `${Math.round(t)}px`;
    stage.style.width = `${Math.round(w)}px`;
    stage.style.height = `${Math.round(h)}px`;
  }

  function ssDocs() {
    return isPopoutAlive() ? [document, st.ssPopout.document] : [document];
  }

  function spawnStreamReaction(streamerUid, emoji) {
    const sel = `.ss-react-layer[data-ss-react-uid="${CSS.escape(streamerUid)}"]`;
    for (const d of ssDocs()) {
      d.querySelectorAll(sel).forEach((layer) => {
        if (layer.childElementCount > 24) layer.firstElementChild?.remove();
        const el = d.createElement('span');
        el.className = 'ss-float-react';
        el.textContent = emoji;
        el.style.left = `${14 + Math.random() * 72}%`;
        el.style.setProperty('--ss-rx-dx', `${Math.round((Math.random() - 0.5) * 48)}px`);
        el.addEventListener('animationend', () => el.remove(), { once: true });
        layer.append(el);
        setTimeout(() => el.remove(), 2200);
      });
    }
  }

  function sendStreamReaction(emoji) {
    if (!emoji) return;
    const targetUid = st.focusedStreamUid || st.watchingStreams.keys().next().value;
    if (!targetUid) return;
    if (st.activeStreams.has(targetUid)) {
      send({ type: 'screen:react', streamer_uid: targetUid, emoji });
    } else {
      spawnStreamReaction(targetUid, emoji);
    }
  }

  const DRAW_API = window.DLP_DRAW || {};
  const SS_STROKE_TTL_MS = DRAW_API.STROKE_TTL_MS || 4500;
  const SS_COLORS = DRAW_API.COLORS || [
    { hex: '#f43f5e', name: 'Crimson' }, { hex: '#fb923c', name: 'Signal Orange' },
    { hex: '#fbbf24', name: 'Amber Gold' }, { hex: '#34d399', name: 'Mint Emerald' },
    { hex: '#38bdf8', name: 'Sky Cyan' }, { hex: '#a78bfa', name: 'Soft Violet' },
    { hex: '#f3f4f6', name: 'Chalk White' }, { hex: '#0c0d10', name: 'Matte Ink' },
  ];
  const SS_SIZE_PRESETS = DRAW_API.SIZE_PRESETS || [2, 5, 10, 16];
  const SS_SHAPE_TOOLS = DRAW_API.SHAPE_TOOLS || new Set(['arrow', 'rect', 'ellipse', 'line']);
  const SS_ICONS = DRAW_API.ICONS || {};
  const SS_SHAPES = [
    { id: 'arrow', key: 'A', label: 'Arrow' },
    { id: 'rect', key: 'R', label: 'Rectangle' },
    { id: 'ellipse', key: 'O', label: 'Circle' },
    { id: 'line', key: 'L', label: 'Line' },
  ];

  function addDrawStroke(streamerUid, stroke) {
    if (!streamerUid || !stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) return null;
    let list = st.ssDrawStrokes.get(streamerUid);
    if (!list) { list = []; st.ssDrawStrokes.set(streamerUid, list); }
    // Merge continuation batches carrying the same stroke id so translucent highlighters never overlap blotches.
    const existing = stroke.id && list.find((item) => item.id === stroke.id);
    if (existing && !SS_SHAPE_TOOLS.has(existing.tool)) {
      const startIdx = existing.points.length && stroke.points.length &&
        existing.points[existing.points.length - 1][0] === stroke.points[0][0] &&
        existing.points[existing.points.length - 1][1] === stroke.points[0][1] ? 1 : 0;
      for (let i = startIdx; i < stroke.points.length; i++) existing.points.push(stroke.points[i]);
      existing.ts = Date.now();
      ensureSsDrawLoop();
      return existing;
    }
    const entry = {
      id: stroke.id || '',
      ownerUid: stroke.from_uid || stroke.ownerUid || '',
      tool: stroke.tool || 'pen',
      color: stroke.color || '#f43f5e',
      size: Math.min(20, Math.max(2, Number(stroke.size) || 4)),
      points: stroke.points.map((p) => [p[0], p[1]]),
      fade: (stroke.tool || 'pen') === 'pen' && stroke.fade !== false,
      ts: Date.now(),
    };
    list.push(entry);
    if (list.length > 220) list.splice(0, list.length - 220);
    ensureSsDrawLoop();
    return entry;
  }

  function removeDrawStrokeById(streamerUid, strokeId) {
    if (!streamerUid || !strokeId) return;
    const list = st.ssDrawStrokes.get(streamerUid);
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].id === strokeId) list.splice(i, 1);
    }
    ensureSsDrawLoop();
  }

  function undoLastDrawStroke(streamerUid) {
    if (!streamerUid) return;
    const stack = st.ssDrawUndoStack.get(streamerUid);
    const id = stack?.pop();
    if (!id) return;
    removeDrawStrokeById(streamerUid, id);
    if (st.activeStreams.has(streamerUid)) {
      send({ type: 'screen:draw', streamer_uid: streamerUid, action: 'undo', id });
    }
  }

  function clearDrawStrokes(streamerUid, broadcastClear = false) {
    if (streamerUid) {
      st.ssDrawStrokes.delete(streamerUid);
      st.ssDrawPreview.delete(streamerUid);
      st.ssDrawUndoStack.delete(streamerUid);
    } else {
      st.ssDrawStrokes.clear();
      st.ssDrawPreview.clear();
      st.ssDrawUndoStack.clear();
    }
    for (const d of ssDocs()) {
      d.querySelectorAll('.ss-draw-canvas').forEach((c) => {
        if (!streamerUid || c.dataset.ssDrawUid === streamerUid) {
          const ctx = c.getContext('2d');
          if (ctx) ctx.clearRect(0, 0, c.width, c.height);
        }
      });
    }
    if (broadcastClear && streamerUid && st.activeStreams.has(streamerUid)) {
      send({ type: 'screen:draw', streamer_uid: streamerUid, action: 'clear' });
    }
  }

  function drawOneStroke(ctx, s, tw, th, dpr, now) {
    if (typeof DRAW_API.drawStroke === 'function') {
      DRAW_API.drawStroke(ctx, s, tw, th, dpr, now);
    }
  }

  function ensureSsDrawLoop() {
    if (st.ssDrawRafId) return;
    const render = () => {
      st.ssDrawRafId = 0;
      const now = Date.now();
      let hasFading = false;
      for (const d of ssDocs()) {
        d.querySelectorAll('.ss-draw-canvas').forEach((canvas) => {
          const uid = canvas.dataset.ssDrawUid;
          const rect = canvas.getBoundingClientRect();
          const dpr = Math.min(2, (d.defaultView || window).devicePixelRatio || 1);
          const tw = Math.max(1, Math.round(rect.width * dpr));
          const th = Math.max(1, Math.round(rect.height * dpr));
          if (canvas.width !== tw || canvas.height !== th) {
            canvas.width = tw;
            canvas.height = th;
          }
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.clearRect(0, 0, tw, th);
          const list = st.ssDrawStrokes.get(uid);
          if (list && list.length) {
            for (let i = list.length - 1; i >= 0; i--) {
              const s = list[i];
              if ((s.tool || 'pen') === 'pen' && s.fade !== false) {
                const exp = typeof DLP_DRAW?.strokeExpireAt === 'function' ? DLP_DRAW.strokeExpireAt(s) : (s.ts + SS_STROKE_TTL_MS);
                if (now >= exp) list.splice(i, 1);
              }
            }
            if (!list.length) {
              st.ssDrawStrokes.delete(uid);
            } else {
              for (const s of list) {
                if ((s.tool || 'pen') === 'pen' && s.fade !== false) hasFading = true;
                drawOneStroke(ctx, s, tw, th, dpr, now);
              }
            }
          }
          const prev = st.ssDrawPreview.get(uid);
          if (prev) {
            drawOneStroke(ctx, prev, tw, th, dpr, now);
          }
        });
      }
      if (hasFading) st.ssDrawRafId = requestAnimationFrame(render);
    };
    st.ssDrawRafId = requestAnimationFrame(render);
  }

  function wireStreamDrawCanvas(canvas, streamerUid) {
    let drawing = false;
    let pendingNetPts = [];
    let activeStroke = null;
    let strokeId = '';
    let startPt = null;
    let flushTimer = 0;
    const isDrawingActive = () => Boolean(st.screenSharing && streamerUid === st.self?.uid && st.ssDrawMode && st.ssDrawTool !== 'cursor');
    const curSize = () => Math.min(20, Math.max(2, Number(st.ssDrawSize) || 4));
    const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const normPt = (ev) => {
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return [
        Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)),
        Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)),
      ];
    };
    const recordUndo = (id) => {
      let stack = st.ssDrawUndoStack.get(streamerUid);
      if (!stack) { stack = []; st.ssDrawUndoStack.set(streamerUid, stack); }
      stack.push(id);
      if (stack.length > 40) stack.shift();
    };
    const flushFreehand = (keepLast = false) => {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = 0; }
      if (pendingNetPts.length < 2) return;
      const batch = pendingNetPts.slice(0, 64);
      pendingNetPts = keepLast ? [batch[batch.length - 1]] : [];
      if (st.activeStreams.has(streamerUid)) {
        send({
          type: 'screen:draw',
          streamer_uid: streamerUid,
          action: 'stroke',
          id: strokeId,
          tool: st.ssDrawTool,
          fade: st.ssDrawTool === 'pen' && st.ssDrawFade,
          color: st.ssDrawColor,
          size: curSize(),
          points: batch,
        });
      }
    };
    canvas.addEventListener('pointerdown', (ev) => {
      if (!isDrawingActive()) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (st.ssOpenFlyout) { st.ssOpenFlyout = null; syncSsDrawUi(); }
      const p = normPt(ev);
      if (!p) return;
      drawing = true;
      strokeId = newId();
      recordUndo(strokeId);
      canvas.setPointerCapture?.(ev.pointerId);
      if (SS_SHAPE_TOOLS.has(st.ssDrawTool)) {
        startPt = p;
        st.ssDrawPreview.set(streamerUid, {
          tool: st.ssDrawTool,
          color: st.ssDrawColor,
          size: curSize(),
          points: [p, p],
          fade: st.ssDrawFade,
          isPreview: true,
          ts: Date.now(),
        });
        ensureSsDrawLoop();
      } else {
        pendingNetPts = [p];
        activeStroke = addDrawStroke(streamerUid, {
          id: strokeId,
          tool: st.ssDrawTool,
          color: st.ssDrawColor,
          size: curSize(),
          fade: st.ssDrawTool === 'pen' && st.ssDrawFade,
          points: [p, [Math.min(1, p[0] + 0.0008), p[1]]],
        });
      }
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!drawing || !isDrawingActive()) return;
      const raw = normPt(ev);
      if (!raw) return;
      if (SS_SHAPE_TOOLS.has(st.ssDrawTool) && startPt) {
        const r = canvas.getBoundingClientRect();
        const aspect = r.height > 0 ? r.width / r.height : 1;
        const p = typeof DRAW_API.applyShiftConstraint === 'function'
          ? DRAW_API.applyShiftConstraint(st.ssDrawTool, startPt, raw, ev.shiftKey, aspect)
          : raw;
        st.ssDrawPreview.set(streamerUid, {
          tool: st.ssDrawTool,
          color: st.ssDrawColor,
          size: curSize(),
          points: [startPt, p],
          fade: st.ssDrawFade,
          isPreview: true,
          ts: Date.now(),
        });
        ensureSsDrawLoop();
        return;
      }
      const prev = pendingNetPts[pendingNetPts.length - 1];
      if (prev && Math.hypot(raw[0] - prev[0], raw[1] - prev[1]) < 0.003) return;
      pendingNetPts.push(raw);
      if (activeStroke) {
        activeStroke.points.push(raw);
        activeStroke.ts = Date.now();
        ensureSsDrawLoop();
      }
      if (pendingNetPts.length >= 16) flushFreehand(true);
      else if (!flushTimer) flushTimer = setTimeout(() => flushFreehand(true), 60);
    });
    const endDraw = (ev) => {
      if (!drawing) return;
      drawing = false;
      activeStroke = null;
      if (SS_SHAPE_TOOLS.has(st.ssDrawTool) && startPt) {
        const r = canvas.getBoundingClientRect();
        const aspect = r.height > 0 ? r.width / r.height : 1;
        const rawEnd = normPt(ev) || st.ssDrawPreview.get(streamerUid)?.points?.[1] || startPt;
        const endPt = typeof DRAW_API.applyShiftConstraint === 'function'
          ? DRAW_API.applyShiftConstraint(st.ssDrawTool, startPt, rawEnd, ev.shiftKey, aspect)
          : rawEnd;
        st.ssDrawPreview.delete(streamerUid);
        if (Math.hypot(endPt[0] - startPt[0], endPt[1] - startPt[1]) > 0.006) {
          addDrawStroke(streamerUid, {
            id: strokeId,
            tool: st.ssDrawTool,
            color: st.ssDrawColor,
            size: curSize(),
            fade: false,
            points: [startPt, endPt],
          });
          if (st.activeStreams.has(streamerUid)) {
            send({
              type: 'screen:draw',
              streamer_uid: streamerUid,
              action: 'stroke',
              id: strokeId,
              tool: st.ssDrawTool,
              fade: false,
              color: st.ssDrawColor,
              size: curSize(),
              points: [startPt, endPt],
            });
          }
        }
        startPt = null;
        ensureSsDrawLoop();
      } else {
        flushFreehand(false);
      }
    };
    canvas.addEventListener('pointerup', endDraw);
    canvas.addEventListener('pointercancel', endDraw);
  }

  const ssOpts = { width: 854, height: 480, fps: 24, includeAudio: false, kind: 'window', sourceId: null, sources: [] };
  let overlayBroadcastBound = false;
  function ensureOverlayBroadcastListener() {
    if (IS_WEB || overlayBroadcastBound || typeof window.__TAURI__?.event?.listen !== 'function') return;
    overlayBroadcastBound = true;
    window.__TAURI__.event.listen('draw-overlay-broadcast', (ev) => {
      if (!st.screenSharing || !st.self?.uid) return;
      // Full-monitor capture already composites ss-draw-canvas via CAPTUREBLT;
      // only relay over WebSocket when sharing a single window (PrintWindow).
      if (!String(ssOpts.sourceId || '').startsWith('window:')) return;
      let msg = null;
      try {
        msg = typeof ev.payload === 'string' ? JSON.parse(ev.payload) : ev.payload;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      const uid = st.self.uid;
      if (msg.type === 'overlay_stroke' && Array.isArray(msg.points) && msg.points.length >= 2) {
        send({
          type: 'screen:draw',
          streamer_uid: uid,
          action: 'stroke',
          id: msg.id || '',
          tool: msg.tool || 'pen',
          fade: (msg.tool || 'pen') === 'pen' && msg.fade !== false,
          color: msg.color || '#f43f5e',
          size: Number(msg.size) || 4,
          points: msg.points.slice(0, 64),
        });
      } else if (msg.type === 'overlay_undo' && msg.id) {
        send({ type: 'screen:draw', streamer_uid: uid, action: 'undo', id: String(msg.id) });
      } else if (msg.type === 'overlay_clear') {
        send({ type: 'screen:draw', streamer_uid: uid, action: 'clear' });
      }
    }).catch(() => {});
  }

  const isWindowShare = () => !IS_WEB && String(ssOpts.sourceId || '').startsWith('window:');

  function syncDesktopDrawOverlay(action = null) {
    if (IS_WEB) return;
    ensureOverlayBroadcastListener();
    if (action === 'open') {
      if (isWindowShare()) return;
      st.ssDesktopOverlayOpen = true;
      invoke('open_draw_overlay_cmd', { theme: currentAppThemeId() }).catch(() => {});
      return;
    }
    if (action === 'close') {
      st.ssDesktopOverlayOpen = false;
      invoke('close_draw_overlay_cmd').catch(() => {});
      return;
    }
    if (st.ssDesktopOverlayOpen && action === 'theme') {
      invoke('set_draw_overlay_state_cmd', {
        drawing: null,
        barWidth: null,
        barHeight: null,
        payload: JSON.stringify({ type: 'theme', theme: currentAppThemeId() }),
      }).catch(() => {});
    }
  }

  function buildFlyoutHtml() {
    if (st.ssOpenFlyout === 'shapes') {
      return `<div class="ss-flyout" data-ss-flyout="shapes">
        <div class="ss-flyout-title">Shapes</div>
        ${SS_SHAPES.map((sh) => `<button type="button" class="ss-shape-item${st.ssDrawTool === sh.id && st.ssDrawMode ? ' active' : ''}" data-ss-shape="${sh.id}">
          <span class="ss-shape-item-left">${SS_ICONS[sh.id] || ''}<span>${sh.label}</span></span>
          <span class="ss-kbd">${sh.key}</span>
        </button>`).join('')}
      </div>`;
    }
    if (st.ssOpenFlyout === 'colors') {
      return `<div class="ss-flyout" data-ss-flyout="colors">
        <div class="ss-flyout-title">Ink Color</div>
        <div class="ss-palette-grid">
          ${SS_COLORS.map((c) => `<button type="button" class="ss-palette-dot${st.ssDrawColor === c.hex ? ' active' : ''}" data-ss-color="${c.hex}" title="${c.name}" aria-label="${c.name}" style="background:${c.hex};"></button>`).join('')}
        </div>
      </div>`;
    }
    if (st.ssOpenFlyout === 'size') {
      const sz = Math.min(20, Math.max(2, Number(st.ssDrawSize) || 4));
      return `<div class="ss-flyout ss-size-panel" data-ss-flyout="size">
        <div class="ss-flyout-title">Stroke Size</div>
        <div class="ss-size-preview-row">
          <div class="ss-size-preview-stage">
            <span id="ss-size-live-dot" style="width:${sz}px;height:${sz}px;border-radius:50%;background:${esc(st.ssDrawColor)};display:block;"></span>
          </div>
          <span class="mono-xs tabular" id="ss-size-live-val">${sz}px</span>
        </div>
        <input type="range" class="ss-size-slider" data-ss-size-slider="1" min="2" max="20" step="1" value="${sz}" aria-label="Stroke width in pixels" />
        <div class="ss-size-presets">
          ${SS_SIZE_PRESETS.map((v) => `<button type="button" class="ss-size-preset${sz === v ? ' active' : ''}" data-ss-size-val="${v}" title="${v}px" aria-label="${v}px"><span style="width:${Math.min(14, v + 2)}px;height:${Math.min(14, v + 2)}px;"></span></button>`).join('')}
        </div>
      </div>`;
    }
    return '';
  }

  function renderSsToolboxInto(doc, container) {
    if (!container) return;
    const isDrawing = Boolean(st.ssDrawMode && st.ssDrawTool !== 'cursor');
    const sz = Math.min(20, Math.max(2, Number(st.ssDrawSize) || 4));
    const renderKey = [
      st.ssToolboxOpen ? 1 : 0,
      st.ssOpenFlyout || '',
      st.ssDrawMode ? 1 : 0,
      st.ssDrawTool,
      st.ssLastShape,
      st.ssDrawColor,
      st.ssOpenFlyout === 'size' ? '' : sz,
      st.ssDrawFade ? 1 : 0,
      st.ssDesktopOverlayOpen ? 1 : 0,
    ].join('|');
    if (container.dataset.tbKey === renderKey && container.firstElementChild) return;
    container.dataset.tbKey = renderKey;

    if (!st.ssToolboxOpen) {
      container.innerHTML = `<button type="button" class="ss-tb-toggle${isDrawing ? ' has-tool' : ''}" data-ss-tb-toggle="1" title="Open streamer drawing bar (T)" aria-label="Open drawing toolbar">
        ${SS_ICONS.expand || ''}
        <span class="ss-tb-dot-ind" style="${isDrawing ? `background:${esc(st.ssDrawColor)};` : ''}"></span>
      </button>`;
      container.querySelector('[data-ss-tb-toggle]')?.addEventListener('click', () => {
        st.ssToolboxOpen = true;
        st.ssOpenFlyout = null;
        if (!st.ssDrawMode) { st.ssDrawMode = true; if (st.ssDrawTool === 'cursor') st.ssDrawTool = 'pen'; }
        syncSsDrawUi();
      });
      return;
    }

    const isShapeActive = SS_SHAPE_TOOLS.has(st.ssDrawTool) && st.ssDrawMode;
    const activeShapeId = SS_SHAPE_TOOLS.has(st.ssDrawTool) ? st.ssDrawTool : st.ssLastShape;
    const dotPx = Math.min(15, Math.max(4, Math.round(sz * 0.72 + 2)));

    container.innerHTML = `<div class="ss-tb-rail">
      <button type="button" class="ss-tb-tool" data-ss-tb-toggle="1" title="Collapse toolbar (T)" aria-label="Collapse toolbar">${SS_ICONS.collapse || ''}</button>
      <div class="ss-tb-hsep"></div>
      <button type="button" class="ss-tb-tool${!st.ssDrawMode || st.ssDrawTool === 'cursor' ? ' active' : ''}" data-ss-tool="cursor" title="Cursor (V)" aria-label="Cursor">${SS_ICONS.cursor || ''}</button>
      <button type="button" class="ss-tb-tool${st.ssDrawMode && st.ssDrawTool === 'pen' ? ' active' : ''}" data-ss-tool="pen" title="Pen (P)" aria-label="Pen">${SS_ICONS.pen || ''}</button>
      <button type="button" class="ss-tb-tool${st.ssDrawMode && st.ssDrawTool === 'marker' ? ' active' : ''}" data-ss-tool="marker" title="Marker (M)" aria-label="Marker">${SS_ICONS.marker || ''}</button>
      <button type="button" class="ss-tb-tool${st.ssDrawMode && st.ssDrawTool === 'highlighter' ? ' active' : ''}" data-ss-tool="highlighter" title="Highlighter (H)" aria-label="Highlighter">${SS_ICONS.highlighter || ''}</button>
      <button type="button" class="ss-tb-tool has-sub${isShapeActive || st.ssOpenFlyout === 'shapes' ? ' active' : ''}" data-ss-open-flyout="shapes" title="Shapes — Arrow, Box, Circle, Line (S)" aria-label="Choose shape">${SS_ICONS[activeShapeId] || SS_ICONS.arrow || ''}</button>
      <div class="ss-tb-hsep"></div>
      <button type="button" class="ss-tb-swatch-btn${st.ssOpenFlyout === 'colors' ? ' active' : ''}" data-ss-open-flyout="colors" title="Ink color" aria-label="Choose ink color"><span class="ss-tb-swatch-core" style="background:${esc(st.ssDrawColor)};"></span></button>
      <button type="button" class="ss-tb-size-btn${st.ssOpenFlyout === 'size' ? ' active' : ''}" data-ss-open-flyout="size" title="Stroke size (${sz}px) — [ / ]" aria-label="Choose stroke size"><span class="ss-tb-size-dot" style="width:${dotPx}px;height:${dotPx}px;"></span></button>
      <div class="ss-tb-hsep"></div>
      <button type="button" class="ss-tb-tool${!st.ssDrawFade ? ' active' : ''}" data-ss-fade="1" title="${st.ssDrawFade ? 'Auto-fade ink (F) — click to pin' : 'Pinned ink (F) — click for auto-fade'}" aria-label="Toggle pin ink">${SS_ICONS.pin || ''}</button>
      <button type="button" class="ss-tb-tool" data-ss-undo="1" title="Undo (Ctrl+Z)" aria-label="Undo">${SS_ICONS.undo || ''}</button>
      <button type="button" class="ss-tb-tool" data-ss-clear="1" title="Clear drawings (C)" aria-label="Clear drawings">${SS_ICONS.clear || ''}</button>
      ${!IS_WEB ? `<div class="ss-tb-hsep"></div><button type="button" class="ss-tb-tool${st.ssDesktopOverlayOpen ? ' active' : ''}" data-ss-os-overlay="1" title="${st.ssDesktopOverlayOpen ? 'Hide screen-edge desktop overlay' : 'Open toolbar on left of entire monitor'}" aria-label="Toggle desktop monitor overlay">${SS_ICONS.screen || ''}</button>` : ''}
    </div>${buildFlyoutHtml()}`;

    container.querySelector('[data-ss-tb-toggle]')?.addEventListener('click', () => {
      st.ssToolboxOpen = false;
      st.ssOpenFlyout = null;
      syncSsDrawUi();
    });
    container.querySelectorAll('[data-ss-tool]').forEach((b) => {
      b.addEventListener('click', () => {
        const tid = b.dataset.ssTool;
        st.ssOpenFlyout = null;
        if (tid === 'cursor') {
          st.ssDrawTool = 'cursor';
          st.ssDrawMode = false;
        } else {
          st.ssDrawTool = tid;
          st.ssDrawMode = true;
        }
        syncSsDrawUi();
      });
    });
    container.querySelectorAll('[data-ss-open-flyout]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const kind = b.dataset.ssOpenFlyout;
        st.ssOpenFlyout = st.ssOpenFlyout === kind ? null : kind;
        syncSsDrawUi();
      });
    });
    container.querySelectorAll('[data-ss-shape]').forEach((b) => {
      b.addEventListener('click', () => {
        const sid = b.dataset.ssShape;
        if (!sid) return;
        st.ssLastShape = sid;
        st.ssDrawTool = sid;
        st.ssDrawMode = true;
        st.ssOpenFlyout = null;
        syncSsDrawUi();
      });
    });
    container.querySelectorAll('[data-ss-color]').forEach((b) => {
      b.addEventListener('click', () => {
        st.ssDrawColor = b.dataset.ssColor || '#f43f5e';
        st.ssOpenFlyout = null;
        syncSsDrawUi();
      });
    });
    container.querySelector('[data-ss-size-slider]')?.addEventListener('input', (ev) => {
      const next = Math.min(20, Math.max(2, Number(ev.target.value) || 4));
      st.ssDrawSize = next;
      const dot = container.querySelector('#ss-size-live-dot');
      const val = container.querySelector('#ss-size-live-val');
      if (dot) { dot.style.width = `${next}px`; dot.style.height = `${next}px`; }
      if (val) val.textContent = `${next}px`;
      container.querySelectorAll('[data-ss-size-val]').forEach((p) => p.classList.toggle('active', Number(p.dataset.ssSizeVal) === next));
      const railDot = container.querySelector('.ss-tb-size-dot');
      if (railDot) {
        const dp = Math.min(15, Math.max(4, Math.round(next * 0.72 + 2)));
        railDot.style.width = `${dp}px`;
        railDot.style.height = `${dp}px`;
      }
    });
    container.querySelectorAll('[data-ss-size-val]').forEach((b) => {
      b.addEventListener('click', () => {
        st.ssDrawSize = Math.min(20, Math.max(2, Number(b.dataset.ssSizeVal) || 4));
        st.ssOpenFlyout = null;
        syncSsDrawUi();
      });
    });
    container.querySelector('[data-ss-fade]')?.addEventListener('click', () => {
      st.ssDrawFade = !st.ssDrawFade;
      syncSsDrawUi();
    });
    container.querySelector('[data-ss-undo]')?.addEventListener('click', () => {
      const targetUid = st.focusedStreamUid || st.watchingStreams.keys().next().value;
      undoLastDrawStroke(targetUid);
    });
    container.querySelector('[data-ss-clear]')?.addEventListener('click', () => {
      const targetUid = st.focusedStreamUid || st.watchingStreams.keys().next().value;
      clearDrawStrokes(targetUid || null, true);
    });
    container.querySelector('[data-ss-os-overlay]')?.addEventListener('click', () => {
      syncDesktopDrawOverlay(st.ssDesktopOverlayOpen ? 'close' : 'open');
      syncSsDrawUi();
    });
  }

  function handleSsDrawKeydown(e) {
    if (!st.screenSharing) return false;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return false;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      const targetUid = st.focusedStreamUid || st.watchingStreams.keys().next().value;
      if (st.ssDrawUndoStack.get(targetUid)?.length) {
        e.preventDefault();
        undoLastDrawStroke(targetUid);
        return true;
      }
      return false;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key.toLowerCase();
    if (k === 't') {
      e.preventDefault();
      st.ssToolboxOpen = !st.ssToolboxOpen;
      if (!st.ssToolboxOpen) st.ssOpenFlyout = null;
      syncSsDrawUi();
      return true;
    }
    if (k === 's') {
      e.preventDefault();
      st.ssToolboxOpen = true;
      st.ssOpenFlyout = st.ssOpenFlyout === 'shapes' ? null : 'shapes';
      syncSsDrawUi();
      return true;
    }
    const toolMap = { v: 'cursor', p: 'pen', h: 'highlighter', m: 'marker', a: 'arrow', r: 'rect', o: 'ellipse', l: 'line' };
    if (toolMap[k]) {
      e.preventDefault();
      const tid = toolMap[k];
      if (SS_SHAPE_TOOLS.has(tid)) st.ssLastShape = tid;
      st.ssDrawTool = tid;
      st.ssDrawMode = tid !== 'cursor';
      st.ssOpenFlyout = null;
      syncSsDrawUi();
      return true;
    }
    if (k === '[') {
      e.preventDefault();
      st.ssDrawSize = Math.max(2, (Number(st.ssDrawSize) || 4) - 2);
      syncSsDrawUi();
      return true;
    }
    if (k === ']') {
      e.preventDefault();
      st.ssDrawSize = Math.min(20, (Number(st.ssDrawSize) || 4) + 2);
      syncSsDrawUi();
      return true;
    }
    if (k === 'f' && st.ssToolboxOpen) {
      e.preventDefault();
      st.ssDrawFade = !st.ssDrawFade;
      syncSsDrawUi();
      return true;
    }
    if (k === 'c' && st.ssToolboxOpen) {
      e.preventDefault();
      const targetUid = st.focusedStreamUid || st.watchingStreams.keys().next().value;
      clearDrawStrokes(targetUid || null, true);
      return true;
    }
    return false;
  }

  function syncSsDrawUi() {
    const isStreamer = Boolean(st.screenSharing) && !isWindowShare();
    const showInAppTb = isStreamer && (IS_WEB || !st.ssDesktopOverlayOpen);
    const drawing = Boolean(isStreamer && st.ssDrawMode && st.ssDrawTool !== 'cursor');

    const screenTb = $('ss-screen-toolbox');
    if (screenTb) {
      screenTb.classList.toggle('hidden', !showInAppTb);
      if (showInAppTb) {
        renderSsToolboxInto(document, screenTb);
      } else {
        screenTb.innerHTML = '';
        delete screenTb.dataset.tbKey;
      }
    }

    if (!isStreamer) {
      st.ssDrawMode = false;
      st.ssToolboxOpen = false;
      st.ssOpenFlyout = null;
    }

    for (const d of ssDocs()) {
      const stage = d.getElementById('screen-stage') || d.getElementById('pop-stage');
      stage?.classList.toggle('is-drawing', drawing);
    }
  }

  function syncPopoutTheme() {
    if (isPopoutAlive()) {
      const d = st.ssPopout.document;
      const theme = document.documentElement.dataset.theme;
      if (theme) d.documentElement.dataset.theme = theme;
      else delete d.documentElement.dataset.theme;
    }
    syncDesktopDrawOverlay('theme');
  }

  function syncScreenStageUi() {
    const stage = $('screen-stage');
    const titleEl = $('ss-title');
    const otherEl = $('ss-other-live');
    const grid = $('ss-grid');
    const notice = $('ss-popout-notice');
    const vmPill = $('ss-vmute-pill');
    const vmBtn = $('btn-ss-vmute-viewer');
    const popBtn = $('btn-ss-popout');
    if (!stage) return;

    const count = st.watchingStreams.size;
    const popped = isPopoutAlive();
    if (popBtn) popBtn.classList.toggle('is-active', popped);
    updatePinButtonUi();
    syncChatLiveButton();

    if (count === 0) {
      parkCaptureCanvas();
      stage.classList.add('hidden');
      st.ssDrawMode = false;
      syncSsDrawUi();
      if (grid) { grid.innerHTML = ''; grid.dataset.count = '0'; }
      if (otherEl) otherEl.innerHTML = '';
      if (vmPill) vmPill.classList.add('hidden');
      if (notice) notice.classList.add('hidden');
      if (popped) closeStreamPopout(false);
      return;
    }

    stage.classList.remove('hidden');
    applySsFloatRect();
    syncSsDrawUi();
    if (titleEl) {
      if (count === 1) {
        const [onlyUid, onlyEntry] = st.watchingStreams.entries().next().value;
        titleEl.textContent = getStreamDisplayName(onlyUid, onlyEntry);
      } else {
        titleEl.textContent = `${count} Streams`;
      }
    }

    // Quick-add chips for other live shares in the room not yet open.
    if (otherEl) {
      const chips = [];
      if (st.screenSharing && st.self?.uid && !st.watchingStreams.has(st.self.uid)) {
        chips.push({ uid: st.self.uid, label: '+ Your Screen' });
      }
      for (const [uid, meta] of st.activeStreams.entries()) {
        if (uid === st.self?.uid || st.watchingStreams.has(uid)) continue;
        chips.push({ uid, label: `+ ${meta?.nickname || getUserOrBot(uid)?.nickname || uid}` });
      }
      otherEl.innerHTML = chips.map((c) => `<button type="button" class="ss-add-chip" data-ss-add="${esc(c.uid)}">${esc(c.label)}</button>`).join('');
      otherEl.querySelectorAll('[data-ss-add]').forEach((b) => {
        b.onclick = () => watchUserStream(b.dataset.ssAdd);
      });
    }

    const { hasRemote, anyMuted } = syncStreamerVoiceMutedState();
    const effectiveVoiceMuted = hasRemote && (anyMuted || Boolean(st.viewerMuteVoiceChat));
    if (vmBtn) {
      vmBtn.classList.toggle('hidden', !hasRemote);
      vmBtn.classList.toggle('active', Boolean(st.viewerMuteVoiceChat));
      vmBtn.textContent = st.viewerMuteVoiceChat ? 'Unmute Voice' : 'Mute Voice';
    }
    if (vmPill) {
      vmPill.classList.toggle('hidden', !effectiveVoiceMuted);
      if (effectiveVoiceMuted) {
        vmPill.textContent = anyMuted
          ? 'A streamer muted voice chat for viewers'
          : 'Voice chat muted locally while watching';
      }
    }

    if (popped) {
      parkCaptureCanvas();
      if (notice) notice.classList.remove('hidden');
      if (grid) { grid.innerHTML = ''; grid.dataset.count = '0'; }
      $('ss-single-stats')?.classList.add('hidden');
      const mainCtls = $('ss-single-ctls');
      if (mainCtls) { mainCtls.classList.add('hidden'); mainCtls.innerHTML = ''; }
      const pDoc = st.ssPopout.document;
      const popGrid = pDoc.getElementById('pop-grid');
      const popTitle = pDoc.getElementById('pop-title');
      if (popTitle) popTitle.textContent = count === 1 ? titleEl.textContent : `${count} Streams`;
      renderTilesIntoGrid(pDoc, popGrid, {
        forPopout: true,
        singleStatsEl: pDoc.getElementById('pop-single-stats'),
        singleCtlsEl: pDoc.getElementById('pop-single-ctls'),
      });
    } else {
      if (notice) notice.classList.add('hidden');
      renderTilesIntoGrid(document, grid, {
        forPopout: false,
        singleStatsEl: $('ss-single-stats'),
        singleCtlsEl: $('ss-single-ctls'),
      });
    }
  }

  function watchUserStream(uid) {
    if (!uid) return;
    // Clicking the badge again toggles that share off without disturbing other shares.
    if (st.watchingStreams.has(uid)) {
      stopWatchingStream(uid, uid !== st.self?.uid);
      return;
    }
    if (uid === st.self?.uid) {
      if (!st.screenSharing || !st.voiceEngine?.screenPreviewStream) {
        toast('You are not currently sharing your screen.');
        return;
      }
      st.watchingStreams.set(uid, {
        stream: st.voiceEngine.screenPreviewStream,
        muted: true,
        volume: 0,
        stats: null,
        isSelf: true,
      });
      syncScreenStageUi();
      patchAllPresenceInTree();
      return;
    }
    const streamInfo = st.activeStreams.get(uid);
    if (!streamInfo) {
      toast('That user is not currently sharing their screen.');
      return;
    }
    const streamChId = String(streamInfo.channel_id || streamInfo.channelId || '');
    if (!st.joinedChannelId || (streamChId && streamChId !== String(st.joinedChannelId))) {
      toast('Join the same voice channel to watch this stream.');
      return;
    }
    st.watchingStreams.set(uid, {
      stream: null,
      muted: false,
      volume: 100,
      stats: null,
      isSelf: false,
    });
    st.voiceEngine?.setViewerMuteVoiceChat(Boolean(st.viewerMuteVoiceChat));
    syncScreenStageUi();
    patchAllPresenceInTree();
    st.voiceEngine?.watchScreen(uid);
  }

  function stopWatchingStream(uid, unwatch = true) {
    const entry = st.watchingStreams.get(uid);
    if (!entry) return;
    st.watchingStreams.delete(uid);
    if (st.focusedStreamUid === uid) st.focusedStreamUid = null;
    if (entry.isSelf) parkCaptureCanvas();
    if (unwatch && !entry.isSelf) {
      st.voiceEngine?.unwatchScreen(uid);
    }
    if (st.watchingStreams.size === 0) {
      st.viewerMuteVoiceChat = false;
      st.voiceEngine?.setViewerMuteVoiceChat(false);
      st.voiceEngine?.setStreamerVoiceMutedFlag(false, false);
      if (document.fullscreenElement === $('screen-stage')) {
        document.exitFullscreen?.().catch(() => {});
      }
    }
    syncScreenStageUi();
    patchAllPresenceInTree();
  }

  function closeScreenStage(unwatch = true) {
    const uids = [...st.watchingStreams.keys()];
    for (const uid of uids) {
      const entry = st.watchingStreams.get(uid);
      if (unwatch && entry && !entry.isSelf) {
        st.voiceEngine?.unwatchScreen(uid);
      }
    }
    parkCaptureCanvas();
    st.watchingStreams.clear();
    st.focusedStreamUid = null;
    st.voiceEngine?.setStreamerVoiceMutedFlag(false, false);
    if (isPopoutAlive()) closeStreamPopout(false);
    if (document.fullscreenElement === $('screen-stage')) {
      document.exitFullscreen?.().catch(() => {});
    }
    syncScreenStageUi();
    patchAllPresenceInTree();
  }

  function openStreamPopout() {
    if (st.watchingStreams.size === 0) return;
    if (isPopoutAlive()) {
      st.ssPopout.focus?.();
      return;
    }
    const pop = window.open('about:blank', 'dlp-ss-popout', 'width=820,height=480');
    if (!pop) {
      toast('Could not open floating stream window.');
      return;
    }
    st.ssPopout = pop;
    const cssUrl = new URL('fluxer.css', window.location.href).href;
    const themeAttr = document.documentElement.dataset.theme ? ` data-theme="${esc(document.documentElement.dataset.theme)}"` : '';
    const d = pop.document;
    d.open();
    d.write(`<!doctype html><html lang="en"${themeAttr}><head><meta charset="utf-8"><title>DLPHub Live</title><link rel="stylesheet" href="${esc(cssUrl)}"></head><body class="ss-popout-body">
      <div id="pop-stage" class="screen-stage" aria-label="Live Screen Share">
        <div class="ss-hdr" id="pop-drag">
          <div class="ss-hdr-left min-w-0">
            <span class="ss-live-tag">LIVE</span>
            <strong class="ss-streamer truncate" id="pop-title">Streams</strong>
            <span class="ss-tile-stats mono-xs tabular hidden" id="pop-single-stats"></span>
          </div>
          <div class="ss-hdr-right">
            <div class="ss-single-ctls hidden" id="pop-single-ctls"></div>
            <button type="button" class="btn btn-xs" id="pop-btn-pin" title="Pin on top">Pin</button>
            <button type="button" class="btn btn-xs" id="pop-btn-dock" title="Return to app">Dock</button>
            <button type="button" class="btn btn-xs" id="pop-btn-close" aria-label="Close floating window">Close</button>
          </div>
        </div>
        <div class="ss-stage-body">
          <div id="pop-grid" class="ss-grid" data-count="0"></div>
        </div>
        <div class="ss-toolbar" aria-label="Live stream interactions">
          <div class="ss-react-btns" role="group" aria-label="Quick reactions">
            <button type="button" class="ss-react-btn" data-ss-react="🔥" aria-label="React fire">🔥</button>
            <button type="button" class="ss-react-btn" data-ss-react="😂" aria-label="React laugh">😂</button>
            <button type="button" class="ss-react-btn" data-ss-react="👏" aria-label="React clap">👏</button>
            <button type="button" class="ss-react-btn" data-ss-react="❤️" aria-label="React heart">❤️</button>
            <button type="button" class="ss-react-btn" data-ss-react="😮" aria-label="React wow">😮</button>
            <button type="button" class="ss-react-btn" data-ss-react="💀" aria-label="React skull">💀</button>
            <button type="button" class="ss-react-btn" data-ss-react="👍" aria-label="React thumbs up">👍</button>
          </div>
        </div>
      </div>
    </body></html>`);
    d.close();

    d.getElementById('pop-drag')?.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest?.('button, input, select')) return;
      if (!IS_WEB) invoke('start_ss_popout_drag_cmd').catch(() => {});
    });
    const pinBtn = d.getElementById('pop-btn-pin');
    if (IS_WEB && pinBtn) pinBtn.style.display = 'none';
    pinBtn?.addEventListener('click', () => {
      st.ssPopoutPinned = !st.ssPopoutPinned;
      if (!IS_WEB) invoke('set_ss_popout_topmost_cmd', { pinned: st.ssPopoutPinned }).catch(() => {});
      updatePinButtonUi();
    });
    d.getElementById('pop-btn-dock')?.addEventListener('click', () => closeStreamPopout(true));
    d.getElementById('pop-btn-close')?.addEventListener('click', () => closeStreamPopout(true));
    d.querySelectorAll('.ss-react-btn[data-ss-react]').forEach((btn) => {
      btn.addEventListener('click', () => sendStreamReaction(btn.dataset.ssReact));
    });
    pop.addEventListener('beforeunload', () => {
      if (st.ssPopout === pop) {
        st.ssPopout = null;
        syncScreenStageUi();
      }
    });

    if (!IS_WEB) {
      invoke('set_ss_popout_topmost_cmd', { pinned: st.ssPopoutPinned }).catch(() => {});
    }
    syncPopoutTheme();
    syncScreenStageUi();
    syncSsDrawUi();
    st.voiceEngine?._pushScreenFrame?.();
  }

  function closeStreamPopout(dockBack = true) {
    const pop = st.ssPopout;
    st.ssPopout = null;
    if (!IS_WEB) invoke('close_ss_popout_cmd').catch(() => {});
    if (pop && !pop.closed) {
      try { pop.close(); } catch {}
    }
    if (dockBack) syncScreenStageUi();
  }

  function stopVoiceTelemetry() {
    if (st.voiceTelemetryTimer) {
      clearInterval(st.voiceTelemetryTimer);
      st.voiceTelemetryTimer = null;
    }
  }

  function startVoiceTelemetry() {
    stopVoiceTelemetry();
    st.voiceTelemetryTimer = setInterval(async () => {
      if (!st.connected || !st.joinedChannelId || !st.voiceEngine) {
        stopVoiceTelemetry();
        return;
      }
      try {
        const t = await st.voiceEngine.getVoiceTelemetryStats?.();
        if (!t || !st.connected || !st.joinedChannelId) return;
        const payload = { type: 'voice:telemetry', transport: t.transport };
        let hasMetric = false;
        if (typeof t.rtt_ms === 'number' && Number.isFinite(t.rtt_ms)) { payload.rtt_ms = t.rtt_ms; hasMetric = true; }
        if (typeof t.loss_pct === 'number' && Number.isFinite(t.loss_pct)) { payload.loss_pct = t.loss_pct; hasMetric = true; }
        if (typeof t.jitter_ms === 'number' && Number.isFinite(t.jitter_ms)) { payload.jitter_ms = t.jitter_ms; hasMetric = true; }
        if (hasMetric) send(payload);
      } catch {}
    }, 25000);
  }

  function leaveVoice() {
    stopVoiceTelemetry();
    const prevVoiceId = st.joinedChannelId;
    st.manualLeavePending = true;
    localStorage.removeItem(LAST_VOICE_KEY);
    if (st.whispering) stopWhisperAction();
    closeScreenStage(false);
    syncDesktopDrawOverlay('close');
    st.screenSharing = false;
    st.screenVoiceMutedForViewers = false;
    send({ type: 'voice:leave' });
    st.voiceEngine?.leaveRoom();
    st.joinedChannelId = null;
    clearJoinPending(false);
    st.micStatus = 'idle';
    st.micErrorDetail = '';
    st.voiceServerId = null;
    renderVoiceServerPill();
    renderServerSwitcher();
    st.voiceEngine?.playCue('leave');
    if (prevVoiceId) closeVoiceChannelTab(prevVoiceId);
    renderSelfBar();
    renderTree();
  }

  function toggleMute() {
    if (isMicLocked()) {
      toast(lockReasonText());
      return;
    }
    if (st.joinedChannelId && st.micStatus && st.micStatus !== 'ok' && st.micStatus !== 'idle') {
      toast('Checking microphone…');
      st.voiceEngine?.retryMic?.().then((ok) => {
        if (ok) {
          st.muted = false;
          st.voiceEngine?.setMuted(false);
          send({ type: 'voice:state', muted: false, deafened: st.deafened, afk: st.afk, has_mic: true });
          toast('Microphone connected!', 'ok');
        } else {
          toast(micStatusToastText(st.voiceEngine?.micStatus || st.micStatus), 'warn');
        }
        renderSelfBar();
      }).catch(() => {
        toast(micStatusToastText(st.micStatus), 'warn');
      });
      return;
    }
    st.muted = !st.muted;
    st.voiceEngine?.setMuted(st.muted);
    st.voiceEngine?.playCue(st.muted ? 'mute' : 'unmute');
    send({ type: 'voice:state', muted: st.muted, deafened: st.deafened, afk: st.afk });
    renderSelfBar();
  }

  function toggleDeaf() {
    if (isDeafLocked()) {
      toast('Server Deafened by administrator.');
      return;
    }
    st.deafened = !st.deafened;
    if (st.deafened) st.muted = true;
    st.voiceEngine?.setDeafened(st.deafened);
    st.voiceEngine?.playCue(st.deafened ? 'deafen' : 'undeafen');
    send({ type: 'voice:state', muted: st.muted, deafened: st.deafened, afk: st.afk });
    renderSelfBar();
    syncBotMusic();
  }

  function resolveBotAudioUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^bot-audio\/[a-z0-9_-]+\.(mp3|ogg|opus|m4a|wav|mp4|webm)$/i.test(s)) {
      return `${httpBase()}/${s}`;
    }
    return '';
  }

  function syncBotMusic() {
    const chId = st.joinedChannelId;
    const deaf = Boolean(st.deafened || st.serverMod?.serverDeafened);
    const bot = chId && !deaf
      ? (st.bots || []).find((b) => b.online !== false && String(b.cid) === String(chId) && b.music && b.music.enabled && b.music.track_url)
      : null;
    if (!bot) {
      if (st._botAudio) {
        st._botAudio.pause();
        st._botAudio.removeAttribute('src');
        st._botAudio.load();
      }
      st._botAudioKey = '';
      return;
    }
    const url = resolveBotAudioUrl(bot.music.track_url);
    if (!url) {
      if (st._botAudio) st._botAudio.pause();
      st._botAudioKey = '';
      return;
    }
    if (!st._botAudio) {
      const a = new Audio();
      a.preload = 'auto';
      a.crossOrigin = 'anonymous';
      st._botAudio = a;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          const ctx = new AC();
          const src = ctx.createMediaElementSource(a);
          const gain = ctx.createGain();
          src.connect(gain);
          gain.connect(ctx.destination);
          st._botAudioCtx = ctx;
          st._botAudioGain = gain;
        }
      } catch {}
      const retry = () => {
        if (st._botAudioCtx && st._botAudioCtx.state === 'suspended') {
          st._botAudioCtx.resume().catch(() => {});
        }
        if (st._botAudioPending && st._botAudio && st._botAudio.src) {
          st._botAudioPending = false;
          st._botAudio.play().catch(() => {});
        }
      };
      document.addEventListener('pointerdown', retry, { passive: true });
      document.addEventListener('keydown', retry, { passive: true });
    }
    const audio = st._botAudio;
    const srvVol = Math.max(0, Math.min(1, Number(bot.music.volume ?? 50) / 100));
    const localMuted = getLocalMute(bot.uid);
    const localMult = localMuted ? 0 : Math.max(0, Math.min(2, Number(st.localMutes[`__bvol_${bot.uid}`] ?? 100) / 100));
    const targetGain = Math.max(0, Math.min(2, srvVol * localMult));
    if (st._botAudioGain) {
      audio.volume = 1;
      st._botAudioGain.gain.value = targetGain;
      if (st._botAudioCtx?.state === 'suspended') st._botAudioCtx.resume().catch(() => {});
    } else {
      audio.volume = Math.max(0, Math.min(1, targetGain));
    }
    audio.loop = Boolean(bot.music.loop);
    const key = `${bot.id}|${url}`;
    if (st._botAudioKey !== key) {
      st._botAudioKey = key;
      audio.src = url;
      const syncEpoch = () => {
        if (audio.loop && Number.isFinite(audio.duration) && audio.duration > 1) {
          audio.currentTime = (Date.now() / 1000) % audio.duration;
        }
        audio.removeEventListener('loadedmetadata', syncEpoch);
      };
      audio.addEventListener('loadedmetadata', syncEpoch);
      audio.play().catch(() => { st._botAudioPending = true; });
    } else if (audio.paused) {
      audio.play().catch(() => { st._botAudioPending = true; });
    }
  }

  function toggleAfk() {
    st.afk = !st.afk;
    send({ type: 'voice:state', muted: st.muted, deafened: st.deafened, afk: st.afk });
    renderSelfBar();
  }

  function saveWhisperList() {
    try { localStorage.setItem('dlp_whisper_list', JSON.stringify(st.whisperList)); } catch {}
  }

  function toggleWhisperListUser(uid) {
    const id = String(uid || '');
    if (!id || id === st.self?.uid) return;
    const name = st.users.get(id)?.nickname || st.online.get(id)?.nickname || 'User';
    if (st.whisperList.includes(id)) {
      st.whisperList = st.whisperList.filter((x) => x !== id);
      saveWhisperList();
      if (st.whispering && st.activeWhisperUids.includes(id)) {
        const remaining = st.activeWhisperUids.filter((x) => x !== id);
        if (remaining.length) send({ type: 'whisper:start', target_type: 'users', target_ids: remaining });
        else stopWhisperAction();
      }
      toast(`Removed ${name} from Whisper List.`);
    } else {
      st.whisperList = [...st.whisperList, id];
      saveWhisperList();
      toast(`Added ${name} to Whisper List (${st.whisperList.length}).`);
    }
    renderWhisperBanner();
    renderTree();
  }

  function startWhisperAction() {
    if (isMicLocked()) {
      toast(lockReasonText());
      return;
    }
    if (!st.joinedChannelId) {
      toast('Join a voice channel first to whisper.');
      return;
    }
    if (!st.whisperList.length) {
      toast('Right-click a user and add them to your Whisper List.');
      return;
    }
    const targets = st.whisperList.filter((uid) => {
      if (uid === st.self?.uid) return false;
      const pres = st.online.get(uid);
      return Boolean(pres && pres.channel_id === st.joinedChannelId);
    });
    if (!targets.length) {
      toast('No one from your Whisper List is online in your voice channel.');
      return;
    }
    st.activeWhisperUids = targets;
    send({ type: 'whisper:start', target_type: 'users', target_ids: targets });
  }

  function stopWhisperAction() {
    if (!st.whispering && !st.activeWhisperUids.length) return;
    st.whispering = false;
    st.activeWhisperUids = [];
    st.whisperTargetsCount = 0;
    st.voiceEngine?.stopWhisper();
    send({ type: 'whisper:stop' });
    renderWhisperBanner();
    renderSelfBar();
    renderTree();
  }

  function handleHotkeyAction(action, pressed) {
    switch (action) {
      case 'ptt':
        st.voiceEngine?.setPttPressed(Boolean(pressed));
        break;
      case 'push_to_mute':
        if (pressed) {
          if (!st.ptmActive) {
            st.ptmWasMuted = st.muted;
            st.ptmActive = true;
            if (!st.muted && !isMicLocked()) {
              st.muted = true;
              st.voiceEngine?.setMuted(true);
              send({ type: 'voice:state', muted: true, deafened: st.deafened, afk: st.afk });
              renderSelfBar();
            }
          }
        } else if (st.ptmActive) {
          st.ptmActive = false;
          if (!st.ptmWasMuted && !isMicLocked() && !st.deafened) {
            st.muted = false;
            st.voiceEngine?.setMuted(false);
            send({ type: 'voice:state', muted: false, deafened: st.deafened, afk: st.afk });
            renderSelfBar();
          }
        }
        break;
      case 'whisper':
        if (pressed) startWhisperAction();
        else stopWhisperAction();
        break;
      case 'toggle_mute':
        if (pressed) toggleMute();
        break;
      case 'toggle_deafen':
        if (pressed) toggleDeaf();
        break;
    }
  }

  // ---------- Multi-Tab Chat ----------
  function renderTypingBar() {
    const bar = $('chat-typing-bar');
    if (!bar) return;
    const prefix = `${st.activeChatTab}:`;
    const names = [];
    for (const [k, v] of st.typingMap.entries()) {
      if (k.startsWith(prefix) && v?.nickname) names.push(v.nickname);
    }
    if (!names.length) {
      bar.classList.add('hidden');
      bar.textContent = '';
      return;
    }
    bar.classList.remove('hidden');
    bar.textContent = names.length === 1
      ? `${names[0]} is typing…`
      : `${names.slice(0, 3).join(', ')} are typing…`;
  }

  function renderPendingAttachments() {
    const box = $('chat-attach-preview');
    if (!box) return;
    if (!st.pendingAttachments.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = st.pendingAttachments.map((att, idx) => {
      const m = attMetaOf(att);
      if (m.kind === 'image') {
        return `<div class="chat-att-chip">
          <img src="${esc(resolveMediaUrl(m.url))}" alt="" />
          <button type="button" class="ic-btn" data-att-rm="${idx}" title="Remove attachment">${UI_SVG.close}</button>
        </div>`;
      }
      return `<div class="chat-att-chip is-file">
        <span class="chat-att-chip-lbl" title="${esc(m.name)}">${esc(m.name)}${m.size ? ` · ${fmtBytes(m.size)}` : ''}</span>
        <button type="button" class="ic-btn" data-att-rm="${idx}" title="Remove attachment">${UI_SVG.close}</button>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-att-rm]').forEach((b) => {
      b.onclick = () => {
        st.pendingAttachments.splice(Number(b.dataset.attRm), 1);
        renderPendingAttachments();
      };
    });
  }

  function renderChatSearchBar() {
    const bar = $('chat-search-bar');
    if (!bar) return;
    const res = st.searchResults;
    if (!Array.isArray(res)) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }
    bar.classList.remove('hidden');
    bar.innerHTML = `
      <div class="row-between mb-xs">
        <span class="muted-xs uppercase">Server Search Results (${res.length})</span>
        <button type="button" class="btn btn-xs" id="btn-cs-clear">Clear</button>
      </div>
      <div class="stack-xs scroll" style="max-height:140px;">
        ${res.map((r) => `
          <button type="button" class="inset-plain-row cs-hit" data-cs-ch="${esc(r.channel_id)}" data-cs-mid="${esc(r.id)}">
            <span class="truncate"><strong>${esc(r.sender_name || st.users.get(r.sender_uid)?.nickname || 'User')}</strong> in <span class="muted-xs">${esc(tabLabel(r.channel_id))}</span>: ${esc(String(r.content || '').slice(0, 90))}</span>
          </button>`).join('') || '<div class="muted-xs">No server matches found.</div>'}
      </div>`;
    $('btn-cs-clear')?.addEventListener('click', () => {
      st.searchResults = null;
      st.searchQuery = '';
      if ($('chat-search-in')) $('chat-search-in').value = '';
      renderChatSearchBar();
      renderMessages();
    });
    bar.querySelectorAll('[data-cs-mid]').forEach((b) => {
      b.onclick = () => {
        const chId = b.dataset.csCh;
        const mId = b.dataset.csMid;
        if (chId && chId !== st.activeChatTab) openChatTab(chId);
        setTimeout(() => jumpToMessage(mId), 120);
      };
    });
  }

  function jumpToMessage(msgId) {
    const el = document.querySelector(`[data-msg-id="${CSS.escape ? CSS.escape(String(msgId)) : String(msgId)}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('msg-jump-flash');
    void el.offsetWidth;
    el.classList.add('msg-jump-flash');
    setTimeout(() => el.classList.remove('msg-jump-flash'), 1400);
  }

  function isVoiceChannel(chId) {
    if (!chId || chId === 'all' || String(chId).startsWith('dm:')) return false;
    const ch = st.channels.find((c) => c.id === chId);
    return Boolean(ch && ch.kind === 'voice');
  }

  function closeVoiceChannelTab(chId) {
    if (!chId) return;
    // Keep client-side voice chat history cached on disk so rejoining restores it!
    const curMsgs = st.messages.get(chId);
    if (curMsgs && curMsgs.length) {
      saveLocalVoiceHistory(chId, curMsgs, st.voiceServerId || st.activeServerId);
    }
    st.openTabs = st.openTabs.filter((x) => x !== chId);
    st.pins.delete(chId);
    st.unreadCounts.delete(chId);
    delete st.chatDrafts[chId];
    if (st.activeChatTab === chId) {
      openChatTab('all');
    } else {
      renderChatTabs();
    }
  }

  function setMobileView(view, skipModalSync = false) {
    const root = $('app-root');
    if (!root) return;
    const allowed = ['channels', 'chat', 'friends', 'profile'];
    const v = allowed.includes(view) ? view : 'channels';
    if (v === 'channels' || v === 'chat') st._lastMobileMainView = v;
    root.dataset.mobileView = v;
    document.querySelectorAll('#mobile-nav [data-mob-nav]').forEach((b) => {
      b.classList.toggle('active', b.dataset.mobNav === v);
    });
    if (!skipModalSync && isMobileViewport()) {
      if (v === 'channels' || v === 'chat') {
        ['friends-drawer', 'profile-modal'].forEach((id) => {
          const el = $(id);
          if (el && !el.classList.contains('hidden')) {
            el.classList.add('hidden');
            st.modalStack = st.modalStack.filter((x) => x !== id);
          }
        });
      } else if (v === 'friends') {
        openModal('friends-drawer');
        renderFriendsDrawer();
      } else if (v === 'profile') {
        openProfileModal('main');
      }
    }
  }
  const isMobileViewport = () => window.matchMedia('(max-width: 768px)').matches;
  setMobileView('channels', true);

  function syncComposerHeight() {
    const inp = $('composer-in');
    if (!inp) return;
    inp.style.height = 'auto';
    const maxH = isMobileViewport() ? 112 : 132;
    const nextH = Math.min(maxH, Math.max(28, inp.scrollHeight));
    inp.style.height = `${nextH}px`;
    if (inp.scrollHeight > maxH) {
      inp.scrollTop = inp.scrollHeight;
    }
  }

  function openChatTab(chId, focusMobile = true) {
    if (isVoiceChannel(chId) && String(chId) !== '9' && st.joinedChannelId !== chId) {
      toast('Join that voice channel to open its chat.');
      return;
    }
    if (!st.openTabs.includes(chId)) st.openTabs.push(chId);
    st.activeChatTab = chId;
    st.unreadCounts.delete(chId);
    if (isVoiceChannel(chId) && String(chId) !== '9') {
      if (!st.messages.has(chId)) st.messages.set(chId, loadLocalVoiceHistory(chId, st.activeServerId));
    } else if (!st.messages.has(chId)) {
      send({ type: 'chat:history', channel_id: chId });
    }
    const comp = $('composer-in');
    if (comp) { comp.value = st.chatDrafts[chId] || ''; syncComposerHeight(); }
    renderChatTabs();
    renderChatHeader();
    renderTopChannelBanner();
    renderPins();
    renderMessages();
    renderTypingBar();
    if (focusMobile && isMobileViewport()) setMobileView('chat');
  }

  function renderChatTabs() {
    const bar = $('chat-tabs-bar');
    if (!bar) return;
    const structKey = st.openTabs.map((id) => `${id}:${id === st.joinedChannelId ? '1' : '0'}:${tabLabel(id)}`).join('|');
    if (st._lastTabsKey === structKey && bar.querySelectorAll('[data-ctab]').length === st.openTabs.length) {
      bar.querySelectorAll('[data-ctab]').forEach((btn) => {
        const id = btn.dataset.ctab;
        const isActive = st.activeChatTab === id;
        const isVoice = id === st.joinedChannelId;
        const unread = st.unreadCounts.get(id) || 0;
        btn.classList.toggle('active', isActive);
        let dot = btn.querySelector('.c-tab-dot');
        if (isVoice && !dot) {
          dot = document.createElement('span');
          dot.className = 'c-tab-dot';
          btn.insertBefore(dot, btn.firstChild);
        } else if (!isVoice && dot) {
          dot.remove();
        }
        let badge = btn.querySelector('.c-tab-unread');
        const showUnread = unread > 0 && !isActive;
        if (showUnread) {
          const txt = unread > 99 ? '99+' : String(unread);
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'c-tab-unread';
            const closeEl = btn.querySelector('.c-tab-x');
            btn.insertBefore(badge, closeEl || null);
          }
          if (badge.textContent !== txt) badge.textContent = txt;
        } else if (badge) {
          badge.remove();
        }
      });
      return;
    }

    st._lastTabsKey = structKey;
    bar.innerHTML = st.openTabs.map((id) => {
      const closable = id !== 'all' && id !== st.joinedChannelId;
      const isVoice = id === st.joinedChannelId;
      const unread = st.unreadCounts.get(id) || 0;
      return `<button type="button" class="c-tab ${st.activeChatTab === id ? 'active' : ''}" data-ctab="${esc(id)}">
        ${isVoice ? '<span class="c-tab-dot"></span>' : ''}
        <span>${esc(tabLabel(id))}</span>
        ${unread > 0 && id !== st.activeChatTab ? `<span class="c-tab-unread">${unread > 99 ? '99+' : unread}</span>` : ''}
        ${closable ? `<span class="c-tab-x" data-ctab-close="${esc(id)}" title="Close tab">${SVG.close}</span>` : ''}
      </button>`;
    }).join('');

    bar.querySelectorAll('[data-ctab]').forEach((btn) => {
      btn.onclick = (e) => {
        const closeId = e.target.closest?.('[data-ctab-close]')?.dataset?.ctabClose;
        if (closeId) {
          e.stopPropagation();
          if (closeId === 'all' || closeId === st.joinedChannelId) return;
          st.openTabs = st.openTabs.filter((x) => x !== closeId);
          if (st.activeChatTab === closeId) st.activeChatTab = 'all';
          openChatTab(st.activeChatTab);
          return;
        }
        openChatTab(btn.dataset.ctab);
      };
    });
  }

  function renderChatHeader() {
    const chId = st.activeChatTab;
    const ch = st.channels.find((c) => c.id === chId);
    const icEl = $('hdr-ic');
    const nameEl = $('hdr-name');
    const infoBar = $('chat-info-bar');
    const infoTxt = $('chat-info-txt');
    const comp = $('composer-in');
    const muteBtn = $('btn-ch-mute');

    if (icEl) {
      icEl.innerHTML = chId.startsWith('dm:') ? UI_SVG.chat : ch?.kind === 'voice' ? SVG.speaker : ch?.kind === 'info' ? SVG.info : SVG.hash;
    }
    const compWrap = document.querySelector('.chat-composer-wrap');
    if (compWrap) compWrap.classList.toggle('hidden', ch?.kind === 'info');
    if (nameEl) nameEl.textContent = tabLabel(chId);
    if (comp) comp.placeholder = `Message ${tabLabel(chId)}`;
    if (muteBtn) {
      const muted = Boolean(st.chMutes[chId]);
      muteBtn.innerHTML = muted ? UI_SVG.bellOff : UI_SVG.bell;
      muteBtn.classList.toggle('active', muted);
      muteBtn.title = muted ? 'Unmute Channel Notifications' : 'Mute Channel Notifications';
    }
    if (infoBar) infoBar.classList.add('hidden');
  }

  function renderPins() {
    const bar = $('chat-pin-bar');
    const txt = $('chat-pin-txt');
    const unpinBtn = $('btn-unpin-cur');
    if (!bar || !txt) return;
    const chPins = st.pins.get(st.activeChatTab) || [];
    if (!chPins.length) {
      bar.classList.add('hidden');
      return;
    }
    const latest = chPins[0];
    const msgs = st.messages.get(st.activeChatTab) || [];
    const m = msgs.find((x) => x.id === latest.message_id);
    const author = m ? (st.users.get(m.sender_uid)?.nickname || 'User') : 'Pinned';
    txt.innerHTML = `${SVG.pin} <strong>${esc(author)}:</strong> ${esc(m ? m.content : '(older pinned message)')}`;
    bar.classList.remove('hidden');
    if (unpinBtn) {
      unpinBtn.onclick = () => send({ type: 'chat:pin', channel_id: st.activeChatTab, message_id: latest.message_id });
    }
  }

  function renderReplyBar() {
    const bar = $('chat-reply-bar');
    const lbl = $('chat-reply-lbl');
    if (!bar || !lbl) return;
    if (st.editingMsgId) {
      bar.classList.remove('hidden');
      lbl.textContent = 'Editing message';
    } else if (st.replyTo) {
      bar.classList.remove('hidden');
      lbl.textContent = `Replying to ${st.replyTo.author}: ${st.replyTo.text.slice(0, 60)}`;
    } else {
      bar.classList.add('hidden');
    }
  }

  function buildMessageHtml(m, list, chPins) {
    const isSys = m.sender_uid === 'system';
    const isBotMsg = Boolean(m.is_bot || String(m.sender_uid || '').startsWith('bot:'));
    const u = isSys
      ? { nickname: 'DeadlockPersian', avatar_kind: 'logo', avatar_value: 'assets/logo.png' }
      : isBotMsg
        ? { uid: m.sender_uid, nickname: m.sender_name || 'DLP Bot', is_bot: true, avatar_kind: 'hero', avatar_value: '23', roles: ['114'] }
        : (st.users.get(m.sender_uid) || { nickname: m.sender_name || 'Player' });
    const ns = styleAttrs(u.name_style);
    const timeStr = new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const replyRef = m.reply_to_id ? list.find((x) => x.id === m.reply_to_id) : null;
    const replyAuthor = replyRef ? (st.users.get(replyRef.sender_uid)?.nickname || replyRef.sender_name || 'User') : '';
    const reacts = Object.entries(m.reactions || {}).map(([emoji, uids]) => {
      const mine = Array.isArray(uids) && uids.includes(st.self?.uid);
      return `<button type="button" class="rx-btn ${mine ? 'on' : ''}" data-react-msg="${esc(m.id)}" data-react-emoji="${esc(emoji)}">${esc(emoji)} <span class="tabular">${uids.length}</span></button>`;
    }).join('');
    const atts = Array.isArray(m.attachments) ? m.attachments : [];
    const attHtml = atts.length ? `<div class="chat-atts mt-xs">${atts.map((a) => {
      const meta = attMetaOf(a);
      const url = resolveMediaUrl(meta.url);
      if (!url) return '';
      const isSticker = meta.kind === 'image' && !m.content && atts.length === 1 && Array.isArray(st.customEmojis) &&
        st.customEmojis.some((e) => e.kind === 'sticker' && e.url === meta.url);
      const sizeStr = meta.size ? fmtBytes(meta.size) : '';
      const expMins = meta.expires_at ? Math.max(0, Math.ceil((meta.expires_at - Date.now()) / 60000)) : 0;
      const expExpired = meta.expires_at > 0 && meta.expires_at <= Date.now();
      const expNote = meta.expires_at ? (expExpired ? ' · Expired' : ` · ${expMins > 60 ? `${Math.ceil(expMins / 60)}h` : `${expMins}m`} left`) : '';
      const overCap = (meta.kind === 'image' && meta.size > IMG_AUTODL_MAX)
        || (meta.kind === 'video' && meta.size > VID_AUTODL_MAX)
        || (meta.kind !== 'image' && meta.kind !== 'video' && meta.size > FILE_AUTODL_MAX);
      const isCached = st.downloadedMediaUrls.has(url);

      if (meta.kind === 'image' && (!overCap || isCached)) {
        return `<img class="${isSticker ? 'chat-sticker-img' : 'chat-att-img'}" src="${esc(url)}" alt="${esc(meta.name || (isSticker ? 'Sticker' : 'Attachment'))}" data-lb-url="${esc(url)}" data-cache-url="${esc(url)}" loading="lazy" />`;
      }
      if (meta.kind === 'video' && (!overCap || isCached)) {
        const dlHref = `${url}?download=1&name=${encodeURIComponent(meta.name || 'video')}`;
        return `<div class="stack-xs"><video class="chat-att-video" src="${esc(url)}" controls preload="metadata" data-cache-url="${esc(url)}"></video><div class="row-between muted-xs"><span>${esc(meta.name)}${sizeStr ? ` · ${sizeStr}` : ''}${expNote}</span><a class="btn btn-xs" href="${esc(dlHref)}" download="${esc(meta.name)}">Download</a></div></div>`;
      }
      if (meta.kind === 'audio' && (!overCap || isCached)) {
        const dlHref = `${url}?download=1&name=${encodeURIComponent(meta.name || 'audio')}`;
        return `<div class="chat-att-card" data-att-card="${esc(url)}" style="flex-direction:column;align-items:stretch;gap:6px;"><div class="row-between"><div class="chat-att-card-name" title="${esc(meta.name)}">${esc(meta.name)}</div><span class="chat-att-card-sub">${sizeStr}${expNote}</span></div><audio src="${esc(url)}" controls preload="metadata" style="width:100%;height:32px;"></audio><div class="row-end"><a class="btn btn-xs" href="${esc(dlHref)}" download="${esc(meta.name)}">Download</a></div></div>`;
      }
      const typeLabel = meta.kind === 'image' ? 'Image' : meta.kind === 'video' ? 'Video' : meta.kind === 'audio' ? 'Audio' : 'File';
      return `<div class="chat-att-card" data-att-card="${esc(url)}">
        <div class="chat-att-card-meta">
          <div class="chat-att-card-name" title="${esc(meta.name)}">${esc(meta.name)}</div>
          <div class="chat-att-card-sub">${typeLabel}${sizeStr ? ` · ${sizeStr}` : ''}${expNote}</div>
        </div>
        <button type="button" class="btn btn-xs btn-primary" data-dl-url="${esc(url)}" data-dl-name="${esc(meta.name)}" data-dl-kind="${esc(meta.kind)}">${isCached ? 'Open' : 'Download'}</button>
      </div>`;
    }).join('')}</div>` : '';

    return `<div class="chat-msg ${m.pending ? 'is-pending' : ''}" data-msg-id="${esc(m.id)}" data-sender="${esc(m.sender_uid)}">
      <div class="chat-av ${isHeroAv(u) ? 'is-hero-av' : ''}" data-msg-uid="${esc(m.sender_uid)}">${avatarInnerHtml(u)}</div>
      <div class="flex-1 min-w-0 chat-msg-body">
        ${replyRef ? `<button type="button" class="chat-reply-quote" data-jump-msg="${esc(replyRef.id)}"><strong>${esc(replyAuthor)}</strong> ${esc(String(replyRef.content || '').slice(0, 80))}</button>` : ''}
        <div class="row-between">
          <div class="row-gap-sm min-w-0 chat-msg-meta">
            <button type="button" class="chat-author-btn ${ns.cls}" style="${ns.css}" dir="auto" data-msg-uid="${esc(m.sender_uid)}">${styledTextInnerHtml(u.nickname, u.name_style)}</button>
            ${isBotMsg ? '<span class="bot-tag">BOT</span>' : ''}
            ${isSys || isBotMsg ? '' : powerIconBehindName(u)}
            <span class="muted-xs tabular">${esc(timeStr)}</span>
            ${m.pending ? '<span class="sync-spin chat-pending-spin" title="Sending…"></span>' : ''}
            <span class="chat-pin-ic ${chPins.has(m.id) ? '' : 'hidden'}" style="color:var(--amber-hi);display:inline-flex;" title="Pinned">${SVG.pin}</span>
            ${m.edited_at ? '<span class="muted-xs chat-edited-tag">(edited)</span>' : ''}
          </div>
          <div class="chat-msg-actions">
            <button type="button" class="ic-btn" style="width:22px;height:22px;" data-act-react="${esc(m.id)}" title="React">${UI_SVG.react}</button>
            <button type="button" class="ic-btn" style="width:22px;height:22px;" data-act-pin="${esc(m.id)}" title="Pin">${SVG.pin}</button>
          </div>
        </div>
        ${m.content ? `<div class="chat-txt" dir="auto">${renderMarkdown(m.content)}</div>` : ''}
        ${attHtml}
        ${reacts ? `<div class="row-gap-sm flex-wrap mt-xs chat-rx-row">${reacts}</div>` : ''}
      </div>
    </div>`;
  }

  function findMsgEl(msgId) {
    const feed = $('chat-feed');
    if (!feed || !msgId) return null;
    const escAttr = (typeof CSS !== 'undefined' && CSS.escape)
      ? CSS.escape(String(msgId))
      : String(msgId).replace(/(["\\])/g, '\\$1');
    return feed.querySelector(`[data-msg-id="${escAttr}"]`);
  }

  function wireMessageElement(el, msg) {
    if (!el) return;
    el.querySelectorAll('[data-jump-msg]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); jumpToMessage(b.dataset.jumpMsg); };
    });
    el.querySelectorAll('[data-lb-url]').forEach((img) => {
      img.onclick = (e) => { e.stopPropagation(); openLightbox(img.dataset.lbUrl); };
      if (img.dataset.cacheUrl) cacheMediaUrlLocally(img.dataset.cacheUrl);
    });
    el.querySelectorAll('[data-dl-url]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const url = btn.dataset.dlUrl;
        const name = btn.dataset.dlName || 'download';
        const kind = btn.dataset.dlKind || 'file';
        btn.disabled = true;
        btn.textContent = 'Loading…';
        const res = await fetchOrLoadCachedMedia(url, name);
        btn.disabled = false;
        if (!res) { btn.textContent = 'Download'; return; }
        if (kind === 'image') {
          const card = btn.closest('.chat-att-card');
          if (card) {
            const imgEl = document.createElement('img');
            imgEl.className = 'chat-att-img';
            imgEl.src = res.objectUrl;
            imgEl.alt = name;
            imgEl.onclick = (ev) => { ev.stopPropagation(); openLightbox(res.objectUrl); };
            card.replaceWith(imgEl);
            return;
          }
        } else if (kind === 'video') {
          const card = btn.closest('.chat-att-card');
          if (card) {
            const vidEl = document.createElement('video');
            vidEl.className = 'chat-att-video';
            vidEl.src = res.objectUrl;
            vidEl.controls = true;
            card.replaceWith(vidEl);
            return;
          }
        }
        triggerBlobDownload(res.blob, name);
        btn.textContent = 'Saved';
      };
    });
    el.querySelectorAll('.md-spoiler').forEach((sp) => {
      sp.onclick = (e) => { e.stopPropagation(); sp.classList.toggle('revealed'); };
      sp.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sp.classList.toggle('revealed'); } };
    });
    if (!IS_WEB) {
      el.querySelectorAll('a.md-link').forEach((a) => {
        a.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const href = a.getAttribute('href') || '';
          if (/^https?:\/\//i.test(href)) {
            invoke('open_download_url', { url: href }).catch(() => toast('Could not open link.', 'err'));
          }
        };
      });
    }
    el.ondblclick = () => {
      if (!msg) return;
      st.editingMsgId = null;
      st.replyTo = { id: msg.id, author: st.users.get(msg.sender_uid)?.nickname || msg.sender_name || 'User', text: msg.content };
      renderReplyBar();
      $('composer-in')?.focus();
    };
    el.oncontextmenu = (e) => {
      if (!msg) return;
      e.preventDefault();
      e.stopPropagation();
      const chPins = new Set((st.pins.get(st.activeChatTab) || []).map((p) => p.message_id));
      const selected = String(window.getSelection?.()?.toString() || '');
      const textToCopy = selected || String(msg.content || '');
      const items = [
        ...(textToCopy ? [{
          label: 'Copy Text',
          icon: UI_SVG.copy,
          onClick: () => navigator.clipboard?.writeText(textToCopy).then(() => toast('Copied text.')).catch(() => {}),
        }] : []),
        { label: 'Quick React', icon: UI_SVG.react, onClick: () => openReactPicker(e.clientX, e.clientY, msg.id) },
        { label: chPins.has(msg.id) ? 'Unpin Message' : 'Pin Message', icon: SVG.pin, onClick: () => send({ type: 'chat:pin', channel_id: st.activeChatTab, message_id: msg.id }) },
      ];
      if (msg.sender_uid === st.self?.uid) {
        items.push({
          label: 'Edit Message',
          icon: UI_SVG.edit,
          onClick: () => {
            st.replyTo = null;
            st.editingMsgId = msg.id;
            const inp = $('composer-in');
            if (inp) { inp.value = msg.content; syncComposerHeight(); inp.focus(); }
            renderReplyBar();
          },
        });
      } else if (msg.sender_uid !== 'system' && !String(msg.sender_uid || '').startsWith('bot:')) {
        items.push({
          label: 'Report Message',
          icon: UI_SVG.flag,
          danger: true,
          onClick: () => openReportModal({
            targetUid: msg.sender_uid,
            targetName: st.users.get(msg.sender_uid)?.nickname || msg.sender_uid,
            messageId: msg.id,
          }),
        });
      }
      if (msg.sender_uid === st.self?.uid || isAdmin() || myPerms().purgeChat) {
        items.push({ label: 'Delete Message', icon: UI_SVG.trash, danger: true, onClick: () => send({ type: 'chat:delete', message_id: msg.id }) });
      }
      openCtxMenu(e.clientX, e.clientY, items);
    };
    el.querySelectorAll('[data-react-msg]').forEach((b) => {
      b.onclick = () => send({ type: 'chat:react', message_id: b.dataset.reactMsg, emoji: b.dataset.reactEmoji });
    });
    el.querySelectorAll('[data-act-react]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const r = b.getBoundingClientRect();
        openReactPicker(r.left, r.bottom + 4, b.dataset.actReact);
      };
    });
    el.querySelectorAll('[data-act-pin]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        send({ type: 'chat:pin', channel_id: st.activeChatTab, message_id: b.dataset.actPin });
      };
    });
    el.querySelectorAll('[data-msg-uid]').forEach((uEl) => {
      const uid = uEl.dataset.msgUid;
      if (uid === 'system' || String(uid).startsWith('bot:')) return;
      uEl.onmouseenter = () => scheduleHoverCard(uEl, uid);
      uEl.onmouseleave = scheduleHideHoverCard;
      uEl.oncontextmenu = (e) => openUserCtx(e, uid);
    });
  }

  function appendSingleMessage(m) {
    const feed = $('chat-feed');
    if (!feed || !m) return;
    if (st.searchQuery && !String(m.content || '').toLowerCase().includes(st.searchQuery)) return;
    const isNearBottom = (feed.scrollHeight - feed.scrollTop - feed.clientHeight) <= 120;
    const isMine = m.sender_uid === st.self?.uid;
    const placeholder = feed.querySelector('.center-pad');
    if (placeholder) placeholder.remove();
    const list = (st.messages.get(st.activeChatTab) || []).filter((x) => !st.blockedUids.has(x.sender_uid));
    const chPins = new Set((st.pins.get(st.activeChatTab) || []).map((p) => p.message_id));
    const wrap = document.createElement('div');
    wrap.innerHTML = buildMessageHtml(m, list, chPins);
    const el = wrap.firstElementChild;
    if (!el) return;
    feed.appendChild(el);
    wireMessageElement(el, m);
    if (isNearBottom || isMine) {
      feed.scrollTop = feed.scrollHeight;
    }
  }

  function patchMessageEdited(msgId, content, editedAt) {
    const el = findMsgEl(msgId);
    if (!el) return;
    let txtEl = el.querySelector('.chat-txt');
    if (content) {
      if (!txtEl) {
        txtEl = document.createElement('div');
        txtEl.className = 'chat-txt';
        const body = el.querySelector('.chat-msg-body');
        const atts = body?.querySelector('.chat-atts');
        const rx = body?.querySelector('.chat-rx-row');
        body?.insertBefore(txtEl, atts || rx || null);
      }
      txtEl.innerHTML = renderMarkdown(content);
      txtEl.querySelectorAll('.md-spoiler').forEach((sp) => {
        sp.onclick = (e) => { e.stopPropagation(); sp.classList.toggle('revealed'); };
        sp.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sp.classList.toggle('revealed'); } };
      });
    } else if (txtEl) {
      txtEl.remove();
    }
    if (editedAt) {
      const meta = el.querySelector('.chat-msg-meta');
      if (meta && !meta.querySelector('.chat-edited-tag')) {
        const tag = document.createElement('span');
        tag.className = 'muted-xs chat-edited-tag';
        tag.textContent = '(edited)';
        meta.appendChild(tag);
      }
    }
  }

  function patchMessageDeleted(msgId) {
    const el = findMsgEl(msgId);
    if (el) el.remove();
    const feed = $('chat-feed');
    if (feed && !feed.querySelector('.chat-msg')) {
      feed.innerHTML = `<div class="center-pad muted-xs">${st.searchQuery ? 'No messages match your search.' : `No messages in ${esc(tabLabel(st.activeChatTab))} yet.`}</div>`;
    }
  }

  function patchMessageReactions(msgId, reactions) {
    const el = findMsgEl(msgId);
    if (!el) return;
    const body = el.querySelector('.chat-msg-body');
    if (!body) return;
    const entries = Object.entries(reactions || {});
    let rxRow = body.querySelector('.chat-rx-row');
    if (!entries.length) {
      if (rxRow) rxRow.remove();
      return;
    }
    if (!rxRow) {
      rxRow = document.createElement('div');
      rxRow.className = 'row-gap-sm flex-wrap mt-xs chat-rx-row';
      body.appendChild(rxRow);
    }
    rxRow.innerHTML = entries.map(([emoji, uids]) => {
      const mine = Array.isArray(uids) && uids.includes(st.self?.uid);
      return `<button type="button" class="rx-btn ${mine ? 'on' : ''}" data-react-msg="${esc(msgId)}" data-react-emoji="${esc(emoji)}">${esc(emoji)} <span class="tabular">${uids.length}</span></button>`;
    }).join('');
    rxRow.querySelectorAll('[data-react-msg]').forEach((b) => {
      b.onclick = () => send({ type: 'chat:react', message_id: b.dataset.reactMsg, emoji: b.dataset.reactEmoji });
    });
  }

  function patchMessagePins(chId) {
    const feed = $('chat-feed');
    if (!feed) return;
    const chPins = new Set((st.pins.get(chId) || []).map((p) => p.message_id));
    feed.querySelectorAll('.chat-msg').forEach((el) => {
      const pinEl = el.querySelector('.chat-pin-ic');
      if (pinEl) pinEl.classList.toggle('hidden', !chPins.has(el.dataset.msgId));
    });
  }

  function renderMessages() {
    const feed = $('chat-feed');
    if (!feed) return;
    const rawList = st.messages.get(st.activeChatTab) || [];
    const list = rawList.filter((m) => !st.blockedUids.has(m.sender_uid));
    const filtered = st.searchQuery
      ? list.filter((m) => String(m.content || '').toLowerCase().includes(st.searchQuery))
      : list;
    const chPins = new Set((st.pins.get(st.activeChatTab) || []).map((p) => p.message_id));

    if (!filtered.length) {
      feed.innerHTML = `<div class="center-pad muted-xs">${st.searchQuery ? 'No messages match your search.' : `No messages in ${esc(tabLabel(st.activeChatTab))} yet.`}</div>`;
      return;
    }

    feed.innerHTML = filtered.map((m) => buildMessageHtml(m, list, chPins)).join('');
    renderTopChannelBanner();
    feed.scrollTop = feed.scrollHeight;

    const msgById = new Map();
    for (const x of list) msgById.set(String(x.id), x);
    feed.querySelectorAll('.chat-msg').forEach((el) => {
      wireMessageElement(el, msgById.get(el.dataset.msgId));
    });
  }

  function submitComposer(e) {
    if (e) e.preventDefault();
    const inp = $('composer-in');
    if (!inp) return;
    const text = inp.value.trim();
    const atts = st.pendingAttachments.map((a) => {
      const m = attMetaOf(a);
      if (!m.url) return null;
      return (m.size || m.kind !== 'image' || m.expires_at) ? m : m.url;
    }).filter(Boolean);
    if (!text && !atts.length) return;
    if (st.editingMsgId) {
      send({ type: 'chat:edit', message_id: st.editingMsgId, content: text });
      st.editingMsgId = null;
    } else {
      const chId = st.activeChatTab;
      const clientNonce = `n-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      const isBotCmd = text && (text[0] === '!' || text[0] === '/');
      if (!isBotCmd && st.self?.uid) {
        const optMsg = {
          id: `tmp-${clientNonce}`,
          client_nonce: clientNonce,
          channel_id: chId,
          sender_uid: st.self.uid,
          content: text,
          reply_to_id: st.replyTo?.id || null,
          attachments: atts,
          edited_at: null,
          created_at: Date.now(),
          reactions: {},
          pending: true,
        };
        if (!st.messages.has(chId)) st.messages.set(chId, []);
        st.messages.get(chId).push(optMsg);
        appendSingleMessage(optMsg);
      }
      send({
        type: 'chat:send',
        channel_id: chId,
        content: text,
        reply_to_id: st.replyTo?.id || null,
        attachments: atts,
        client_nonce: clientNonce,
      });
      st.replyTo = null;
      st.pendingAttachments = [];
      renderPendingAttachments();
    }
    inp.value = '';
    syncComposerHeight();
    delete st.chatDrafts[st.activeChatTab];
    saveJsonStorage(CHAT_DRAFTS_KEY, st.chatDrafts);
    renderReplyBar();
  }

  // ---------- Settings → Voice & Capture ----------
  function buildVadTicks() {
    const wrap = $('vad-ticks');
    if (!wrap) return;
    let html = '';
    for (let db = -60; db <= 0; db += 5) {
      const pct = ((db + 60) / 60) * 100;
      const major = db % 10 === 0;
      html += `<div class="vad-tick ${major ? 'major' : ''}" style="left:${pct}%;">
        ${major ? `<span>${db}</span>` : ''}
        <i></i>
      </div>`;
    }
    wrap.innerHTML = html;
  }

  function syncVadUi() {
    const db = Math.max(-60, Math.min(0, Number(st.audio.thresholdDb ?? -36)));
    const pct = ((db + 60) / 60) * 100;
    const handle = $('vad-handle');
    const readout = $('vad-val-readout');
    if (handle) handle.style.left = `${pct}%`;
    if (readout) readout.textContent = `Threshold: ${db} dBFS`;
  }

  function stopVadTest() {
    if (!st.voiceEngine?.testing) return;
    st.voiceEngine.endTest();
    const btn = $('btn-begin-test');
    if (btn) btn.textContent = 'Begin Test';
    $('test-led')?.classList.remove('on');
    const fill = $('vad-live-fill');
    if (fill) { fill.style.transform = 'scaleX(0)'; fill.classList.remove('hot'); }
    const pk = $('vad-peak-hold');
    if (pk) { pk.style.transform = 'translate3d(0, 0, 0)'; pk.style.opacity = '0'; }
  }

  function renderAudioDeviceSelects(inputs, outputs) {
    const capSel = $('vo-cap-dev');
    const outSel = $('vo-out-dev');
    const fmtLabel = (d, i, kindLabel) => {
      const raw = String(d.label || '').trim();
      if (d.deviceId === 'default') return raw || `System Default ${kindLabel}`;
      if (d.deviceId === 'communications') return raw || `Communications ${kindLabel}`;
      return raw || `${kindLabel} ${i + 1}`;
    };
    const dedup = (arr) => {
      const seen = new Set();
      return (arr || []).filter((d) => {
        if (!d || !d.deviceId || seen.has(d.deviceId)) return false;
        seen.add(d.deviceId);
        return true;
      });
    };
    const cleanIn = dedup(inputs);
    const cleanOut = dedup(outputs);
    let prefsChanged = false;
    if (st.audio.inputDeviceId && !cleanIn.some((d) => d.deviceId === st.audio.inputDeviceId)) {
      st.audio.inputDeviceId = '';
      prefsChanged = true;
    }
    if (st.audio.outputDeviceId && !cleanOut.some((d) => d.deviceId === st.audio.outputDeviceId)) {
      st.audio.outputDeviceId = '';
      prefsChanged = true;
    }
    if (capSel) {
      capSel.innerHTML = `<option value="">Default Microphone</option>` +
        cleanIn.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(fmtLabel(d, i, 'Microphone'))}</option>`).join('');
      capSel.value = st.audio.inputDeviceId || '';
    }
    if (outSel) {
      outSel.innerHTML = `<option value="">Default Speakers</option>` +
        cleanOut.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(fmtLabel(d, i, 'Speakers'))}</option>`).join('');
      outSel.value = st.audio.outputDeviceId || '';
    }
    if (prefsChanged) saveAudioPrefs();
  }

  async function populateAudioDevices(requestPermission = false) {
    let micProbeErr = null;
    if (requestPermission && navigator.mediaDevices?.getUserMedia) {
      try {
        const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
        tmp.getTracks().forEach((t) => t.stop());
      } catch (err) {
        micProbeErr = err;
      }
    }
    try {
      const { inputs, outputs } = st.voiceEngine ? await st.voiceEngine.listDevices() : { inputs: [], outputs: [] };
      renderAudioDeviceSelects(inputs, outputs);
      st.devicesLoaded = true;
      if (requestPermission) {
        if (micProbeErr && inputs.length === 0) {
          toast(`No microphone detected — found ${outputs.length} output(s).`);
        } else if (micProbeErr) {
          toast(`Microphone permission denied — found ${outputs.length} output(s).`, 'warn');
        } else {
          toast(`Detected ${inputs.length} input(s) & ${outputs.length} output(s).`);
        }
      }
    } catch {
      if (requestPermission) toast('Could not enumerate audio devices.', 'warn');
    }
  }

  function syncSettingsControls() {
    const a = st.audio;
    const outVol = $('vo-out-vol');
    const outLbl = $('vo-out-vol-lbl');
    if (outVol) outVol.value = String(Math.round((a.outputVolume ?? 1) * 100));
    if (outLbl) outLbl.textContent = `${Math.round((a.outputVolume ?? 1) * 100)}%`;

    const modeMap = { ptt: 'ptt', continuous: 'cont', vad: 'vad' };
    const activeCard = modeMap[a.captureMode] || 'vad';
    ['ptt', 'cont', 'vad'].forEach((k) => {
      $(`act-card-${k}`)?.classList.toggle('active', k === activeCard);
      const chk = $(`act-chk-${k}`);
      if (chk) chk.checked = k === activeCard;
    });

    syncPttKeyBtn();
    const isPtt = activeCard === 'ptt';
    const isVad = activeCard === 'vad';
    $('btn-ptt-key')?.classList.toggle('hidden', !isPtt);
    $('ptt-opts')?.classList.toggle('hidden', !isPtt);
    document.querySelector('#set-pane-voice .vo-vad-mode-wrap')?.classList.toggle('hidden', !isVad);
    document.querySelector('#set-pane-voice .vo-act-meta')?.classList.toggle('hidden', !isPtt && !isVad);

    const relSw = $('sw-release-delay');
    const relNum = $('num-release-delay');
    if (relSw) relSw.classList.toggle('on', Boolean(a.releaseDelayEnabled));
    if (relNum) {
      relNum.disabled = !a.releaseDelayEnabled;
      relNum.value = String(a.releaseDelaySec ?? 0.1);
    }
    const vadMode = $('vo-vad-mode');
    if (vadMode) vadMode.value = a.vadMode === 'hybrid' ? 'Hybrid' : 'Volume Gate';

    const NS_LEVELS = {
      off:    { nsEngine: 'none',       noiseStrength: 0,   typingAttenuation: false, hint: 'Off · raw mic' },
      soft:   { nsEngine: 'webrtc',     noiseStrength: 45,  typingAttenuation: false, hint: 'WebRTC · lowest CPU' },
      medium: { nsEngine: 'rnnoise',    noiseStrength: 80,  typingAttenuation: false, hint: 'RNNoise · balanced' },
      heavy:  { nsEngine: 'deepfilter', noiseStrength: 100, typingAttenuation: false, hint: 'DeepFilterNet3 · max' },
    };
    const nsLevelFromAudio = (aud) => {
      if (!aud || aud.nsEngine === 'none' || aud.noiseSuppression === false) return 'off';
      if (aud.nsEngine === 'webrtc') return 'soft';
      if (aud.nsEngine === 'deepfilter') return 'heavy';
      if (aud.nsEngine === 'dlp_spectral') return 'medium';
      return Number(aud.noiseStrength ?? 80) >= 90 ? 'heavy' : 'medium';
    };
    const curNsLevel = nsLevelFromAudio(a);
    document.querySelectorAll('#vo-ns-seg [data-ns]').forEach((b) => {
      b.classList.toggle('active', b.dataset.ns === curNsLevel);
    });
    if ($('vo-ns-hint')) $('vo-ns-hint').textContent = (NS_LEVELS[curNsLevel] || NS_LEVELS.soft).hint;

    $('dsp-typing')?.classList.toggle('on', Boolean(a.typingAttenuation));
    const capMode = $('vo-cap-mode');
    if (capMode) {
      const idxMap = { auto: 0, wasapi: 1, directsound: 2 };
      capMode.selectedIndex = idxMap[a.captureModeProfile] ?? 0;
    }

    // Appearance tab controls
    const defSt = $('set-default-status');
    if (defSt) defSt.value = st.uiPrefs?.defaultStatus || 'online';
    $('set-high-contrast')?.classList.toggle('on', Boolean(st.uiPrefs?.highContrast));
    $('set-pause-unfocused')?.classList.toggle('on', st.uiPrefs?.pauseUnfocused !== false);
    $('set-compact-chat')?.classList.toggle('on', Boolean(st.uiPrefs?.compactChat));
    $('set-sb-mute')?.classList.toggle('on', Boolean(a.soundboardMuted));
    const sbVol = $('set-sb-vol');
    const sbLbl = $('set-sb-vol-lbl');
    const sbPct = Math.round((a.soundboardVolume ?? 0.55) * 100);
    if (sbVol) sbVol.value = String(sbPct);
    if (sbLbl) sbLbl.textContent = `${sbPct}%`;
    $('dsp-echo-cancel')?.classList.toggle('on', Boolean(a.echoCancellation));
    $('dsp-ducking')?.classList.toggle('on', Boolean(a.playbackDucking));
    const duckDb = $('dsp-duck-db');
    if (duckDb) duckDb.value = String(a.duckDb ?? 15);

    syncVadUi();
    renderHotkeyRows();
  }

  function syncPttKeyBtn() {
    const pttBtn = $('btn-ptt-key');
    if (!pttBtn) return;
    const isListen = st.listeningHotkey === 'ptt';
    const bind = st.hotkeys.ptt;
    pttBtn.textContent = isListen ? 'Press key…' : (bind ? bind.label : 'Unbound');
    pttBtn.classList.toggle('listening', isListen);
    pttBtn.classList.toggle('is-empty', !bind && !isListen);
  }

  function renderHotkeyRows() {
    syncPttKeyBtn();
    const list = $('hk-list');
    const errEl = $('hk-err');
    if (!list) return;
    list.innerHTML = HOTKEY_DEFS.map((def) => {
      const bind = st.hotkeys[def.key];
      const isListen = st.listeningHotkey === def.key;
      const keyLbl = isListen ? 'Press key or mouse…' : (bind?.label || 'Unbound');
      return `<div class="hk-row ${isListen ? 'is-listening' : ''}">
        <span class="hk-lbl">${esc(def.label)}</span>
        <div class="hk-ctl">
          <button type="button" class="hk-keycap ${isListen ? 'listening' : ''} ${!bind && !isListen ? 'is-empty' : ''}" data-hk-bind="${esc(def.key)}">${esc(keyLbl)}</button>
          ${bind && !isListen ? `<button type="button" class="hk-clr" data-hk-clr="${esc(def.key)}" title="Clear ${esc(def.label)}" aria-label="Clear ${esc(def.label)}">×</button>` : ''}
        </div>
      </div>`;
    }).join('');
    if (errEl && !st._hkConflictMsg) errEl.classList.add('hidden');
    else if (errEl && st._hkConflictMsg) {
      errEl.textContent = st._hkConflictMsg;
      errEl.classList.remove('hidden');
    }

    list.querySelectorAll('[data-hk-bind]').forEach((b) => {
      b.onclick = () => {
        st._hkConflictMsg = '';
        st.listeningHotkey = st.listeningHotkey === b.dataset.hkBind ? null : b.dataset.hkBind;
        renderHotkeyRows();
      };
    });
    list.querySelectorAll('[data-hk-clr]').forEach((b) => {
      b.onclick = () => {
        st._hkConflictMsg = '';
        st.hotkeys[b.dataset.hkClr] = null;
        if (st.listeningHotkey === b.dataset.hkClr) st.listeningHotkey = null;
        saveHotkeys();
        renderHotkeyRows();
      };
    });

    const appList = $('app-hk-list');
    if (appList) {
      appList.innerHTML = APP_SHORTCUT_DEFS.map((def) => {
        const isListen = st.listeningAppShortcut === def.key;
        const val = getAppShortcut(def.key);
        const keyLbl = isListen ? 'Press shortcut…' : val;
        const isCustom = val !== def.def;
        return `<div class="hk-row ${isListen ? 'is-listening' : ''}">
          <span class="hk-lbl">${esc(def.label)}</span>
          <div class="hk-ctl">
            <button type="button" class="hk-keycap ${isListen ? 'listening' : ''}" data-app-hk="${esc(def.key)}">${esc(keyLbl)}</button>
            ${isCustom && !isListen ? `<button type="button" class="hk-clr" data-app-hk-reset="${esc(def.key)}" title="Reset to ${esc(def.def)}" aria-label="Reset ${esc(def.label)}">×</button>` : ''}
          </div>
        </div>`;
      }).join('');
      appList.querySelectorAll('[data-app-hk]').forEach((b) => {
        b.onclick = () => {
          st.listeningHotkey = null;
          st.listeningAppShortcut = st.listeningAppShortcut === b.dataset.appHk ? null : b.dataset.appHk;
          renderHotkeyRows();
        };
      });
      appList.querySelectorAll('[data-app-hk-reset]').forEach((b) => {
        b.onclick = () => {
          st.uiPrefs.appShortcuts = st.uiPrefs.appShortcuts || {};
          delete st.uiPrefs.appShortcuts[b.dataset.appHkReset];
          applyUiPrefs();
          renderHotkeyRows();
        };
      });
    }
  }

  function assignHotkeyBinding(vk, code, label) {
    const targetKey = st.listeningHotkey;
    if (!targetKey) return;
    const conflict = HOTKEY_DEFS.find((d) => d.key !== targetKey && st.hotkeys[d.key]?.vk === vk);
    if (conflict) {
      st._hkConflictMsg = `"${label}" is already bound to ${conflict.label}`;
      st.listeningHotkey = null;
      toast(st._hkConflictMsg, 'err');
      setTimeout(() => renderHotkeyRows(), 0);
      return;
    }
    st._hkConflictMsg = '';
    st.hotkeys[targetKey] = { vk, code, label };
    st.listeningHotkey = null;
    saveHotkeys();
    renderHotkeyRows();
    toast(`${HOTKEY_DEFS.find((d) => d.key === targetKey)?.label}: ${label}`);
  }

  function openSettings(tab = 'voice') {
    const valid = IS_WEB ? ['voice', 'keybinds', 'diagnostics', 'voice-maint'] : ['voice', 'keybinds', 'diagnostics', 'voice-maint', 'advanced'];
    const t = valid.includes(tab) ? tab : 'voice';
    st.listeningHotkey = null;
    st.listeningAppShortcut = null;
    st._hkConflictMsg = '';
    document.querySelectorAll('#settings-nav [data-set-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.setTab === t);
    });
    ['voice', 'keybinds', 'diagnostics', 'voice-maint', 'advanced'].forEach((k) => {
      $(`set-pane-${k}`)?.classList.toggle('hidden', k !== t);
    });
    $('settings-ftr')?.classList.toggle('hidden', t === 'diagnostics');
    syncSettingsControls();
    st._settingsSnapshot = JSON.stringify({ audio: st.audio, hotkeys: st.hotkeys });
    st._settingsSaved = false;
    openModal('settings-modal'); // 0ms instant open!
    st.voiceEngine?.setMeterActive(t === 'voice');
    if (t === 'voice') setTimeout(() => populateAudioDevices(false), 0);
  }

  // ---------- Friends Drawer ----------
  const FR_IC = {
    dm: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4.5 3.5h15A2.5 2.5 0 0 1 22 6v10a2.5 2.5 0 0 1-2.5 2.5H9.1l-4.4 3.1A.9.9 0 0 1 3.2 21V18.3A2.5 2.5 0 0 1 2 16V6a2.5 2.5 0 0 1 2.5-2.5z"/></svg>',
    poke: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.2a1.3 1.3 0 0 1 1.3 1.3v.52a6.8 6.8 0 0 1 5.5 6.68v3.9l1.42 1.9a1.1 1.1 0 0 1-.88 1.75H4.66a1.1 1.1 0 0 1-.88-1.75l1.42-1.9v-3.9a6.8 6.8 0 0 1 5.5-6.68V3.5A1.3 1.3 0 0 1 12 2.2zm0 19.6a2.6 2.6 0 0 1-2.48-1.85h4.96A2.6 2.6 0 0 1 12 21.8z"/></svg>',
    note: '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 3h9.6a2 2 0 0 1 1.4.58l3.42 3.42a2 2 0 0 1 .58 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 8a1 1 0 1 0 0 2h8a1 1 0 1 0 0-2H8zm0 4a1 1 0 1 0 0 2h5a1 1 0 1 0 0-2H8z"/></svg>',
    remove: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
    voice: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11.6 3.7a1.5 1.5 0 0 1 2.4 1.2v14.2a1.5 1.5 0 0 1-2.4 1.2l-4.5-3.4H4a2 2 0 0 1-2-2V9.1a2 2 0 0 1 2-2h3.1l4.5-3.4z"/><path d="M16.5 8.1a1.25 1.25 0 0 1 1.76.12 5.6 5.6 0 0 1 0 7.56 1.25 1.25 0 0 1-1.88-1.64 3.1 3.1 0 0 0 0-4.28 1.25 1.25 0 0 1 .12-1.76z"/></svg>',
    users: '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="7.3" r="4.1"/><path d="M2.2 19.3c0-3.6 3-6.4 6.8-6.4s6.8 2.8 6.8 6.4a1.7 1.7 0 0 1-1.7 1.7H3.9a1.7 1.7 0 0 1-1.7-1.7z"/><circle cx="17.2" cy="8.9" r="2.7"/><path d="M15.4 14.2c3.2.15 5.9 2 6.3 5a1.5 1.5 0 0 1-1.5 1.8h-2.9a4.5 4.5 0 0 0-.1-2.5c-.3-1.6-1-3-1.8-4.3z"/></svg>',
  };

  function renderFriendsDrawer() {
    const onlineCnt = st.friends.filter((uid) => st.online.has(uid)).length;
    if ($('fr-online-cnt')) $('fr-online-cnt').textContent = String(onlineCnt);
    if ($('fr-total-cnt')) $('fr-total-cnt').textContent = String(st.friends.length);
    const pendingIn = st.friendRequests.filter((r) => r.to_uid === st.self?.uid && r.status === 'pending');
    const pendingOut = st.friendRequests.filter((r) => r.from_uid === st.self?.uid && r.status === 'pending');

    const myCodeEl = $('fr-my-code');
    if (myCodeEl) myCodeEl.textContent = st.self?.friend_code || st.identity?.website_friend_code || st.self?.uid || '—';
    renderUsersPane();

    // Incoming requests (only visible when present)
    $('fr-req-in-wrap')?.classList.toggle('hidden', pendingIn.length === 0);
    if ($('fr-req-in-cnt')) $('fr-req-in-cnt').textContent = String(pendingIn.length);
    const inBox = $('fr-req-in');
    if (inBox && pendingIn.length) {
      inBox.innerHTML = pendingIn.map((r) => {
        const fu = st.users.get(r.from_uid) || { uid: r.from_uid, nickname: r.from_uid };
        return `<div class="fr-req-row">
          <div class="row-gap-sm min-w-0">
            <span class="fr-av sm ${isHeroAv(fu) ? 'is-hero-av' : ''}">${avatarInnerHtml(fu)}</span>
            <div class="min-w-0">
              <div class="fr-name truncate" dir="auto">${esc(fu.nickname)}</div>
              <div class="muted-xs">Incoming request</div>
            </div>
          </div>
          <div class="row-gap-sm">
            <button type="button" class="btn btn-primary btn-xs" data-fr-acc="${esc(r.id)}">Accept</button>
            <button type="button" class="btn btn-xs" data-fr-rej="${esc(r.id)}">Decline</button>
          </div>
        </div>`;
      }).join('');
      inBox.querySelectorAll('[data-fr-acc]').forEach((b) => { b.onclick = () => send({ type: 'friend:respond', request_id: b.dataset.frAcc, accept: true }); });
      inBox.querySelectorAll('[data-fr-rej]').forEach((b) => { b.onclick = () => send({ type: 'friend:respond', request_id: b.dataset.frRej, accept: false }); });
    }

    // Outgoing requests (only visible when present)
    $('fr-req-out-wrap')?.classList.toggle('hidden', pendingOut.length === 0);
    if ($('fr-req-out-cnt')) $('fr-req-out-cnt').textContent = String(pendingOut.length);
    const outBox = $('fr-req-out');
    if (outBox && pendingOut.length) {
      outBox.innerHTML = pendingOut.map((r) => {
        const tu = st.users.get(r.to_uid) || { uid: r.to_uid, nickname: r.to_uid };
        return `<div class="fr-req-row">
          <div class="row-gap-sm min-w-0">
            <span class="fr-av sm ${isHeroAv(tu) ? 'is-hero-av' : ''}">${avatarInnerHtml(tu)}</span>
            <div class="min-w-0">
              <div class="fr-name truncate" dir="auto">${esc(tu.nickname)}</div>
              <div class="muted-xs">Sent request</div>
            </div>
          </div>
          <span class="muted-xs">Pending</span>
        </div>`;
      }).join('');
    }

    // Single clean friend list sorted by live presence
    const q = ($('fr-search')?.value || '').trim().toLowerCase();
    const statusRank = (uid) => {
      const p = st.online.get(uid);
      if (!p) return 4;
      if (p.channel_id) return 0;
      const s = String(p.status || 'online').toLowerCase();
      if (s === 'afk' || s === 'away') return 2;
      if (s === 'dnd') return 3;
      return 1;
    };
    const list = st.friends
      .map((uid) => st.users.get(uid) || { uid, nickname: uid })
      .filter((u) => !q || String(u.nickname || '').toLowerCase().includes(q) || String(u.uid || '').toLowerCase().includes(q))
      .sort((a, b) => {
        const diff = statusRank(a.uid) - statusRank(b.uid);
        if (diff !== 0) return diff;
        return String(a.nickname || '').localeCompare(String(b.nickname || ''));
      });

    const box = $('friends-list');
    if (!box) return;
    if (!st.friends.length) {
      box.innerHTML = `<div class="fr-empty">
        <div class="fr-empty-ic">${FR_IC.users}</div>
        <div class="strong-sm">No friends yet</div>
        <div class="muted-xs">Add someone below using their nickname or code</div>
      </div>`;
      return;
    }
    if (!list.length) {
      box.innerHTML = `<div class="fr-empty">
        <div class="strong-sm">No matching friends</div>
        <div class="muted-xs">Try a different search</div>
      </div>`;
      return;
    }

    const renderRow = (u) => {
      const pres = st.online.get(u.uid);
      const isOnline = Boolean(pres);
      const rawSt = isOnline ? String(pres.status || 'online').toLowerCase() : 'offline';
      const dotCls = rawSt === 'dnd' ? 'dnd' : (rawSt === 'afk' || rawSt === 'away') ? 'afk' : isOnline ? 'online' : 'offline';
      const stLabel = dotCls === 'dnd' ? 'Do not disturb' : dotCls === 'afk' ? 'Away' : isOnline ? 'Online' : 'Offline';
      const ch = pres?.channel_id ? st.channels.find((c) => c.id === pres.channel_id) : null;
      const canJoin = Boolean(ch && ch.id !== st.joinedChannelId && !ch.has_password);
      const voiceHtml = ch
        ? (canJoin
            ? `<button type="button" class="fr-voice-pill joinable" data-fr-join="${esc(ch.id)}" title="Join ${esc(chDisplayName(ch))}">${FR_IC.voice}<span class="truncate">${esc(chDisplayName(ch))}</span></button>`
            : `<span class="fr-voice-pill">${FR_IC.voice}<span class="truncate">${esc(chDisplayName(ch))}</span></span>`)
        : '';
      return `<div class="fr-row ${isOnline ? '' : 'is-offline'}">
        <button type="button" class="fr-who" data-fr-dm="${esc(u.uid)}" title="Message ${esc(u.nickname)}">
          <span class="fr-av ${isHeroAv(u) ? 'is-hero-av' : ''}">${avatarInnerHtml(u)}<span class="fr-dot ${dotCls}" aria-hidden="true"></span></span>
          <span class="fr-meta">
            <span class="fr-name-line">
              <span class="fr-name truncate" dir="auto">${esc(u.nickname)}</span>
              ${powerIconBehindName(u)}
            </span>
            ${ch ? '' : `<span class="fr-sub truncate">${esc(stLabel)}</span>`}
          </span>
        </button>
        <div class="fr-right">
          ${voiceHtml}
          <div class="fr-acts">
            <button type="button" class="fr-act-btn" data-fr-dm="${esc(u.uid)}" title="Message" aria-label="Message ${esc(u.nickname)}">${FR_IC.dm}</button>
            <button type="button" class="fr-act-btn" data-fr-poke="${esc(u.uid)}" title="Poke" aria-label="Poke ${esc(u.nickname)}">${FR_IC.poke}</button>
            <button type="button" class="fr-act-btn danger" data-fr-rm="${esc(u.uid)}" data-fr-rm-name="${esc(u.nickname)}" title="Remove friend" aria-label="Remove ${esc(u.nickname)}">${FR_IC.remove}</button>
          </div>
        </div>
      </div>`;
    };

    const onlineList = list.filter((u) => st.online.has(u.uid));
    const offlineList = list.filter((u) => !st.online.has(u.uid));
    let html = '';
    if (onlineList.length && offlineList.length) {
      html += `<div class="fr-sec-hdr"><span>Online</span><span class="fr-sec-cnt tabular">${onlineList.length}</span></div>`;
      html += onlineList.map(renderRow).join('');
      html += `<div class="fr-sec-hdr fr-sec-gap"><span>Offline</span><span class="fr-sec-cnt tabular">${offlineList.length}</span></div>`;
      html += offlineList.map(renderRow).join('');
    } else {
      html = list.map(renderRow).join('');
    }
    box.innerHTML = html;

    box.querySelectorAll('[data-fr-join]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        joinVoice(b.dataset.frJoin);
        closeModal('friends-drawer');
      };
    });
    box.querySelectorAll('[data-fr-dm]').forEach((b) => {
      b.onclick = () => {
        closeModal('friends-drawer');
        openChatTab(dmKey(st.self.uid, b.dataset.frDm));
      };
    });
    box.querySelectorAll('[data-fr-poke]').forEach((b) => {
      b.onclick = () => openPokeModal(b.dataset.frPoke);
    });
    box.querySelectorAll('[data-fr-rm]').forEach((b) => {
      b.onclick = () => {
        const uid = b.dataset.frRm;
        const name = b.dataset.frRmName || 'this friend';
        showQuickDialog({
          title: 'Remove friend',
          danger: true,
          confirmLabel: 'Remove',
          bodyHtml: `<div class="muted-sm">Remove <strong>${esc(name)}</strong> from your friends list?</div>`,
          onConfirm: () => send({ type: 'friend:remove', target_uid: uid }),
        });
      };
    });
  }

  // ---------- Profile & Identity Modals ----------
  function getUserTierRank(u) {
    if (!u) return 0;
    const roles = Array.isArray(u.roles) ? u.roles.map(String) : [];
    const p = u.permissions || {};
    if (p.owner || p.admin || u.is_vip_plus || roles.includes('324')) return 2;
    if (u.is_vip || roles.includes('320')) return 1;
    return 0;
  }

  function getCosmeticTier(bucket, id) {
    const cfg = st.serverConfig?.cosmetic_tiers || {};
    const def = CAT.DEFAULT_COSMETIC_TIERS || {};
    return cfg[bucket]?.[String(id)] || def[bucket]?.[String(id)] || 'free';
  }

  function canUseCosmetic(u, bucket, id) {
    const req = getCosmeticTier(bucket, id);
    const need = (CAT.TIER_RANK?.[req] ?? 0);
    return getUserTierRank(u) >= need;
  }

  function tierOrder(bucket, id) {
    const req = getCosmeticTier(bucket, id);
    return req === 'vip' ? 1 : (req === 'vip_plus' ? 2 : 0);
  }
  function tierBadgeHtml(bucket, id) {
    const req = getCosmeticTier(bucket, id);
    if (req === 'free') return '';
    return `<span class="tier-badge ${esc(req)}">${req === 'vip_plus' ? 'VIP+' : 'VIP'}</span>`;
  }

  function renderBannerMediaPickers() {
    const bfx = window.DLP_BANNER_FX;
    const d = st.profileDraft;
    if (!bfx || !d) return;

    const tab = st.bnMediaTab === 'fx' ? 'fx' : 'bg';
    document.querySelectorAll('#bn-tab-bar [data-bn-tab]').forEach((b) => b.classList.toggle('active', b.dataset.bnTab === tab));
    $('bn-bg-pane')?.classList.toggle('hidden', tab !== 'bg');
    $('bn-fx-pane')?.classList.toggle('hidden', tab !== 'fx');

    // Swatch boxes showing actual artworks, scenes, and matte gradients
    const bgGrid = $('banner-presets');
    if (bgGrid) {
      bgGrid.innerHTML = bfx.presets.map((p) => {
        const bgCss = p.img
          ? `background-image:url('${esc(p.img)}');background-size:cover;background-position:center;`
          : `background:${p.css};`;
        return `<button type="button" class="bn-swatch ${d.banner_value === p.id ? 'active' : ''}" data-bpreset="${esc(p.id)}" title="${esc(p.label)}" aria-label="${esc(p.label)}" style="${bgCss}"></button>`;
      }).join('');
      bgGrid.querySelectorAll('[data-bpreset]').forEach((b) => {
        b.onclick = () => {
          if (!st.profileDraft) return;
          st.profileDraft.banner_value = b.dataset.bpreset;
          bgGrid.querySelectorAll('.bn-swatch').forEach((x) => x.classList.toggle('active', x === b));
          renderProfilePreview();
        };
      });
    }

    // Live animated effect cards rendered only when the Effects tab is open (saves GPU when on Backgrounds!)
    const fxGrid = $('fx-picker-grid');
    if (fxGrid && tab === 'fx') {
      const cat = st.bnFxCat || 'all';
      document.querySelectorAll('#fx-cat-tabs [data-fx-cat]').forEach((b) => b.classList.toggle('active', b.dataset.fxCat === cat));
      const bgStyle = safeBannerBgStyle(d.banner_value);
      const curFx = d.banner_effect || 'none';
      const items = bfx.effects
        .filter((e) => cat === 'all' || e.id === 'none' || e.cat === cat)
        .sort((a, b) => tierOrder('banner_fx', a.id) - tierOrder('banner_fx', b.id));
      fxGrid.innerHTML = items.map((fx) => {
        const locked = !canUseCosmetic(st.self, 'banner_fx', fx.id);
        const badge = tierBadgeHtml('banner_fx', fx.id);
        return `<button type="button" class="fx-card ${curFx === fx.id ? 'active' : ''}${locked ? ' is-tier-locked' : ''}" data-pick-fx="${esc(fx.id)}">`
          + `<span class="fx-card-stage" style="${bgStyle}"><span class="hc-fx-layer fx-${esc(fx.id)}">${bfx.buildFxHtml(fx.id, { compact: true })}</span></span>`
          + `<span class="fx-card-meta"><span class="fx-card-name">${esc(fx.label)}</span>${badge}</span>`
          + `</button>`;
      }).join('');
      window.DLP_BANNER_FX?.scan?.(fxGrid);
      fxGrid.querySelectorAll('[data-pick-fx]').forEach((b) => {
        b.onclick = () => {
          if (!st.profileDraft) return;
          const fxId = b.dataset.pickFx;
          if (!canUseCosmetic(st.self, 'banner_fx', fxId)) {
            const req = getCosmeticTier('banner_fx', fxId);
            toast(`Requires ${req === 'vip_plus' ? 'VIP+' : 'VIP'} to use this effect.`);
            return;
          }
          st.profileDraft.banner_effect = fxId;
          fxGrid.querySelectorAll('.fx-card').forEach((x) => x.classList.toggle('active', x === b));
          renderProfilePreview();
        };
      });
    }
  }

  function renderStyleCardGrid() {
    const grid = $('st-card-grid');
    const d = st.profileDraft;
    if (!grid || !d) return;
    const bucket = st.stTargetBucket === 'bio_style'
      ? 'bio_style'
      : (st.stTargetBucket === 'tagline_style' ? 'tagline_style' : 'name_style');
    const cat = st.stActiveCat || 'font';
    const curObj = d[bucket] || {};
    const isBio = bucket === 'bio_style';
    const sampleText = isBio
      ? (String(d.bio || '').trim().slice(0, 48) || 'Sample bio text')
      : bucket === 'tagline_style'
        ? (String(d.tagline || '').trim() || 'Sample tagline')
        : (d.nickname || 'Player');
    const list = cat === 'font' ? CAT.TEXT_FONTS
      : cat === 'effect' ? CAT.TEXT_EFFECTS
        : cat === 'color' ? CAT.TEXT_COLORS
          : CAT.TEXT_ANIMS;
    const tagLabel = cat === 'font' ? 'Font' : cat === 'effect' ? 'Effect' : cat === 'color' ? 'Color' : 'Anim';
    const selectedVal = String(curObj[cat] || (cat === 'font' ? 'default' : cat === 'color' ? '#f2f3f5' : 'none'));

    const sortedList = [...list].sort((a, b) => tierOrder(cat, a[0]) - tierOrder(cat, b[0]));

    grid.innerHTML = sortedList.map(([val, label]) => {
      // On Fonts/Colors/Effects/Anims cards, showcase each option clearly without conflicting overrides
      const previewStyle = cat === 'font'
        ? { font: val, color: curObj.color || '#f2f3f5' }
        : cat === 'color'
          ? { font: curObj.font || 'default', color: val }
          : cat === 'effect'
            ? { font: curObj.font || 'default', effect: val, color: curObj.color || '#4ade80' }
            : { font: curObj.font || 'default', color: curObj.color || '#f2f3f5', anim: val };
      const sa = styleAttrs(previewStyle);
      const locked = !canUseCosmetic(st.self, cat, val);
      const badge = tierBadgeHtml(cat, val);
      const act = selectedVal === String(val) ? ' active' : '';
      const dot = cat === 'color'
        ? `<span class="row-gap-sm">${badge}<span class="st-card-dot" style="background:${esc(val)};"></span></span>`
        : (badge || `<span class="st-card-tag">${tagLabel}</span>`);
      return `<button type="button" class="st-card${act}${locked ? ' is-tier-locked' : ''}" data-st-val="${esc(val)}">`
        + `<span class="st-card-stage"><span class="st-card-sample${isBio ? ' is-bio' : ''} ${sa.cls}" style="${sa.css}">${styledTextInnerHtml(sampleText, previewStyle)}</span></span>`
        + `<span class="st-card-meta"><span class="st-card-name">${esc(label)}</span>${dot}</span>`
        + `</button>`;
    }).join('');

    grid.querySelectorAll('.st-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!st.profileDraft) return;
        const val = btn.dataset.stVal;
        if (!canUseCosmetic(st.self, cat, val)) {
          const req = getCosmeticTier(cat, val);
          toast(`Requires ${req === 'vip_plus' ? 'VIP+' : 'VIP'} to use this ${tagLabel.toLowerCase()}.`);
          return;
        }
        st.profileDraft[bucket] = st.profileDraft[bucket] || {};
        st.profileDraft[bucket][cat] = val;
        renderProfilePreview();
      });
    });
  }

  function startInlineRename() {
    const tree = $('channel-tree');
    if (!tree || tree.querySelector('.inline-rename-in')) return;
    const selUsers = [...st.selectedItems].filter((k) => k.startsWith('u:')).map((k) => k.slice(2));
    const selChs = [...st.selectedItems].filter((k) => k.startsWith('ch:')).map((k) => k.slice(3));
    const perms = myPerms();

    // User selected -> rename self inline, or force-rename dialog for staff
    if (selUsers.length === 1 && selChs.length === 0) {
      const uid = selUsers[0];
      if (uid === st.self?.uid) {
        const row = findUserRowEl(uid);
        const nameEl = row?.querySelector('.u-name');
        if (!nameEl) return;
        const orig = st.self.nickname || '';
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'inline-rename-in';
        inp.value = orig;
        inp.maxLength = 32;
        nameEl.replaceWith(inp);
        inp.focus();
        inp.select();
        let done = false;
        const finish = (save) => {
          if (done) return;
          done = true;
          const next = inp.value.trim();
          if (save && next && next !== orig) send({ type: 'profile:update', patch: { nickname: next } });
          else renderTree();
        };
        inp.onclick = (ev) => ev.stopPropagation();
        inp.ondblclick = (ev) => ev.stopPropagation();
        inp.onkeydown = (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') finish(true);
          else if (ev.key === 'Escape') finish(false);
        };
        inp.onblur = () => finish(true);
        return;
      }
      if (perms.forceRename || perms.manageRoles || perms.admin || perms.owner) {
        openForceRenameDialog(uid);
      }
      return;
    }

    // Channel selected -> inline rename if permitted
    const chId = selChs.length === 1 ? selChs[0] : st.selectedChannelId;
    if (!chId) return;
    const ch = st.channels.find((c) => c.id === chId);
    if (!ch) return;
    const isTempOwner = Boolean(ch.is_temp && ch.temp_owner_uid === st.self?.uid);
    const canEdit = isTempOwner || Boolean(perms.manageChannels || perms.admin || perms.owner);
    if (!canEdit) return;
    const row = tree.querySelector(`[data-ch-id="${CSS.escape(String(chId))}"]`);
    const target = row?.querySelector('.ch-vec-wrap, .ch-name, .cat-vec-wrap, .cat-art') || row;
    if (!target) return;
    const orig = ch.name || '';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'inline-rename-in';
    inp.value = orig;
    inp.maxLength = 64;
    if (target === row) { row.textContent = ''; row.appendChild(inp); }
    else target.replaceWith(inp);
    inp.focus();
    inp.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const next = inp.value.trim();
      if (save && next && next !== orig) {
        if (ch.is_temp) send({ type: 'temp:update', channel_id: ch.id, name: next });
        else send({ type: 'admin:channel_update', id: ch.id, patch: { name: next } });
      } else {
        renderTree();
      }
    };
    inp.onclick = (ev) => ev.stopPropagation();
    inp.ondblclick = (ev) => ev.stopPropagation();
    inp.onkeydown = (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') finish(true);
      else if (ev.key === 'Escape') finish(false);
    };
    inp.onblur = () => finish(true);
  }

  function populateStyleSelect(selId, pairs, currentVal) {
    const sel = $(selId);
    if (!sel) return;
    sel.innerHTML = pairs.map(([val, lbl]) => `<option value="${esc(val)}">${esc(lbl)}</option>`).join('');
    sel.value = currentVal || pairs[0][0];
  }

  function renderProfilePreview() {
    const box = $('prof-live-preview');
    const d = st.profileDraft;
    if (!box || !d) return;
    box.innerHTML = buildHoverCardHtml(d, { interactive: false });
    window.DLP_BANNER_FX?.scan?.(box);
    if ($('prof-av-lg')) {
      $('prof-av-lg').classList.toggle('is-hero-av', isHeroAv(d));
      $('prof-av-lg').innerHTML = `${avatarInnerHtml(d)}<span class="verified-badge">${UI_SVG.check}</span>`;
    }
    if ($('prof-tagline-cnt')) $('prof-tagline-cnt').textContent = `${String(d.tagline || '').length} / 32`;
    if ($('prof-bio-cnt')) $('prof-bio-cnt').textContent = `${String(d.bio || '').length} / 140`;
    const noBgChk = $('prof-av-nobg-chk');
    if (noBgChk) {
      const canVip = getUserTierRank(st.self) >= 1;
      noBgChk.checked = canVip && Boolean(d.avatar_nobg);
      noBgChk.disabled = !canVip;
      $('prof-av-nobg-row')?.classList.toggle('is-locked', !canVip);
    }
    renderStyleCardGrid();
    updateProfDirtyBar();
  }

  function updateProfDirtyBar() {
    const bar = $('prof-unsaved-bar');
    if (!bar || !st.profileDraft) return;
    const dirty = JSON.stringify(st.profileDraft) !== st.profSnapshotJson;
    bar.classList.toggle('hidden', !dirty);
  }

  const USER_ROLE_ORDER = [
    { id: '72', label: 'Owner' },
    { id: '15', label: 'Server-Admin' },
    { id: '113', label: 'DEV' },
    { id: '112', label: 'Rank-Admin' },
    { id: '111', label: 'Rank-Helper' },
    { id: '106', label: 'Host' },
    { id: '320', label: 'VIP' },
  ];
  const DEADLOCK_RANK_ORDER = ['66', '65', '64', '63', '62', '61', '60', '59', '58', '57', '56'];

  function renderUsersPane() {
    const box = $('users-list');
    const onlineBadge = $('usr-online-cnt');
    const activeTab = st.frDrawerTab || 'users';
    $('users-pane')?.classList.toggle('hidden', activeTab !== 'users');
    $('friends-pane')?.classList.toggle('hidden', activeTab !== 'friends');
    document.querySelectorAll('#fr-drawer-tabs [data-frd-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.frdTab === activeTab);
    });

    const isAdm = isAdmin();
    const q = ($('fr-search')?.value || '').trim().toLowerCase();
    const allUsers = [...st.users.values()].filter((u) => u && !isUserBot(u));
    const onlineUsers = allUsers.filter((u) => st.online.has(u.uid));
    if (onlineBadge) onlineBadge.textContent = String(onlineUsers.length);
    if (!box) return;

    const visible = (isAdm ? allUsers : onlineUsers).filter((u) => {
      if (!q) return true;
      return String(u.nickname || '').toLowerCase().includes(q)
        || String(u.friend_code || '').toLowerCase().includes(q);
    });

    const roleGroupOf = (u) => {
      if (!st.online.has(u.uid)) return { key: 'offline', label: 'Offline', order: 999 };
      const rids = Array.isArray(u.roles) ? u.roles.map(String) : [];
      for (let i = 0; i < USER_ROLE_ORDER.length; i++) {
        if (rids.includes(USER_ROLE_ORDER[i].id)) {
          return { key: USER_ROLE_ORDER[i].id, label: USER_ROLE_ORDER[i].label, order: i };
        }
      }
      return { key: 'normal', label: 'Players', order: USER_ROLE_ORDER.length };
    };
    const rankScoreOf = (u) => {
      const rids = Array.isArray(u.roles) ? u.roles.map(String) : [];
      const rankId = String(u.steam_rank_sgid || '');
      let best = 999;
      for (const id of [rankId, ...rids]) {
        const idx = DEADLOCK_RANK_ORDER.indexOf(id);
        if (idx >= 0 && idx < best) best = idx;
      }
      return best;
    };

    const groups = new Map();
    for (const u of visible) {
      const g = roleGroupOf(u);
      if (!groups.has(g.key)) groups.set(g.key, { ...g, items: [] });
      groups.get(g.key).items.push(u);
    }
    const sortedGroups = [...groups.values()].sort((a, b) => a.order - b.order);
    if (!sortedGroups.length) {
      box.innerHTML = `<div class="fr-empty"><div class="strong-sm">No users found</div><div class="muted-xs">${q ? 'Try a different search' : 'No one online right now'}</div></div>`;
      return;
    }

    box.innerHTML = sortedGroups.map((g) => {
      g.items.sort((a, b) => {
        const rd = rankScoreOf(a) - rankScoreOf(b);
        if (rd !== 0) return rd;
        return String(a.nickname || '').localeCompare(String(b.nickname || ''));
      });
      const rows = g.items.map((rawU) => {
        const u = (rawU.uid === st.self?.uid && st.self) ? { ...rawU, ...st.self } : rawU;
        const pres = st.online.get(u.uid);
        const isOnline = Boolean(pres);
        const rawSt = isOnline ? String(pres.status_mode || pres.status || 'online').toLowerCase() : 'offline';
        const dotCls = rawSt === 'dnd' ? 'dnd' : (rawSt === 'afk' || rawSt === 'away' || rawSt === 'idle') ? 'afk' : isOnline ? 'online' : 'offline';
        const stLabel = dotCls === 'dnd' ? 'Do not disturb' : dotCls === 'afk' ? 'Away' : isOnline ? 'Online' : 'Offline';
        const ch = pres?.channel_id ? st.channels.find((c) => c.id === pres.channel_id) : null;
        return `<div class="fr-row ${isOnline ? '' : 'is-offline'}" data-usr-row="${esc(u.uid)}">
          <div class="usr-row-main">
            <span class="fr-av sm ${isHeroAv(u) ? 'is-hero-av' : ''}">${avatarInnerHtml(u)}<span class="fr-dot ${dotCls}" aria-hidden="true"></span></span>
            <span class="fr-meta">
              <span class="fr-name-line">${powerIconBehindName(u)}<span class="fr-name truncate" dir="auto">${esc(u.nickname)}</span></span>
              <span class="fr-sub truncate">${ch ? esc(chDisplayName(ch)) : stLabel}</span>
            </span>
          </div>
          <span class="sg-strip">${userBadgeStripHtml(u)}</span>
        </div>`;
      }).join('');
      return `<div class="fr-group">
        <div class="fr-sec-hdr"><span>${esc(g.label)}</span><span class="fr-sec-cnt tabular">${g.items.length}</span></div>
        ${rows}
      </div>`;
    }).join('');

    box.querySelectorAll('[data-usr-row]').forEach((el) => {
      const uid = el.dataset.usrRow;
      el.onmouseenter = () => scheduleHoverCard(el, uid);
      el.onmouseleave = scheduleHideHoverCard;
      el.oncontextmenu = (e) => openUserCtx(e, uid);
      el.onmousedown = (e) => {
        if (e.button === 1) e.preventDefault();
      };
      el.onauxclick = (e) => {
        if (e.button === 1) {
          e.preventDefault();
          openConnInfoModal(uid);
        }
      };
    });
  }

  const THEME_STORAGE_KEY = 'dlp_theme';
  const APP_THEMES = [
    { id: 'slate', label: 'Slate', sw: ['#202225', '#292b2f', '#2f3136'], vipPlus: false },
    { id: 'midnight', label: 'Midnight', sw: ['#0c0d10', '#121318', '#14161b'], vipPlus: false },
    { id: 'oled', label: 'OLED', sw: ['#000000', '#070709', '#040406'], vipPlus: true },
    { id: 'nord', label: 'Nord', sw: ['#232831', '#292f3a', '#2e3440'], vipPlus: true },
    { id: 'catppuccin', label: 'Catppuccin', sw: ['#181825', '#1e1e2e', '#232436'], vipPlus: true },
    { id: 'tokyo', label: 'Tokyo Night', sw: ['#16161e', '#1a1b26', '#1f2335'], vipPlus: true },
    { id: 'dracula', label: 'Dracula', sw: ['#1e1f29', '#232530', '#282a36'], vipPlus: true },
    { id: 'everforest', label: 'Everforest', sw: ['#1e2326', '#252c2f', '#2b3339'], vipPlus: true },
    { id: 'gruvbox', label: 'Gruvbox', sw: ['#1d2021', '#242322', '#282828'], vipPlus: true },
    { id: 'rosepine', label: 'Rosé Pine', sw: ['#151320', '#191724', '#1f1d2e'], vipPlus: true },
    { id: 'crimson', label: 'Crimson', sw: ['#140e10', '#1a1114', '#211519'], vipPlus: true },
    { id: 'tealdusk', label: 'Teal Dusk', sw: ['#0e171a', '#121e22', '#162429'], vipPlus: true },
  ];
  function currentAppThemeId() {
    let saved = 'slate';
    try { saved = localStorage.getItem(THEME_STORAGE_KEY) || 'slate'; } catch {}
    return APP_THEMES.some((t) => t.id === saved) ? saved : 'slate';
  }
  function canUseVipPlusThemes() {
    return getUserTierRank(st.self) >= 2;
  }
  function renderThemeGrid() {
    const grid = $('prof-theme-grid');
    if (!grid) return;
    const cur = currentAppThemeId();
    const unlocked = canUseVipPlusThemes();
    grid.innerHTML = APP_THEMES.map((t) => {
      const active = t.id === cur;
      const locked = t.vipPlus && !unlocked;
      return `<button type="button" class="theme-card${active ? ' active' : ''}${locked ? ' is-locked' : ''}" data-theme-opt="${esc(t.id)}" aria-pressed="${active ? 'true' : 'false'}">
        <span class="theme-swatch" aria-hidden="true">
          <span style="background:${t.sw[0]}"></span>
          <span style="background:${t.sw[1]}"></span>
          <span style="background:${t.sw[2]}"></span>
        </span>
        <span class="theme-card-meta">
          <span class="strong-xs">${esc(t.label)}</span>
          ${t.vipPlus ? '<span class="tier-badge vip_plus">VIP+</span>' : `<span class="muted-xs mono-xs">${t.sw[2]}</span>`}
        </span>
      </button>`;
    }).join('');
    grid.querySelectorAll('[data-theme-opt]').forEach((b) => {
      b.addEventListener('click', () => {
        const meta = APP_THEMES.find((x) => x.id === b.dataset.themeOpt);
        if (!meta) return;
        if (meta.vipPlus && !canUseVipPlusThemes()) {
          toast('Requires VIP+ to use this theme.');
          return;
        }
        applyAppTheme(meta.id, true);
      });
    });
  }
  function applyAppTheme(theme, persist = false, enforceTier = false) {
    let meta = APP_THEMES.find((t) => t.id === theme) || APP_THEMES[0];
    if (enforceTier && meta.vipPlus && !canUseVipPlusThemes()) meta = APP_THEMES[0];
    if (meta.id === 'slate') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = meta.id;
    syncPopoutTheme();
    if (persist) {
      try { localStorage.setItem(THEME_STORAGE_KEY, meta.id); } catch {}
    }
    if (st.profActiveSec === 'theme') renderThemeGrid();
  }
  applyAppTheme(currentAppThemeId(), false, false);

  function switchProfileSection(sec) {
    const secs = ['main', 'media', 'style', 'theme', 'heroes', 'matches', 'privacy', 'account'];
    const mapped = (sec === 'vip' || sec === 'identity') ? 'account' : sec;
    const target = secs.includes(mapped) ? mapped : 'main';
    st.profActiveSec = target;
    document.querySelectorAll('#prof-nav [data-prof-sec]').forEach((b) => {
      b.classList.toggle('active', b.dataset.profSec === target);
    });
    secs.forEach((s) => $(`prof-sec-${s}`)?.classList.toggle('hidden', s !== target));
    if (target === 'account') renderAuthModalAccountState();
    if (target === 'theme') renderThemeGrid();
    if (target === 'matches') window.dispatchEvent(new CustomEvent('dlp-profile-matches-open'));
  }

  function openProfileModal(tab = 'main') {
    const u = st.self || {
      uid: st.identity?.uid || 'local',
      nickname: st.identity?.nickname || 'Player',
      bio: '',
      avatar_kind: 'hero',
      avatar_value: '47',
      avatar_nobg: false,
      banner_value: BANNER_PRESETS[0],
      banner_effect: 'none',
      status_mode: st.uiPrefs?.defaultStatus || 'online',
      roles: [],
      fav_friends: [],
      name_style: {},
      tagline_style: {},
      bio_style: {},
      is_vip: false,
    };
    const makeDraft = () => ({
      ...u,
      status_mode: u.status_mode || (st.afk ? 'afk' : (st.uiPrefs?.defaultStatus || 'online')),
      roles: [...(u.roles || [])],
      fav_friends: [...(u.fav_friends || [])],
      name_style: { ...(u.name_style || {}) },
      tagline_style: { ...(u.tagline_style || {}) },
      bio_style: { ...(u.bio_style || {}) },
    });
    st.profileDraft = makeDraft();
    st.profSnapshotJson = JSON.stringify(st.profileDraft);

    if ($('prof-name-lbl')) $('prof-name-lbl').textContent = u.nickname || 'Player';
    if ($('prof-name-in')) $('prof-name-in').value = u.nickname || 'Player';
    if ($('btn-prof-copy-code')) $('btn-prof-copy-code').textContent = st.self?.friend_code || st.identity?.website_friend_code || (u.uid || '').slice(0, 12);
    if ($('prof-tagline-in')) $('prof-tagline-in').value = u.tagline || '';
    if ($('prof-bio-in')) $('prof-bio-in').value = u.bio || '';
    if ($('prof-id-uid')) $('prof-id-uid').textContent = st.identity?.uid || u.uid || '—';
    if ($('prof-id-summary')) {
      const tsStr = st.identity?.source === 'ts3' ? 'TS3 identity linked' : 'Standalone Ed25519 UID';
      const stStr = st.identity?.steam_id || u.steam_id ? `SteamID64: ${st.identity?.steam_id || u.steam_id}` : 'SteamID64 not linked';
      $('prof-id-summary').textContent = `${tsStr} · ${stStr}`;
    }

    document.querySelectorAll('#prof-status-pills [data-status]').forEach((b) => {
      b.classList.toggle('active', b.dataset.status === st.profileDraft.status_mode);
      b.onclick = () => {
        if (!st.profileDraft) return;
        st.profileDraft.status_mode = b.dataset.status;
        document.querySelectorAll('#prof-status-pills [data-status]').forEach((x) => x.classList.toggle('active', x === b));
        updateProfDirtyBar();
      };
    });

    const secMap = { customize: 'main', main: 'main', media: 'media', style: 'style', heroes: 'heroes', matches: 'matches', privacy: 'privacy', account: 'account', vip: 'account', identity: 'account' };
    switchProfileSection(secMap[tab] || 'main');
    const priv = u.privacy || {};
    if ($('priv-dm')) $('priv-dm').value = priv.dm || 'everyone';
    if ($('priv-fr')) $('priv-fr').value = priv.friendReq || 'everyone';
    if ($('priv-poke')) $('priv-poke').value = priv.poke || 'friends';
    try { $('priv-mute-poke')?.classList.toggle('on', localStorage.getItem('dlp_mute_poke_snd') === '1'); } catch {}

    // Hero PFP picker (38 Hero icons)
    const pfpGrid = $('pfp-picker-grid');
    if (pfpGrid) {
      pfpGrid.innerHTML = CAT.HERO_IDS.map((hid) => {
        const uri = iconUri(hid);
        if (!uri) return '';
        const active = st.profileDraft.avatar_kind === 'hero' && String(st.profileDraft.avatar_value) === String(hid);
        return `<button type="button" class="pfp-opt ${active ? 'active' : ''}" data-pick-hero="${esc(hid)}" title="${esc(CAT.GROUP_NAMES[hid] || hid)}"><img src="${esc(uri)}" alt="" /></button>`;
      }).join('');
      pfpGrid.querySelectorAll('[data-pick-hero]').forEach((b) => {
        b.onclick = () => {
          st.profileDraft.avatar_kind = 'hero';
          st.profileDraft.avatar_value = b.dataset.pickHero;
          pfpGrid.querySelectorAll('.pfp-opt').forEach((x) => x.classList.toggle('active', x === b));
          renderProfilePreview();
        };
      });
    }

    // Banner visual swatches (30 backgrounds) + live animated effect cards (50 effects)
    renderBannerMediaPickers();

    // Visual style card grid tabs & initial render
    st.stTargetBucket = st.stTargetBucket || 'name_style';
    st.stActiveCat = st.stActiveCat || 'font';
    document.querySelectorAll('#st-target-tabs [data-st-target]').forEach((b) => b.classList.toggle('active', b.dataset.stTarget === st.stTargetBucket));
    document.querySelectorAll('#st-cat-tabs [data-st-cat]').forEach((b) => b.classList.toggle('active', b.dataset.stCat === st.stActiveCat));
    renderStyleCardGrid();

    // My Hero Roles (dynamic from server_config hero_cap_free / hero_cap_vip + live filter)
    const isVip = Boolean(u.is_vip || userHasRole(u, '320'));
    const freeHeroCap = Number(st.serverConfig?.hero_cap_free ?? 3);
    const vipHeroCap = Number(st.serverConfig?.hero_cap_vip ?? 6);
    const maxHeroes = isVip ? vipHeroCap : freeHeroCap;
    const renderHeroChips = () => {
      const q = ($('prof-hero-search')?.value || '').trim().toLowerCase();
      const myH = st.profileDraft.roles.filter((r) => CAT.HERO_IDS.includes(String(r)));
      if ($('my-hero-cap')) $('my-hero-cap').textContent = `${myH.length} / ${maxHeroes}${isVip ? ' (VIP)' : ''}`;
      const grid = $('my-hero-roles-grid');
      if (!grid) return;
      grid.innerHTML = CAT.HERO_IDS.filter((hid) => {
        if (!q) return true;
        return String(CAT.GROUP_NAMES[hid] || hid).toLowerCase().includes(q);
      }).map((hid) => {
        const on = myH.includes(String(hid));
        return `<button type="button" class="sg-toggle-chip ${on ? 'assigned' : ''}" data-my-hero="${esc(hid)}">${roleIconAndEmojiHtml(hid, 14)}${esc(CAT.GROUP_NAMES[hid] || hid)}</button>`;
      }).join('');
      grid.querySelectorAll('[data-my-hero]').forEach((b) => {
        b.onclick = () => {
          const hid = b.dataset.myHero;
          const idx = st.profileDraft.roles.indexOf(hid);
          if (idx >= 0) st.profileDraft.roles.splice(idx, 1);
          else {
            const curCnt = st.profileDraft.roles.filter((r) => CAT.HERO_IDS.includes(String(r))).length;
            if (curCnt >= maxHeroes) { toast(`Max ${maxHeroes} hero roles${isVip ? '' : ` (VIP gets ${vipHeroCap})`}.`); return; }
            st.profileDraft.roles.push(hid);
          }
          renderHeroChips();
          renderProfilePreview();
        };
      });
    };
    const heroSearch = $('prof-hero-search');
    if (heroSearch) {
      heroSearch.value = '';
      heroSearch.oninput = renderHeroChips;
    }
    renderHeroChips();

    // Favorite Friends (up to 3)
    const renderFavPicker = () => {
      const box = $('fav-friends-picker');
      if (!box) return;
      box.innerHTML = st.friends.map((fid) => {
        const fu = st.users.get(fid) || { uid: fid, nickname: fid };
        const on = st.profileDraft.fav_friends.includes(fid);
        return `<button type="button" class="sg-toggle-chip ${on ? 'assigned' : ''}" data-fav-uid="${esc(fid)}">${esc(fu.nickname)}</button>`;
      }).join('') || '<span class="muted-xs">Add friends first to pin favorites.</span>';
      box.querySelectorAll('[data-fav-uid]').forEach((b) => {
        b.onclick = () => {
          const fid = b.dataset.favUid;
          const idx = st.profileDraft.fav_friends.indexOf(fid);
          if (idx >= 0) st.profileDraft.fav_friends.splice(idx, 1);
          else {
            if (st.profileDraft.fav_friends.length >= 3) { toast('Up to 3 favorite friends.'); return; }
            st.profileDraft.fav_friends.push(fid);
          }
          renderFavPicker();
          renderProfilePreview();
        };
      });
    };
    renderFavPicker();
    renderProfilePreview();
    openModal('profile-modal');
  }

  function getOrCreateRecoveryCode() {
    const uid = st.identity?.uid || 'local';
    const map = loadJsonStorage(REC_CODE_KEY, {});
    // Never persist plaintext recovery codes in localStorage; keep only in-memory for the current session.
    if (st._sessionRecoveryCodes?.[uid]) return st._sessionRecoveryCodes[uid];
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const seg = (i) => [...bytes.slice(i, i + 4)].map((b) => chars[b % chars.length]).join('');
    const code = `DLP-REC-${seg(0)}-${seg(4)}-${seg(8)}`;
    st._sessionRecoveryCodes = st._sessionRecoveryCodes || {};
    st._sessionRecoveryCodes[uid] = code;
    map[uid] = { generated: true, at: Date.now() };
    saveJsonStorage(REC_CODE_KEY, map);
    send({ type: 'auth:register_recovery', recoveryCode: code });
    return code;
  }

  function renderAuthModalAccountState() {
    const curUid = st.self?.uid || st.identity?.uid || '—';
    const curName = st.self?.nickname || st.identity?.nickname || '—';
    if ($('my-uid-val')) $('my-uid-val').textContent = curUid;
    if ($('prof-id-uid')) $('prof-id-uid').textContent = curUid;
    if ($('my-acct-name')) $('my-acct-name').textContent = curName;
    if ($('acct-name-in') && document.activeElement !== $('acct-name-in')) $('acct-name-in').value = curName;
    const hasPw = Boolean(st.self?.has_password);
    for (const bid of ['id-pw-badge', 'acct-pw-badge']) {
      const badge = $(bid);
      if (badge) {
        badge.textContent = hasPw ? 'PASSWORD SET' : 'NO PASSWORD';
        badge.className = hasPw ? 'badge-green' : 'badge-amber';
      }
    }
    const dlpBadge = $('dlp-link-badge');
    const isLinked = Boolean(st.self?.website_linked || (st.self?.roles || []).includes('323'));
    if (dlpBadge) {
      dlpBadge.textContent = isLinked ? 'DLP LINKED' : 'NOT LINKED';
      dlpBadge.className = isLinked ? 'badge-green' : 'badge-amber';
    }
    if ($('btn-ts-logout')) $('btn-ts-logout').classList.toggle('hidden', !isLinked);
    const listEl = $('id-keys-list');
    if (listEl) {
      const keys = Array.isArray(st.userKeys) ? st.userKeys : [];
      if (!keys.length) {
        listEl.innerHTML = '<div class="muted-xs">No device keys loaded.</div>';
      } else {
        listEl.innerHTML = keys.map((k) => {
          const isCur = Boolean(st.authPublicKey && k.public_key === st.authPublicKey);
          const fpShort = String(k.fingerprint || k.public_key || '').slice(0, 12);
          return `<div class="id-key-row">
            <div class="stack-xs" style="min-width:0;">
              <div class="row-gap-sm"><strong class="strong-xs truncate">${esc(k.label || 'Device')}</strong>${isCur ? '<span class="badge-green">THIS DEVICE</span>' : ''}</div>
              <span class="mono-xs muted-xs">${esc(fpShort)}…</span>
            </div>
            ${!isCur && keys.length > 1 ? `<button type="button" class="btn btn-danger btn-xs" data-revoke-key="${esc(k.public_key)}">Revoke</button>` : ''}
          </div>`;
        }).join('');
        listEl.querySelectorAll('[data-revoke-key]').forEach((btn) => {
          btn.onclick = () => send({ type: 'auth:revoke_key', public_key: btn.dataset.revokeKey });
        });
      }
    }
  }

  function showInlineAuthError(elId, message) {
    const el = elId ? $(elId) : null;
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('hidden', !message);
  }

  function submitPasswordLogin(nickname, password, errElId) {
    const name = String(nickname || '').trim();
    const pw = String(password || '');
    if (!name || !pw) {
      showInlineAuthError(errElId, 'Enter both your account name and password.');
      return;
    }
    showInlineAuthError(errElId, '');
    st.pendingLogin = { nickname: name, password: pw, errElId };
    st.createRandomName = false;
    connectWs();
  }

  function openAuthModal() {
    renderAuthModalAccountState();
    if ($('in-steam-id')) $('in-steam-id').value = st.identity?.steam_id || st.self?.steam_id || '';
    if ($('my-rec-val')) $('my-rec-val').textContent = 'DLP-REC-••••-••••-••••';
    if ($('in-rec-login')) $('in-rec-login').value = '';
    showInlineAuthError('id-pw-err', '');
    showInlineAuthError('pw-login-err', '');
    if ($('in-new-pw')) $('in-new-pw').value = '';
    if (st.connected) send({ type: 'auth:list_keys' });
    openModal('auth-modal');
  }

  // ---------- Server Management (6-Tab Desktop Admin Modal) ----------
  function getRoleDisplayName(roleId) {
    const r = st.roles.find((x) => String(x.id) === String(roleId));
    return r?.name || CAT.GROUP_NAMES[String(roleId)] || `Role #${roleId}`;
  }

  function renderChPermOverrides() {
    const roleSel = $('cm-perm-role');
    const matrix = $('cm-perm-matrix');
    const chipsBox = $('cm-perm-chips');
    if (!roleSel || !matrix || !chipsBox) return;

    const allRoleIds = [...new Set([
      ...CAT.POWER_IDS,
      ...st.roles.map((r) => String(r.id)),
    ])];
    roleSel.innerHTML = allRoleIds.map((rid) => `<option value="${esc(rid)}">${esc(getRoleDisplayName(rid))} (#${esc(rid)})</option>`).join('');
    if (!allRoleIds.includes(String(st.cmPermRoleId))) st.cmPermRoleId = allRoleIds[0] || '17';
    roleSel.value = String(st.cmPermRoleId);

    const activeRid = String(st.cmPermRoleId);
    const getMode = (permKey) => {
      const found = st.cmDraftOverrides.find((o) => String(o.role_id) === activeRid && o.perm_key === permKey);
      return found ? found.mode : 'inherit';
    };
    const setMode = (permKey, mode) => {
      st.cmDraftOverrides = st.cmDraftOverrides.filter((o) => !(String(o.role_id) === activeRid && o.perm_key === permKey));
      if (mode === 'allow' || mode === 'deny') {
        st.cmDraftOverrides.push({ role_id: activeRid, perm_key: permKey, mode });
      }
      renderChPermOverrides();
    };

    matrix.innerHTML = CH_OVERRIDE_PERMS.map((pd) => {
      const mode = getMode(pd.key);
      return `<div class="tri-row">
        <span class="strong-xs">${esc(pd.label)}</span>
        <div class="tri-seg">
          <button type="button" class="tri-btn ${mode === 'inherit' ? 'is-inherit' : ''}" data-ov-perm="${esc(pd.key)}" data-ov-mode="inherit">Inherit</button>
          <button type="button" class="tri-btn ${mode === 'allow' ? 'is-allow' : ''}" data-ov-perm="${esc(pd.key)}" data-ov-mode="allow">Allow</button>
          <button type="button" class="tri-btn ${mode === 'deny' ? 'is-deny' : ''}" data-ov-perm="${esc(pd.key)}" data-ov-mode="deny">Deny</button>
        </div>
      </div>`;
    }).join('');

    matrix.querySelectorAll('[data-ov-perm]').forEach((b) => {
      b.onclick = () => setMode(b.dataset.ovPerm, b.dataset.ovMode);
    });

    chipsBox.innerHTML = st.cmDraftOverrides.length
      ? st.cmDraftOverrides.map((o, idx) => `<span class="ovr-chip ${esc(o.mode)}">${esc(getRoleDisplayName(o.role_id))}: ${esc(o.perm_key)} (${esc(o.mode)}) <button type="button" data-ov-rm="${idx}" style="background:none;border:0;color:inherit;cursor:pointer;padding:0 2px;font-weight:700;">×</button></span>`).join('')
      : '<span class="muted-xs">No explicit overrides (inheriting role defaults).</span>';

    chipsBox.querySelectorAll('[data-ov-rm]').forEach((b) => {
      b.onclick = () => {
        st.cmDraftOverrides.splice(Number(b.dataset.ovRm), 1);
        renderChPermOverrides();
      };
    });
  }

  function switchChannelModalTab(tab) {
    const tabs = ['general', 'banner', 'perms'];
    const target = tabs.includes(tab) ? tab : 'general';
    document.querySelectorAll('#cm-tabs [data-cm-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.cmTab === target);
    });
    tabs.forEach((t) => $(`cm-pane-${t}`)?.classList.toggle('hidden', t !== target));
    if (target === 'banner') { syncCmWidgetFields(); renderCmBannerPreview(); }
  }

  function syncCmWidgetFields() {
    $('cm-bn-workspace')?.classList.remove('hidden');
    const wt = $('cm-bn-widget-type')?.value || 'none';
    $('cm-bn-widget-cfg')?.classList.toggle('hidden', wt === 'none');
    document.querySelectorAll('#cm-bn-widget-cfg [data-wfor]').forEach((el) => {
      el.classList.toggle('hidden', el.dataset.wfor !== wt);
    });
    const hasMedia = Boolean(($('cm-bn-media-url')?.value || '').trim()) || ($('cm-bn-media-type')?.value || 'none') !== 'none';
    $('btn-cm-bn-media-clear')?.classList.toggle('hidden', !hasMedia);
  }

  function collectCmBannerDraft() {
    const wt = $('cm-bn-widget-type')?.value || 'none';
    const widget = { type: wt };
    if (wt === 'poll') {
      widget.id = 'poll_main';
      widget.question = $('cm-w-question')?.value.trim() || 'Quick Poll';
      widget.options = ($('cm-w-options')?.value || '').split(',').map((s) => s.trim()).filter(Boolean);
    } else if (wt === 'countdown') {
      widget.label = $('cm-w-label')?.value.trim() || 'Starts in';
      widget.target = $('cm-w-target')?.value || '';
    } else if (wt === 'rules') {
      widget.items = ($('cm-w-items')?.value || '').split('\n').map((s) => s.trim()).filter(Boolean);
    } else if (wt === 'lfg') {
      widget.id = 'lfg_main';
      widget.slots = Math.max(2, Math.min(12, Number($('cm-w-slots')?.value || 6)));
    }
    const hasContent = Boolean(
      ($('cm-bn-title')?.value.trim()) ||
      ($('cm-bn-subtitle')?.value.trim()) ||
      ($('cm-bn-media-url')?.value.trim()) ||
      ($('cm-bn-markdown')?.value.trim()) ||
      wt !== 'none'
    );
    return {
      enabled: hasContent,
      pinned_top: Boolean($('cm-bn-pinned')?.checked),
      title: $('cm-bn-title')?.value.trim() || '',
      subtitle: $('cm-bn-subtitle')?.value.trim() || '',
      media_type: $('cm-bn-media-type')?.value || 'none',
      media_url: $('cm-bn-media-url')?.value.trim() || '',
      markdown: $('cm-bn-markdown')?.value || '',
      widget,
    };
  }

  function renderCmBannerPreview() {
    const box = $('cm-bn-preview');
    if (!box) return;
    const draft = collectCmBannerDraft();
    if (!draft.enabled) {
      box.innerHTML = '<div class="muted-xs center-pad">Add a title, subtitle, media, markdown, or widget to preview the banner card.</div>';
      return;
    }
    box.innerHTML = buildBannerCardInnerHtml(st.editingChannelId || 'preview', draft, { preview: true });
  }

  function openChannelModal(editId = null, defaultKind = 'voice', parentId = null, initialTab = 'general') {
    st.editingChannelId = editId;
    const ch = editId ? st.channels.find((c) => c.id === editId) : null;
    if ($('ch-modal-title')) $('ch-modal-title').textContent = ch ? `Edit Channel — ${ch.name}` : 'Create Channel';
    if ($('cm-name')) $('cm-name').value = ch?.name || '';
    if ($('cm-type')) $('cm-type').value = ch?.kind || defaultKind || 'voice';
    if ($('cm-max')) $('cm-max').value = String(ch?.max_users ?? 5);
    if ($('cm-bitrate')) $('cm-bitrate').value = String(ch?.bitrate_bps || ch?.bitrate || 48000);
    if ($('cm-slowmode')) $('cm-slowmode').value = String(ch?.slowmode_sec ?? 0);
    if ($('cm-join-power')) $('cm-join-power').value = String(ch?.needed_join_power ?? 0);
    if ($('cm-pw')) $('cm-pw').value = '';
    const catSel = $('cm-cat');
    if (catSel) {
      const divs = st.channels.filter((c) => c.kind === 'divider');
      const parents = st.channels.filter((c) => c.kind !== 'divider' && c.id !== editId && !c.is_temp);
      catSel.innerHTML = '<option value="">Top Level</option>' +
        (divs.length ? `<optgroup label="Categories">${divs.map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</optgroup>` : '') +
        (parents.length ? `<optgroup label="Parent Channel (Sub-Channel)">${parents.map((p) => `<option value="${esc(p.id)}">↳ ${esc(p.name)}</option>`).join('')}</optgroup>` : '');
      catSel.value = ch?.parent_id || parentId || '';
    }
    const genChk = $('cm-temp-gen');
    if (genChk) genChk.checked = Boolean(ch?.is_temp_generator);
    if ($('cm-temp-fields')) $('cm-temp-fields').classList.toggle('hidden', !Boolean(ch?.is_temp_generator));
    if ($('cm-temp-tpl')) $('cm-temp-tpl').value = ch?.temp_template || "{owner}'s Room";
    if ($('cm-temp-max')) $('cm-temp-max').value = String(ch?.temp_max_users ?? 5);

    const isTemp = Boolean(ch?.is_temp);
    const aeChk = $('cm-auto-expand');
    const syncAeUi = () => {
      const isVoice = ($('cm-type')?.value || 'voice') === 'voice';
      $('cm-auto-expand-wrap')?.classList.toggle('hidden', isTemp || !isVoice);
      $('cm-auto-expand-opts')?.classList.toggle('hidden', !Boolean(aeChk?.checked));
    };
    if (aeChk) {
      aeChk.checked = Boolean(ch?.auto_expand);
      aeChk.onchange = syncAeUi;
    }
    if ($('cm-auto-expand-min')) $('cm-auto-expand-min').value = String(ch?.auto_expand_min ?? 1);
    if ($('cm-auto-expand-tpl')) $('cm-auto-expand-tpl').value = ch?.auto_expand_template || '';
    if ($('cm-type')) $('cm-type').onchange = syncAeUi;

    // Populate Banner Designer fields
    const bc = (ch && effectiveBannerCard(ch.id)) || {};
    document.querySelectorAll('#cm-pane-general [data-cm-nontemp]').forEach((n) => n.classList.toggle('hidden', isTemp));
    syncAeUi();
    $('cm-temp-access-wrap')?.classList.toggle('hidden', !isTemp);
    document.querySelector('#cm-tabs [data-cm-tab="banner"]')?.classList.toggle('hidden', isTemp);
    document.querySelector('#cm-tabs [data-cm-tab="perms"]')?.classList.toggle('hidden', isTemp);
    if (isTemp && initialTab !== 'general') initialTab = 'general';
    if ($('cm-bn-pinned')) $('cm-bn-pinned').checked = Boolean(bc.pinned_top);
    if ($('cm-bn-title')) $('cm-bn-title').value = bc.title || '';
    if ($('cm-bn-subtitle')) $('cm-bn-subtitle').value = bc.subtitle || '';
    if ($('cm-bn-media-type')) $('cm-bn-media-type').value = bc.media_type || bc.mediaType || 'none';
    if ($('cm-bn-media-url')) $('cm-bn-media-url').value = bc.media_url || bc.mediaUrl || '';
    if ($('cm-bn-markdown')) $('cm-bn-markdown').value = bc.markdown || '';
    const w = bc.widget && typeof bc.widget === 'object' ? bc.widget : {};
    if ($('cm-bn-widget-type')) $('cm-bn-widget-type').value = w.type || 'none';
    if ($('cm-w-question')) $('cm-w-question').value = w.question || '';
    if ($('cm-w-options')) $('cm-w-options').value = Array.isArray(w.options) ? w.options.join(', ') : '';
    if ($('cm-w-label')) $('cm-w-label').value = w.label || '';
    if ($('cm-w-target')) $('cm-w-target').value = w.target || '';
    if ($('cm-w-items')) $('cm-w-items').value = Array.isArray(w.items) ? w.items.join('\n') : '';
    if ($('cm-w-slots')) $('cm-w-slots').value = String(w.slots || 6);
    syncCmWidgetFields();
    renderCmBannerPreview();

    const permsSec = $('cm-perms-section');
    if (permsSec) {
      permsSec.classList.toggle('hidden', !ch);
      if (ch) {
        st.cmDraftOverrides = Array.isArray(ch.permission_overrides)
          ? ch.permission_overrides.map((o) => ({ role_id: String(o.role_id), perm_key: String(o.perm_key), mode: String(o.mode) }))
          : [];
        renderChPermOverrides();
      }
    }
    switchChannelModalTab(initialTab);
    openModal('ch-modal');
  }

  function openTempRoomEditDialog(ch) {
    showQuickDialog({
      title: `Edit Temp Room — ${ch.name}`,
      confirmLabel: 'Save Room',
      bodyHtml: `
        <div class="stack-xs"><label class="field-label">Room Name</label><input id="dlp-tr-name" class="field" value="${esc(ch.name)}" maxlength="48" /></div>
        <div class="grid-2">
          <div class="stack-xs"><label class="field-label">Max Users (0 = unlimited)</label><input id="dlp-tr-max" type="number" min="0" max="64" class="field tabular" value="${esc(ch.max_users ?? 0)}" /></div>
          <div class="stack-xs"><label class="field-label">Password (Optional)</label><input id="dlp-tr-pw" type="password" class="field" placeholder="Leave blank to keep" /></div>
        </div>
        <label class="row-gap-sm cursor-pointer"><input type="checkbox" id="dlp-tr-lock" class="chk" ${ch.is_locked ? 'checked' : ''} /><span class="strong-sm">Lock Room</span></label>`,
      onConfirm: () => {
        const payload = {
          type: 'temp:update',
          channel_id: ch.id,
          name: $('dlp-tr-name')?.value.trim() || ch.name,
          max_users: Number($('dlp-tr-max')?.value || 0),
          is_locked: Boolean($('dlp-tr-lock')?.checked),
        };
        const pw = $('dlp-tr-pw')?.value;
        if (pw) payload.password = pw;
        send(payload);
      },
    });
  }

  function openBulkActionDialog(uids, chIds) {
    const voiceChs = st.channels.filter((c) => c.kind === 'voice').sort((a, b) => a.sort_order - b.sort_order);
    const hasUsers = uids.length > 0;
    const hasChs = chIds.length > 0;
    const roleOpts = [...new Set([...CAT.POWER_IDS, ...st.roles.map((r) => String(r.id))])].map((rid) => `<option value="${esc(rid)}">${esc(getRoleDisplayName(rid))}</option>`).join('');

    showQuickDialog({
      title: `Bulk Action (${uids.length} user${uids.length === 1 ? '' : 's'}, ${chIds.length} channel${chIds.length === 1 ? '' : 's'})`,
      confirmLabel: 'Apply Action',
      bodyHtml: `
        <div class="stack-xs">
          <label class="field-label">Target Kind</label>
          <select id="dlp-ba-kind" class="field">
            ${hasUsers ? `<option value="users">Users (${uids.length})</option>` : ''}
            ${hasChs ? `<option value="channels">Channels (${chIds.length})</option>` : ''}
          </select>
        </div>
        <div class="stack-xs">
          <label class="field-label">Action</label>
          <select id="dlp-ba-act" class="field"></select>
        </div>
        <div class="stack-xs hidden" id="dlp-ba-ch-wrap">
          <label class="field-label">Destination Channel</label>
          <select id="dlp-ba-ch" class="field">${voiceChs.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
        </div>
        <div class="stack-xs hidden" id="dlp-ba-role-wrap">
          <label class="field-label">Role</label>
          <select id="dlp-ba-role" class="field">${roleOpts}</select>
        </div>`,
      onMount: () => {
        const kindSel = $('dlp-ba-kind');
        const actSel = $('dlp-ba-act');
        const sync = () => {
          const k = kindSel?.value;
          if (k === 'channels') {
            actSel.innerHTML = '<option value="lock">Lock Channels</option><option value="unlock">Unlock Channels</option><option value="delete">Delete Channels</option>';
          } else {
            actSel.innerHTML = '<option value="move">Move to Channel</option><option value="server_mute">Server Mute</option><option value="server_unmute">Server Unmute</option><option value="kick">Kick from Server</option><option value="add_role">Assign Role</option><option value="remove_role">Remove Role</option>';
          }
          const a = actSel.value;
          $('dlp-ba-ch-wrap')?.classList.toggle('hidden', !(k === 'users' && a === 'move'));
          $('dlp-ba-role-wrap')?.classList.toggle('hidden', !(k === 'users' && (a === 'add_role' || a === 'remove_role')));
        };
        kindSel?.addEventListener('change', sync);
        actSel?.addEventListener('change', () => {
          const k = kindSel?.value;
          const a = actSel?.value;
          $('dlp-ba-ch-wrap')?.classList.toggle('hidden', !(k === 'users' && a === 'move'));
          $('dlp-ba-role-wrap')?.classList.toggle('hidden', !(k === 'users' && (a === 'add_role' || a === 'remove_role')));
        });
        sync();
      },
      onConfirm: () => {
        const kind = $('dlp-ba-kind')?.value;
        const action = $('dlp-ba-act')?.value;
        if (!kind || !action) return;
        const extra = {};
        if (kind === 'users' && action === 'move') extra.channel_id = $('dlp-ba-ch')?.value || '';
        if (kind === 'users' && (action === 'add_role' || action === 'remove_role')) extra.role_id = $('dlp-ba-role')?.value || '';
        send({
          type: 'admin:bulk_action',
          target_kind: kind,
          action,
          target_ids: kind === 'users' ? uids : chIds,
          extra,
        });
        st.selectedItems.clear();
        renderTree();
      },
    });
  }

  function openPurgeDialog() {
    const chId = st.activeChatTab;
    showQuickDialog({
      title: `Purge Messages — ${tabLabel(chId)}`,
      danger: true,
      confirmLabel: 'Purge Messages',
      bodyHtml: `
        <div class="stack-xs">
          <label class="field-label">Message Count (5–100)</label>
          <input id="dlp-prg-cnt" type="number" min="5" max="100" value="20" class="field tabular" />
        </div>
        <div class="stack-xs">
          <label class="field-label">Filter by User (Optional)</label>
          <select id="dlp-prg-user" class="field">
            <option value="">All users</option>
            ${[...st.users.values()].map((u) => `<option value="${esc(u.uid)}">${esc(u.nickname)} (${esc(u.uid.slice(0, 8))})</option>`).join('')}
          </select>
        </div>`,
      onConfirm: () => {
        const count = Math.max(5, Math.min(100, Number($('dlp-prg-cnt')?.value || 20)));
        const target_uid = $('dlp-prg-user')?.value || '';
        send({ type: 'admin:chat_purge', channel_id: chId, count, target_uid });
      },
    });
  }

  function openCaseCreateDialog(uid, caseType) {
    const u = st.users.get(uid) || { nickname: uid };
    const isWarn = caseType === 'warn';
    showQuickDialog({
      title: isWarn ? `Warn ${u.nickname}` : `Add Staff Note — ${u.nickname}`,
      danger: isWarn,
      confirmLabel: isWarn ? 'Issue Warning' : 'Save Note',
      bodyHtml: `
        <div class="stack-xs">
          <label class="field-label">${isWarn ? 'Warning Reason (user will be notified)' : 'Internal Staff Note'}</label>
          <textarea id="dlp-case-reason" class="field" rows="3" maxlength="300" placeholder="${isWarn ? 'Reason for warning...' : 'Private note visible to staff only...'}"></textarea>
        </div>`,
      onMount: () => setTimeout(() => $('dlp-case-reason')?.focus(), 20),
      onConfirm: () => {
        const reason = $('dlp-case-reason')?.value.trim();
        if (!reason) { toast('Reason cannot be empty.'); return false; }
        send({ type: 'admin:case_create', target_uid: uid, case_type: isWarn ? 'warn' : 'note', reason });
      },
    });
  }

  function openModHistoryModal(uid) {
    st.casesModalUid = uid;
    const u = st.users.get(uid) || { nickname: uid };
    showQuickDialog({
      title: `Moderation History — ${u.nickname}`,
      confirmLabel: 'Close',
      bodyHtml: `<div id="dlp-cases-wrap" class="table-wrap scroll" style="max-height:340px;"><div class="center-pad muted-xs">Loading moderation cases…</div></div>`,
      onMount: (bg) => {
        const box = bg.querySelector('.modal-box');
        if (box) box.style.maxWidth = '720px';
      },
      onConfirm: () => { st.casesModalUid = null; },
    });
    send({ type: 'admin:cases_list', target_uid: uid });
  }

  function renderCasesModal(targetUid, cases) {
    const wrap = $('dlp-cases-wrap');
    if (!wrap) return;
    if (st.casesModalUid && targetUid && targetUid !== st.casesModalUid) return;
    if (!Array.isArray(cases) || !cases.length) {
      wrap.innerHTML = '<div class="center-pad muted-xs">No moderation cases recorded for this user.</div>';
      return;
    }
    wrap.innerHTML = `<table class="case-table">
      <thead><tr><th>Case ID</th><th>Type</th><th>Reason</th><th>Duration</th><th>Staff</th><th>Timestamp</th></tr></thead>
      <tbody>
        ${cases.map((c) => {
          const ts = c.created_at ? new Date(c.created_at).toLocaleString() : '—';
          const dur = c.duration_mins ? `${c.duration_mins}m` : '—';
          const badgeCls = c.case_type === 'ban' ? 'badge-red' : c.case_type === 'warn' ? 'badge-amber' : 'badge-blue';
          return `<tr>
            <td class="mono-xs">${esc(c.id || c.case_id || '—')}</td>
            <td><span class="${badgeCls}">${esc(c.case_type || 'case')}</span></td>
            <td>${esc(c.reason || '')}</td>
            <td class="tabular">${esc(dur)}</td>
            <td>${esc(c.actor_name || c.by_name || 'Staff')}</td>
            <td class="muted-xs tabular">${esc(ts)}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>`;
  }

  function showWarnedModal(msg) {
    showQuickDialog({
      title: 'Official Warning',
      confirmLabel: 'Acknowledge',
      bodyHtml: `
        <div class="warn-box stack-xs">
          <strong>You have received a warning from ${esc(msg.by_name || 'Server Staff')}.</strong>
          <div>${esc(msg.reason || 'Please follow the community rules.')}</div>
        </div>
        <div class="muted-xs mono-xs">Case ID: ${esc(msg.case_id || '—')}</div>`,
    });
  }

  function openBanDialog(uid) {
    const u = st.users.get(uid) || { nickname: uid };
    showQuickDialog({
      title: `Ban ${u.nickname}`,
      danger: true,
      confirmLabel: 'Ban User',
      bodyHtml: `
        <div class="stack-xs"><label class="field-label">Ban Scope</label>
          <select id="dlp-ban-scope" class="field">
            <option value="uid">UID Only</option>
            <option value="uid_hwid">UID + Hardware ID (PC)</option>
            <option value="uid_hwid_ip">UID + HWID + IP (Strict)</option>
          </select>
        </div>
        <div class="stack-xs"><label class="field-label">Duration (minutes, 0 = permanent)</label>
          <input id="dlp-ban-dur" type="number" min="0" value="0" class="field tabular" />
        </div>
        <div class="stack-xs"><label class="field-label">Reason</label>
          <input id="dlp-ban-reason" class="field" placeholder="Rule violation..." maxlength="120" />
        </div>`,
      onConfirm: () => {
        send({
          type: 'admin:ban_create',
          target_uid: uid,
          scope: $('dlp-ban-scope')?.value || 'uid',
          duration_mins: Number($('dlp-ban-dur')?.value || 0),
          reason: $('dlp-ban-reason')?.value.trim() || 'Banned by administrator',
        });
      },
    });
  }

  const GLOBAL_ROLE_DEFS = [
    ['global_owner', 'Global Owner'],
    ['global_admin', 'Global Admin'],
    ['320', 'VIP'],
    ['324', 'VIP+'],
    ['321', 'Tournament Winner'],
    ['322', 'MVP'],
    ['323', 'DLP Linked'],
  ];

  function extractInviteCode(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    try {
      if (s.includes('://') || s.includes('invite=')) {
        const u = new URL(s.startsWith('http') ? s : `https://deadlockpersian.com${s.startsWith('/') ? '' : '/'}${s}`);
        const q = u.searchParams.get('invite');
        if (q) return q.trim();
      }
    } catch {}
    return s.replace(/^\/+|\/+$/g, '').split(/\s+/)[0] || '';
  }

  function renderVoiceServerPill() {
    const pill = $('vf-srv-pill');
    if (!pill) return;
    if (st.voiceServerId && st.voiceServerId !== st.activeServerId) {
      const vs = (st.servers || []).find((s) => s.id === st.voiceServerId);
      const name = vs?.name || st.voiceServerId;
      const initial = esc((Array.from(name || '?')[0] || '?').toUpperCase());
      const iconUrl = vs?.icon_url
        ? resolveMediaUrl(vs.icon_url)
        : (st.voiceServerId === 'main' ? 'assets/logo.png' : '');
      pill.innerHTML = `<span class="vf-srv-ic">${iconUrl ? `<img src="${esc(iconUrl)}" alt="" />` : initial}</span><span class="truncate" dir="auto">${esc(name)}</span>`;
      pill.classList.remove('hidden');
    } else {
      pill.innerHTML = '';
      pill.classList.add('hidden');
    }
  }

  function toggleServerSwitcher(forceOpen) {
    const btn = $('btn-srv-switcher');
    const menu = $('srv-switcher-menu');
    if (!btn || !menu) return;
    const isOpen = !menu.classList.contains('hidden');
    const next = typeof forceOpen === 'boolean' ? forceOpen : !isOpen;
    menu.classList.toggle('hidden', !next);
    btn.setAttribute('aria-expanded', next ? 'true' : 'false');
    if (next) renderServerSwitcher();
  }

  function formatServerNameHtml(name, styleStr) {
    const clean = String(name || 'DeadlockPersian');
    const dd = window.DLP_DIVIDERS;
    if (!styleStr || !dd) return esc(clean);
    const parsed = dd.parseStyle(styleStr);
    const def = dd.get(parsed.id);
    if (!def) {
      return parsed.color ? `<span style="color:${esc(parsed.color)};">${esc(clean)}</span>` : esc(clean);
    }
    const inner = dd.renderInner(clean, styleStr);
    return inner ? `<span class="srv-name-styled">${inner}</span>` : esc(clean);
  }

  function applyServerNameLabel(name, styleStr) {
    const el = $('srv-name-lbl');
    if (!el) return;
    const clean = String(name || st.activeServer?.name || st.serverConfig?.server_name || 'DeadlockPersian');
    const style = styleStr !== undefined ? styleStr : (st.activeServer?.name_style || '');
    el.innerHTML = formatServerNameHtml(clean, style);
  }

  function populateServerNameStyleSelect(curStyle) {
    const sel = $('sm-srv-name-style');
    const colIn = $('sm-srv-name-col');
    const dd = window.DLP_DIVIDERS;
    if (!sel || !dd) return;
    const parsed = dd.parseStyle(curStyle || '');
    if (sel.options.length <= 1) {
      const trails = dd.list.filter((d) => d.family === 'T');
      const backs = dd.list.filter((d) => d.family === 'K');
      sel.innerHTML = `<option value="">None</option>`
        + `<optgroup label="Trailing (After Name)">${trails.map((d) => `<option value="${esc(d.id)}">${esc(d.id)} · ${esc(d.name)} (${esc(d.mark)})</option>`).join('')}</optgroup>`
        + `<optgroup label="Backing (Behind Name)">${backs.map((d) => `<option value="${esc(d.id)}">${esc(d.id)} · ${esc(d.name)}</option>`).join('')}</optgroup>`;
    }
    sel.value = parsed.id && dd.get(parsed.id) ? parsed.id : '';
    const posSel = $('sm-srv-name-pos');
    const syncSrvPos = () => {
      if (!posSel) return;
      posSel.classList.toggle('hidden', dd.get(sel.value)?.family !== 'T');
    };
    if (posSel) {
      posSel.value = parsed.trailPos === 'before' ? 'before' : 'after';
      syncSrvPos();
      sel.onchange = syncSrvPos;
    }
    if (colIn) {
      colIn.dataset.activeColor = parsed.color || '';
      if (parsed.color) colIn.value = parsed.color;
    }
  }

  function renderServerSwitcher() {
    const listEl = $('srv-switcher-list');
    if (!listEl) return;
    const servers = Array.isArray(st.servers) && st.servers.length
      ? st.servers
      : [{ id: st.activeServerId || 'main', name: st.activeServer?.name || st.serverConfig?.server_name || 'DeadlockPersian', name_style: st.activeServer?.name_style || '' }];
    listEl.innerHTML = servers.map((s) => {
      const active = s.id === st.activeServerId;
      const inVoice = Boolean(st.voiceServerId && st.voiceServerId === s.id);
      const initial = esc((Array.from(s.name || '?')[0] || '?').toUpperCase());
      const iconUrl = s.icon_url
        ? resolveMediaUrl(s.icon_url)
        : (s.id === 'main' ? 'assets/logo.png' : '');
      return `<button type="button" class="srv-switcher-item ${active ? 'active' : ''}" role="menuitem" data-sw-srv="${esc(s.id)}">
        <span class="srv-badge-ic">${iconUrl ? `<img src="${esc(iconUrl)}" alt="" />` : initial}</span>
        <span class="flex-1 truncate" dir="auto">${formatServerNameHtml(s.name || s.id, s.name_style || '')}</span>
        ${inVoice ? '<span class="srv-voice-dot" title="Voice connected"></span>' : ''}
        ${active ? '<span class="srv-active-chk" aria-hidden="true">✓</span>' : ''}
      </button>`;
    }).join('');
    listEl.querySelectorAll('[data-sw-srv]').forEach((b) => {
      b.onclick = () => {
        const sid = b.dataset.swSrv;
        toggleServerSwitcher(false);
        if (!sid || sid === st.activeServerId) return;
        send({ type: 'server:switch', server_id: sid });
      };
    });
    const curName = st.activeServer?.name || st.serverConfig?.server_name;
    if (curName) applyServerNameLabel(curName, st.activeServer?.name_style || '');
  }

  function openServerAddModal(tab = 'browse') {
    toggleServerSwitcher(false);
    const crTab = $('sa-tab-create');
    if (crTab) crTab.classList.toggle('hidden', !isGlobalAdmin());
    openModal('srv-add-modal');
    switchServerAddTab(tab === 'create' && !isGlobalAdmin() ? 'browse' : tab);
    send({ type: 'server:list' });
  }

  function switchServerAddTab(tab) {
    const allowed = isGlobalAdmin() ? ['browse', 'invite', 'create'] : ['browse', 'invite'];
    const target = allowed.includes(tab) ? tab : 'browse';
    document.querySelectorAll('#srv-add-tabs [data-sa-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.saTab === target);
    });
    ['browse', 'invite', 'create'].forEach((t) => {
      $(`sa-pane-${t}`)?.classList.toggle('hidden', t !== target);
    });
    if (target === 'browse') renderServerDirectory();
  }

  function renderServerDirectory() {
    const box = $('sa-directory-list');
    if (!box) return;
    const joined = new Set((st.servers || []).map((s) => s.id));
    const list = Array.isArray(st.serverDirectory) ? st.serverDirectory : [];
    if (!list.length) {
      box.innerHTML = '<div class="muted-xs" style="padding:10px 0;">No public servers listed yet.</div>';
      return;
    }
    box.innerHTML = list.map((s) => {
      const isJoined = joined.has(s.id);
      const members = Number(s.member_count ?? s.members_count ?? 0);
      return `<div class="inset-card sm-srv-card">
        <div class="min-w-0 flex-1">
          <div class="row-gap-sm">
            <strong class="strong-sm truncate" dir="auto">${esc(s.name || s.id)}</strong>
            <span class="muted-xs tabular">${members} members</span>
          </div>
          ${s.description ? `<div class="muted-xs truncate" dir="auto">${esc(s.description)}</div>` : ''}
        </div>
        <button type="button" class="btn btn-xs ${isJoined ? '' : 'btn-primary'}" data-sa-act="${isJoined ? 'open' : 'join'}" data-sa-id="${esc(s.id)}">${isJoined ? 'Open' : 'Join'}</button>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-sa-act]').forEach((b) => {
      b.onclick = () => {
        const sid = b.dataset.saId;
        if (b.dataset.saAct === 'open') {
          send({ type: 'server:switch', server_id: sid });
          closeModal('srv-add-modal');
        } else {
          send({ type: 'server:join', server_id: sid });
        }
      };
    });
  }

  function openServerEditDialog(srv) {
    if (!srv || !isGlobalAdmin()) return;
    showQuickDialog({
      title: `Edit Server — ${srv.name || srv.id}`,
      confirmLabel: 'Save',
      bodyHtml: `<div class="stack-sm">
        <div class="grid-2">
          <div class="stack-xs"><label class="field-label" for="se-name">Server Name</label><input id="se-name" class="field" dir="auto" value="${esc(srv.name || '')}" maxlength="64" /></div>
          <div class="stack-xs"><label class="field-label" for="se-vis">Visibility</label><select id="se-vis" class="field"><option value="private" ${srv.visibility !== 'public' ? 'selected' : ''}>Private</option><option value="public" ${srv.visibility === 'public' ? 'selected' : ''}>Public</option></select></div>
          <div class="stack-xs"><label class="field-label" for="se-owner">Owner UID</label><input id="se-owner" class="field mono-xs" value="${esc(srv.owner_uid || '')}" /></div>
          <div class="stack-xs"><label class="field-label" for="se-quota">Upload Quota (MB)</label><input id="se-quota" type="number" min="1" max="5000" class="field tabular" value="${esc(srv.max_upload_mb ?? 50)}" /></div>
        </div>
        <div class="stack-xs"><label class="field-label" for="se-desc">Description</label><textarea id="se-desc" class="field" dir="auto" rows="2" maxlength="240">${esc(srv.description || '')}</textarea></div>
        <label class="row-gap-sm cursor-pointer"><input type="checkbox" id="se-bots" class="chk" ${srv.bot_access_enabled ? 'checked' : ''} /><span class="strong-xs">Bot access enabled</span></label>
      </div>`,
      onConfirm: () => {
        const name = $('se-name')?.value.trim();
        if (!name) return;
        send({
          type: 'server:update_global',
          server_id: srv.id,
          patch: {
            name,
            visibility: $('se-vis')?.value === 'public' ? 'public' : 'private',
            owner_uid: $('se-owner')?.value.trim() || '',
            max_upload_mb: Math.max(1, Number($('se-quota')?.value || 50)),
            description: $('se-desc')?.value.trim() || '',
            bot_access_enabled: Boolean($('se-bots')?.checked),
          },
        });
      },
    });
  }

  function renderSmServers() {
    const box = $('sm-servers-list');
    const list = Array.isArray(st.globalServers) ? st.globalServers : [];
    if ($('sm-srv-cnt')) $('sm-srv-cnt').textContent = String(list.length);
    if (!box) return;
    if (!list.length) {
      box.innerHTML = '<div class="muted-xs">No servers loaded yet. Click Refresh.</div>';
      return;
    }
    box.innerHTML = list.map((s) => {
      const usedMb = (Number(s.upload_bytes || 0) / 1048576).toFixed(1);
      const maxMb = Number(s.max_upload_mb || 50);
      const isMain = s.id === 'main';
      const isPublic = s.visibility === 'public';
      return `<div class="inset-card sm-srv-card">
        <div class="min-w-0 flex-1 stack-xs">
          <div class="row-gap-sm flex-wrap">
            <strong class="strong-sm truncate" dir="auto">${esc(s.name || s.id)}</strong>
            <span class="sm-srv-vis ${isPublic ? 'public' : ''}">${isPublic ? 'Public' : 'Private'}</span>
            <span class="mono-xs muted-xs">${esc(s.id)}</span>
          </div>
          <div class="muted-xs tabular">
            Owner: <span class="mono-xs">${esc(s.owner_uid || '—')}</span>
            · ${Number(s.member_count ?? s.members_count ?? 0)} members / ${Number(s.channel_count ?? s.channels_count ?? 0)} ch
            · ${usedMb} / ${maxMb} MB
          </div>
        </div>
        <div class="row-gap-sm flex-wrap">
          <button type="button" class="btn btn-xs ${s.bot_access_enabled ? 'btn-primary' : ''}" data-gsrv-bot="${esc(s.id)}" data-gsrv-botval="${s.bot_access_enabled ? '0' : '1'}">${s.bot_access_enabled ? 'Bots: On' : 'Bots: Off'}</button>
          <button type="button" class="btn btn-xs" data-gsrv-edit="${esc(s.id)}">Edit</button>
          <button type="button" class="btn btn-xs" data-gsrv-open="${esc(s.id)}">Open</button>
          <button type="button" class="btn btn-danger btn-xs" data-gsrv-del="${esc(s.id)}" ${isMain ? 'disabled' : ''}>Delete</button>
        </div>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-gsrv-bot]').forEach((b) => {
      b.onclick = () => send({
        type: 'server:update_global',
        server_id: b.dataset.gsrvBot,
        patch: { bot_access_enabled: b.dataset.gsrvBotval === '1' },
      });
    });
    box.querySelectorAll('[data-gsrv-edit]').forEach((b) => {
      b.onclick = () => {
        const srv = list.find((x) => x.id === b.dataset.gsrvEdit);
        if (srv) openServerEditDialog(srv);
      };
    });
    box.querySelectorAll('[data-gsrv-open]').forEach((b) => {
      b.onclick = () => {
        const sid = b.dataset.gsrvOpen;
        if (sid && sid !== st.activeServerId) send({ type: 'server:switch', server_id: sid });
      };
    });
    box.querySelectorAll('[data-gsrv-del]').forEach((b) => {
      b.onclick = () => {
        const srv = list.find((x) => x.id === b.dataset.gsrvDel);
        if (!srv || srv.id === 'main') return;
        showQuickDialog({
          title: 'Delete Server',
          confirmLabel: 'Delete Server',
          danger: true,
          bodyHtml: `<div class="muted-sm">Permanently delete <strong dir="auto">${esc(srv.name || srv.id)}</strong> and all its channels and messages?</div>`,
          onConfirm: () => send({ type: 'server:delete', server_id: srv.id }),
        });
      };
    });
  }

  function renderSmModTargets() {
    const dl = $('sm-mod-target-list');
    if (!dl) return;
    dl.innerHTML = [...st.users.values()].slice(0, 120).map((u) => `<option value="${esc(u.uid)}" label="${esc(u.nickname || u.uid)}"></option>`).join('');
  }

  function renderSmServerBans() {
    const box = $('sm-srv-bans-list');
    if (!box) return;
    const list = Array.isArray(st.serverBans) ? st.serverBans : [];
    if (!list.length) {
      box.innerHTML = '<div class="muted-xs">No server bans</div>';
      return;
    }
    box.innerHTML = list.map((b) => {
      const target = b.uid || b.target_uid || '';
      const label = b.nickname || st.users.get(target)?.nickname || target;
      const exp = b.expires_at ? new Date(b.expires_at).toLocaleString() : 'Permanent';
      return `<div class="inset-row flex-wrap gap-sm">
        <div class="min-w-0">
          <div class="row-gap-sm"><strong class="strong-xs" dir="auto">${esc(label)}</strong><span class="mono-xs muted-xs">${esc(target)}</span></div>
          <div class="muted-xs">${esc(b.reason || 'No reason')} · ${esc(exp)}</div>
        </div>
        <button type="button" class="btn btn-xs" data-sban-unban="${esc(target)}">Unban</button>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-sban-unban]').forEach((btn) => {
      btn.onclick = () => send({ type: 'server:ban_remove', server_id: st.activeServerId, target_uid: btn.dataset.sbanUnban });
    });
  }

  function renderSmEmojiQuota() {
    const lbl = $('sm-em-quota-lbl');
    const fill = $('sm-em-quota-fill');
    if (!lbl && !fill) return;
    const usedBytes = Number(st.activeServer?.upload_bytes || 0);
    const maxMb = Math.max(1, Number(st.activeServer?.max_upload_mb || 50));
    const usedMb = usedBytes / 1048576;
    const pct = Math.min(100, (usedMb / maxMb) * 100);
    if (lbl) lbl.textContent = `Storage used: ${usedMb.toFixed(1)} MB / ${maxMb} MB`;
    if (fill) {
      fill.style.width = `${pct.toFixed(1)}%`;
      fill.classList.toggle('warn', pct >= 80 && pct < 95);
      fill.classList.toggle('full', pct >= 95);
    }
  }

  function applyServerManagerRoleGating() {
    const isGlobal = isGlobalAdmin();
    const botAllowed = isGlobal || Boolean(st.activeServer?.bot_access_enabled);
    const hiddenTabs = new Set(isGlobal ? [] : ['members', 'automod', 'bans', 'backups', 'tiers', 'servers']);
    if (!botAllowed) hiddenTabs.add('bots');
    document.querySelectorAll('#srv-mgmt-modal [data-sm-tab]').forEach((b) => {
      b.classList.toggle('hidden', hiddenTabs.has(b.dataset.smTab));
    });
    // Overview global-only fields
    $('sm-ov-codec-wrap')?.classList.toggle('hidden', !isGlobal);
    $('sm-ov-slots-wrap')?.classList.toggle('hidden', !isGlobal);
    $('sm-ov-caps-wrap')?.classList.toggle('hidden', !isGlobal);
    $('sm-ov-emergency-card')?.classList.toggle('hidden', !isGlobal);
    $('sm-ov-health-card')?.classList.toggle('hidden', !isGlobal);
    // Reports server moderation section visible to Server Owner/Admin & Global Admin
    $('sm-srv-mod-card')?.classList.toggle('hidden', !isAdmin());
  }

  function applyServerStatePayload(msg, isSwitch = false) {
    const prevServerId = st.activeServerId || 'main';
    const nextServerId = (msg.server_id || msg.active_server_id || msg.active_server?.id)
      ? String(msg.active_server_id || msg.server_id || msg.active_server?.id || 'main')
      : prevServerId;

    // Persist outgoing server's chat tabs, messages, pins, unreads & drafts before switching
    if (isSwitch && prevServerId && prevServerId !== nextServerId) {
      st.serverUiCache.set(prevServerId, {
        openTabs: [...st.openTabs],
        activeChatTab: st.activeChatTab || 'all',
        messages: new Map(st.messages),
        pins: new Map(st.pins),
        unreadCounts: new Map(st.unreadCounts),
        chatDrafts: { ...st.chatDrafts },
      });
    }

    st.activeServerId = nextServerId;
    if (msg.active_server && typeof msg.active_server === 'object') {
      st.activeServer = msg.active_server;
    } else if (msg.server && typeof msg.server === 'object') {
      st.activeServer = msg.server;
    }
    if (msg.voice_server_id !== undefined) {
      st.voiceServerId = msg.voice_server_id || null;
    }
    if (Array.isArray(msg.servers)) {
      st.servers = msg.servers;
    }
    if (msg.server_perms && typeof msg.server_perms === 'object') {
      st.serverPerms = msg.server_perms;
    }
    if (Array.isArray(msg.channels)) st.channels = msg.channels;
    if (Array.isArray(msg.roles)) st.roles = msg.roles;
    if (Array.isArray(msg.bots)) st.bots = msg.bots;
    if (msg.bot_config && typeof msg.bot_config === 'object') st.botsConfig = msg.bot_config;
    if (Array.isArray(msg.users)) {
      st.users.clear();
      msg.users.forEach((u) => st.users.set(u.uid, u));
    }
    if (Array.isArray(msg.online)) {
      st.online.clear();
      msg.online.forEach((p) => st.online.set(p.uid, p));
    }
    if (Array.isArray(msg.custom_emojis)) {
      st.customEmojis = msg.custom_emojis;
      if ($('sm-em-cnt')) $('sm-em-cnt').textContent = String(st.customEmojis.length);
    }

    if (isSwitch) {
      const saved = st.serverUiCache.get(nextServerId);
      const validChIds = new Set(st.channels.map((c) => c.id));
      st.messages.clear();
      st.pins.clear();
      st.unreadCounts.clear();
      st.chatDrafts = {};
      if (saved) {
        saved.messages.forEach((v, k) => {
          if (k === 'all' || validChIds.has(k)) st.messages.set(k, v);
        });
        saved.pins.forEach((v, k) => {
          if (k === 'all' || validChIds.has(k)) st.pins.set(k, v);
        });
        saved.unreadCounts.forEach((v, k) => {
          if (k === 'all' || validChIds.has(k)) st.unreadCounts.set(k, v);
        });
        Object.entries(saved.chatDrafts || {}).forEach(([k, v]) => {
          if (k === 'all' || validChIds.has(k)) st.chatDrafts[k] = v;
        });
        st.openTabs = saved.openTabs.filter((id) => id === 'all' || (validChIds.has(id) && (!isVoiceChannel(id) || id === st.joinedChannelId)));
        if (!st.openTabs.includes('all')) st.openTabs.unshift('all');
        st.activeChatTab = st.openTabs.includes(saved.activeChatTab) ? saved.activeChatTab : 'all';
      } else {
        st.openTabs = ['all'];
        st.activeChatTab = 'all';
      }
      if (st.joinedChannelId && validChIds.has(st.joinedChannelId) && !st.openTabs.includes(st.joinedChannelId)) {
        st.openTabs.push(st.joinedChannelId);
      }
      st._lastTabsKey = '';
      st.selectedChannelId = null;
      st.replyTo = null;
      st.editingMsgId = null;
      renderReplyBar();
      const comp = $('composer-in');
      if (comp) { comp.value = st.chatDrafts[st.activeChatTab] || ''; syncComposerHeight(); }
    }

    if (msg.messages_by_channel && typeof msg.messages_by_channel === 'object') {
      if (!isSwitch) st.messages.clear();
      Object.entries(msg.messages_by_channel).forEach(([k, v]) => st.messages.set(k, v));
    }
    if (msg.pins_by_channel && typeof msg.pins_by_channel === 'object') {
      if (!isSwitch) st.pins.clear();
      Object.entries(msg.pins_by_channel).forEach(([k, v]) => st.pins.set(k, v));
    }
    if (Array.isArray(msg.bans)) st.bans = msg.bans;
    if (Array.isArray(msg.audit_log)) {
      st.auditLog = msg.audit_log;
      st.auditRows = msg.audit_log;
      st.auditTotal = st.auditRows.length;
    }
    if (msg.server_config) applyServerConfig(msg.server_config);
    if (st.activeServer?.name && $('srv-name-lbl')) {
      applyServerNameLabel(st.activeServer.name, st.activeServer.name_style || '');
    }
    renderSelfBar();
    renderServerSwitcher();
    renderVoiceServerPill();
    renderTree();
    renderChatTabs();
    renderChatHeader();
    renderTopChannelBanner();
    renderPins();
    renderMessages();
    renderServerMgmtCounts();
    renderSmEmojiQuota();
    if (!$('srv-mgmt-modal')?.classList.contains('hidden')) {
      applyServerManagerRoleGating();
    }
  }

  function openServerMgmt(tab = 'overview') {
    if (!isAdmin()) { toast('Admin permissions required.'); return; }
    send({ type: 'admin:snapshot' });
    openModal('srv-mgmt-modal');
    applyServerManagerRoleGating();
    switchServerMgmtTab(tab);
  }

  function switchServerMgmtTab(tab) {
    const isGlobal = isGlobalAdmin();
    const botAllowed = isGlobal || Boolean(st.activeServer?.bot_access_enabled);
    const tabs = ['overview', 'channels', 'roles', 'members', 'automod', 'invites', 'reports', 'bots', 'bans', 'backups', 'emojis', 'tiers', 'servers'];
    const allowedTabs = isGlobal
      ? tabs
      : ['overview', 'channels', 'roles', 'invites', 'reports', 'emojis', ...(botAllowed ? ['bots'] : [])];
    const target = allowedTabs.includes(tab) ? tab : 'overview';
    applyServerManagerRoleGating();
    document.querySelectorAll('#srv-mgmt-modal [data-sm-tab]').forEach((b) => b.classList.toggle('active', b.dataset.smTab === target));
    tabs.forEach((t) => $(`sm-pane-${t}`)?.classList.toggle('hidden', t !== target));
    renderServerMgmtCounts();
    if (target === 'overview') {
      renderSmOverview();
      if (isGlobal) startHealthPolling();
      else stopHealthPolling();
    } else {
      stopHealthPolling();
    }
    if (target === 'channels') renderSmChannels();
    if (target === 'roles') renderSmRoles();
    if (target === 'members') renderSmMembers();
    if (target === 'automod') renderSmAutomod();
    if (target === 'emojis') { renderSmEmojiQuota(); renderSmEmojis(); }
    if (target === 'tiers') renderSmTiers();
    if (target === 'invites') {
      renderSmInvites();
      send({ type: 'admin:invite_list' });
    }
    if (target === 'reports') {
      renderSmModTargets();
      renderSmServerBans();
      renderSmReports();
      send({ type: 'admin:reports_list', status: st.reportFilter === 'all' ? '' : st.reportFilter });
      send({ type: 'server:bans_get', server_id: st.activeServerId });
    }
    if (target === 'bots') {
      renderSmBots();
      renderSmScheduled();
      send({ type: 'admin:bots_config_get' });
      send({ type: 'admin:sched_list' });
    }
    if (target === 'bans') {
      renderSmBans();
      requestAuditQuery(0);
    }
    if (target === 'backups') {
      renderSmBackups();
      send({ type: 'admin:backup_list' });
    }
    if (target === 'servers') {
      renderSmServers();
      send({ type: 'server:list' });
    }
  }

  function getSmTierDraft() {
    if (!st.smTierDraft) {
      const base = st.serverConfig?.cosmetic_tiers || CAT.DEFAULT_COSMETIC_TIERS || {};
      st.smTierDraft = JSON.parse(JSON.stringify(base));
    }
    return st.smTierDraft;
  }

  function renderSmTiers() {
    const listEl = $('sm-tier-list');
    if (!listEl) return;
    const cat = st.smTierCat || 'banner_fx';
    document.querySelectorAll('#sm-tier-tabs [data-tier-cat]').forEach((b) => b.classList.toggle('active', b.dataset.tierCat === cat));
    const draft = getSmTierDraft();
    draft[cat] = draft[cat] || {};
    const items = cat === 'banner_fx'
      ? (CAT.PROFILE_EFFECTS || []).map((e) => [e.id, e.label])
      : cat === 'font' ? (CAT.TEXT_FONTS || [])
        : cat === 'effect' ? (CAT.TEXT_EFFECTS || [])
          : cat === 'color' ? (CAT.TEXT_COLORS || [])
            : (CAT.TEXT_ANIMS || []);

    listEl.innerHTML = items.map(([id, label]) => {
      const cur = draft[cat][id] || CAT.DEFAULT_COSMETIC_TIERS?.[cat]?.[id] || 'free';
      const swatch = cat === 'color' ? `<span class="st-card-dot" style="background:${esc(id)};"></span>` : '';
      return `<div class="sm-tier-row">
        <div class="sm-tier-lbl">${swatch}<span>${esc(label)}</span></div>
        <div class="sm-tier-seg">
          <button type="button" class="sm-tier-btn ${cur === 'free' ? 'active' : ''}" data-tid="${esc(id)}" data-tval="free">Free</button>
          <button type="button" class="sm-tier-btn ${cur === 'vip' ? 'active' : ''}" data-tid="${esc(id)}" data-tval="vip">VIP</button>
          <button type="button" class="sm-tier-btn ${cur === 'vip_plus' ? 'active' : ''}" data-tid="${esc(id)}" data-tval="vip_plus">VIP+</button>
        </div>
      </div>`;
    }).join('');

    listEl.querySelectorAll('[data-tval]').forEach((btn) => {
      btn.onclick = () => {
        draft[cat][btn.dataset.tid] = btn.dataset.tval;
        const seg = btn.parentElement;
        seg?.querySelectorAll('.sm-tier-btn').forEach((b) => b.classList.toggle('active', b === btn));
      };
    });
  }

  function updateSmServerIconPreview() {
    const prev = $('sm-srv-icon-prev');
    if (!prev) return;
    const raw = $('sm-srv-icon-url')?.value.trim() || '';
    const u = raw ? resolveMediaUrl(raw) : (st.activeServer?.id === 'main' ? 'assets/logo.png' : '');
    const initial = esc((Array.from(st.activeServer?.name || '?')[0] || '?').toUpperCase());
    prev.innerHTML = u ? `<img src="${esc(u)}" alt="" />` : initial;
  }

  function renderSmOverview() {
    const cfg = st.serverConfig || {};
    if ($('sm-srv-name')) $('sm-srv-name').value = st.activeServer?.name || cfg.server_name || 'DeadlockPersian';
    const srvIconIn = $('sm-srv-icon-url');
    if (srvIconIn) srvIconIn.value = st.activeServer?.icon_url || '';
    updateSmServerIconPreview();
    populateServerNameStyleSelect(st.activeServer?.name_style || '');
    if ($('sm-srv-codec')) $('sm-srv-codec').value = String(cfg.default_bitrate_bps || 96000);
    if ($('sm-srv-slots')) $('sm-srv-slots').value = String(cfg.max_slots ?? 64);
    if ($('sm-srv-welcome')) $('sm-srv-welcome').value = cfg.welcome_message || '';
    if ($('sm-srv-rules')) $('sm-srv-rules').value = cfg.community_rules || '';
    if ($('sm-cap-hero-free')) $('sm-cap-hero-free').value = String(cfg.hero_cap_free ?? 3);
    if ($('sm-cap-hero-vip')) $('sm-cap-hero-vip').value = String(cfg.hero_cap_vip ?? 6);
    if ($('sm-cap-fun-free')) $('sm-cap-fun-free').value = String(cfg.fun_cap_free ?? 3);
    if ($('sm-cap-fun-vip')) $('sm-cap-fun-vip').value = String(cfg.fun_cap_vip ?? 6);
    if ($('sm-afk-mins')) $('sm-afk-mins').value = String(cfg.auto_afk_mins ?? 0);
    const afkSel = $('sm-afk-ch');
    if (afkSel) {
      const voiceChs = st.channels.filter((c) => c.kind === 'voice');
      afkSel.innerHTML = '<option value="">Disabled (No auto-move)</option>' +
        voiceChs.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
      afkSel.value = cfg.auto_afk_channel_id || '';
    }
    $('sm-sw-lockdown')?.classList.toggle('on', Boolean(cfg.lockdown_enabled));
    $('sm-sw-maint')?.classList.toggle('on', Boolean(cfg.maintenance_mode));
    if ($('sm-maint-msg')) $('sm-maint-msg').value = cfg.maintenance_message || '';
    if ($('sm-broadcast-in')) $('sm-broadcast-in').value = cfg.broadcast_banner || '';
    renderSmHealth();
  }

  function renderSmAutomod() {
    const cfg = st.serverConfig || {};
    if ($('am-rate-msgs')) $('am-rate-msgs').value = String(cfg.automod_rate_msgs ?? 8);
    if ($('am-rate-win')) $('am-rate-win').value = String(cfg.automod_rate_window_sec ?? 10);
    if ($('am-max-mentions')) $('am-max-mentions').value = String(cfg.automod_max_mentions ?? 5);
    if ($('am-sb-cd')) $('am-sb-cd').value = String(cfg.soundboard_cooldown_sec ?? 5);
    if ($('am-dup-guard')) $('am-dup-guard').checked = cfg.automod_dup_guard !== false && String(cfg.automod_dup_guard) !== '0';
    if ($('am-block-links')) $('am-block-links').checked = Boolean(cfg.automod_block_links) && String(cfg.automod_block_links) !== '0';
    if ($('am-bad-words')) $('am-bad-words').value = String(cfg.automod_bad_words || '');
  }

  function renderSmInvites() {
    const chSel = $('inv-ch');
    if (chSel) {
      chSel.innerHTML = '<option value="">Default Lobby</option>' +
        st.channels.filter((c) => c.kind !== 'divider').map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    }
    const rSel = $('inv-role');
    if (rSel) {
      const roleIds = [...new Set([...CAT.POWER_IDS, ...st.roles.map((r) => String(r.id))])];
      rSel.innerHTML = '<option value="">None</option>' +
        roleIds.map((rid) => `<option value="${esc(rid)}">${esc(getRoleDisplayName(rid))}</option>`).join('');
    }
    const box = $('sm-invites-list');
    if (!box) return;
    const list = Array.isArray(st.invites) ? st.invites : [];
    if ($('sm-inv-cnt')) $('sm-inv-cnt').textContent = String(list.length);
    box.innerHTML = list.map((inv) => {
      const link = `https://deadlockpersian.com/voice/?invite=${encodeURIComponent(inv.code)}`;
      const exp = inv.expires_at ? new Date(inv.expires_at).toLocaleString() : 'Never';
      return `<div class="inset-row flex-wrap gap-sm">
        <div class="min-w-0">
          <div class="row-gap-sm"><code class="mono-xs text-hi">${esc(inv.code)}</code><span class="muted-xs mono-xs tabular">${inv.uses || 0}/${inv.max_uses || '∞'} uses</span></div>
          <div class="muted-xs">By ${esc(inv.creator_name || 'Staff')} · Expires ${esc(exp)}${inv.role_id ? ` · Role ${esc(getRoleDisplayName(inv.role_id))}` : ''}</div>
        </div>
        <div class="row-gap-sm">
          <button type="button" class="btn btn-xs" data-inv-copy="${esc(link)}">Copy link</button>
          <button type="button" class="btn btn-danger btn-xs" data-inv-rev="${esc(inv.code)}">Revoke</button>
        </div>
      </div>`;
    }).join('') || '<div class="muted-xs">No active invites</div>';
    box.querySelectorAll('[data-inv-copy]').forEach((b) => {
      b.onclick = () => navigator.clipboard?.writeText(b.dataset.invCopy).then(() => toast('Invite link copied.')).catch(() => {});
    });
    box.querySelectorAll('[data-inv-rev]').forEach((b) => {
      b.onclick = () => send({ type: 'admin:invite_revoke', code: b.dataset.invRev });
    });
  }

  function renderSmReports() {
    document.querySelectorAll('#rep-filter-tabs [data-rf]').forEach((b) => {
      b.classList.toggle('active', b.dataset.rf === st.reportFilter);
    });
    const list = Array.isArray(st.reports) ? st.reports : [];
    const filtered = list.filter((r) => {
      if (st.reportFilter === 'open') return r.status === 'open';
      if (st.reportFilter === 'resolved') return r.status !== 'open';
      return true;
    });
    const openCnt = list.filter((r) => r.status === 'open').length;
    if ($('sm-rep-cnt')) $('sm-rep-cnt').textContent = String(openCnt);
    const box = $('sm-reports-list');
    if (box) {
      box.innerHTML = filtered.map((r) => `
        <div class="inset-card stack-xs">
          <div class="row-between flex-wrap gap-sm">
            <div class="row-gap-sm"><strong class="strong-sm">${esc(r.target_name || r.target_uid || 'Member')}</strong><span class="${r.status === 'open' ? 'badge-amber' : 'badge-green'}">${esc(String(r.status || 'open').replace(/^./, (c) => c.toUpperCase()))}</span></div>
            <span class="muted-xs tabular">#${esc(r.id)} · by ${esc(r.reporter_name || 'User')}</span>
          </div>
          <div class="muted-sm">${esc(r.reason || '')}</div>
          ${r.resolution_note ? `<div class="muted-xs">Note: ${esc(r.resolution_note)}</div>` : ''}
          ${r.status === 'open' ? `<div class="row-gap-sm flex-wrap mt-xs">
            <button type="button" class="btn btn-primary btn-xs" data-rep-act="resolved" data-rep-id="${esc(r.id)}">Resolve</button>
            <button type="button" class="btn btn-xs" data-rep-act="dismissed" data-rep-id="${esc(r.id)}">Dismiss</button>
            ${r.target_uid ? `<button type="button" class="btn btn-xs" data-rep-warn="${esc(r.target_uid)}">Warn</button>` : ''}
            ${r.target_uid ? `<button type="button" class="btn btn-xs" data-rep-mute="${esc(r.target_uid)}">Mute</button>` : ''}
            ${r.target_uid ? `<button type="button" class="btn btn-danger btn-xs" data-rep-ban="${esc(r.target_uid)}">Ban</button>` : ''}
          </div>` : ''}
        </div>`).join('') || '<div class="muted-xs">No reports</div>';
      box.querySelectorAll('[data-rep-act]').forEach((b) => {
        b.onclick = () => send({ type: 'admin:report_resolve', id: Number(b.dataset.repId), status: b.dataset.repAct, resolution_note: b.dataset.repAct === 'resolved' ? 'Resolved by staff' : 'Dismissed' });
      });
      box.querySelectorAll('[data-rep-warn]').forEach((b) => { b.onclick = () => openCaseCreateDialog(b.dataset.repWarn, 'warn'); });
      box.querySelectorAll('[data-rep-mute]').forEach((b) => { b.onclick = () => send({ type: 'admin:user_voice_mod', target_uid: b.dataset.repMute, server_muted: true }); });
      box.querySelectorAll('[data-rep-ban]').forEach((b) => { b.onclick = () => openBanDialog(b.dataset.repBan); });
    }
    const casesBox = $('sm-cases-list');
    if (casesBox) {
      const recent = st.auditLog.filter((a) => ['WARN', 'BAN_CREATE', 'KICK', 'VOICE_MOD'].some((k) => String(a.action || '').includes(k))).slice(0, 12);
      casesBox.innerHTML = recent.map((a) => `<div class="inset-plain-row"><span class="truncate"><strong>${esc(a.action)}</strong> · ${esc(a.target)} — ${esc(a.details || '')}</span><span class="muted-xs">${esc(a.actor_name || '')}</span></div>`).join('') || '<div class="muted-xs">No moderation cases</div>';
    }
  }

  function renderSmScheduled() {
    const chSel = $('sched-ch');
    if (chSel) {
      chSel.innerHTML = '<option value="all">All Chat</option>' +
        st.channels.filter((c) => c.kind === 'text' || c.kind === 'info').map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    }
    const box = $('sm-sched-list');
    if (!box) return;
    const list = Array.isArray(st.scheduled) ? st.scheduled : [];
    box.innerHTML = list.map((s) => `
      <div class="inset-row flex-wrap gap-sm">
        <div class="min-w-0">
          <div class="row-gap-sm"><strong class="strong-xs">${esc(tabLabel(s.channel_id || 'all'))}</strong><span class="muted-xs mono-xs tabular">every ${esc(s.interval_mins)}m</span></div>
          <div class="muted-xs truncate">${esc(s.message || '')}</div>
        </div>
        <div class="row-gap-sm">
          <button type="button" class="sw ${s.enabled !== false && s.enabled !== 0 ? 'on' : ''}" data-sc-tog="${esc(s.id)}" data-sc-en="${s.enabled !== false && s.enabled !== 0 ? '0' : '1'}" aria-label="Toggle schedule"></button>
          <button type="button" class="btn btn-danger btn-xs" data-sc-del="${esc(s.id)}">Delete</button>
        </div>
      </div>`).join('') || '<div class="muted-xs">No scheduled announcements</div>';
    box.querySelectorAll('[data-sc-tog]').forEach((b) => {
      b.onclick = () => send({ type: 'admin:sched_toggle', id: Number(b.dataset.scTog), enabled: b.dataset.scEn === '1' });
    });
    box.querySelectorAll('[data-sc-del]').forEach((b) => {
      b.onclick = () => send({ type: 'admin:sched_delete', id: Number(b.dataset.scDel) });
    });
  }

  function renderSmEmojis() {
    renderSmEmojiQuota();
    const list = Array.isArray(st.customEmojis) ? st.customEmojis : [];
    if ($('sm-em-cnt')) $('sm-em-cnt').textContent = String(list.length);
    const box = $('sm-emoji-list');
    if (!box) return;
    if (!list.length) {
      box.innerHTML = '<div class="muted-xs" style="grid-column:1/-1;">No custom emojis or stickers yet</div>';
      return;
    }
    box.innerHTML = list.map((em) => `
      <div class="sm-emoji-card">
        <img src="${esc(resolveMediaUrl(em.url))}" alt="${esc(em.name)}" loading="lazy" />
        <div class="strong-xs mono-xs truncate">:${esc(em.name)}:</div>
        <div class="row-gap-sm">
          <span class="muted-xs">${em.kind === 'sticker' ? 'Sticker' : 'Emoji'}</span>
          <button type="button" class="btn btn-xs btn-danger" data-em-del="${esc(em.id)}">Delete</button>
        </div>
      </div>`).join('');
    box.querySelectorAll('[data-em-del]').forEach((b) => {
      b.onclick = () => send({ type: 'admin:emoji_delete', id: b.dataset.emDel });
    });
  }

  function renderEmojiPicker(tab) {
    const kind = tab || st._emojiPickerTab || 'emoji';
    st._emojiPickerTab = kind;
    const grid = $('emoji-pop-grid');
    if (!grid) return;
    document.querySelectorAll('#emoji-picker-pop [data-ep-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.epTab === kind);
    });
    grid.classList.toggle('stickers', kind === 'sticker');
    const items = (Array.isArray(st.customEmojis) ? st.customEmojis : []).filter((e) => e.kind === kind);
    if (!items.length) {
      grid.innerHTML = `<div class="muted-xs" style="grid-column:1/-1;text-align:center;padding:18px 8px;">No server ${kind === 'sticker' ? 'stickers' : 'emojis'} yet. Admins can add them in Server Settings.</div>`;
      return;
    }
    grid.innerHTML = items.map((em) => `
      <button type="button" class="emoji-pop-btn" data-ep-id="${esc(em.id)}" title=":${esc(em.name)}:">
        <img src="${esc(resolveMediaUrl(em.url))}" alt="${esc(em.name)}" loading="lazy" />
      </button>`).join('');
    grid.querySelectorAll('[data-ep-id]').forEach((b) => {
      b.onclick = () => {
        const em = items.find((x) => x.id === b.dataset.epId);
        if (!em) return;
        if (em.kind === 'sticker') {
          const chId = st.activeChatTab;
          const clientNonce = `n-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
          if (st.self?.uid) {
            const optMsg = {
              id: `tmp-${clientNonce}`, client_nonce: clientNonce, channel_id: chId,
              sender_uid: st.self.uid, content: '', reply_to_id: st.replyTo?.id || null,
              attachments: [em.url], edited_at: null, created_at: Date.now(), reactions: {}, pending: true,
            };
            if (!st.messages.has(chId)) st.messages.set(chId, []);
            st.messages.get(chId).push(optMsg);
            appendSingleMessage(optMsg);
          }
          send({ type: 'chat:send', channel_id: chId, content: '', attachments: [em.url], client_nonce: clientNonce });
          $('emoji-picker-pop')?.classList.add('hidden');
        } else {
          const inp = $('composer-in');
          if (inp) {
            const sep = inp.value && !inp.value.endsWith(' ') ? ' ' : '';
            inp.value += `${sep}:${em.name}: `;
            syncComposerHeight();
            inp.focus();
          }
        }
      };
    });
  }

  function renderSmBackups() {
    const box = $('sm-backups-list');
    const list = Array.isArray(st.backups) ? st.backups : [];
    if ($('sm-bk-cnt')) $('sm-bk-cnt').textContent = String(list.length);
    if (!box) return;
    box.innerHTML = list.map((b) => {
      const fname = b.filename || b.name || '';
      const ts = b.created_at ? new Date(b.created_at).toLocaleString() : '';
      return `<div class="inset-row flex-wrap gap-sm">
        <div class="min-w-0">
          <div class="strong-xs mono-xs truncate">${esc(fname)}</div>
          <div class="muted-xs tabular">${esc(formatBytes(b.size || 0))}${ts ? ` · ${esc(ts)}` : ''}</div>
        </div>
        <div class="row-gap-sm">
          <button type="button" class="btn btn-xs" data-bk-res="${esc(fname)}">Restore</button>
          <button type="button" class="btn btn-danger btn-xs" data-bk-del="${esc(fname)}">Delete</button>
        </div>
      </div>`;
    }).join('') || '<div class="muted-xs">No snapshots yet</div>';
    box.querySelectorAll('[data-bk-res]').forEach((b) => {
      b.onclick = () => {
        const fn = b.dataset.bkRes;
        showQuickDialog({
          title: 'Restore backup',
          danger: true,
          confirmLabel: 'Restore',
          bodyHtml: `<div class="muted-sm"><code>${esc(fn)}</code></div>`,
          onConfirm: () => send({ type: 'admin:backup_restore', filename: fn }),
        });
      };
    });
    box.querySelectorAll('[data-bk-del]').forEach((b) => {
      b.onclick = () => send({ type: 'admin:backup_delete', filename: b.dataset.bkDel });
    });
  }

  function renderSmHealth() {
    const kpiBox = $('sm-health-kpis');
    const roomsBox = $('sm-health-rooms');
    const tsEl = $('sm-health-ts');
    const h = st.healthData;
    if (!kpiBox || !roomsBox) return;
    if (!h) {
      kpiBox.innerHTML = '';
      roomsBox.innerHTML = '<div class="muted-xs">Loading</div>';
      return;
    }
    if (tsEl) tsEl.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const kpis = [
      ['Uptime', formatDurationShort(h.uptime_s)],
      ['RAM RSS', `${h.memory_mb ?? 0} MB`],
      ['Heap', `${h.heap_mb ?? 0} MB`],
      ['Online', `${h.online_users ?? 0} / ${h.total_users ?? 0}`],
      ['Voice rooms', String(h.voice_rooms ?? 0)],
      ['Temp rooms', String(h.temp_channels ?? 0)],
      ['Messages', String(h.total_messages ?? 0)],
      ['Bans / cases', `${h.active_bans ?? 0} / ${h.active_cases ?? 0}`],
    ];
    kpiBox.innerHTML = kpis.map(([lbl, val]) => `<div class="kpi-card"><span class="kpi-lbl">${esc(lbl)}</span><span class="kpi-val">${esc(val)}</span></div>`).join('');

    const rooms = Array.isArray(h.rooms) ? h.rooms : [];
    roomsBox.innerHTML = rooms.length ? rooms.map((r) => `
      <div class="health-room">
        <div class="row-between">
          <span class="row-gap-sm">${SVG.speaker}<strong class="strong-xs">${esc(r.name)}</strong>${r.is_temp ? '<span class="ch-tag ch-tag-temp">Temp</span>' : ''}</span>
          <span class="muted-xs tabular">${(r.members || []).length} user${(r.members || []).length === 1 ? '' : 's'}</span>
        </div>
        <div class="health-members">
          ${(r.members || []).map((m) => `
            <span class="health-member-chip">
              <span>${esc(m.nickname || m.uid)}</span>
              <button type="button" class="btn btn-xs" data-hm-mv="${esc(m.uid)}">Move</button>
              <button type="button" class="btn btn-danger btn-xs" data-hm-kick="${esc(m.uid)}">Kick</button>
            </span>`).join('') || '<span class="muted-xs">Empty</span>'}
        </div>
      </div>`).join('') : '<div class="muted-xs">No active voice rooms</div>';

    roomsBox.querySelectorAll('[data-hm-mv]').forEach((b) => {
      b.onclick = () => openBulkActionDialog([b.dataset.hmMv], []);
    });
    roomsBox.querySelectorAll('[data-hm-kick]').forEach((b) => {
      b.onclick = () => send({ type: 'admin:user_kick', target_uid: b.dataset.hmKick, from_channel: true });
    });
  }

  function renderServerMgmtCounts() {
    if ($('sm-ch-cnt')) $('sm-ch-cnt').textContent = String(st.channels.length);
    if ($('sm-role-cnt')) $('sm-role-cnt').textContent = String(st.roles.length || Object.keys(CAT.GROUP_NAMES).length);
    if ($('sm-mem-cnt')) $('sm-mem-cnt').textContent = String(st.users.size);
    if ($('sm-inv-cnt')) $('sm-inv-cnt').textContent = String((st.invites || []).length);
    if ($('sm-rep-cnt')) $('sm-rep-cnt').textContent = String((st.reports || []).filter((r) => r.status === 'open').length);
    if ($('sm-bot-cnt')) $('sm-bot-cnt').textContent = String((st.bots.length ? st.bots : CAT.TS3_BOTS).length);
    if ($('sm-ban-cnt')) $('sm-ban-cnt').textContent = String(st.bans.length);
    if ($('sm-bk-cnt')) $('sm-bk-cnt').textContent = String((st.backups || []).length);
    if ($('sm-srv-cnt')) $('sm-srv-cnt').textContent = String((st.globalServers || st.servers || []).length);
  }

  function renderSmChannels() {
    const box = $('sm-channels-list');
    if (!box) return;
    const ordered = [...st.channels].sort((a, b) => a.sort_order - b.sort_order);
    box.innerHTML = ordered.map((ch) => `
      <div class="ch-mgmt-row">
        <div class="row-gap-sm min-w-0">
          ${ch.kind === 'divider' ? '<span class="muted-xs">Divider</span>' : ch.kind === 'voice' ? SVG.speaker : SVG.hash}
          <strong class="strong-sm truncate">${esc(ch.name)}</strong>
          ${ch.is_temp_generator ? '<span class="muted-xs">Generator</span>' : ''}
          ${ch.is_temp ? '<span class="muted-xs">Temp</span>' : ''}
          ${ch.max_users > 0 ? `<span class="muted-xs tabular">Max ${ch.max_users}</span>` : ''}
        </div>
        <div class="row-gap-sm">
          ${ch.kind !== 'divider' ? `<button type="button" class="btn btn-xs" data-sm-bnch="${esc(ch.id)}">Banner</button>` : ''}
          <button type="button" class="btn btn-xs" data-sm-clch="${esc(ch.id)}">Clone</button>
          <button type="button" class="btn btn-xs" data-sm-edch="${esc(ch.id)}">Edit</button>
          ${!ch.is_default ? `<button type="button" class="btn btn-danger btn-xs" data-sm-dlch="${esc(ch.id)}">Delete</button>` : ''}
        </div>
      </div>`).join('') || '<div class="muted-xs">No channels</div>';

    box.querySelectorAll('[data-sm-bnch]').forEach((b) => { b.onclick = () => openChannelModal(b.dataset.smBnch, null, null, 'banner'); });
    box.querySelectorAll('[data-sm-clch]').forEach((b) => { b.onclick = () => send({ type: 'admin:channel_clone', id: b.dataset.smClch }); });
    box.querySelectorAll('[data-sm-edch]').forEach((b) => { b.onclick = () => openChannelModal(b.dataset.smEdch, null, null, 'general'); });
    box.querySelectorAll('[data-sm-dlch]').forEach((b) => { b.onclick = () => send({ type: 'admin:channel_delete', id: b.dataset.smDlch }); });
  }

  function renderSmRoles() {
    const listBox = $('sm-roles-list');
    const editor = $('sm-role-editor');
    if (!listBox || !editor) return;

    const isGlobal = isGlobalAdmin();
    const globalIdSet = new Set(GLOBAL_ROLE_DEFS.map(([gid]) => gid));
    const serverScopedRoles = st.roles.filter((r) => !globalIdSet.has(String(r.id)) && (!r.server_id || r.server_id === st.activeServerId));

    let html = '';
    if (isGlobal) {
      const colG = Boolean(st.collapsedRoleCats['sm:global']);
      html += `<button type="button" class="role-cat-hdr" data-sm-rcat="global">
        <span><span class="role-cat-chev">${colG ? '▸' : '▾'}</span>Global Roles</span>
        <span class="role-cat-badge">Global</span>
      </button>`;
      if (!colG) {
        html += '<div class="sm-role-grid">';
        for (const [gid, gLabel] of GLOBAL_ROLE_DEFS) {
          html += `<button type="button" class="role-row ${String(st.selectedRoleId) === gid ? 'active' : ''}" data-sm-role="${esc(gid)}" title="${esc(gLabel)}">
            <span class="row-gap-sm min-w-0">${roleIconAndEmojiHtml(gid, 14)}<span class="truncate">${esc(gLabel)}</span></span>
          </button>`;
        }
        html += '</div>';
      }
    }

    for (const cat of CAT.ROLE_CATEGORIES) {
      const col = Boolean(st.collapsedRoleCats[`sm:${cat.id}`]);
      const baseIds = isGlobal ? cat.ids : [];
      const catCustomIds = serverScopedRoles.filter((r) => r.category === cat.id).map((r) => String(r.id));
      const roleIds = [...new Set([...baseIds, ...catCustomIds])];
      if (!isGlobal && !roleIds.length) continue;
      html += `<button type="button" class="role-cat-hdr" data-sm-rcat="${esc(cat.id)}">
        <span><span class="role-cat-chev">${col ? '▸' : '▾'}</span>${esc(cat.label)}</span>
        ${cat.hasPowers ? '<span class="role-cat-badge">Power</span>' : ''}
      </button>`;
      if (col) continue;
      html += '<div class="sm-role-grid">';
      for (const rid of roleIds) {
        const rObj = st.roles.find((r) => String(r.id) === String(rid));
        const name = rObj?.name || CAT.GROUP_NAMES[rid] || rid;
        html += `<button type="button" class="role-row ${String(st.selectedRoleId) === String(rid) ? 'active' : ''}" data-sm-role="${esc(rid)}" title="${esc(name)}">
          <span class="row-gap-sm min-w-0">${roleIconAndEmojiHtml(rid, 14)}<span class="truncate" dir="auto">${esc(name)}</span></span>
        </button>`;
      }
      html += '</div>';
    }
    listBox.innerHTML = html || '<div class="muted-xs" style="padding:8px;">No server groups yet. Click New group to create one.</div>';

    listBox.querySelectorAll('[data-sm-rcat]').forEach((b) => {
      b.onclick = () => {
        const k = `sm:${b.dataset.smRcat}`;
        st.collapsedRoleCats[k] = !st.collapsedRoleCats[k];
        renderSmRoles();
      };
    });
    listBox.querySelectorAll('[data-sm-role]').forEach((b) => {
      b.onclick = () => {
        st.selectedRoleId = b.dataset.smRole;
        renderSmRoles();
      };
    });

    const gDef = GLOBAL_ROLE_DEFS.find(([gid]) => gid === String(st.selectedRoleId));
    const roleObj = st.roles.find((r) => String(r.id) === String(st.selectedRoleId)) || (gDef ? {
      id: gDef[0],
      name: gDef[1],
      category: 'global',
      color: '#8b94a3',
      icon_url: '',
      permissions: {},
    } : {
      id: st.selectedRoleId,
      name: CAT.GROUP_NAMES[st.selectedRoleId] || st.selectedRoleId,
      category: CAT.roleCatOf(st.selectedRoleId).id,
      color: '#8b94a3',
      icon_url: '',
      permissions: {},
    });
    const isPower = roleObj.category === 'power';
    const perms = roleObj.permissions || {};
    const iconPreviewUrl = roleObj.icon_url ? resolveMediaUrl(roleObj.icon_url) : '';

    editor.innerHTML = `
      <div class="row-between">
        <strong class="strong-md" dir="auto">${esc(roleObj.name)}</strong>
        ${!['72', '16', '17'].includes(String(roleObj.id)) && !gDef ? `<button type="button" class="btn btn-danger btn-xs" id="btn-sm-del-role">Delete</button>` : `<span class="muted-xs">${gDef ? 'Global role' : 'Core role'}</span>`}
      </div>
      <div class="grid-2">
        <div class="stack-xs"><label class="field-label">Group name</label><input id="sm-re-name" class="field" dir="auto" value="${esc(roleObj.name)}" /></div>
        <div class="stack-xs">
          <label class="field-label">Color</label>
          <div class="color-input-wrap">
            <input id="sm-re-color-pick" type="color" class="color-swatch-in" value="${esc(/^#[0-9a-f]{6}$/i.test(roleObj.color || '') ? roleObj.color : '#8b94a3')}" />
            <input id="sm-re-color" class="field mono-xs flex-1" value="${esc(roleObj.color || '#8b94a3')}" />
          </div>
        </div>
      </div>
      <div class="stack-xs">
        <label class="field-label" for="sm-role-icon-url">Group icon</label>
        <div class="row-gap-sm">
          <span class="sm-role-icon-prev" id="sm-role-icon-prev">${iconPreviewUrl ? `<img src="${esc(iconPreviewUrl)}" alt="" />` : '<span class="muted-xs">—</span>'}</span>
          <input id="sm-role-icon-url" class="field mono-xs flex-1" value="${esc(roleObj.icon_url || '')}" placeholder="Image URL or upload" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" />
          <label for="in-sm-role-icon" role="button" tabindex="0" class="btn btn-xs cursor-pointer" id="btn-sm-role-icon-up">Upload</label>
          <input type="file" id="in-sm-role-icon" accept="image/png,image/gif,image/webp,image/jpeg" class="sr-file-in" />
        </div>
      </div>
      ${isPower ? `
        <div class="stack-sm border-top pt-sm">
          <div class="sm-sec-lbl">Power</div>
          <div class="stack-xs">
            ${ROLE_POWER_FIELDS.map((pf) => {
              const val = Math.max(0, Math.min(100, Number(perms[pf.key] ?? 0)));
              return `<div class="inset-row" style="gap:12px;">
                <span class="strong-xs" style="min-width:112px;">${esc(pf.label)}</span>
                <input type="range" min="0" max="100" value="${val}" class="rng flex-1" data-sm-pow="${esc(pf.key)}" />
                <span class="mono-xs tabular text-hi" style="min-width:28px;text-align:right;" data-sm-pow-lbl="${esc(pf.key)}">${val}</span>
              </div>`;
            }).join('')}
          </div>
        </div>
        <div class="stack-sm border-top pt-sm">
          <div class="row-between">
            <div class="sm-sec-lbl">Permissions</div>
          </div>
          ${ROLE_PERM_GROUPS.map((grp) => `
            <div class="stack-xs">
              <div class="muted-xs">${esc(grp.label)}</div>
              <div class="grid-2" style="gap:8px;">
                ${grp.items.map((pd) => `<div class="inset-row"><span class="strong-xs">${esc(pd.label)}</span><button type="button" class="sw ${perms[pd.key] ? 'on' : ''}" data-sm-perm="${esc(pd.key)}"></button></div>`).join('')}
              </div>
            </div>`).join('')}
        </div>` : '<div class="inset-card muted-xs">Cosmetic group — permissions apply only to Power / Role groups</div>'}
      <div class="row-end"><button type="button" class="btn btn-primary btn-sm" id="btn-sm-save-role">Save group</button></div>`;

    const colorPick = $('sm-re-color-pick');
    const colorTxt = $('sm-re-color');
    colorPick?.addEventListener('input', () => { if (colorTxt) colorTxt.value = colorPick.value; });
    colorTxt?.addEventListener('input', () => { if (colorPick && /^#[0-9a-f]{6}$/i.test(colorTxt.value.trim())) colorPick.value = colorTxt.value.trim(); });

    const iconInput = $('sm-role-icon-url');
    const iconPrev = $('sm-role-icon-prev');
    const updateIconPrev = () => {
      if (!iconPrev) return;
      const u = resolveMediaUrl(iconInput?.value.trim() || '');
      iconPrev.innerHTML = u ? `<img src="${esc(u)}" alt="" />` : '<span class="muted-xs">—</span>';
    };
    iconInput?.addEventListener('input', updateIconPrev);
    const iconFile = $('in-sm-role-icon');
    iconFile?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.onerror = () => reject(new Error('Failed to read image file.'));
          r.readAsDataURL(file);
        });
        const url = await uploadMediaBlob('emoji', file.type || 'image/png', dataUrl);
        if (iconInput) iconInput.value = url;
        updateIconPrev();
        toast('Group icon uploaded.');
      } catch (err) {
        toast(`Icon upload failed: ${err?.message || err}`);
      }
    });

    const pushRoleUpdate = (showToastMsg = false) => {
      const nextPerms = {};
      if (isPower) {
        editor.querySelectorAll('[data-sm-perm]').forEach((sw) => {
          nextPerms[sw.dataset.smPerm] = sw.classList.contains('on');
        });
        editor.querySelectorAll('[data-sm-pow]').forEach((sl) => {
          nextPerms[sl.dataset.smPow] = Number(sl.value || 0);
        });
      }
      send({
        type: 'admin:role_update',
        id: roleObj.id,
        patch: {
          name: $('sm-re-name')?.value.trim() || roleObj.name,
          category: roleObj.category,
          color: $('sm-re-color')?.value.trim() || '#8b94a3',
          icon_url: $('sm-role-icon-url')?.value.trim() || '',
          permissions: nextPerms,
        },
      });
      if (showToastMsg) toast(`Saved role "${roleObj.name}".`);
    };

    editor.querySelectorAll('[data-sm-pow]').forEach((sl) => {
      sl.oninput = () => {
        const lbl = editor.querySelector(`[data-sm-pow-lbl="${sl.dataset.smPow}"]`);
        if (lbl) lbl.textContent = sl.value;
      };
      sl.onchange = () => pushRoleUpdate(false);
    });

    editor.querySelectorAll('[data-sm-perm]').forEach((sw) => {
      sw.onclick = () => {
        sw.classList.toggle('on');
        pushRoleUpdate(false);
      };
    });
    const saveBtn = $('btn-sm-save-role');
    if (saveBtn) {
      saveBtn.onclick = () => pushRoleUpdate(true);
    }
    const delBtn = $('btn-sm-del-role');
    if (delBtn) {
      delBtn.onclick = () => send({ type: 'admin:role_delete', id: roleObj.id });
    }
  }

  function renderSmMembers() {
    const box = $('sm-members-list');
    if (!box) return;
    document.querySelectorAll('#sm-member-filters [data-mf]').forEach((b) => {
      b.classList.toggle('active', b.dataset.mf === st.memberFilter);
    });
    const q = ($('sm-member-search')?.value || '').trim().toLowerCase();
    const list = [...st.users.values()].filter((u) => {
      if (q && !String(u.nickname || '').toLowerCase().includes(q) && !String(u.uid || '').toLowerCase().includes(q)) return false;
      const pres = st.online.get(u.uid);
      if (st.memberFilter === 'online' && !pres) return false;
      if (st.memberFilter === 'staff' && !userHasRole(u, '72') && !userHasRole(u, '15') && !userHasRole(u, '113')) return false;
      if (st.memberFilter === 'vip' && !u.is_vip && !userHasRole(u, '320')) return false;
      if (st.memberFilter === 'muted' && !(pres?.server_muted ?? u.server_muted)) return false;
      return true;
    });
    box.innerHTML = list.map((u) => {
      const pres = st.online.get(u.uid);
      const isVipPlus = Boolean(u.is_vip_plus || userHasRole(u, '324'));
      const isVip = Boolean(u.is_vip || userHasRole(u, '320'));
      const sMuted = Boolean(pres?.server_muted ?? u.server_muted);
      const sDeaf = Boolean(pres?.server_deafened ?? u.server_deafened);
      return `<div class="inset-row flex-wrap">
        <div class="row-gap-sm min-w-0">
          <span class="u-av ${isHeroAv(u) ? 'is-hero-av' : ''}" style="width:26px;height:26px;">${avatarInnerHtml(u)}</span>
          <div class="min-w-0">
            <div class="row-gap-sm"><strong class="strong-sm truncate">${esc(u.nickname)}</strong>${isVipPlus ? '<span class="vip-pill">VIP+</span>' : (isVip ? '<span class="vip-pill">VIP</span>' : '')}</div>
            <div class="muted-xs mono-xs truncate">${esc(u.uid)}</div>
          </div>
        </div>
        <div class="sm-member-acts">
          <button type="button" class="btn btn-xs" data-mm-rename="${esc(u.uid)}">Rename</button>
          <button type="button" class="btn btn-xs" data-mm-vip="${esc(u.uid)}" data-mm-vipval="${isVip ? '0' : '1'}">${isVip ? 'Revoke VIP' : 'Grant VIP'}</button>
          <button type="button" class="btn btn-xs" data-mm-roles="${esc(u.uid)}">Roles</button>
          <button type="button" class="btn btn-xs" data-mm-warn="${esc(u.uid)}">Warn</button>
          <button type="button" class="btn btn-xs" data-mm-note="${esc(u.uid)}">Note</button>
          <button type="button" class="btn btn-xs" data-mm-hist="${esc(u.uid)}">History</button>
          <button type="button" class="btn btn-xs" data-mm-mute="${esc(u.uid)}" data-mm-val="${sMuted ? '0' : '1'}">${sMuted ? 'Unmute' : 'Mute'}</button>
          <button type="button" class="btn btn-xs" data-mm-deaf="${esc(u.uid)}" data-mm-val="${sDeaf ? '0' : '1'}">${sDeaf ? 'Undeafen' : 'Deafen'}</button>
          <button type="button" class="btn btn-xs" data-mm-kick="${esc(u.uid)}">Kick</button>
          <button type="button" class="btn btn-danger btn-xs" data-mm-ban="${esc(u.uid)}">Ban</button>
        </div>
      </div>`;
    }).join('') || '<div class="muted-xs">No matching users</div>';

    box.querySelectorAll('[data-mm-rename]').forEach((b) => { b.onclick = () => openForceRenameDialog(b.dataset.mmRename); });
    box.querySelectorAll('[data-mm-vip]').forEach((b) => { b.onclick = () => send({ type: 'admin:user_toggle_vip', target_uid: b.dataset.mmVip, vip: b.dataset.mmVipval === '1' }); });
    box.querySelectorAll('[data-mm-roles]').forEach((b) => { b.onclick = () => openUserRoleSubmenu(b.getBoundingClientRect(), b.dataset.mmRoles); });
    box.querySelectorAll('[data-mm-warn]').forEach((b) => { b.onclick = () => openCaseCreateDialog(b.dataset.mmWarn, 'warn'); });
    box.querySelectorAll('[data-mm-note]').forEach((b) => { b.onclick = () => openCaseCreateDialog(b.dataset.mmNote, 'note'); });
    box.querySelectorAll('[data-mm-hist]').forEach((b) => { b.onclick = () => openModHistoryModal(b.dataset.mmHist); });
    box.querySelectorAll('[data-mm-mute]').forEach((b) => { b.onclick = () => send({ type: 'admin:user_voice_mod', target_uid: b.dataset.mmMute, server_muted: b.dataset.mmVal === '1' }); });
    box.querySelectorAll('[data-mm-deaf]').forEach((b) => { b.onclick = () => send({ type: 'admin:user_voice_mod', target_uid: b.dataset.mmDeaf, server_deafened: b.dataset.mmVal === '1' }); });
    box.querySelectorAll('[data-mm-kick]').forEach((b) => { b.onclick = () => send({ type: 'admin:user_kick', target_uid: b.dataset.mmKick, from_channel: false }); });
    box.querySelectorAll('[data-mm-ban]').forEach((b) => { b.onclick = () => openBanDialog(b.dataset.mmBan); });
  }

  const BOT_CMD_LIST = ['help', 'me', 'sync', 'cid', 'channels', 'whois', 'match', 'recall', 'login', 'hub', 'clean', 'botinfo'];

  function renderSmBots() {
    const box = $('sm-bots-list');
    if (!box) return;
    const bots = st.bots.length ? st.bots : CAT.TS3_BOTS;
    const cfg = st.botsConfig || {};
    const botsEnabled = cfg.bot_bots_enabled === undefined ? true : (cfg.bot_bots_enabled === '1' || cfg.bot_bots_enabled === true);
    const stickyEnabled = cfg.bot_sticky_enabled === undefined ? true : (cfg.bot_sticky_enabled === '1' || cfg.bot_sticky_enabled === true);
    const stickyDelaySec = Math.max(0.5, Math.min(60, Number(cfg.bot_sticky_delay_ms ?? 1500) / 1000));
    const welcomeEnabled = cfg.bot_welcome_enabled === '1' || cfg.bot_welcome_enabled === true;
    const welcomeMode = String(cfg.bot_welcome_mode || 'dm').toLowerCase() === 'poke' ? 'poke' : 'dm';
    const welcomeMsg = String(cfg.bot_welcome_msg ?? 'Welcome to DeadlockPersian, %n.');
    const adsEnabled = cfg.bot_ads_enabled === '1' || cfg.bot_ads_enabled === true;
    const adsInterval = String(cfg.bot_ads_interval_sec ?? '900');
    const adsLines = String(cfg.bot_ads_lines ?? '');
    const followUids = String(cfg.bot_follow_uids ?? '');
    const disabledCmds = new Set(Array.isArray(cfg.bot_disabled_cmds) ? cfg.bot_disabled_cmds : []);

    const isSpecial = st.selectedBotId === '__global__' || st.selectedBotId === '__sched__';
    if (!st.selectedBotId || (!isSpecial && !bots.some((b) => b.id === st.selectedBotId))) {
      st.selectedBotId = bots[0]?.id || 'dlp';
    }
    const sel = isSpecial ? null : (bots.find((b) => b.id === st.selectedBotId) || bots[0]);
    const botSubTab = st.botSubTab || 'general';
    const voiceChannels = st.channels.filter((c) => c.kind === 'voice').sort((a, b) => a.sort_order - b.sort_order);
    const textChannels = [
      { id: 'all', name: 'All Chat' },
      ...st.channels.filter((c) => c.kind === 'text' || c.kind === 'info'),
    ];
    const onlineHumans = [...st.online.values()].filter((p) => !p.is_bot);
    const allHumans = [...st.users.values()].filter((u) => !String(u.uid || '').startsWith('bot:'));
    const chOpts = (selId) => voiceChannels.map((c) => `<option value="${esc(c.id)}" ${String(c.id) === String(selId) ? 'selected' : ''}>${esc(c.name)}</option>`).join('');

    const listHtml = bots.map((b) => {
      const online = b.online !== false;
      const m = b.music || null;
      const playing = online && Boolean(m?.enabled && m?.track_url);
      const dotColor = !online ? 'var(--red)' : (playing ? 'var(--green)' : 'var(--ink-3)');
      return `<button type="button" class="bot-rail-item ${b.id === st.selectedBotId ? 'active' : ''}" data-sm-bot="${esc(b.id)}">
        <span class="row-gap-sm min-w-0">
          <span style="width:6px;height:6px;border-radius:1.5px;background:${dotColor};flex-shrink:0;"></span>
          <span class="truncate">${esc(b.name)}</span>
        </span>
      </button>`;
    }).join('');

    let rightHtml = '';
    if (st.selectedBotId === '__global__') {
      rightHtml = `
        <div class="inset-card bot-editor-card stack-md">
          <div class="row-between">
            <strong class="strong-md">Global settings</strong>
            <button type="button" class="btn btn-primary btn-sm" id="btn-save-bots-cfg">Save</button>
          </div>
          <div class="grid-2 border-top pt-sm">
            <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="bot-cfg-global" ${botsEnabled ? 'checked' : ''} /><span class="strong-xs">Bots online</span></label>
            <div class="row-between gap-sm">
              <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="bot-cfg-sticky" ${stickyEnabled ? 'checked' : ''} /><span class="strong-xs">Sticky home</span></label>
              <input id="bot-cfg-sticky-delay" type="number" min="0.5" max="60" step="0.5" class="field sm-inline-in tabular" style="width:66px;" value="${esc(stickyDelaySec)}" title="Sticky delay (seconds)" />
            </div>
          </div>
          <div class="stack-xs border-top pt-sm">
            <div class="row-between gap-sm">
              <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="bot-cfg-welcome-en" ${welcomeEnabled ? 'checked' : ''} /><span class="strong-xs">Welcome message</span></label>
              <select id="bot-cfg-welcome-mode" class="field sm-inline-in" style="width:88px;">
                <option value="dm" ${welcomeMode === 'dm' ? 'selected' : ''}>DM</option>
                <option value="poke" ${welcomeMode === 'poke' ? 'selected' : ''}>Poke</option>
              </select>
            </div>
            <input id="bot-cfg-welcome-msg" class="field" maxlength="500" value="${esc(welcomeMsg)}" placeholder="Message (%n)" />
          </div>
          <div class="stack-xs border-top pt-sm">
            <div class="row-between gap-sm">
              <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="bot-cfg-ads-en" ${adsEnabled ? 'checked' : ''} /><span class="strong-xs">Announcements</span></label>
              <div class="row-gap-sm"><span class="muted-xs">Sec</span><input id="bot-cfg-ads-int" type="number" min="30" max="86400" class="field sm-inline-in tabular" style="width:76px;" value="${esc(adsInterval)}" /></div>
            </div>
            <textarea id="bot-cfg-ads-lines" class="field" rows="2" placeholder="One per line">${esc(adsLines)}</textarea>
          </div>
          <div class="stack-xs border-top pt-sm">
            <label class="field-label" for="bot-cfg-follow">Follow UIDs</label>
            <input id="bot-cfg-follow" class="field mono-xs" value="${esc(followUids)}" placeholder="UID1, UID2" />
          </div>
          <div class="stack-xs border-top pt-sm">
            <div class="sm-sec-lbl">Commands</div>
            <div class="grid-4" style="gap:6px;">
              ${BOT_CMD_LIST.map((c) => `<label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" data-bot-cmd="${c}" ${disabledCmds.has(c) ? '' : 'checked'} /><span class="mono-xs">!${c}</span></label>`).join('')}
            </div>
          </div>
        </div>`;
    } else if (st.selectedBotId === '__sched__') {
      rightHtml = `<div id="sm-sched-slot"></div>`;
    } else if (sel) {
      const online = sel.online !== false;
      const m = sel.music || (cfg.bot_music && cfg.bot_music[sel.id]) || {};
      const mEnabled = Boolean(m.enabled);
      const mLoop = m.loop !== false;
      const mVol = Math.max(0, Math.min(100, Number(m.volume ?? (sel.id === 'rem' ? 25 : 50))));
      const mName = String(m.track_name || '');
      const mUrl = String(m.track_url || '');
      const fn = String(sel.fn || 'utility');
      const avKind = sel.avatar_kind === 'url' ? 'url' : 'hero';
      const avVal = String(sel.avatar_value ?? '23');
      const sendType = st.botSendType || 'channel';

      const targetOpts = sendType === 'channel'
        ? textChannels.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')
        : (sendType === 'poke'
            ? onlineHumans.map((p) => `<option value="${esc(p.uid)}">${esc(p.nickname || p.uid)}</option>`).join('')
            : allHumans.map((u) => `<option value="${esc(u.uid)}">${esc(u.nickname || u.uid)}</option>`).join(''));

      rightHtml = `
        <div class="inset-card bot-editor-card stack-md">
          <div class="row-between flex-wrap gap-sm">
            <div class="row-gap-sm min-w-0">
              <strong class="strong-md truncate">${esc(sel.name)}</strong>
              <span class="muted-xs" style="color:${online ? 'var(--green-hi)' : 'var(--red-hi)'};">${online ? (mEnabled && mUrl ? 'Playing' : 'Online') : 'Offline'}</span>
            </div>
            <div class="row-gap-sm">
              <button type="button" class="btn btn-xs ${online ? '' : 'btn-primary'}" data-bot-act="spawn" data-bot-id="${esc(sel.id)}">Spawn</button>
              <button type="button" class="btn btn-xs" data-bot-act="despawn" data-bot-id="${esc(sel.id)}">Stop</button>
              <button type="button" class="btn btn-xs" data-bot-act="reset_home" data-bot-id="${esc(sel.id)}">Home</button>
              ${sel.is_custom ? `<button type="button" class="btn btn-danger btn-xs" data-bot-act="delete" data-bot-id="${esc(sel.id)}">Delete</button>` : ''}
            </div>
          </div>

          <div class="fr-tabs-bar" role="tablist">
            <button type="button" class="fr-tab-btn ${botSubTab === 'general' ? 'active' : ''}" data-bot-sub="general">General</button>
            <button type="button" class="fr-tab-btn ${botSubTab === 'music' ? 'active' : ''}" data-bot-sub="music">Music</button>
            <button type="button" class="fr-tab-btn ${botSubTab === 'send' ? 'active' : ''}" data-bot-sub="send">Message</button>
          </div>

          <div class="stack-md ${botSubTab === 'general' ? '' : 'hidden'}">
            <div class="grid-2">
              <div class="stack-xs"><label class="field-label">Name</label><input id="be-name" class="field" maxlength="48" value="${esc(sel.name)}" /></div>
              <div class="stack-xs"><label class="field-label">Role</label><input id="be-role" class="field" maxlength="80" value="${esc(sel.role || '')}" placeholder="Description" /></div>
              <div class="stack-xs"><label class="field-label">Status</label><input id="be-status" class="field" maxlength="40" value="${esc(sel.status_text || sel.mode || '')}" placeholder="Activity" /></div>
              <div class="stack-xs">
                <label class="field-label">Mode</label>
                <select id="be-fn" class="field">
                  <option value="coordinator" ${fn === 'coordinator' ? 'selected' : ''}>Coordinator</option>
                  <option value="music" ${fn === 'music' ? 'selected' : ''}>Music</option>
                  <option value="greeter" ${fn === 'greeter' ? 'selected' : ''}>Greeter</option>
                  <option value="announcer" ${fn === 'announcer' ? 'selected' : ''}>Announcer</option>
                  <option value="utility" ${fn === 'utility' ? 'selected' : ''}>Utility</option>
                </select>
              </div>
              <div class="stack-xs"><label class="field-label">Home channel</label><select id="be-home" class="field">${chOpts(sel.home_cid || sel.cid)}</select></div>
              <div class="stack-xs">
                <label class="field-label">Move now</label>
                <div class="row-gap-sm">
                  <select id="be-move-ch" class="field flex-1">${chOpts(sel.cid)}</select>
                  <button type="button" class="btn btn-xs" id="btn-be-move" style="flex-shrink:0;">Move</button>
                </div>
              </div>
            </div>
            <div class="grid-2">
              <div class="stack-xs">
                <label class="field-label">Avatar</label>
                <div class="row-gap-sm">
                  <select id="be-av-kind" class="field" style="width:88px;flex-shrink:0;">
                    <option value="hero" ${avKind === 'hero' ? 'selected' : ''}>Hero</option>
                    <option value="url" ${avKind === 'url' ? 'selected' : ''}>URL</option>
                  </select>
                  <input id="be-av-val" class="field flex-1 mono-xs" value="${esc(avVal)}" placeholder="ID or URL" />
                </div>
              </div>
              <div class="stack-xs"><label class="field-label">DM auto-reply</label><input id="be-dm-reply" class="field" maxlength="500" value="${esc(sel.dm_auto_reply || '')}" placeholder="Reply on DM (%n)" /></div>
            </div>
            <div class="bot-flags border-top pt-sm">
              <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="be-sticky" ${sel.sticky !== false ? 'checked' : ''} /><span class="muted-xs">Sticky home</span></label>
              <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="be-follow" ${sel.follow ? 'checked' : ''} /><span class="muted-xs">Follow UIDs</span></label>
              <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="be-cmds" ${sel.commands_enabled ? 'checked' : ''} /><span class="muted-xs">Commands</span></label>
              <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="be-prio" ${sel.priority_speaker ? 'checked' : ''} /><span class="muted-xs">Priority</span></label>
              <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="be-muted" ${sel.muted ? 'checked' : ''} /><span class="muted-xs">Muted</span></label>
              <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" id="be-deaf" ${sel.deafened ? 'checked' : ''} /><span class="muted-xs">Deafened</span></label>
            </div>
            <div class="row-end">
              <button type="button" class="btn btn-primary btn-sm" id="btn-be-save">Save</button>
            </div>
          </div>

          <div class="stack-md ${botSubTab === 'music' ? '' : 'hidden'}" data-bot-music-wrap="${esc(sel.id)}">
            <div class="row-between flex-wrap gap-sm">
              <div class="row-gap-sm">
                <button type="button" class="btn btn-xs ${mEnabled ? 'btn-primary' : ''}" data-bm-toggle="${esc(sel.id)}">${mEnabled ? 'Playing' : 'Stopped'}</button>
                <label class="row-gap-sm cursor-pointer"><input type="checkbox" class="chk" data-bm-loop="${esc(sel.id)}" ${mLoop ? 'checked' : ''} /><span class="muted-xs">Loop</span></label>
              </div>
              <div class="row-gap-sm">
                <input type="range" min="0" max="100" step="1" value="${mVol}" data-bm-vol="${esc(sel.id)}" class="rng" style="width:120px;" />
                <span class="muted-xs mono-xs tabular" style="min-width:34px;text-align:right;" data-bm-vol-lbl="${esc(sel.id)}">${mVol}%</span>
                <input type="file" class="sr-file-in" accept="audio/*,.mp3,.ogg,.wav,.m4a,.webm,.mp4" data-bm-file="${esc(sel.id)}" />
                <button type="button" class="btn btn-xs" data-bm-upload="${esc(sel.id)}">Upload</button>
              </div>
            </div>
            <div class="stack-xs"><label class="field-label">Title</label><input class="field" maxlength="120" data-bm-name="${esc(sel.id)}" value="${esc(mName)}" placeholder="Track title" /></div>
            <div class="stack-xs"><label class="field-label">Audio URL</label><input class="field mono-xs" maxlength="500" data-bm-url="${esc(sel.id)}" value="${esc(mUrl)}" placeholder="bot-audio/file.mp3 or https://..." /></div>
            <div class="stack-xs border-top pt-sm" id="bm-files-box">
              <div class="row-between">
                <span class="sm-sec-lbl">Uploaded tracks</span>
                <span class="muted-xs mono-xs tabular" id="bm-quota-lbl">0 / 32 MB</span>
              </div>
              <div class="stack-xs" id="bm-files-list"><span class="muted-xs">Loading</span></div>
            </div>
            <div class="row-end">
              <button type="button" class="btn btn-primary btn-sm" id="btn-bm-save">Save</button>
            </div>
          </div>

          <div class="stack-md ${botSubTab === 'send' ? '' : 'hidden'}">
            <div class="grid-2">
              <div class="stack-xs">
                <label class="field-label">Type</label>
                <select id="be-send-type" class="field">
                  <option value="channel" ${sendType === 'channel' ? 'selected' : ''}>Channel</option>
                  <option value="dm" ${sendType === 'dm' ? 'selected' : ''}>DM</option>
                  <option value="poke" ${sendType === 'poke' ? 'selected' : ''}>Poke</option>
                </select>
              </div>
              <div class="stack-xs">
                <label class="field-label">Target</label>
                <select id="be-send-target" class="field">${targetOpts || '<option value="">None</option>'}</select>
              </div>
            </div>
            <div class="stack-xs">
              <label class="field-label">Message</label>
              <textarea id="be-send-msg" class="field" rows="3" maxlength="500" placeholder="Write a message as ${esc(sel.name)}"></textarea>
            </div>
            <div class="row-end">
              <button type="button" class="btn btn-primary btn-sm" id="btn-be-send">Send</button>
            </div>
          </div>
        </div>`;
    }

    // Park #sm-sched-wrap safely before re-rendering box
    const schedWrap = $('sm-sched-wrap');
    const paneBots = $('sm-pane-bots');
    if (schedWrap && paneBots && schedWrap.parentElement !== paneBots) {
      paneBots.appendChild(schedWrap);
    }

    box.innerHTML = `
      <div class="bot-split">
        <div class="inset-card bot-rail-list">
          <div class="row-gap-sm" style="margin-bottom:4px;">
            <button type="button" class="btn btn-xs flex-1" id="btn-bot-create">New bot</button>
            <button type="button" class="btn btn-xs" id="btn-spawn-all-bots-inline">Spawn all</button>
          </div>
          ${listHtml}
          <div class="border-top" style="margin:6px 0 4px;"></div>
          <button type="button" class="bot-rail-item ${st.selectedBotId === '__global__' ? 'active' : ''}" data-sm-bot="__global__"><span>Global settings</span></button>
          <button type="button" class="bot-rail-item ${st.selectedBotId === '__sched__' ? 'active' : ''}" data-sm-bot="__sched__"><span>Schedules</span></button>
        </div>
        ${rightHtml}
      </div>`;

    if (schedWrap) {
      if (st.selectedBotId === '__sched__') {
        const slot = $('sm-sched-slot');
        if (slot) slot.appendChild(schedWrap);
        schedWrap.classList.remove('hidden');
      } else {
        schedWrap.classList.add('hidden');
      }
    }

    box.querySelectorAll('[data-sm-bot]').forEach((b) => {
      b.onclick = () => {
        st.selectedBotId = b.dataset.smBot;
        renderSmBots();
      };
    });
    box.querySelectorAll('[data-bot-sub]').forEach((b) => {
      b.onclick = () => {
        st.botSubTab = b.dataset.botSub;
        renderSmBots();
      };
    });
    if (sel && botSubTab === 'music') {
      send({ type: 'admin:bot_audio_list', botId: sel.id });
    }
    $('btn-spawn-all-bots-inline')?.addEventListener('click', () => {
      send({ type: 'admin:bots_config_save', config: { bot_bots_enabled: '1' } });
      bots.forEach((b) => send({ type: 'admin:bot_action', botId: b.id, action: 'spawn' }));
      toast('All bots spawned.');
    });
    $('btn-bot-create')?.addEventListener('click', () => {
      showQuickDialog({
        title: 'New bot',
        confirmLabel: 'Create',
        bodyHtml: `<div class="stack-sm">
          <input id="qd-bot-name" class="field w-full" maxlength="48" placeholder="Bot name" />
          <select id="qd-bot-fn" class="field w-full">
            <option value="utility">Utility</option>
            <option value="music">Music</option>
            <option value="greeter">Greeter</option>
            <option value="announcer">Announcer</option>
            <option value="coordinator">Coordinator</option>
          </select>
        </div>`,
        onConfirm: () => {
          const name = $('qd-bot-name')?.value.trim();
          const fn = $('qd-bot-fn')?.value || 'utility';
          if (!name) return;
          send({ type: 'admin:bot_action', action: 'create', bot: { name, fn, home_cid: voiceChannels[0]?.id || '14' } });
        },
      });
    });

    box.querySelectorAll('[data-bot-act]').forEach((btn) => {
      btn.onclick = () => {
        send({ type: 'admin:bot_action', botId: btn.dataset.botId, action: btn.dataset.botAct });
      };
    });
    $('btn-be-move')?.addEventListener('click', () => {
      const chId = $('be-move-ch')?.value;
      if (sel && chId) send({ type: 'admin:bot_action', botId: sel.id, action: 'move', channel_id: chId });
    });

    const saveCurrentBot = (note = 'Saved.') => {
      if (!sel) return;
      const profiles = { ...(cfg.bot_profiles || {}) };
      profiles[sel.id] = {
        ...(profiles[sel.id] || {}),
        id: sel.id,
        name: $('be-name')?.value.trim() || sel.name,
        role: $('be-role')?.value.trim() || '',
        status_text: $('be-status')?.value.trim() || '',
        avatar_kind: $('be-av-kind')?.value === 'url' ? 'url' : 'hero',
        avatar_value: $('be-av-val')?.value.trim() || '23',
        priority_speaker: Boolean($('be-prio')?.checked),
        muted: Boolean($('be-muted')?.checked),
        deafened: Boolean($('be-deaf')?.checked),
        home_cid: $('be-home')?.value || sel.home_cid,
        sticky: Boolean($('be-sticky')?.checked),
        follow: Boolean($('be-follow')?.checked),
        fn: $('be-fn')?.value || sel.fn || 'utility',
        commands_enabled: Boolean($('be-cmds')?.checked),
        dm_auto_reply: $('be-dm-reply')?.value.trim() || '',
        enabled: sel.enabled !== false,
        is_custom: Boolean(sel.is_custom),
      };
      const music = { ...(cfg.bot_music || {}) };
      const wrap = box.querySelector(`[data-bot-music-wrap="${sel.id}"]`);
      if (wrap) {
        const toggleBtn = wrap.querySelector(`[data-bm-toggle="${sel.id}"]`);
        music[sel.id] = {
          enabled: toggleBtn ? toggleBtn.classList.contains('btn-primary') : Boolean(music[sel.id]?.enabled),
          loop: Boolean(wrap.querySelector(`[data-bm-loop="${sel.id}"]`)?.checked),
          volume: Math.max(0, Math.min(100, Number(wrap.querySelector(`[data-bm-vol="${sel.id}"]`)?.value ?? 50))),
          track_name: wrap.querySelector(`[data-bm-name="${sel.id}"]`)?.value.trim() || '',
          track_url: wrap.querySelector(`[data-bm-url="${sel.id}"]`)?.value.trim() || '',
        };
      }
      st.botsConfig = { ...cfg, bot_profiles: profiles, bot_music: music };
      send({ type: 'admin:bots_config_save', config: { bot_profiles: profiles, bot_music: music } });
      if (note) toast(note);
    };

    $('btn-be-save')?.addEventListener('click', () => saveCurrentBot('Saved.'));
    $('btn-bm-save')?.addEventListener('click', () => saveCurrentBot('Saved.'));

    box.querySelectorAll('[data-bm-vol]').forEach((inp) => {
      const id = inp.dataset.bmVol;
      const lbl = box.querySelector(`[data-bm-vol-lbl="${id}"]`);
      inp.oninput = () => { if (lbl) lbl.textContent = `${inp.value}%`; };
      inp.onchange = () => saveCurrentBot('');
    });
    box.querySelectorAll('[data-bm-toggle]').forEach((btn) => {
      btn.onclick = () => {
        const nextOn = !btn.classList.contains('btn-primary');
        btn.classList.toggle('btn-primary', nextOn);
        btn.textContent = nextOn ? 'Playing' : 'Stopped';
        saveCurrentBot(nextOn ? 'Playing.' : 'Stopped.');
      };
    });
    box.querySelectorAll('[data-bm-loop]').forEach((chk) => { chk.onchange = () => saveCurrentBot(''); });

    box.querySelectorAll('[data-bm-upload]').forEach((btn) => {
      const id = btn.dataset.bmUpload;
      const fileIn = box.querySelector(`[data-bm-file="${id}"]`);
      if (!fileIn) return;
      btn.onclick = () => fileIn.click();
      fileIn.onchange = async () => {
        const file = fileIn.files?.[0];
        fileIn.value = '';
        if (!file) return;
        if (file.size > 16 * 1024 * 1024) { toast('Audio exceeds 16 MB limit.'); return; }
        const origLabel = btn.textContent;
        btn.disabled = true;
        btn.textContent = '...';
        try {
          const dataBase64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Failed to read file'));
            reader.readAsDataURL(file);
          });
          const headers = { 'Content-Type': 'application/json' };
          if (st.uploadToken) headers['X-Upload-Token'] = st.uploadToken;
          headers['X-Server-Id'] = st.activeServerId || 'main';
          const res = await fetch(`${httpBase()}/api/upload`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ kind: 'bot_audio', botId: id, dataBase64 }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok || !data.url) { toast(data.error || 'Upload failed.'); return; }
          const wrap = box.querySelector(`[data-bot-music-wrap="${id}"]`);
          const urlEl = wrap?.querySelector(`[data-bm-url="${id}"]`);
          const nameEl = wrap?.querySelector(`[data-bm-name="${id}"]`);
          const toggleBtn = wrap?.querySelector(`[data-bm-toggle="${id}"]`);
          if (urlEl) urlEl.value = data.url;
          if (nameEl && !nameEl.value.trim()) nameEl.value = file.name.replace(/\.[^.]+$/, '').slice(0, 120);
          if (toggleBtn) { toggleBtn.classList.add('btn-primary'); toggleBtn.textContent = 'Playing'; }
          saveCurrentBot(`Uploaded ${file.name}.`);
          send({ type: 'admin:bot_audio_list', botId: id });
        } catch (err) {
          toast(`Upload error: ${err?.message || err}`);
        } finally {
          btn.disabled = false;
          btn.textContent = origLabel;
        }
      };
    });

    $('be-send-type')?.addEventListener('change', (ev) => {
      st.botSendType = ev.target.value;
      renderSmBots();
    });
    $('btn-be-send')?.addEventListener('click', () => {
      if (!sel) return;
      const targetType = $('be-send-type')?.value || 'channel';
      const targetId = $('be-send-target')?.value || '';
      const message = $('be-send-msg')?.value.trim() || '';
      if (!targetId || !message) { toast('Pick a target and enter a message.'); return; }
      send({ type: 'admin:bot_send', botId: sel.id, targetType, targetId, message });
      if ($('be-send-msg')) $('be-send-msg').value = '';
      toast(`Sent as ${sel.name}.`);
    });

    $('btn-save-bots-cfg')?.addEventListener('click', () => {
      const disabled = [];
      box.querySelectorAll('[data-bot-cmd]').forEach((chk) => {
        if (!chk.checked) disabled.push(chk.dataset.botCmd);
      });
      const config = {
        bot_bots_enabled: Boolean($('bot-cfg-global')?.checked) ? '1' : '0',
        bot_sticky_enabled: Boolean($('bot-cfg-sticky')?.checked) ? '1' : '0',
        bot_sticky_delay_ms: Math.round(Math.max(0.5, Math.min(60, Number($('bot-cfg-sticky-delay')?.value || 1.5))) * 1000),
        bot_welcome_enabled: Boolean($('bot-cfg-welcome-en')?.checked) ? '1' : '0',
        bot_welcome_mode: $('bot-cfg-welcome-mode')?.value === 'poke' ? 'poke' : 'dm',
        bot_welcome_msg: $('bot-cfg-welcome-msg')?.value || '',
        bot_ads_enabled: Boolean($('bot-cfg-ads-en')?.checked) ? '1' : '0',
        bot_ads_interval_sec: Math.max(30, Math.min(86400, Number($('bot-cfg-ads-int')?.value || 900))),
        bot_ads_lines: $('bot-cfg-ads-lines')?.value || '',
        bot_follow_uids: $('bot-cfg-follow')?.value || '',
        bot_disabled_cmds: disabled,
      };
      send({ type: 'admin:bots_config_save', config });
      st.botsConfig = { ...st.botsConfig, ...config };
      toast('Saved.');
    });
  }

  function requestAuditQuery(offset = 0) {
    send({
      type: 'admin:audit_query',
      action: $('sm-audit-action')?.value || '',
      actor: $('sm-audit-actor')?.value.trim() || '',
      target: $('sm-audit-target')?.value.trim() || '',
      q: $('sm-audit-q')?.value.trim() || '',
      limit: 100,
      offset,
    });
  }

  function renderAuditRows() {
    const auditBox = $('sm-audit-list');
    const actSel = $('sm-audit-action');
    const metaEl = $('sm-audit-meta');
    if (actSel && Array.isArray(st.auditActions)) {
      const prev = actSel.value;
      actSel.innerHTML = '<option value="">All Actions</option>' +
        st.auditActions.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
      if ([...actSel.options].some((o) => o.value === prev)) actSel.value = prev;
    }
    const rows = st.auditRows.length ? st.auditRows : st.auditLog;
    if (metaEl) metaEl.textContent = `${st.auditTotal || rows.length} entries`;
    if (auditBox) {
      auditBox.innerHTML = rows.slice(0, 100).map((a) => {
        const ts = a.created_at ? new Date(a.created_at).toLocaleString() : '';
        return `<div class="inset-plain-row" style="gap:10px;">
          <span class="truncate"><strong>${esc(a.actor_name)}</strong> · <span class="mono-xs">${esc(a.action)}</span> · ${esc(a.target)}</span>
          <span class="muted-xs truncate" style="max-width:45%;">${esc(a.details || '')}${ts ? ` · ${esc(ts)}` : ''}</span>
        </div>`;
      }).join('') || '<div class="muted-xs">No matching entries</div>';
    }
  }

  function exportAuditCsv() {
    const rows = st.auditRows.length ? st.auditRows : st.auditLog;
    const csvEsc = (v) => {
      let s = String(v ?? '');
      if (/^[\t\r\n]*[=+\-@]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const lines = ['timestamp,actor,action,target,details'];
    for (const a of rows) {
      lines.push([a.created_at || '', a.actor_name || '', a.action || '', a.target || '', a.details || ''].map(csvEsc).join(','));
    }
    downloadFile('deadlockpersian-audit.csv', lines.join('\n'), 'text/csv;charset=utf-8');
    toast(`Exported ${rows.length} audit rows (CSV).`);
  }

  function exportAuditJson() {
    const rows = st.auditRows.length ? st.auditRows : st.auditLog;
    downloadFile('deadlockpersian-audit.json', JSON.stringify(rows, null, 2), 'application/json');
    toast(`Exported ${rows.length} audit rows (JSON).`);
  }

  function renderSmBans() {
    const bansBox = $('sm-bans-list');
    if (bansBox) {
      bansBox.innerHTML = st.bans.map((b) => `
        <div class="inset-row">
          <div class="min-w-0">
            <div class="row-gap-sm"><strong class="strong-sm">${esc(b.target_name || b.target_uid)}</strong><span class="badge-red">${esc(b.scope || 'uid')}</span></div>
            <div class="muted-xs">${esc(b.reason || 'Banned')} · by ${esc(b.banned_by || 'Admin')}</div>
          </div>
          <button type="button" class="btn btn-xs" data-sm-unban="${esc(b.id)}">Remove</button>
        </div>`).join('') || '<div class="muted-xs">No active bans</div>';
      bansBox.querySelectorAll('[data-sm-unban]').forEach((b) => {
        b.onclick = () => send({ type: 'admin:ban_remove', ban_id: b.dataset.smUnban });
      });
    }
    renderAuditRows();
  }

  // ---------- Poke Modals ----------
  function openPokeModal(uid) {
    if (!st.friends.includes(uid)) {
      toast('You can only poke friends.');
      return;
    }
    const u = st.users.get(uid) || { nickname: 'Friend' };
    st.pokeTargetUid = uid;
    if ($('poke-send-title')) $('poke-send-title').textContent = `Poke ${u.nickname}`;
    if ($('poke-msg-in')) $('poke-msg-in').value = '';
    openModal('poke-send-modal');
    setTimeout(() => $('poke-msg-in')?.focus(), 20);
  }

  function playSupportBeep() {
    try {
      if (localStorage.getItem('dlp_mute_poke_snd') === '1') return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = st._supAudioCtx || (st._supAudioCtx = new AC());
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const now = ctx.currentTime;
      const playTone = (freq, start, dur) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.11, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      };
      playTone(660, now, 0.11);
      playTone(880, now + 0.11, 0.14);
    } catch {}
  }

  function showSupportNotification(msg) {
    playSupportBeep();
    let stack = $('support-notif-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'support-notif-stack';
      stack.className = 'support-notif-stack';
      document.body.appendChild(stack);
    }
    const el = document.createElement('div');
    el.className = 'support-notif';
    el.innerHTML = `
      <div class="support-notif-hdr">
        <span class="support-notif-title">Support needed</span>
        <button type="button" class="ic-btn" data-sn-close aria-label="Dismiss" style="width:20px;height:20px;">${SVG.close}</button>
      </div>
      <div class="support-notif-msg" dir="auto">${esc(msg.message || `${msg.from_name || 'Someone'} needs support`)}</div>
      <div class="support-notif-acts">
        <button type="button" class="btn btn-xs" data-sn-chat>Open chat</button>
        <button type="button" class="btn btn-primary btn-xs" data-sn-join>Join voice</button>
      </div>`;
    const remove = () => { if (el.parentElement) el.remove(); };
    el.querySelector('[data-sn-close]')?.addEventListener('click', remove);
    el.querySelector('[data-sn-chat]')?.addEventListener('click', () => { openChatTab('9'); remove(); });
    el.querySelector('[data-sn-join]')?.addEventListener('click', () => { joinVoice('9'); openChatTab('9'); remove(); });
    stack.prepend(el);
    while (stack.children.length > 4) stack.lastElementChild?.remove();
    setTimeout(remove, 12000);
  }

  function showIncomingPoke(msg) {
    const fromUid = msg.from_uid;
    const u = st.users.get(fromUid) || { nickname: msg.from_name || 'Friend' };
    st.pokeFromUid = fromUid;
    if ($('poke-notif-av')) {
      $('poke-notif-av').classList.toggle('is-hero-av', isHeroAv(u));
      $('poke-notif-av').innerHTML = avatarInnerHtml(u);
    }
    if ($('poke-notif-from')) $('poke-notif-from').textContent = u.nickname || msg.from_name || 'Friend';
    if ($('poke-notif-msg')) $('poke-notif-msg').textContent = msg.message || 'Hey!';
    openModal('poke-notif-modal');
  }

  // ---------- Ctrl+K Quick Jump ----------
  function buildCmdkItems() {
    const items = [
      { label: 'Voice & Chat Tab', group: 'Tab', run: () => switchTab('chat') },
      ...(IS_WEB ? [] : [
        { label: 'Graphics Tab', group: 'Tab', run: () => switchTab('graphic') },
        { label: 'Latency Tab', group: 'Tab', run: () => switchTab('latency') },
        { label: 'LAN & Lobbies Tab', group: 'Tab', run: () => switchTab('lan') },
      ]),
      { label: 'Search Messages in Channel', group: 'Chat', run: () => { switchTab('chat'); $('chat-search-in')?.focus(); $('chat-search-in')?.select?.(); } },
      { label: 'Settings: Voice & Capture', group: 'Settings', run: () => openSettings('voice') },
      { label: 'Settings: Keybinds', group: 'Settings', run: () => openSettings('keybinds') },
      { label: 'Settings: Appearance', group: 'Settings', run: () => openSettings('appearance') },
      { label: 'Settings: Self-Diagnostics', group: 'Settings', run: () => openSettings('diagnostics') },
      ...(IS_WEB ? [] : [{ label: 'Settings: Advanced & Maintenance', group: 'Settings', run: () => openSettings('advanced') }]),
      { label: 'Welcome Setup Wizard', group: 'Profile', run: () => openOnboardingModal() },
      { label: 'Customize Profile', group: 'Profile', run: () => openProfileModal('main') },
      { label: 'Identity & Single-UID Login', group: 'Profile', run: () => openAuthModal() },
      { label: 'Friends List', group: 'Social', run: () => { openModal('friends-drawer'); renderFriendsDrawer(); } },
    ];
    if (!IS_WEB && isAdmin()) {
      items.push({ label: 'Server Manager', group: 'Admin', run: () => openServerMgmt('overview') });
    }
    for (const ch of st.channels) {
      if (ch.kind === 'divider') continue;
      items.push({
        label: ch.name,
        group: ch.kind === 'voice' ? 'Voice' : 'Chat',
        run: () => {
          switchTab('chat');
          if (ch.kind === 'voice') joinVoice(ch.id);
          else openChatTab(ch.id);
        },
      });
    }
    for (const pres of st.online.values()) {
      const u = st.users.get(pres.uid);
      if (!u || u.uid === st.self?.uid) continue;
      items.push({
        label: `DM ${u.nickname}`,
        group: 'User',
        run: () => {
          switchTab('chat');
          openChatTab(dmKey(st.self.uid, u.uid));
        },
      });
    }
    for (const extra of st.cmdkExtra) {
      if (extra && extra.label && typeof extra.run === 'function') items.push(extra);
    }
    return items;
  }

  function renderCmdk() {
    const q = ($('cmdk-in')?.value || '').trim().toLowerCase();
    const box = $('cmdk-results');
    if (!box) return;
    const matches = buildCmdkItems().filter((it) => !q || it.label.toLowerCase().includes(q) || (it.group || '').toLowerCase().includes(q)).slice(0, 24);
    box.innerHTML = matches.map((it, i) => `
      <button type="button" class="cmdk-row" data-cmdk-idx="${i}">
        <span class="truncate">${esc(it.label)}</span>
        <span class="cmdk-row-grp">${esc(it.group || 'Jump')}</span>
      </button>`).join('') || '<div class="center-pad muted-xs">No matching commands</div>';
    box.querySelectorAll('[data-cmdk-idx]').forEach((b) => {
      b.onclick = () => {
        const it = matches[Number(b.dataset.cmdkIdx)];
        closeModal('cmdk-modal');
        it?.run?.();
      };
    });
  }

  function openCmdk() {
    openModal('cmdk-modal');
    const inp = $('cmdk-in');
    if (inp) { inp.value = ''; setTimeout(() => inp.focus(), 10); }
    renderCmdk();
  }

  // ---------- WebSocket Voice Server ----------
  function connectWs() {
    clearTimeout(st.wsReconnectTimer);
    st.wsBlocked = false;
    if (st.ws) { try { st.ws.close(); } catch {} }
    setConnDot('connecting');
    const ws = new WebSocket(st.wsUrl);
    st.ws = ws;

    ws.onclose = () => {
      if (st.ws !== ws) return;
      st.connected = false;
      st.didAutoRejoin = false;
      st._voiceMsgQueue = Promise.resolve();
      clearJoinPending(true);
      st.micStatus = 'idle';
      st.micErrorDetail = '';
      setConnDot('offline');
      stopVoiceTelemetry();
      if (st.joinedChannelId) {
        st.voiceEngine?.leaveRoom();
        st.joinedChannelId = null;
      }
      closeScreenStage(false);
      renderSelfBar();
      renderTree();
      if (!st.wsBlocked) {
        const attempt = (st.wsRetryCount || 0) + 1;
        st.wsRetryCount = attempt;
        // No-DNS / Iran intranet fallback: flip automatically between domain and direct VPS IP
        const PRIMARY_WS = 'wss://deadlockpersian.com/voice/ws';
        const FALLBACK_WS = 'ws://92.42.207.96:48100';
        if (!IS_WEB && attempt >= 2) {
          if (st.wsUrl === PRIMARY_WS) {
            st.wsUrl = FALLBACK_WS;
            toast('DNS unreachable — switched to direct VPS IP fallback.', 'info');
          } else if (st.wsUrl === FALLBACK_WS && attempt % 4 === 0) {
            st.wsUrl = PRIMARY_WS;
          }
        }
        const baseDelay = Math.min(30000, 1500 * Math.pow(1.6, Math.min(attempt, 8)));
        const jitter = Math.floor(Math.random() * 600);
        st.wsReconnectTimer = setTimeout(connectWs, baseDelay + jitter);
      }
    };
    ws.onerror = () => {
      if (st.ws !== ws) return;
      st.connected = false;
      setConnDot('offline');
    };
    const VOICE_SERIAL_TYPES = new Set([
      'voice:joined', 'voice:left', 'voice:peer_joined', 'voice:peer_left',
      'voice:topology', 'sfu:token', 'sfu:token_unavailable',
      'rtc:offer', 'rtc:answer', 'rtc:ice',
      'screen:state', 'screen:watcher_joined', 'screen:watcher_left',
      'screen:offer', 'screen:answer', 'screen:ice', 'screen:stopped',
    ]);
    const dispatchWsMessage = async (msg) => {
      if (st.ws !== ws) return;
      switch (msg.type) {
        case 'auth:challenge': {
          if (st.pendingLogin) {
            const loginPayload = {
              type: 'auth:login',
              nickname: st.pendingLogin.nickname,
              password: st.pendingLogin.password,
              public_key: st.identity?.public_key || '',
              hwid: IS_WEB ? '' : (st.identity?.hwid || ''),
              signature: '',
              client_type: IS_WEB ? 'web' : 'desktop',
              sfu_capable: Boolean(window.LivekitClient),
            };
            if (!IS_WEB) {
              try {
                const sig = await invoke('sign_voice_login_cmd', { nonce: msg.nonce });
                loginPayload.public_key = sig.public_key;
                loginPayload.hwid = sig.hwid;
                loginPayload.signature = sig.signature;
              } catch (err) {
                console.warn('[auth] desktop login signing failed:', err);
              }
            } else if (window.DLP_ED25519) {
              try {
                const kp = loadOrCreateWebEd25519();
                if (kp) {
                  const authMsg = `DLP-VOICE-AUTH-V1\nLOGIN\n${msg.nonce}`;
                  const sigBytes = window.DLP_ED25519.sign(kp.seedB64, authMsg);
                  loginPayload.public_key = kp.publicKeyB64;
                  loginPayload.signature = window.DLP_ED25519.bytesToB64(sigBytes);
                }
              } catch (err) {
                console.warn('[auth] web login signing failed:', err);
              }
            }
            if (st.ws === ws) send(loginPayload);
            break;
          }
          const uid = st.identity?.uid || '';
          const payload = {
            type: 'auth:hello',
            uid,
            nickname: st.identity?.nickname || 'Player',
            public_key: st.identity?.public_key || '',
            public_fingerprint: st.identity?.public_fingerprint || '',
            hwid: IS_WEB ? '' : (st.identity?.hwid || ''),
            signature: '',
            client_type: IS_WEB ? 'web' : 'desktop',
            create_random_name: Boolean(st.createRandomName),
            sfu_capable: Boolean(window.LivekitClient),
          };
          if (!IS_WEB) {
            try {
              const sig = await invoke('sign_voice_challenge_cmd', { nonce: msg.nonce });
              Object.assign(payload, sig);
            } catch (err) {
              console.warn('[auth] desktop signing failed:', err);
            }
          } else if (window.DLP_ED25519) {
            try {
              const kp = loadOrCreateWebEd25519();
              if (kp) {
                const authMsg = `DLP-VOICE-AUTH-V1\n${uid}\n${msg.nonce}`;
                const sigBytes = window.DLP_ED25519.sign(kp.seedB64, authMsg);
                payload.public_key = kp.publicKeyB64;
                payload.signature = window.DLP_ED25519.bytesToB64(sigBytes);
              }
            } catch (err) {
              console.warn('[auth] web Ed25519 signing failed:', err);
            }
          }
          if (st.ws === ws) send(payload);
          break;
        }
        case 'conn:pong':
          if (typeof msg.ts === 'number' && msg.ts > 0) {
            st.wsPingMs = Math.max(0, Math.round(performance.now() - msg.ts));
          }
          break;
        case 'auth:upload_token':
          if (msg.upload_token) st.uploadToken = msg.upload_token;
          break;
        case 'ice:refresh':
          if (Array.isArray(msg.ice_servers)) st.voiceEngine?.setIceServers(msg.ice_servers);
          break;
        case 'auth:banned':
          st.wsBlocked = true;
          toast(`Banned (${msg.scope}): ${msg.reason}`);
          break;
        case 'auth:replaced':
          st.wsBlocked = true;
          toast(msg.message || 'Connected from another window.');
          break;
        case 'auth:deleted':
          st.wsBlocked = true;
          localStorage.removeItem(LAST_VOICE_KEY);
          closeModal('auth-modal');
          st.self = null;
          stopVoiceTelemetry();
          st.joinedChannelId = null;
          if (IS_WEB) {
            st.identity = createWebIdentity('Player');
            $('auth-gate')?.classList.remove('hidden');
          }
          toast(msg.message || 'Account deleted.');
          break;
        case 'auth:error':
          st.wsBlocked = true;
          if (st.pendingLogin) {
            const errTarget = st.pendingLogin.errElId;
            st.pendingLogin = null;
            showInlineAuthError(errTarget, msg.message || 'Invalid name or password.');
          } else if (IS_WEB) {
            st.legacyAuthFailed = true;
            $('auth-gate')?.classList.remove('hidden');
            showInlineAuthError('gate-login-err', msg.message || 'Authentication error. Please sign in.');
          }
          toast(msg.message || 'Authentication error');
          break;
        case 'auth:password_updated':
          if (msg.ok) {
            showInlineAuthError('id-pw-err', '');
            showInlineAuthError('acct-pw-err', '');
            if ($('in-new-pw')) $('in-new-pw').value = '';
            if ($('acct-new-pw')) $('acct-new-pw').value = '';
            if (st.self) st.self.has_password = true;
            renderAuthModalAccountState();
          } else {
            showInlineAuthError('id-pw-err', msg.error || 'Could not update password.');
            showInlineAuthError('acct-pw-err', msg.error || 'Could not update password.');
          }
          break;
        case 'auth:keys_data':
          st.userKeys = Array.isArray(msg.keys) ? msg.keys : [];
          if (msg.current_key) st.authPublicKey = msg.current_key;
          renderAuthModalAccountState();
          break;
        case 'auth:dlp_link_result':
          if (msg.ok) {
            if ($('in-dlp-otp')) $('in-dlp-otp').value = '';
          }
          if ($('btn-dlp-otp-link')) $('btn-dlp-otp-link').disabled = false;
          renderAuthModalAccountState();
          break;
        case 'profile:error':
          toast(msg.message || 'Profile update failed.');
          break;
        case 'auth:recovered': {
          const recUid = msg.uid || '';
          const recNick = msg.nickname || 'Player';
          toast(`Recovery code verified for ${recNick}!`);
          showQuickDialog({
            title: 'Account Recovered',
            confirmLabel: IS_WEB ? 'Switch Identity' : 'Copy Recovered UID',
            bodyHtml: `<div class="muted-sm">Matched account <strong>${esc(recNick)}</strong>.</div>
              <div class="uid-box mt-xs"><code class="mono-xs text-hi truncate">${esc(recUid)}</code></div>
              <div class="muted-xs mt-xs">${IS_WEB ? 'Switch this browser session to the recovered UID now?' : 'Keep your .dlp-id backup handy to migrate your keypair cleanly.'}</div>`,
            onConfirm: () => {
              if (IS_WEB && recUid && st.identity) {
                st.identity.uid = recUid;
                st.identity.nickname = recNick;
                saveWebIdentity(st.identity);
                connectWs();
              } else {
                navigator.clipboard?.writeText(recUid).catch(() => {});
                toast('Recovered UID copied.');
              }
            },
          });
          break;
        }
        case 'banner:widget_state': {
          const cid = msg.channelId || msg.channel_id;
          if (cid && (msg.widget_state || msg.widgetState)) {
            st.widgetStates[cid] = msg.widget_state || msg.widgetState;
            if (cid === st.activeChatTab) renderTopChannelBanner();
          }
          break;
        }
        case 'channel:banner_updated': {
          const cid = msg.channel_id || msg.channelId;
          if (cid) {
            const bc = msg.banner_card ?? msg.bannerCard ?? null;
            if (bc) st.bannerCards[cid] = bc;
            else delete st.bannerCards[cid];
            if (cid === st.activeChatTab) renderTopChannelBanner();
          }
          break;
        }
        case 'chat:typing': {
          const cid = msg.channel_id || 'all';
          const uid = msg.uid || '';
          if (!uid || uid === st.self?.uid || st.blockedUids.has(uid)) break;
          const k = `${cid}:${uid}`;
          const prev = st.typingMap.get(k);
          if (prev?.timer) clearTimeout(prev.timer);
          if (msg.typing === false) {
            st.typingMap.delete(k);
          } else {
            const timer = setTimeout(() => {
              st.typingMap.delete(k);
              if (cid === st.activeChatTab) renderTypingBar();
            }, 4000);
            st.typingMap.set(k, { nickname: msg.nickname || st.users.get(uid)?.nickname || 'Someone', timer });
          }
          if (cid === st.activeChatTab) renderTypingBar();
          break;
        }
        case 'chat:search_results':
          st.searchResults = Array.isArray(msg.results) ? msg.results : [];
          renderChatSearchBar();
          break;
        case 'user:blocks':
          st.blockedUids = new Set((msg.blockedUids || msg.blocked_uids || []).map(String));
          renderMessages();
          break;
        case 'friend:notes':
          if (msg.notes && typeof msg.notes === 'object') {
            st.friendNotes = msg.notes;
            if (!$('friends-drawer')?.classList.contains('hidden')) renderFriendsDrawer();
          }
          break;
        case 'user:presence': {
          const u = msg.uid ? st.users.get(msg.uid) : null;
          if (u) {
            u.status_mode = msg.status_mode || msg.status || 'online';
            u.activity = msg.activity || {};
          }
          if (msg.uid === st.self?.uid && st.self) {
            st.self.status_mode = msg.status_mode || msg.status || 'online';
            renderSelfBar();
          }
          renderTree();
          break;
        }
        case 'sound:played':
          if (msg.clip) st.voiceEngine?.playSoundboardClip(msg.clip);
          break;
        case 'admin:invites_data':
          st.invites = Array.isArray(msg.invites) ? msg.invites : [];
          renderServerMgmtCounts();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmInvites();
          break;
        case 'admin:reports_data':
          st.reports = Array.isArray(msg.reports) ? msg.reports : [];
          renderServerMgmtCounts();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmReports();
          break;
        case 'admin:report_new':
          if (msg.report) {
            st.reports.unshift(msg.report);
            renderServerMgmtCounts();
            if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmReports();
            toast(`New report submitted against ${msg.report.target_name || msg.report.target_uid || 'member'}.`);
          }
          break;
        case 'admin:sched_data':
          st.scheduled = Array.isArray(msg.scheduled) ? msg.scheduled : [];
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmScheduled();
          break;
        case 'admin:bots_config':
          if (msg.config && typeof msg.config === 'object') st.botsConfig = msg.config;
          if (Array.isArray(msg.bots)) st.bots = msg.bots;
          syncBotMusic();
          renderServerMgmtCounts();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmBots();
          break;
        case 'bot:music':
          if (Array.isArray(msg.bots)) st.bots = msg.bots;
          syncBotMusic();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmBots();
          break;
        case 'admin:bot_audio': {
          const qLbl = $('bm-quota-lbl');
          const listEl = $('bm-files-list');
          const usedMb = (Number(msg.totalBytes || 0) / 1048576).toFixed(1);
          const capMb = Math.round(Number(msg.quotaBytes || 33554432) / 1048576);
          if (qLbl) qLbl.textContent = `${usedMb} / ${capMb} MB`;
          if (listEl) {
            const files = Array.isArray(msg.files) ? msg.files : [];
            listEl.innerHTML = files.length ? files.map((f) => `
              <div class="inset-row" style="padding:5px 8px;">
                <span class="mono-xs truncate flex-1">${esc(f.filename)}</span>
                <span class="muted-xs mono-xs tabular" style="flex-shrink:0;">${(Number(f.size || 0) / 1048576).toFixed(1)} MB</span>
                <button type="button" class="btn btn-xs" data-bma-use="${esc(f.url)}">Use</button>
                <button type="button" class="btn btn-danger btn-xs" data-bma-del="${esc(f.filename)}">Delete</button>
              </div>`).join('') : '<span class="muted-xs">No uploaded tracks</span>';
            listEl.querySelectorAll('[data-bma-use]').forEach((b) => {
              b.onclick = () => {
                const urlEl = document.querySelector(`[data-bm-url="${msg.botId}"]`);
                if (urlEl) urlEl.value = b.dataset.bmaUse;
                $('btn-bm-save')?.click();
              };
            });
            listEl.querySelectorAll('[data-bma-del]').forEach((b) => {
              b.onclick = () => send({ type: 'admin:bot_audio_delete', filename: b.dataset.bmaDel });
            });
          }
          break;
        }
        case 'admin:backups_data':
          st.backups = Array.isArray(msg.backups) ? msg.backups : [];
          renderServerMgmtCounts();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmBackups();
          break;
        case 'state:init':
          st.connected = true;
          st.wsRetryCount = 0;
          if (msg.upload_token) st.uploadToken = msg.upload_token;
          if (msg.auth_public_key) st.authPublicKey = msg.auth_public_key;
          if (Array.isArray(msg.custom_emojis)) {
            st.customEmojis = msg.custom_emojis;
            if ($('sm-em-cnt')) $('sm-em-cnt').textContent = String(st.customEmojis.length);
          }
          setConnDot('online');
          st.self = msg.self;
          applyAppTheme(currentAppThemeId(), false, true);
          try { localStorage.setItem(ONBOARDED_KEY, '1'); } catch {}
          $('auth-gate')?.classList.add('hidden');
          st.createRandomName = false;
          if (st.pendingLogin || (msg.self?.uid && st.identity?.uid && msg.self.uid !== st.identity.uid)) {
            const wasLogin = Boolean(st.pendingLogin);
            st.pendingLogin = null;
            if (msg.self?.uid) {
              if (IS_WEB && st.identity) {
                st.identity.uid = msg.self.uid;
                st.identity.nickname = msg.self.nickname || st.identity.nickname;
                saveWebIdentity(st.identity);
              } else if (!IS_WEB) {
                invoke('bind_voice_uid_cmd', { uid: msg.self.uid, nickname: msg.self.nickname || null })
                  .then((id) => { if (id) st.identity = id; })
                  .catch((err) => console.warn('[auth] bind_voice_uid_cmd failed:', err));
              }
            }
            if (wasLogin) {
              showInlineAuthError('gate-login-err', '');
              showInlineAuthError('pw-login-err', '');
              if ($('gate-login-pass')) $('gate-login-pass').value = '';
              if ($('in-login-pw')) $('in-login-pw').value = '';
              toast(`Signed in as ${msg.self?.nickname || 'Player'}.`);
            }
          }
          if (!$('auth-modal')?.classList.contains('hidden')) {
            renderAuthModalAccountState();
            send({ type: 'auth:list_keys' });
          }
          if (msg.self?.uid) st.voiceEngine?.setSelfUid(msg.self.uid);
          st.channels = msg.channels || [];
          st.roles = msg.roles || [];
          st.bots = msg.bots || [];
          if (msg.bot_config && typeof msg.bot_config === 'object') st.botsConfig = msg.bot_config;
          st.users.clear();
          (msg.users || []).forEach((u) => st.users.set(u.uid, u));
          st.online.clear();
          (msg.online || []).forEach((p) => st.online.set(p.uid, p));
          applyActiveStreams(msg.active_streams || []);
          st.messages.clear();
          Object.entries(msg.messages_by_channel || {}).forEach(([k, v]) => st.messages.set(k, v));
          st.pins.clear();
          Object.entries(msg.pins_by_channel || {}).forEach(([k, v]) => st.pins.set(k, v));
          st.friends = msg.friends || [];
          st.friendRequests = msg.friend_requests || [];
          st.blockedUids = new Set((msg.blocked_uids || []).map(String));
          st.friendNotes = (msg.friend_notes && typeof msg.friend_notes === 'object') ? msg.friend_notes : {};
          st.soundboardClips = Array.isArray(msg.soundboard) ? msg.soundboard : [];
          st.events = Array.isArray(msg.events) ? msg.events : [];
          st.lfgPosts = Array.isArray(msg.lfg_posts) ? msg.lfg_posts : [];
          st.bannerCards = (msg.banner_cards && typeof msg.banner_cards === 'object') ? msg.banner_cards : {};
          st.widgetStates = (msg.widget_states && typeof msg.widget_states === 'object') ? msg.widget_states : {};
          st.bans = msg.bans || [];
          st.auditLog = msg.audit_log || [];
          st.auditRows = msg.audit_log || [];
          st.auditTotal = st.auditRows.length;
          if (msg.server_config) applyServerConfig(msg.server_config);
          st.voiceEngine?.setIceServers(msg.ice_servers);
          if (st.uiPrefs?.defaultStatus && st.uiPrefs.defaultStatus !== 'online') {
            send({ type: 'presence:update', status: st.uiPrefs.defaultStatus });
          }
          if (msg.self) {
            st.serverMod = {
              serverMuted: Boolean(msg.self.server_muted),
              serverDeafened: Boolean(msg.self.server_deafened),
              timeoutUntil: Number(msg.self.timeout_until || 0),
            };
            st.voiceEngine?.setServerModeration(st.serverMod);
            if (st.serverMod.serverDeafened) { st.deafened = true; st.muted = true; }
            else if (st.serverMod.serverMuted || isTimedOut()) { st.muted = true; }
            scheduleTimeoutRefresh();
          }
          syncPrioritySpeakers();
          renderSelfBar();
          applyServerStatePayload(msg, false);
          maybeShowFirstRunOnboarding();
          if (st.pendingInviteCode) {
            const code = extractInviteCode(st.pendingInviteCode);
            st.pendingInviteCode = '';
            if (code) send({ type: 'server:join', invite_code: code });
          }
          if (st.audio.autoRejoinVoice && !st.didAutoRejoin && !st.joinedChannelId) {
            st.didAutoRejoin = true;
            const lastChId = localStorage.getItem(LAST_VOICE_KEY);
            if (lastChId) {
              const ch = st.channels.find((c) => c.id === lastChId && c.kind === 'voice');
              const perms = myPerms();
              if (ch && ((!ch.is_locked && !ch.has_password) || perms.joinLocked || perms.owner)) {
                joinVoice(ch.id);
              }
            }
          }
          break;
        case 'presence:activity': {
          const p = msg.uid ? st.online.get(msg.uid) : null;
          if (p && msg.last_active_at) p.last_active_at = Number(msg.last_active_at);
          break;
        }
        case 'presence:update': {
          st.online.clear();
          (msg.online || []).forEach((p) => {
            if (p && p.uid) {
              if (st.activeStreams.has(p.uid)) p.is_streaming = true;
              st.online.set(p.uid, p);
            }
          });
          // Keep optimistic row pinned while our own voice:join is in flight so stale snapshots can't bounce the tree
          if (st.joiningChannelId && st.self?.uid) {
            const selfPres = st.online.get(st.self.uid);
            if (selfPres && (!selfPres.channel_id || selfPres.channel_id === st.prevJoinChannelId)) {
              selfPres.channel_id = st.joiningChannelId;
            }
          }
          syncPrioritySpeakers();
          renderSelfBar();
          if (computeTreeTopologyKey() === st._lastTreeKey) {
            patchAllPresenceInTree();
          } else {
            renderTree();
          }
          if (!$('friends-drawer')?.classList.contains('hidden')) renderFriendsDrawer();
          break;
        }
        case 'voice:mod_enforced': {
          st.serverMod = {
            serverMuted: Boolean(msg.server_muted),
            serverDeafened: Boolean(msg.server_deafened),
            timeoutUntil: Number(msg.timeout_until || 0),
          };
          st.voiceEngine?.setServerModeration(st.serverMod);
          if (st.serverMod.serverDeafened) { st.deafened = true; st.muted = true; }
          else if (st.serverMod.serverMuted || isTimedOut()) { st.muted = true; }
          if (isMicLocked() && st.whispering) {
            st.whispering = false;
            st.whisperTargetsCount = 0;
            st.voiceEngine?.stopWhisper();
          }
          scheduleTimeoutRefresh();
          const by = msg.by_name || 'Server';
          if (st.serverMod.serverDeafened) toast(`You were server deafened by ${by}.`);
          else if (st.serverMod.serverMuted) toast(`You were server muted by ${by}.`);
          else if (isTimedOut()) toast(`You were timed out by ${by} (${formatTimeoutLeft(st.serverMod.timeoutUntil)}).`);
          else if (by !== 'Server') toast(`Voice moderation cleared by ${by}.`);
          renderSelfBar();
          renderTree();
          break;
        }
        case 'voice:topology':
          if (msg.topology) {
            st.topology = { ...st.topology, ...msg.topology };
            st.voiceEngine?.setTopology(msg.topology, Array.isArray(msg.peers) ? msg.peers : null);
            renderSelfBar();
          }
          break;
        case 'sfu:token':
          if (msg.sfu_url && msg.sfu_token) {
            st.voiceEngine?.setSfuToken(msg);
          }
          break;
        case 'sfu:token_unavailable':
          if (msg.topology && typeof msg.topology === 'object') {
            st.topology = { ...st.topology, ...msg.topology };
            st.voiceEngine?.setTopology(msg.topology);
            renderSelfBar();
          } else {
            console.warn('[voice] SFU token unavailable:', msg.reason || msg.error || 'unknown');
          }
          break;
        case 'user:updated':
          if (msg.user) {
            st.users.set(msg.user.uid, msg.user);
            if (st.self && msg.user.uid === st.self.uid) {
              st.self = msg.user;
              renderAuthModalAccountState();
            }
            renderSelfBar();
            renderTree();
            const curList = st.messages.get(st.activeChatTab) || [];
            if (curList.some((m) => m.sender_uid === msg.user.uid)) {
              const feed = $('chat-feed');
              const prevTop = feed ? feed.scrollTop : 0;
              const atBottom = feed ? (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 24) : true;
              renderMessages();
              if (feed && !atBottom) feed.scrollTop = prevTop;
            }
            if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmMembers();
          }
          break;
        case 'channels:update':
          st.channels = msg.channels || [];
          if (computeTreeTopologyKey() !== st._lastTreeKey) renderTree();
          renderChatTabs();
          renderChatHeader();
          renderServerMgmtCounts();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmChannels();
          break;
        case 'roles:update':
          st.roles = msg.roles || [];
          renderServerMgmtCounts();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmRoles();
          break;
        case 'bans:update':
          st.bans = msg.bans || [];
          renderServerMgmtCounts();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmBans();
          break;
        case 'audit:update':
          st.auditLog = msg.audit_log || [];
          if (!st.auditRows.length) st.auditRows = st.auditLog;
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmBans();
          break;
        case 'audit:query_result':
          st.auditRows = msg.rows || [];
          st.auditTotal = Number(msg.total ?? st.auditRows.length);
          if (Array.isArray(msg.actions)) st.auditActions = msg.actions;
          renderAuditRows();
          break;
        case 'server:config_update':
          if (msg.server_config) applyServerConfig(msg.server_config);
          break;
        case 'admin:cases_data':
          renderCasesModal(msg.target_uid, msg.cases || []);
          break;
        case 'mod:warned':
          showWarnedModal(msg);
          break;
        case 'admin:template_data':
          if (msg.template) {
            downloadFile('deadlockpersian-template.json', JSON.stringify(msg.template, null, 2), 'application/json');
            toast('Exported deadlockpersian-template.json');
          }
          break;
        case 'admin:health_data':
          st.healthData = msg.health || null;
          renderSmHealth();
          break;
        case 'chat:purged': {
          const delSet = new Set((msg.deleted_ids || []).map(String));
          if (delSet.size && msg.channel_id) {
            const list = st.messages.get(msg.channel_id) || [];
            st.messages.set(msg.channel_id, list.filter((x) => !delSet.has(String(x.id))));
            if (msg.channel_id === st.activeChatTab) renderMessages();
          }
          break;
        }
        case 'admin:snapshot':
          (msg.users || []).forEach((u) => st.users.set(u.uid, u));
          if (msg.roles) st.roles = msg.roles;
          if (msg.channels) st.channels = msg.channels;
          if (msg.bots) st.bots = msg.bots;
          if (msg.bot_config && typeof msg.bot_config === 'object') st.botsConfig = msg.bot_config;
          if (msg.server_config) applyServerConfig(msg.server_config);
          st.bans = msg.bans || [];
          st.auditLog = msg.audit_log || [];
          renderServerMgmtCounts();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) {
            renderSmOverview();
            renderSmChannels();
            renderSmRoles();
            renderSmMembers();
            renderSmBots();
            renderSmBans();
          }
          break;
        case 'voice:joined': {
          clearTimeout(st._joinSafetyTimer);
          st._joinSafetyTimer = null;
          const prevVoiceId = st.joinedChannelId;
          st.joinedChannelId = msg.channel_id;
          const joinedChObj = st.channels.find((c) => c.id === msg.channel_id);
          st.voiceServerId = msg.server_id || st.activeServerId || 'main';
          st.voiceChannelMeta = {
            id: msg.channel_id,
            name: msg.channel_name || joinedChObj?.name || `#${msg.channel_id}`,
            divider_style: msg.divider_style ?? joinedChObj?.divider_style ?? '',
            server_id: st.voiceServerId,
            server_name: msg.server_name || st.activeServer?.name || '',
            kind: 'voice',
            is_temp: Boolean(joinedChObj?.is_temp),
            max_users: joinedChObj?.max_users || 0,
          };
          st.joiningChannelId = msg.channel_id;
          st.prevJoinChannelId = null;
          st.manualLeavePending = false;
          if (st.self?.uid) {
            const selfPres = st.online.get(st.self.uid);
            if (selfPres) selfPres.channel_id = msg.channel_id;
            else st.online.set(st.self.uid, { uid: st.self.uid, channel_id: msg.channel_id, nickname: st.self.nickname || 'Player' });
          }
          localStorage.setItem(LAST_VOICE_KEY, msg.channel_id);
          if (msg.topology) {
            st.topology = { ...st.topology, ...msg.topology };
          }
          // Close any previous voice channel tab (keep its local client-side history cached on disk!)
          for (const oldId of st.openTabs.filter((id) => id !== msg.channel_id && isVoiceChannel(id))) {
            if (st.messages.has(oldId)) saveLocalVoiceHistory(oldId, st.messages.get(oldId), st.activeServerId);
            st.openTabs = st.openTabs.filter((x) => x !== oldId);
            st.pins.delete(oldId);
            st.unreadCounts.delete(oldId);
            delete st.chatDrafts[oldId];
          }
          if (prevVoiceId && prevVoiceId !== msg.channel_id) {
            if (st.messages.has(prevVoiceId)) saveLocalVoiceHistory(prevVoiceId, st.messages.get(prevVoiceId), st.activeServerId);
            st.pins.delete(prevVoiceId);
            st.unreadCounts.delete(prevVoiceId);
            delete st.chatDrafts[prevVoiceId];
          }
          st.messages.set(msg.channel_id, loadLocalVoiceHistory(msg.channel_id, st.voiceServerId));
          renderVoiceServerPill();
          // Keep joiningChannelId set so the spinner & "Connecting…" state remain until audio is live.
          openChatTab(msg.channel_id, false);
          renderSelfBar();
          if (computeTreeTopologyKey() !== st._lastTreeKey) renderTree();
          syncBotMusic();
          const joinChId = msg.channel_id;
          await st.voiceEngine?.joinRoom(msg.peers || [], joinChId, msg.topology || null);
          if (st.joinedChannelId === joinChId) {
            st.joiningChannelId = null;
            renderSelfBar();
            renderTree();
            startVoiceTelemetry();
            st.voiceEngine?.playCue('join');
          }
          break;
        }
        case 'voice:left': {
          stopVoiceTelemetry();
          const prevVoiceId = st.joinedChannelId;
          closeScreenStage(false);
          st.screenSharing = false;
          st.screenVoiceMutedForViewers = false;
          st.voiceEngine?.leaveRoom();
          st.joinedChannelId = null;
          st.voiceChannelMeta = null;
          st.voiceServerId = null;
          clearJoinPending(false);
          st.micStatus = 'idle';
          st.micErrorDetail = '';
          renderVoiceServerPill();
          syncBotMusic();
          if (st.manualLeavePending || msg.reason === 'moved_device') {
            localStorage.removeItem(LAST_VOICE_KEY);
            st.manualLeavePending = false;
          }
          if (msg.message) toast(msg.message);
          st.voiceEngine?.playCue('leave');
          if (prevVoiceId) closeVoiceChannelTab(prevVoiceId);
          renderSelfBar();
          renderTree();
          break;
        }
        case 'screen:state':
          applyActiveStreams(msg.streams || []);
          break;
        case 'screen:watcher_joined':
          await st.voiceEngine?.handleScreenWatcherJoined(msg.watcher_uid);
          break;
        case 'screen:watcher_left':
          st.voiceEngine?.handleScreenWatcherLeft(msg.watcher_uid);
          break;
        case 'screen:offer':
          await st.voiceEngine?.handleScreenOffer(msg.from_uid, msg.sdp);
          break;
        case 'screen:answer':
          await st.voiceEngine?.handleScreenAnswer(msg.from_uid, msg.sdp);
          break;
        case 'screen:ice':
          await st.voiceEngine?.handleScreenIce(msg.from_uid, msg.candidate);
          break;
        case 'screen:react':
          if (msg.streamer_uid && msg.emoji) spawnStreamReaction(String(msg.streamer_uid), String(msg.emoji));
          break;
        case 'screen:draw':
          if (msg.streamer_uid) {
            if (msg.action === 'clear') clearDrawStrokes(String(msg.streamer_uid), false);
            else if (msg.action === 'undo' && msg.id) removeDrawStrokeById(String(msg.streamer_uid), String(msg.id));
            else if (msg.action === 'stroke') addDrawStroke(String(msg.streamer_uid), msg);
          }
          break;
        case 'screen:stopped':
          st.voiceEngine?.handleScreenStopped(msg.streamer_uid);
          if (msg.streamer_uid) st.activeStreams.delete(msg.streamer_uid);
          if (msg.streamer_uid && st.online.has(msg.streamer_uid)) {
            st.online.get(msg.streamer_uid).is_streaming = false;
          }
          if (msg.streamer_uid && st.watchingStreams.has(msg.streamer_uid)) {
            stopWatchingStream(msg.streamer_uid, false);
            toast('Screen share ended.');
          }
          syncChatLiveButton();
          patchAllPresenceInTree();
          break;
        case 'voice:peer_joined':
          await st.voiceEngine?.onPeerJoined(msg.uid, msg.initiator);
          break;
        case 'voice:peer_left':
          st.voiceEngine?.removePeer(msg.uid);
          break;
        case 'voice:password_required': {
          clearTimeout(st._joinSafetyTimer);
          st._joinSafetyTimer = null;
          showQuickDialog({
            title: 'Channel Password Required',
            bodyHtml: `<div class="muted-xs">${esc(msg.error || 'Enter password to join this voice channel:')}</div>
              <input id="dlp-ch-pw-in" type="password" class="field w-full" placeholder="Channel password" />`,
            confirmLabel: 'Join Channel',
            onMount: () => setTimeout(() => $('dlp-ch-pw-in')?.focus(), 20),
            onConfirm: () => {
              const pw = $('dlp-ch-pw-in')?.value ?? '';
              joinVoice(msg.channel_id, pw);
            },
            onCancel: () => {
              clearJoinPending(true);
              renderSelfBar();
              renderTree();
            },
          });
          break;
        }
        case 'whisper:started': {
          const targets = Array.isArray(msg.targets) ? msg.targets : [];
          if (!targets.length) {
            toast('No one from your Whisper List is online in your voice channel.');
            st.whispering = false;
            st.activeWhisperUids = [];
            st.whisperTargetsCount = 0;
            send({ type: 'whisper:stop' });
            renderWhisperBanner();
            renderTree();
            break;
          }
          const ok = await st.voiceEngine?.startWhisper(targets);
          if (ok === false) {
            st.whispering = false;
            st.activeWhisperUids = [];
            st.whisperTargetsCount = 0;
            send({ type: 'whisper:stop' });
            toast(micStatusToastText(st.voiceEngine?.micStatus || st.micStatus), 'warn');
            renderWhisperBanner();
            renderTree();
            break;
          }
          st.whispering = true;
          st.activeWhisperUids = targets;
          st.whisperTargetsCount = targets.length;
          renderWhisperBanner();
          renderTree();
          break;
        }
        case 'whisper:stopped':
          st.whispering = false;
          st.activeWhisperUids = [];
          st.whisperTargetsCount = 0;
          st.voiceEngine?.stopWhisper();
          renderWhisperBanner();
          renderTree();
          break;
        case 'whisper:incoming':
          if (msg.from_uid) {
            st.incomingWhispers.set(msg.from_uid, {
              from_name: msg.from_name || st.users.get(msg.from_uid)?.nickname || 'Player',
              target_type: msg.target_type || '',
            });
            st.voiceEngine?.handleWhisperIncoming(msg.from_uid);
            renderWhisperBanner();
          }
          break;
        case 'whisper:ended':
          if (msg.from_uid) {
            st.incomingWhispers.delete(msg.from_uid);
            st.voiceEngine?.handleWhisperEnded(msg.from_uid);
            renderWhisperBanner();
          }
          break;
        case 'rtc:offer':
          await st.voiceEngine?.handleOffer(msg.from_uid, msg.sdp, Boolean(msg.whisper));
          break;
        case 'rtc:answer':
          await st.voiceEngine?.handleAnswer(msg.from_uid, msg.sdp, Boolean(msg.whisper));
          break;
        case 'rtc:ice':
          await st.voiceEngine?.handleIce(msg.from_uid, msg.candidate, Boolean(msg.whisper));
          break;
        case 'chat:history':
          st.messages.set(msg.channel_id, msg.messages || []);
          st.pins.set(msg.channel_id, msg.pins || []);
          if (msg.channel_id === st.activeChatTab) { renderPins(); renderMessages(); }
          break;
        case 'chat:message': {
          const m = msg.message;
          if (!m) break;
          if (st.blockedUids.has(m.sender_uid)) break;
          // If this ephemeral voice message belongs to the voice channel we're connected to on ANOTHER server,
          // cache it under that server's local voice history without leaking it into the currently viewed server.
          if ((m.ephemeral || m.channel_id === st.joinedChannelId) && st.voiceServerId && st.voiceServerId !== st.activeServerId && m.channel_id === st.joinedChannelId) {
            const localList = loadLocalVoiceHistory(m.channel_id, st.voiceServerId);
            const nonceOther = msg.client_nonce || '';
            const ti = nonceOther ? localList.findIndex((x) => x.pending && x.client_nonce === nonceOther) : -1;
            if (ti >= 0) localList[ti] = m;
            else localList.push(m);
            saveLocalVoiceHistory(m.channel_id, localList, st.voiceServerId);
            const cachedSrv = st.serverUiCache.get(st.voiceServerId);
            if (cachedSrv?.messages) {
              cachedSrv.messages.set(m.channel_id, localList);
              if (!st.chMutes[m.channel_id] && m.sender_uid !== st.self?.uid) {
                cachedSrv.unreadCounts.set(m.channel_id, (cachedSrv.unreadCounts.get(m.channel_id) || 0) + 1);
              }
            }
            break;
          }
          if (isVoiceChannel(m.channel_id) && m.channel_id !== st.joinedChannelId) break;
          if (!st.messages.has(m.channel_id)) st.messages.set(m.channel_id, []);
          const list = st.messages.get(m.channel_id);
          const nonce = msg.client_nonce || '';
          const tmpIdx = nonce ? list.findIndex((x) => x.pending && x.client_nonce === nonce) : -1;
          if (tmpIdx >= 0) {
            const oldId = list[tmpIdx].id;
            list[tmpIdx] = m;
            if (m.ephemeral || isVoiceChannel(m.channel_id)) {
              saveLocalVoiceHistory(m.channel_id, list, st.voiceServerId || st.activeServerId);
            }
            if (m.channel_id === st.activeChatTab) {
              const el = findMsgEl(oldId);
              if (el) {
                el.dataset.msgId = m.id;
                el.classList.remove('is-pending');
                el.querySelector('.chat-pending-spin')?.remove();
                wireMessageElement(el, m);
              }
            }
            break;
          }
          list.push(m);
          if (m.ephemeral || isVoiceChannel(m.channel_id)) {
            saveLocalVoiceHistory(m.channel_id, list, st.voiceServerId || st.activeServerId);
          }
          if (String(m.channel_id).startsWith('dm:') && !st.openTabs.includes(m.channel_id)) {
            st.openTabs.push(m.channel_id);
            renderChatTabs();
          }
          if (m.channel_id === st.activeChatTab) {
            appendSingleMessage(m);
          } else if (!st.chMutes[m.channel_id] && m.sender_uid !== st.self?.uid) {
            st.unreadCounts.set(m.channel_id, (st.unreadCounts.get(m.channel_id) || 0) + 1);
            renderChatTabs();
          }
          break;
        }
        case 'chat:edited': {
          const list = st.messages.get(msg.channel_id) || [];
          const found = list.find((x) => x.id === msg.message_id);
          if (found) { found.content = msg.content; found.edited_at = msg.edited_at; }
          if (msg.channel_id === st.activeChatTab) {
            patchMessageEdited(msg.message_id, msg.content, msg.edited_at);
          }
          break;
        }
        case 'chat:deleted': {
          const list = st.messages.get(msg.channel_id) || [];
          st.messages.set(msg.channel_id, list.filter((x) => x.id !== msg.message_id));
          if (msg.channel_id === st.activeChatTab) {
            patchMessageDeleted(msg.message_id);
          }
          break;
        }
        case 'chat:reactions': {
          const list = st.messages.get(msg.channel_id) || [];
          const found = list.find((x) => x.id === msg.message_id);
          if (found) found.reactions = msg.reactions || {};
          if (msg.channel_id === st.activeChatTab) {
            patchMessageReactions(msg.message_id, msg.reactions || {});
          }
          break;
        }
        case 'chat:pins':
          st.pins.set(msg.channel_id, msg.pins || []);
          if (msg.channel_id === st.activeChatTab) {
            renderPins();
            patchMessagePins(msg.channel_id);
          }
          break;
        case 'friend:request_created':
          if (msg.request) {
            st.friendRequests.unshift(msg.request);
            renderSelfBar();
            if (!$('friends-drawer')?.classList.contains('hidden')) renderFriendsDrawer();
            if (msg.request.to_uid === st.self?.uid) toast('New friend request received.');
          }
          break;
        case 'friends:sync':
          st.friends = msg.friends || [];
          st.friendRequests = msg.friend_requests || [];
          renderSelfBar();
          if (!$('friends-drawer')?.classList.contains('hidden')) renderFriendsDrawer();
          break;
        case 'user:poked':
          if (st.blockedUids.has(msg.from_uid)) break;
          st.voiceEngine?.playCue('poke');
          showIncomingPoke(msg);
          break;
        case 'support:alert':
          showSupportNotification(msg);
          break;
        case 'toast':
        case 'server:emojis':
          st.customEmojis = Array.isArray(msg.emojis) ? msg.emojis : [];
          renderSmEmojis();
          if (!$('emoji-picker-pop')?.classList.contains('hidden')) renderEmojiPicker();
          renderMessages();
          break;
        case 'auth:ok':
          if (msg.active_server || Array.isArray(msg.servers) || msg.server_perms) {
            applyServerStatePayload(msg, false);
          }
          if (st.pendingInviteCode) {
            const code = extractInviteCode(st.pendingInviteCode);
            st.pendingInviteCode = '';
            if (code) send({ type: 'server:join', invite_code: code });
          }
          break;
        case 'server:switched':
          applyServerStatePayload(msg, true);
          closeModal('srv-add-modal');
          toggleServerSwitcher(false);
          if (st.activeServer?.name) toast(`Switched to ${st.activeServer.name}.`);
          break;
        case 'server:list_res':
          if (Array.isArray(msg.directory)) st.serverDirectory = msg.directory;
          if (Array.isArray(msg.all)) st.globalServers = msg.all;
          if (Array.isArray(msg.joined)) st.servers = msg.joined;
          renderServerSwitcher();
          if (!$('srv-add-modal')?.classList.contains('hidden')) renderServerDirectory();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmServers();
          renderServerMgmtCounts();
          break;
        case 'server:created':
          if (msg.server) {
            if (!st.globalServers.some((s) => s.id === msg.server.id)) st.globalServers.push(msg.server);
            if (!st.servers.some((s) => s.id === msg.server.id)) st.servers.push(msg.server);
            toast(`Server "${msg.server.name || msg.server.id}" created.`);
          }
          renderServerSwitcher();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmServers();
          if (!$('srv-add-modal')?.classList.contains('hidden')) {
            closeModal('srv-add-modal');
            if ($('sa-cr-name')) $('sa-cr-name').value = '';
            if ($('sa-cr-desc')) $('sa-cr-desc').value = '';
            if ($('sa-cr-owner')) $('sa-cr-owner').value = '';
          }
          renderServerMgmtCounts();
          break;
        case 'server:updated':
          if (msg.server) {
            const idxG = st.globalServers.findIndex((s) => s.id === msg.server.id);
            if (idxG >= 0) st.globalServers[idxG] = { ...st.globalServers[idxG], ...msg.server };
            const idxJ = st.servers.findIndex((s) => s.id === msg.server.id);
            if (idxJ >= 0) st.servers[idxJ] = { ...st.servers[idxJ], ...msg.server };
            if (msg.server.id === st.activeServerId) {
              st.activeServer = { ...(st.activeServer || {}), ...msg.server };
              applyServerNameLabel(st.activeServer.name, st.activeServer.name_style || '');
              renderSmEmojiQuota();
            }
          }
          renderServerSwitcher();
          renderVoiceServerPill();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) {
            applyServerManagerRoleGating();
            renderSmServers();
          }
          break;
        case 'server:deleted': {
          const delId = msg.server_id || msg.id;
          if (delId) {
            st.globalServers = st.globalServers.filter((s) => s.id !== delId);
            st.servers = st.servers.filter((s) => s.id !== delId);
            if (st.activeServerId === delId) send({ type: 'server:switch', server_id: 'main' });
          }
          renderServerSwitcher();
          if (!$('srv-mgmt-modal')?.classList.contains('hidden')) renderSmServers();
          renderServerMgmtCounts();
          toast('Server deleted.');
          break;
        }
        case 'server:bans_list':
          if (!msg.server_id || msg.server_id === st.activeServerId) {
            st.serverBans = Array.isArray(msg.bans) ? msg.bans : [];
            renderSmServerBans();
          }
          break;
        case 'error':
          if (st.joiningChannelId) {
            clearJoinPending(true);
            renderSelfBar();
            renderTree();
          }
          if (msg.client_nonce) {
            const tmpId = `tmp-${msg.client_nonce}`;
            for (const [cid, list] of st.messages.entries()) {
              const idx = list.findIndex((m) => m.id === tmpId);
              if (idx >= 0) { list.splice(idx, 1); if (cid === st.activeChatTab) renderChatFeed(); break; }
            }
          }
          if (msg.message) toast(msg.message);
          break;
      }
    };
    ws.onmessage = (ev) => {
      if (st.ws !== ws) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (VOICE_SERIAL_TYPES.has(msg.type)) {
        st._voiceMsgQueue = st._voiceMsgQueue
          .then(() => dispatchWsMessage(msg))
          .catch((err) => console.warn('[ws] voice queue error:', err));
      } else {
        dispatchWsMessage(msg).catch((err) => console.warn('[ws] message error:', err));
      }
    };
  }

  // ---------- Event Binding ----------
  function bindEvents() {
    // Global close buttons & backdrop clicks
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-bg').forEach((bg) => {
      let downOnBg = false;
      bg.addEventListener('mousedown', (e) => {
        downOnBg = e.target === bg;
      });
      bg.addEventListener('click', (e) => {
        if (e.target === bg && downOnBg && bg.id) closeModal(bg.id);
        downOnBg = false;
      });
    });

    // Global click-outside for menus
    document.addEventListener('click', (e) => {
      if (!e.target.closest?.('#ctx-menu') && !e.target.closest?.('#ctx-sub') && !e.target.closest?.('#rx-pop')) {
        closeMenus();
      }
      if (!e.target.closest?.('.srv-switcher-wrap')) {
        toggleServerSwitcher(false);
      }
      if (isMobileViewport() && !e.target.closest?.('#hover-card') && !e.target.closest?.('.u-row')) {
        $('hover-card')?.classList.remove('is-open');
        st.hoverTargetUid = null;
      }
    });

    // Hover card stay open while hovered
    const hc = $('hover-card');
    if (hc) {
      hc.addEventListener('mouseenter', () => clearTimeout(st.hoverHideTimer));
      hc.addEventListener('mouseleave', scheduleHideHoverCard);
    }

    // Navigation tabs
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Sidebar controls
    $('btn-srv-switcher')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleServerSwitcher();
    });
    $('btn-srv-add-open')?.addEventListener('click', () => openServerAddModal('browse'));
    document.querySelectorAll('#srv-add-tabs [data-sa-tab]').forEach((b) => {
      b.addEventListener('click', () => switchServerAddTab(b.dataset.saTab));
    });
    $('btn-sa-refresh')?.addEventListener('click', () => send({ type: 'server:list' }));
    $('btn-sa-join-invite')?.addEventListener('click', () => {
      const code = extractInviteCode($('sa-invite-in')?.value || '');
      if (!code) { toast('Enter a valid invite code or link.'); return; }
      send({ type: 'server:join', invite_code: code });
      if ($('sa-invite-in')) $('sa-invite-in').value = '';
    });
    $('btn-sa-create')?.addEventListener('click', () => {
      if (!isGlobalAdmin()) { toast('Global admin permissions required.'); return; }
      const name = $('sa-cr-name')?.value.trim();
      if (!name) { toast('Enter a server name.'); return; }
      send({
        type: 'server:create',
        name,
        visibility: $('sa-cr-vis')?.value === 'public' ? 'public' : 'private',
        owner_uid: $('sa-cr-owner')?.value.trim() || '',
        max_upload_mb: Math.max(1, Number($('sa-cr-quota')?.value || 50)),
        bot_access_enabled: Boolean($('sa-cr-bots')?.checked),
        description: $('sa-cr-desc')?.value.trim() || '',
      });
    });
    $('btn-sm-srv-refresh')?.addEventListener('click', () => send({ type: 'server:list' }));
    $('btn-sm-srv-create')?.addEventListener('click', () => openServerAddModal('create'));
    $('btn-sm-srv-bans-ref')?.addEventListener('click', () => send({ type: 'server:bans_get', server_id: st.activeServerId }));
    $('btn-sm-mod-kick')?.addEventListener('click', () => {
      const target_uid = $('sm-mod-target')?.value.trim();
      if (!target_uid) { toast('Pick or enter a member UID.'); return; }
      send({ type: 'server:kick', server_id: st.activeServerId, target_uid, reason: $('sm-mod-reason')?.value.trim() || '' });
      toast('Server kick sent.');
    });
    $('btn-sm-mod-mute')?.addEventListener('click', () => {
      const target_uid = $('sm-mod-target')?.value.trim();
      if (!target_uid) { toast('Pick or enter a member UID.'); return; }
      const mins = Math.max(0, Number($('sm-mod-mins')?.value || 0));
      send({
        type: 'server:voice_mod',
        server_id: st.activeServerId,
        target_uid,
        server_muted: true,
        timeout_mins: mins,
        reason: $('sm-mod-reason')?.value.trim() || '',
      });
      toast('Server mute/timeout sent.');
    });
    $('btn-sm-mod-ban')?.addEventListener('click', () => {
      const target_uid = $('sm-mod-target')?.value.trim();
      if (!target_uid) { toast('Pick or enter a member UID.'); return; }
      const mins = Math.max(0, Number($('sm-mod-mins')?.value || 0));
      send({
        type: 'server:ban_create',
        server_id: st.activeServerId,
        target_uid,
        duration_mins: mins,
        reason: $('sm-mod-reason')?.value.trim() || '',
      });
      toast('Server ban sent.');
    });
    $('btn-open-srv-mgmt')?.addEventListener('click', () => openServerMgmt('overview'));
    $('btn-profile')?.addEventListener('click', () => openProfileModal('customize'));
    $('btn-afk')?.addEventListener('click', toggleAfk);
    $('btn-mic')?.addEventListener('click', toggleMute);
    $('btn-deaf')?.addEventListener('click', toggleDeaf);
    $('btn-friends')?.addEventListener('click', () => { openModal('friends-drawer'); renderFriendsDrawer(); });
    $('btn-mob-back')?.addEventListener('click', () => setMobileView('channels'));
    document.querySelectorAll('#mobile-nav [data-mob-nav]').forEach((b) => {
      b.addEventListener('click', () => setMobileView(b.dataset.mobNav));
    });
    $('btn-settings')?.addEventListener('click', () => openSettings('voice'));
    $('btn-bulk-clear')?.addEventListener('click', () => { st.selectedItems.clear(); renderTree(); });

    // Voice bar controls
    $('btn-vf-disc')?.addEventListener('click', leaveVoice);
    $('vf-topo')?.addEventListener('click', () => openConnInfoModal(st.self?.uid));
    $('btn-vf-screen')?.addEventListener('click', async () => {
      if (!st.joinedChannelId) {
        toast('Join a voice channel before sharing your screen.');
        return;
      }
      if (!st.voiceEngine) {
        toast('Voice engine unavailable.');
        return;
      }
      if (st.screenSharing) {
        st.voiceEngine.stopScreenShare();
      } else {
        syncSsTierLocks();
        openModal('ss-setup-modal');
        if (!IS_WEB) loadCaptureSources();
      }
    });
    const ssReqTierForQ = (q) => (q >= 1080 ? 2 : q >= 720 ? 1 : 0);
    const ssReqTierForFps = (fps) => (fps >= 60 ? 2 : fps >= 30 ? 1 : 0);
    const syncSsTierLocks = () => {
      const tier = getUserTierRank(st.self);
      const maxH = tier >= 2 ? 1080 : tier >= 1 ? 720 : 480;
      const maxFps = tier >= 2 ? 60 : tier >= 1 ? 30 : 24;
      if (ssOpts.height > maxH) {
        ssOpts.height = maxH;
        ssOpts.width = maxH === 1080 ? 1920 : maxH === 720 ? 1280 : 854;
      }
      if (ssOpts.fps > maxFps) ssOpts.fps = maxFps;
      document.querySelectorAll('#ss-q-seg [data-q]').forEach((b) => {
        const q = Number(b.dataset.q);
        const locked = ssReqTierForQ(q) > tier;
        b.classList.toggle('is-locked', locked);
        b.setAttribute('aria-disabled', locked ? 'true' : 'false');
        b.classList.toggle('active', q === ssOpts.height);
      });
      document.querySelectorAll('#ss-fps-seg [data-fps]').forEach((b) => {
        const fps = Number(b.dataset.fps);
        const locked = ssReqTierForFps(fps) > tier;
        b.classList.toggle('is-locked', locked);
        b.setAttribute('aria-disabled', locked ? 'true' : 'false');
        b.classList.toggle('active', fps === ssOpts.fps);
      });
    };
    const renderCaptureSources = () => {
      const grid = $('ss-src-grid');
      if (!grid) return;
      const list = ssOpts.sources.filter((s) => s.kind === ssOpts.kind);
      if (!list.length) {
        grid.innerHTML = `<div class="ss-src-empty">No ${ssOpts.kind === 'screen' ? 'screens' : 'windows'} found.</div>`;
        return;
      }
      if (!list.some((s) => s.id === ssOpts.sourceId)) {
        ssOpts.sourceId = list[0].id;
      }
      grid.innerHTML = list.map((s) => `
        <button type="button" class="ss-src-card${s.id === ssOpts.sourceId ? ' active' : ''}" data-ss-id="${esc(s.id)}" title="${esc(s.title)}">
          ${s.thumbnail ? `<img class="ss-src-thumb" src="${esc(s.thumbnail)}" alt="" />` : '<div class="ss-src-thumb"></div>'}
          <div class="ss-src-meta">
            <span class="ss-src-title">${esc(s.title)}</span>
            <span class="ss-src-res">${s.width}×${s.height}</span>
          </div>
        </button>
      `).join('');
      grid.querySelectorAll('.ss-src-card').forEach((card) => {
        card.addEventListener('click', () => {
          ssOpts.sourceId = card.dataset.ssId;
          grid.querySelectorAll('.ss-src-card').forEach((c) => c.classList.toggle('active', c === card));
        });
      });
    };
    const loadCaptureSources = async () => {
      const grid = $('ss-src-grid');
      if (grid) grid.innerHTML = '<div class="ss-src-empty">Loading screens &amp; windows…</div>';
      try {
        const list = await invoke('list_capture_sources_cmd');
        ssOpts.sources = Array.isArray(list) ? list : [];
        if (!ssOpts.sources.some((s) => s.kind === ssOpts.kind)) {
          ssOpts.kind = ssOpts.sources[0]?.kind || 'screen';
          document.querySelectorAll('#ss-kind-tabs [data-ss-kind]').forEach((b) => {
            b.classList.toggle('active', b.dataset.ssKind === ssOpts.kind);
          });
        }
        renderCaptureSources();
      } catch (err) {
        if (grid) grid.innerHTML = `<div class="ss-src-empty">Failed to list sources: ${esc(err?.message || err)}</div>`;
      }
    };
    document.querySelectorAll('#ss-kind-tabs [data-ss-kind]').forEach((b) => {
      b.addEventListener('click', () => {
        ssOpts.kind = b.dataset.ssKind;
        document.querySelectorAll('#ss-kind-tabs [data-ss-kind]').forEach((x) => x.classList.toggle('active', x === b));
        renderCaptureSources();
      });
    });
    $('btn-ss-refresh')?.addEventListener('click', () => {
      if (!IS_WEB) loadCaptureSources();
    });
    document.querySelectorAll('#ss-q-seg [data-q]').forEach((b) => {
      b.addEventListener('click', () => {
        const q = Number(b.dataset.q);
        const need = ssReqTierForQ(q);
        if (getUserTierRank(st.self) < need) {
          toast(`Requires ${need === 2 ? 'VIP+' : 'VIP'} for ${q}p screen share.`);
          return;
        }
        document.querySelectorAll('#ss-q-seg [data-q]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        ssOpts.height = q;
        ssOpts.width = q === 1080 ? 1920 : q === 480 ? 854 : 1280;
      });
    });
    document.querySelectorAll('#ss-fps-seg [data-fps]').forEach((b) => {
      b.addEventListener('click', () => {
        const fps = Number(b.dataset.fps) || 24;
        const need = ssReqTierForFps(fps);
        if (getUserTierRank(st.self) < need) {
          toast(`Requires ${need === 2 ? 'VIP+' : 'VIP'} for ${fps} fps screen share.`);
          return;
        }
        document.querySelectorAll('#ss-fps-seg [data-fps]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        ssOpts.fps = fps;
      });
    });
    syncSsTierLocks();
    $('ss-opt-audio')?.addEventListener('click', (e) => {
      ssOpts.includeAudio = !ssOpts.includeAudio;
      e.currentTarget.classList.toggle('on', ssOpts.includeAudio);
    });
    $('btn-ss-go')?.addEventListener('click', async () => {
      if (!canSelfShareScreen()) {
        toast('You need the Share Screen role to share your screen.', 'err');
        closeModal('ss-setup-modal');
        return;
      }
      if (!IS_WEB && !ssOpts.sourceId) {
        toast('Select a screen or window first.');
        return;
      }
      closeModal('ss-setup-modal');
      try {
        if (!IS_WEB) {
          const ChannelCtor = window.__TAURI__?.core?.Channel;
          const startAudioFn = ssOpts.includeAudio && ChannelCtor
            ? async (sourceId, onChunk) => {
                const ch = new ChannelCtor();
                ch.onmessage = onChunk;
                await invoke('start_screen_audio_cmd', { sourceId, onAudio: ch });
                return () => { invoke('stop_screen_audio_cmd').catch(() => {}); };
              }
            : null;
          await st.voiceEngine.startCanvasScreenShare(
            (sourceId, width, height, forceFull) => invoke('capture_frame_cmd', { sourceId, width, height, forceFull }),
            {
              sourceId: ssOpts.sourceId,
              width: ssOpts.width,
              height: ssOpts.height,
              fps: ssOpts.fps,
              voiceMutedForViewers: Boolean(st.screenVoiceMutedForViewers),
              startAudioFn,
              resetCaptureSessionFn: () => invoke('reset_capture_session_cmd').catch(() => {}),
            }
          );
        } else {
          await st.voiceEngine.startScreenShare({
            width: ssOpts.width,
            height: ssOpts.height,
            fps: ssOpts.fps,
            includeAudio: ssOpts.includeAudio,
            voiceMutedForViewers: Boolean(ssOpts.includeAudio || st.screenVoiceMutedForViewers),
          });
        }
      } catch (err) {
        toast(`Screen share cancelled or failed: ${err?.message || err}`);
      }
    });
    $('btn-vf-screen-vmute')?.addEventListener('click', () => {
      if (!st.screenSharing) return;
      const next = !st.screenVoiceMutedForViewers;
      st.screenVoiceMutedForViewers = next;
      st.voiceEngine?.setScreenVoiceMutedForViewers(next);
      renderSelfBar();
      toast(next ? 'Voice chat muted for stream viewers.' : 'Voice chat restored for stream viewers.');
    });

    // Screen stage global controls
    $('btn-ss-vmute-viewer')?.addEventListener('click', () => {
      st.viewerMuteVoiceChat = !st.viewerMuteVoiceChat;
      st.voiceEngine?.setViewerMuteVoiceChat(st.viewerMuteVoiceChat);
      syncScreenStageUi();
    });
    $('btn-ss-pin')?.addEventListener('click', () => {
      if (isPopoutAlive()) {
        st.ssPopoutPinned = !st.ssPopoutPinned;
        if (!IS_WEB) invoke('set_ss_popout_topmost_cmd', { pinned: st.ssPopoutPinned }).catch(() => {});
      } else {
        st.ssPinned = !st.ssPinned;
        if (!IS_WEB) invoke('set_main_pin_cmd', { pinned: st.ssPinned }).catch(() => {});
      }
      updatePinButtonUi();
    });
    $('btn-ss-popout')?.addEventListener('click', () => {
      if (isPopoutAlive()) closeStreamPopout(true);
      else openStreamPopout();
    });
    $('btn-ss-dock')?.addEventListener('click', () => closeStreamPopout(true));
    $('btn-ss-full')?.addEventListener('click', () => {
      const stage = $('screen-stage');
      if (!stage) return;
      const entering = !stage.classList.contains('is-fullscreen');
      stage.classList.toggle('is-fullscreen', entering);
      if (entering) {
        stage.requestFullscreen?.().catch(() => {});
      } else if (document.fullscreenElement === stage) {
        document.exitFullscreen?.().catch(() => {});
      }
    });
    document.addEventListener('fullscreenchange', () => {
      const stage = $('screen-stage');
      if (stage && !document.fullscreenElement) stage.classList.remove('is-fullscreen');
    });
    $('btn-ss-close')?.addEventListener('click', () => closeScreenStage(true));

    // Top-right chat Live button — one click opens active share(s) in floating overlay
    $('btn-chat-live')?.addEventListener('click', () => {
      if (st.watchingStreams.size > 0) {
        closeScreenStage(true);
        return;
      }
      const targets = [];
      if (st.screenSharing && st.self?.uid) targets.push(st.self.uid);
      for (const uid of st.activeStreams.keys()) {
        if (uid !== st.self?.uid) targets.push(uid);
      }
      if (!targets.length) {
        toast('No one is currently live sharing.');
        syncChatLiveButton();
        return;
      }
      for (const uid of targets) watchUserStream(uid);
    });

    // Live reactions inside floating viewer stage (drawing toolbar is streamer-only on left of screen)
    document.querySelectorAll('.ss-react-btn[data-ss-react]').forEach((btn) => {
      btn.addEventListener('click', () => sendStreamReaction(btn.dataset.ssReact));
    });
    document.addEventListener('pointerdown', (ev) => {
      if (st.ssOpenFlyout && !ev.target.closest?.('.ss-screen-toolbox, .ss-toolbox')) {
        st.ssOpenFlyout = null;
        syncSsDrawUi();
      }
    });
    document.addEventListener('keydown', (e) => { handleSsDrawKeydown(e); });
    syncSsDrawUi();

    // Drag & resize floating #screen-stage inside #pane-chat (mouse + touch via Pointer Events)
    (() => {
      const stage = $('screen-stage');
      const dragHdr = $('ss-drag-hdr');
      const grip = $('ss-resize-grip');
      const pane = $('pane-chat');
      if (!stage || !pane) return;

      const startDrag = (ev) => {
        if (stage.classList.contains('is-fullscreen')) return;
        if (ev.target.closest('button, input, select, .ss-add-chip, .ss-single-ctls')) return;
        ev.preventDefault();
        const pRect = pane.getBoundingClientRect();
        const sRect = stage.getBoundingClientRect();
        const offX = ev.clientX - sRect.left;
        const offY = ev.clientY - sRect.top;
        stage.classList.add('is-dragging');
        const onMove = (me) => {
          st.ssFloatRect = {
            left: me.clientX - pRect.left - offX,
            top: me.clientY - pRect.top - offY,
            width: sRect.width,
            height: sRect.height,
          };
          applySsFloatRect();
        };
        const onUp = () => {
          stage.classList.remove('is-dragging');
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      };
      dragHdr?.addEventListener('pointerdown', startDrag);

      grip?.addEventListener('pointerdown', (ev) => {
        if (stage.classList.contains('is-fullscreen')) return;
        ev.preventDefault();
        ev.stopPropagation();
        const pRect = pane.getBoundingClientRect();
        const sRect = stage.getBoundingClientRect();
        const startX = ev.clientX;
        const startY = ev.clientY;
        const startW = sRect.width;
        const startH = sRect.height;
        const startLeft = sRect.left - pRect.left;
        const startTop = sRect.top - pRect.top;
        const onMove = (me) => {
          st.ssFloatRect = {
            left: startLeft,
            top: startTop,
            width: startW + (me.clientX - startX),
            height: startH + (me.clientY - startY),
          };
          applySsFloatRect();
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      window.addEventListener('resize', () => {
        if (!stage.classList.contains('hidden')) applySsFloatRect();
      });
    })();

    // Desktop uses native Win32 GetOpenFileNameW (pick_file_cmd) because WebView2
    // silently drops <input type="file"> dialogs inside frameless windows.
    // Web client keeps native <label for="..."> + <input type="file">.
    const IMG_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
    const bindFilePicker = (labelId, inputId, opts, onFile) => {
      const lbl = $(labelId);
      const inp = $(inputId);
      const openNative = async () => {
        try {
          const picked = await invoke('pick_file_cmd', {
            title: opts.title || 'Select File',
            filterName: opts.filterName || 'Supported Files',
            extensions: opts.extensions || IMG_EXTS,
            maxBytes: opts.maxBytes || 10 * 1024 * 1024,
          });
          if (!picked || !picked.data_base64) return;
          const bin = atob(picked.data_base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const file = new File([bytes], picked.name || 'file', { type: picked.mime || 'application/octet-stream' });
          await onFile(file);
        } catch (err) {
          toast(`Could not open file: ${err?.message || err}`);
        }
      };
      if (lbl) {
        if (!IS_WEB) {
          lbl.addEventListener('click', (e) => {
            e.preventDefault();
            openNative();
          });
        }
        lbl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (!IS_WEB) openNative();
            else inp?.click();
          }
        });
      }
      inp?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        await onFile(file);
      });
    };
    bindFilePicker('btn-sm-em-upload', 'in-sm-em-file', {
      title: 'Upload Emoji or Sticker',
      filterName: 'Images',
      extensions: IMG_EXTS,
      maxBytes: 2 * 1024 * 1024,
    }, async (file) => {
      const name = ($('sm-em-name')?.value || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '') ||
        String(file.name || '').replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24);
      const kind = $('sm-em-kind')?.value === 'sticker' ? 'sticker' : 'emoji';
      if (name.length < 2) { toast('Enter a valid name (2–24 letters/numbers/underscores).'); return; }
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.onerror = () => reject(new Error('Failed to read image file.'));
          r.readAsDataURL(file);
        });
        const url = await uploadMediaBlob(kind, file.type || 'image/png', dataUrl);
        send({ type: 'admin:emoji_add', name, kind, url });
        if ($('sm-em-name')) $('sm-em-name').value = '';
        toast(`Added ${kind} :${name}:`);
      } catch (err) {
        toast(`Upload failed: ${err?.message || err}`);
      }
    });
    $('btn-chat-emoji')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = $('emoji-picker-pop');
      if (!pop) return;
      const opening = pop.classList.contains('hidden');
      pop.classList.toggle('hidden', !opening);
      if (opening) renderEmojiPicker();
    });
    document.querySelectorAll('#emoji-picker-pop [data-ep-tab]').forEach((b) => {
      b.addEventListener('click', () => renderEmojiPicker(b.dataset.epTab));
    });
    document.addEventListener('click', (e) => {
      const pop = $('emoji-picker-pop');
      if (!pop || pop.classList.contains('hidden')) return;
      if (!e.target.closest?.('#emoji-picker-pop') && !e.target.closest?.('#btn-chat-emoji')) {
        pop.classList.add('hidden');
      }
    });
    const pttBtn = $('btn-vf-ptt');
    if (pttBtn) {
      const setHold = (on) => {
        pttBtn.classList.toggle('is-talking', on);
        const lbl = $('vf-ptt-lbl');
        if (lbl) lbl.textContent = on ? 'Talking' : 'PTT';
        st.voiceEngine?.setPttPressed(Boolean(on));
      };
      pttBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try { pttBtn.setPointerCapture?.(e.pointerId); } catch {}
        setHold(true);
      });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => {
        pttBtn.addEventListener(ev, () => setHold(false));
      });
      pttBtn.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    const whBtn = $('btn-vf-whisper');
    if (whBtn) {
      whBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        whBtn.setPointerCapture?.(e.pointerId);
        startWhisperAction();
      });
      const endWh = () => stopWhisperAction();
      whBtn.addEventListener('pointerup', endWh);
      whBtn.addEventListener('pointercancel', endWh);
      whBtn.addEventListener('pointerleave', endWh);
    }

    // Channel hover card stay open while hovered
    const chc = $('ch-hover-card');
    if (chc) {
      chc.addEventListener('mouseenter', () => clearTimeout(st.chHoverHideTimer));
      chc.addEventListener('mouseleave', scheduleHideChannelHoverCard);
    }

    // Chat header extra controls
    $('btn-ch-banner-toggle')?.addEventListener('click', () => {
      const cid = st.activeChatTab;
      st.bannerCollapsed[cid] = !st.bannerCollapsed[cid];
      saveJsonStorage(BANNER_COLLAPSED_KEY, st.bannerCollapsed);
      renderTopChannelBanner();
    });
    $('btn-ch-mute')?.addEventListener('click', () => {
      const cid = st.activeChatTab;
      st.chMutes[cid] = !st.chMutes[cid];
      saveJsonStorage(CH_MUTES_KEY, st.chMutes);
      renderChatHeader();
      toast(st.chMutes[cid] ? 'Channel muted.' : 'Channel unmuted.');
    });
    // Chat controls
    $('chat-search-in')?.addEventListener('input', (e) => {
      st.searchQuery = e.target.value.trim().toLowerCase();
      if (!st.searchQuery) {
        st.searchResults = null;
        renderChatSearchBar();
      }
      renderMessages();
    });
    $('chat-search-in')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const q = e.target.value.trim();
        if (!q) {
          st.searchResults = null;
          renderChatSearchBar();
          return;
        }
        send({ type: 'chat:search', q, channelId: st.activeChatTab });
      }
    });
    $('btn-chat-purge')?.addEventListener('click', openPurgeDialog);
    $('btn-ch-info-toggle')?.addEventListener('click', () => {
      const cid = st.activeChatTab;
      if (!effectiveBannerCard(cid)) {
        toast('No banner card set for this channel.');
        return;
      }
      st.bannerCollapsed[cid] = !st.bannerCollapsed[cid];
      saveJsonStorage(BANNER_COLLAPSED_KEY, st.bannerCollapsed);
      st.infoBarOpen = false;
      renderTopChannelBanner();
    });
    $('btn-close-ch-info')?.addEventListener('click', () => {
      st.infoBarOpen = false;
      renderChatHeader();
    });
    $('btn-cancel-reply')?.addEventListener('click', () => {
      st.replyTo = null;
      st.editingMsgId = null;
      renderReplyBar();
    });
    bindFilePicker('btn-chat-attach', 'in-chat-attach', {
      title: 'Attach Image, Video, or File',
      filterName: 'Media & Files',
      extensions: [...IMG_EXTS, 'mp4', 'webm', 'ogg', 'mp3', 'wav', 'pdf', 'txt', 'zip', '7z', 'rar'],
      maxBytes: 200 * 1024 * 1024,
    }, async (file) => {
      const isImg = Boolean(file.type?.startsWith('image/'));
      const tempVoice = isVoiceChannel(st.activeChatTab);
      if (!isImg && !canSelfSendFiles()) {
        toast('VIP membership is required to send files, videos, or audio.', 'err');
        return;
      }
      if (isImg && file.size <= 4 * 1024 * 1024) {
        openImageEditor(file, {
          title: 'Attach Image to Chat',
          kind: 'chat',
          aspect: 'free',
          circle: false,
          onDone: (url) => {
            st.pendingAttachments.push({ url, name: file.name || 'image', kind: 'image' });
            renderPendingAttachments();
          },
        });
        return;
      }
      const mb = (file.size / 1048576).toFixed(1);
      const cancelRef = { abort: null };
      let progBar = $('dlp-upload-progress-bar');
      if (!progBar) {
        progBar = document.createElement('div');
        progBar.id = 'dlp-upload-progress-bar';
        progBar.style.cssText = 'position:fixed;bottom:74px;right:20px;z-index:9999;background:var(--bg-2,#181b22);border:1px solid var(--border,#2a2f3a);border-radius:10px;padding:10px 14px;min-width:270px;box-shadow:0 8px 24px rgba(0,0,0,.45);';
        document.body.appendChild(progBar);
      }
      progBar.innerHTML = `<div class="row-between" style="gap:8px;margin-bottom:6px;"><strong class="strong-xs truncate" style="max-width:185px;">${esc(file.name)}</strong><button type="button" class="btn btn-xs btn-danger" id="btn-cancel-upload">Cancel</button></div><div style="height:6px;border-radius:4px;background:rgba(255,255,255,.09);overflow:hidden;"><div id="dlp-up-fill" style="height:100%;width:0%;background:#38bdf8;transition:width 120ms linear;"></div></div><div id="dlp-up-meta" class="muted-xs mono-xs" style="margin-top:5px;">0% · 0 / ${mb} MB</div>`;
      $('btn-cancel-upload')?.addEventListener('click', () => cancelRef.abort?.());
      try {
        const meta = await uploadLargeMediaFile(file, {
          tempVoice,
          onCancelRef: cancelRef,
          onProgress: ({ loaded, total, pct, speedBps }) => {
            const fill = $('dlp-up-fill');
            const mEl = $('dlp-up-meta');
            if (fill) fill.style.width = `${pct}%`;
            if (mEl) mEl.textContent = `${pct}% · ${(loaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB · ${(speedBps / 1048576).toFixed(1)} MB/s`;
          },
        });
        st.pendingAttachments.push(meta);
        renderPendingAttachments();
        toast(`Attached ${meta.name} (${mb} MB).`);
      } catch (err) {
        toast(err?.message || 'Upload failed.', 'err');
      } finally {
        progBar?.remove();
      }
    });
    const composerIn = $('composer-in');
    composerIn?.addEventListener('input', (e) => {
      const val = e.target.value;
      syncComposerHeight();
      st.chatDrafts[st.activeChatTab] = val;
      saveJsonStorage(CHAT_DRAFTS_KEY, st.chatDrafts);
      const now = Date.now();
      if (val.trim() && now - st.lastTypingSentAt > 2000) {
        st.lastTypingSentAt = now;
        send({ type: 'chat:typing', channel_id: st.activeChatTab, typing: true });
      }
    });
    composerIn?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        const isMobile = isMobileViewport() || window.matchMedia('(pointer: coarse)').matches;
        // Mobile keyboards insert a newline on Enter; only the Send button submits.
        if (isMobile) return;
        if (!e.shiftKey) {
          e.preventDefault();
          submitComposer();
        }
        return;
      }
      if (e.key === 'ArrowUp' && !composerIn.value.trim() && !st.editingMsgId) {
        const list = st.messages.get(st.activeChatTab) || [];
        const mine = [...list].reverse().find((m) => m.sender_uid === st.self?.uid);
        if (mine) {
          e.preventDefault();
          st.replyTo = null;
          st.editingMsgId = mine.id;
          composerIn.value = mine.content || '';
          syncComposerHeight();
          renderReplyBar();
        }
      }
    });
    composerIn?.addEventListener('paste', (e) => {
      const items = [...(e.clipboardData?.items || [])];
      const imgItem = items.find((it) => it.type && it.type.startsWith('image/'));
      if (!imgItem) return;
      const file = imgItem.getAsFile();
      if (!file) return;
      e.preventDefault();
      openImageEditor(file, {
        title: 'Paste Image Attachment',
        kind: 'chat',
        aspect: 'free',
        circle: false,
        onDone: (url) => {
          st.pendingAttachments.push({ url, name: 'pasted-image' });
          renderPendingAttachments();
        },
      });
    });
    const paneChat = $('pane-chat');
    if (paneChat) {
      paneChat.addEventListener('dragover', (e) => {
        if ([...(e.dataTransfer?.types || [])].includes('Files')) {
          e.preventDefault();
          paneChat.classList.add('drag-file-over');
        }
      });
      paneChat.addEventListener('dragleave', (e) => {
        if (e.target === paneChat) paneChat.classList.remove('drag-file-over');
      });
      paneChat.addEventListener('drop', (e) => {
        paneChat.classList.remove('drag-file-over');
        const file = [...(e.dataTransfer?.files || [])].find((f) => f.type?.startsWith('image/'));
        if (!file) return;
        e.preventDefault();
        openImageEditor(file, {
          title: 'Drop Image to Chat',
          kind: 'chat',
          aspect: 'free',
          circle: false,
          onDone: (url) => {
            st.pendingAttachments.push({ url, name: file.name || 'image' });
            renderPendingAttachments();
          },
        });
      });
    }
    $('composer-form')?.addEventListener('submit', submitComposer);

    // Ctrl+K
    $('btn-cmdk')?.addEventListener('click', openCmdk);
    $('cmdk-in')?.addEventListener('input', renderCmdk);

    // Global keyboard: Escape, Enter submit, community shortcuts, and hotkey capture
    const isModalOpen = (id) => Boolean($(id) && !$(id).classList.contains('hidden'));
    document.addEventListener('keydown', (e) => {
      if (st.listeningHotkey) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') {
          st.listeningHotkey = null;
          renderHotkeyRows();
          return;
        }
        assignHotkeyBinding(e.keyCode || 0, e.code || '', (e.key.length === 1 ? e.key.toUpperCase() : e.code || e.key));
        return;
      }
      if (st.listeningAppShortcut) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') {
          st.listeningAppShortcut = null;
          renderHotkeyRows();
          return;
        }
        const combo = eventToCombo(e);
        if (!combo) return;
        const target = st.listeningAppShortcut;
        st.uiPrefs.appShortcuts = st.uiPrefs.appShortcuts || {};
        st.uiPrefs.appShortcuts[target] = combo;
        st.listeningAppShortcut = null;
        applyUiPrefs();
        renderHotkeyRows();
        toast(`${APP_SHORTCUT_DEFS.find((d) => d.key === target)?.label}: ${combo}`);
        return;
      }
      if (matchesAppShortcut(e, 'cmdk')) {
        e.preventDefault();
        openCmdk();
        return;
      }
      if (matchesAppShortcut(e, 'search')) {
        if (paneChat && !paneChat.classList.contains('hidden')) {
          e.preventDefault();
          $('chat-search-in')?.focus();
          $('chat-search-in')?.select?.();
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        toggleDeaf();
        return;
      }
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (st.openTabs.length > 1) {
          e.preventDefault();
          const idx = st.openTabs.indexOf(st.activeChatTab);
          const next = (idx + (e.key === 'ArrowDown' ? 1 : -1) + st.openTabs.length) % st.openTabs.length;
          openChatTab(st.openTabs[next]);
          return;
        }
      }
      if (e.key === 'Escape') {
        const ssEl = $('screen-stage');
        if (ssEl?.classList.contains('is-fullscreen')) {
          ssEl.classList.remove('is-fullscreen');
          return;
        }
        closeMenus();
        const lb = $('img-lightbox');
        if (lb && !lb.classList.contains('hidden')) { closeLightbox(); return; }
        const qm = $('dlp-quick-modal');
        if (qm) { qm.remove(); return; }
        for (let i = st.modalStack.length - 1; i >= 0; i--) {
          const mid = st.modalStack[i];
          if (isModalOpen(mid)) { closeModal(mid); return; }
        }
        const openOrder = ['div-picker-modal', 'poke-notif-modal', 'poke-send-modal', 'img-editor-modal', 'report-modal', 'onboarding-modal', 'cmdk-modal', 'ch-modal', 'auth-modal', 'conn-info-modal', 'settings-modal', 'profile-modal', 'srv-mgmt-modal', 'friends-drawer', 'perf-drawer'];
        for (const id of openOrder) {
          if (isModalOpen(id)) { closeModal(id); return; }
        }
        return;
      }
      if (matchesAppShortcut(e, 'rename')) {
        const tag = document.activeElement?.tagName;
        const editing = tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable;
        if (!editing && st.modalStack.length === 0) {
          e.preventDefault();
          startInlineRename();
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        const tag = document.activeElement?.tagName;
        const inTextarea = tag === 'TEXTAREA';
        const qm = $('dlp-quick-modal');
        if (qm && (!inTextarea || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          $('dlp-q-ok')?.click();
          return;
        }
        if (isModalOpen('poke-send-modal')) { e.preventDefault(); $('btn-poke-confirm')?.click(); return; }
        if (isModalOpen('poke-notif-modal')) { e.preventDefault(); $('btn-poke-back')?.click(); return; }
        if (isModalOpen('img-editor-modal')) { e.preventDefault(); $('ie-apply')?.click(); return; }
        if (isModalOpen('report-modal') && (!inTextarea || e.ctrlKey || e.metaKey)) { e.preventDefault(); $('btn-rep-submit')?.click(); return; }
        if (isModalOpen('ch-modal') && !inTextarea) { e.preventDefault(); $('btn-cm-save')?.click(); return; }
        if (isModalOpen('revert-modal')) { e.preventDefault(); $('btn-confirm-revert')?.click(); return; }
        if (isModalOpen('save-preset-modal')) { e.preventDefault(); $('btn-confirm-save-preset')?.click(); return; }
        if (isModalOpen('game-path-modal')) { e.preventDefault(); $('btn-save-game-path')?.click(); return; }
      }
    });

    // Single-line input Enter handlers
    const bindEnter = (inId, btnId) => {
      $(inId)?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); $(btnId)?.click(); }
      });
    };
    bindEnter('fr-add-input', 'btn-fr-add');
    bindEnter('sm-broadcast-in', 'btn-sm-bc-post');
    bindEnter('new-cat-name', 'btn-create-cat');
    bindEnter('in-steam-id', 'btn-sync-steam');
    bindEnter('in-rec-login', 'btn-rec-signin');
    bindEnter('vip-key-in', 'btn-vip-redeem');

    // Mouse button capture for hotkey binding (Mouse 3/4/5)
    document.addEventListener('mousedown', (e) => {
      if (!st.listeningHotkey) return;
      if (e.target.closest?.('[data-hk-bind], [data-hk-clr], #btn-ptt-key')) return;
      const map = { 1: [4, 'MIDDLE MOUSE'], 3: [5, 'MOUSE BUTTON 4'], 4: [6, 'MOUSE BUTTON 5'] };
      const entry = map[e.button];
      if (!entry) return;
      e.preventDefault();
      e.stopPropagation();
      assignHotkeyBinding(entry[0], `Mouse${e.button + 1}`, entry[1]);
    });

    // Connection Info tabs & copy
    document.querySelectorAll('#ci-tabs [data-citab]').forEach((b) => {
      b.addEventListener('click', () => {
        st.connInfoTab = b.dataset.citab;
        document.querySelectorAll('#ci-tabs [data-citab]').forEach((x) => x.classList.toggle('active', x === b));
        renderConnInfo();
      });
    });
    $('btn-ci-copy')?.addEventListener('click', () => {
      const addr = $('ci-addr')?.textContent || '';
      navigator.clipboard?.writeText(addr).then(() => toast('Address copied.')).catch(() => {});
    });

    // Settings nav
    document.querySelectorAll('#settings-nav [data-set-tab]').forEach((b) => {
      b.addEventListener('click', () => openSettings(b.dataset.setTab));
    });
    $('btn-vo-ref-dev')?.addEventListener('click', () => populateAudioDevices(true));
    $('vo-cap-mode')?.addEventListener('change', (e) => {
      const modes = ['auto', 'wasapi', 'directsound'];
      st.audio.captureModeProfile = modes[e.target.selectedIndex] || 'auto';
      saveAudioPrefs();
    });
    $('vo-cap-dev')?.addEventListener('change', (e) => { st.audio.inputDeviceId = e.target.value; saveAudioPrefs(); });
    $('vo-out-dev')?.addEventListener('change', (e) => { st.audio.outputDeviceId = e.target.value; saveAudioPrefs(); });
    $('vo-out-vol')?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      st.audio.outputVolume = pct / 100;
      if ($('vo-out-vol-lbl')) $('vo-out-vol-lbl').textContent = `${pct}%`;
      saveAudioPrefs();
    });

    const setActMode = (mode) => {
      st.audio.captureMode = mode;
      saveAudioPrefs();
      syncSettingsControls();
    };
    ['ptt', 'cont', 'vad'].forEach((k) => {
      const modeVal = k === 'cont' ? 'continuous' : k;
      $(`act-card-${k}`)?.addEventListener('click', (e) => {
        if (e.target.id === `act-chk-${k}`) e.preventDefault();
        setActMode(modeVal);
      });
      $(`act-chk-${k}`)?.addEventListener('change', (e) => {
        e.stopPropagation();
        setActMode(modeVal);
      });
    });

    $('btn-ptt-key')?.addEventListener('click', () => {
      st._hkConflictMsg = '';
      st.listeningHotkey = st.listeningHotkey === 'ptt' ? null : 'ptt';
      renderHotkeyRows();
    });
    $('sw-release-delay')?.addEventListener('click', () => {
      st.audio.releaseDelayEnabled = !st.audio.releaseDelayEnabled;
      saveAudioPrefs();
      syncSettingsControls();
    });
    $('num-release-delay')?.addEventListener('change', (e) => {
      st.audio.releaseDelaySec = Math.max(0, Math.min(5, Number(e.target.value) || 0));
      saveAudioPrefs();
    });
    $('vo-vad-mode')?.addEventListener('change', (e) => {
      st.audio.vadMode = e.target.value === 'Hybrid' ? 'hybrid' : 'volume';
      saveAudioPrefs();
    });

    // Calibrated draggable -50..+50 dB VAD ruler
    buildVadTicks();
    const ruler = $('vad-ruler');
    if (ruler) {
      let dragging = false;
      const applyFromClientX = (clientX) => {
        const scaleEl = $('vad-scale') || ruler;
        const r = scaleEl.getBoundingClientRect();
        const pct = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
        st.audio.thresholdDb = Math.max(-60, Math.min(0, Math.round(pct * 60 - 60)));
        syncVadUi();
        saveAudioPrefs();
      };
      ruler.addEventListener('pointerdown', (e) => {
        dragging = true;
        ruler.setPointerCapture?.(e.pointerId);
        applyFromClientX(e.clientX);
      });
      ruler.addEventListener('pointermove', (e) => { if (dragging) applyFromClientX(e.clientX); });
      ruler.addEventListener('pointerup', () => { dragging = false; });
      ruler.addEventListener('pointercancel', () => { dragging = false; });
    }

    $('btn-begin-test')?.addEventListener('click', async () => {
      if (st.voiceEngine?.testing) {
        stopVadTest();
      } else {
        const ok = await st.voiceEngine?.beginTest();
        if (ok === false) {
          toast(micStatusToastText(st.voiceEngine?.micStatus || st.micStatus), 'warn');
          return;
        }
        const btn = $('btn-begin-test');
        if (btn) btn.textContent = 'Stop Test';
      }
    });

    // Noise cancellation 4-level segmented control (Off / Soft / Medium / Heavy)
    const NS_PRESETS = {
      off:    { nsEngine: 'none',       noiseStrength: 0 },
      soft:   { nsEngine: 'webrtc',     noiseStrength: 45 },
      medium: { nsEngine: 'rnnoise',    noiseStrength: 80 },
      heavy:  { nsEngine: 'deepfilter', noiseStrength: 100 },
    };
    document.querySelectorAll('#vo-ns-seg [data-ns]').forEach((b) => {
      b.addEventListener('click', () => {
        const p = NS_PRESETS[b.dataset.ns] || NS_PRESETS.soft;
        st.audio.nsEngine = p.nsEngine;
        st.audio.noiseSuppression = p.nsEngine !== 'none';
        st.audio.noiseStrength = p.noiseStrength;
        saveAudioPrefs();
        syncSettingsControls();
      });
    });

    // DSP toggles
    $('dsp-typing')?.addEventListener('click', () => { st.audio.typingAttenuation = !st.audio.typingAttenuation; saveAudioPrefs(); syncSettingsControls(); });

    // Default launch status (now lives in Profile)
    $('set-default-status')?.addEventListener('change', (e) => {
      st.uiPrefs.defaultStatus = e.target.value;
      applyUiPrefs();
      send({ type: 'presence:update', status: e.target.value });
    });
    $('set-sb-mute')?.addEventListener('click', () => {
      st.audio.soundboardMuted = !st.audio.soundboardMuted;
      saveAudioPrefs();
      syncSettingsControls();
    });
    $('set-sb-vol')?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      st.audio.soundboardVolume = pct / 100;
      if ($('set-sb-vol-lbl')) $('set-sb-vol-lbl').textContent = `${pct}%`;
      saveAudioPrefs();
    });

    // Self-Diagnostics controls
    $('btn-diag-run')?.addEventListener('click', runDiagnosticsSuite);
    $('btn-diag-copy')?.addEventListener('click', () => {
      if (!st.lastDiagSummary) { toast('Run diagnostics first.'); return; }
      navigator.clipboard?.writeText(st.lastDiagSummary).then(() => toast('Diagnostics copied.')).catch(() => {});
    });
    $('btn-adv-diag-voice')?.addEventListener('click', () => {
      if (!st.lastDiagSummary) { openSettings('diagnostics'); runDiagnosticsSuite(); return; }
      navigator.clipboard?.writeText(st.lastDiagSummary).then(() => toast('Voice diagnostics copied.')).catch(() => {});
    });
    $('btn-adv-reset-voice')?.addEventListener('click', () => {
      showQuickDialog({
        title: 'Reset voice settings',
        bodyHtml: '<div class="muted-sm">Reset audio, capture, and hotkey preferences to defaults?</div>',
        confirmLabel: 'Reset',
        onConfirm: () => {
          try {
            localStorage.removeItem(AUDIO_STORAGE_KEY);
            localStorage.removeItem(HOTKEYS_STORAGE_KEY);
          } catch {}
          st.audio = loadAudioPrefs();
          st.hotkeys = loadHotkeys();
          saveAudioPrefs();
          saveHotkeys();
          syncSettingsControls();
          toast('Voice settings reset.', 'ok');
        },
      });
    });
    $('dsp-echo-cancel')?.addEventListener('click', () => { st.audio.echoCancellation = !st.audio.echoCancellation; saveAudioPrefs(); syncSettingsControls(); });
    $('dsp-ducking')?.addEventListener('click', () => { st.audio.playbackDucking = !st.audio.playbackDucking; saveAudioPrefs(); syncSettingsControls(); });
    $('dsp-duck-db')?.addEventListener('change', (e) => { st.audio.duckDb = Math.max(1, Math.min(40, Number(e.target.value) || 15)); saveAudioPrefs(); });

    $('btn-set-apply')?.addEventListener('click', () => { saveAudioPrefs(); saveHotkeys(); toast('Voice settings applied.'); });
    $('btn-set-ok')?.addEventListener('click', () => { st._settingsSaved = true; saveAudioPrefs(); saveHotkeys(); closeModal('settings-modal'); toast('Voice settings saved.', 'ok'); });

    // Friends Drawer
    document.querySelectorAll('#fr-drawer-tabs [data-frd-tab]').forEach((b) => {
      b.addEventListener('click', () => { st.frDrawerTab = b.dataset.frdTab; renderFriendsDrawer(); });
    });
    // Profile Privacy controls (auto-save via profile:update)
    const savePrivacyPatch = () => {
      const patch = {
        dm: $('priv-dm')?.value || 'everyone',
        friendReq: $('priv-fr')?.value || 'everyone',
        poke: $('priv-poke')?.value || 'friends',
      };
      send({ type: 'profile:update', patch: { privacy: patch } });
      if (st.self) st.self.privacy = patch;
      toast('Privacy updated.');
    };
    ['priv-dm', 'priv-fr', 'priv-poke'].forEach((id) => $(id)?.addEventListener('change', savePrivacyPatch));
    $('priv-mute-poke')?.addEventListener('click', (e) => {
      const on = !e.currentTarget.classList.contains('on');
      e.currentTarget.classList.toggle('on', on);
      try { localStorage.setItem('dlp_mute_poke_snd', on ? '1' : '0'); } catch {}
    });
    document.querySelectorAll('#fr-tabs [data-fr-tab]').forEach((b) => {
      b.addEventListener('click', () => { st.friendsTab = b.dataset.frTab; renderFriendsDrawer(); });
    });
    document.querySelectorAll('#fr-chips [data-fr-filter]').forEach((b) => {
      b.addEventListener('click', () => {
        st.friendsFilter = b.dataset.frFilter;
        document.querySelectorAll('#fr-chips [data-fr-filter]').forEach((x) => x.classList.toggle('active', x === b));
        renderFriendsDrawer();
      });
    });
    $('fr-search')?.addEventListener('input', renderFriendsDrawer);
    $('btn-copy-my-code')?.addEventListener('click', () => {
      const btn = $('btn-copy-my-code');
      const code = st.self?.friend_code || st.identity?.website_friend_code || st.self?.uid || '';
      navigator.clipboard?.writeText(code).then(() => {
        if (btn) {
          btn.textContent = 'Copied';
          clearTimeout(btn._copyT);
          btn._copyT = setTimeout(() => { btn.textContent = 'Copy'; }, 1600);
        }
        toast('Friend code copied');
      }).catch(() => {});
    });
    $('btn-fr-add')?.addEventListener('click', () => {
      const target = $('fr-add-input')?.value.trim();
      if (!target) return;
      send({ type: 'friend:request', target });
      if ($('fr-add-input')) $('fr-add-input').value = '';
      toast('Friend request sent.');
    });

    // Profile Modal (3-column Discord-style)
    document.querySelectorAll('#prof-nav [data-prof-sec]').forEach((b) => {
      b.addEventListener('click', () => switchProfileSection(b.dataset.profSec));
    });
    $('btn-open-auth')?.addEventListener('click', openAuthModal);
    $('btn-prof-edit')?.addEventListener('click', () => {
      switchProfileSection('main');
      const inp = $('prof-name-in');
      if (inp) { inp.focus(); inp.select?.(); }
    });
    $('prof-name-in')?.addEventListener('input', (e) => {
      if (st.profileDraft) st.profileDraft.nickname = e.target.value;
      if ($('prof-name-lbl')) $('prof-name-lbl').textContent = e.target.value || 'Player';
      renderProfilePreview();
    });
    $('prof-tagline-in')?.addEventListener('input', (e) => {
      if (st.profileDraft) st.profileDraft.tagline = e.target.value;
      renderProfilePreview();
    });
    $('prof-bio-in')?.addEventListener('input', (e) => {
      if (st.profileDraft) st.profileDraft.bio = e.target.value;
      renderProfilePreview();
    });
    $('btn-prof-copy-code')?.addEventListener('click', () => {
      const v = st.self?.friend_code || st.identity?.website_friend_code || st.self?.uid || '';
      navigator.clipboard?.writeText(v).then(() => toast('Copied!')).catch(() => {});
    });
    document.querySelectorAll('#bn-tab-bar [data-bn-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        st.bnMediaTab = b.dataset.bnTab || 'bg';
        renderBannerMediaPickers();
      });
    });
    document.querySelectorAll('#fx-cat-tabs [data-fx-cat]').forEach((b) => {
      b.addEventListener('click', () => {
        st.bnFxCat = b.dataset.fxCat || 'all';
        renderBannerMediaPickers();
      });
    });
    $('btn-pfp-remove')?.addEventListener('click', () => {
      if (st.profileDraft) {
        st.profileDraft.avatar_kind = 'hero';
        st.profileDraft.avatar_value = '47';
        st.profileDraft.avatar_nobg = false;
        renderProfilePreview();
      }
    });
    $('prof-av-nobg-row')?.addEventListener('click', (e) => {
      if (getUserTierRank(st.self) < 1) {
        e.preventDefault();
        toast('VIP required to remove avatar border & background fill.');
      }
    });
    $('prof-av-nobg-chk')?.addEventListener('change', (e) => {
      if (getUserTierRank(st.self) < 1) {
        e.target.checked = false;
        toast('VIP required to remove avatar border & background fill.');
        return;
      }
      if (st.profileDraft) {
        st.profileDraft.avatar_nobg = Boolean(e.target.checked);
        renderProfilePreview();
      }
    });
    $('btn-banner-clear')?.addEventListener('click', () => {
      if (st.profileDraft) {
        st.profileDraft.banner_value = BANNER_PRESETS[0];
        st.profileDraft.banner_effect = 'none';
        renderBannerMediaPickers();
        renderProfilePreview();
      }
    });
    bindFilePicker('btn-pfp-upload-edit', 'in-pfp-upload', {
      title: 'Choose Avatar Image',
      filterName: 'Images',
      extensions: IMG_EXTS,
      maxBytes: 10 * 1024 * 1024,
    }, (file) => {
      openImageEditor(file, {
        title: 'Edit Avatar (1:1 Circle)',
        kind: 'avatar',
        aspect: '1:1',
        circle: true,
        onDone: (url) => {
          if (st.profileDraft) {
            st.profileDraft.avatar_kind = 'upload';
            st.profileDraft.avatar_value = url;
            renderProfilePreview();
          }
        },
      });
    });
    bindFilePicker('btn-banner-upload-edit', 'in-banner-upload', {
      title: 'Choose Profile Banner',
      filterName: 'Images',
      extensions: IMG_EXTS,
      maxBytes: 10 * 1024 * 1024,
    }, (file) => {
      openImageEditor(file, {
        title: 'Edit Profile Banner (16:5)',
        kind: 'banner',
        aspect: '16:5',
        circle: false,
        onDone: (url) => {
          if (st.profileDraft) {
            st.profileDraft.banner_value = url;
            renderProfilePreview();
          }
        },
      });
    });
    $('btn-prof-reset')?.addEventListener('click', () => {
      try {
        const snap = JSON.parse(st.profSnapshotJson || 'null');
        if (!snap) return;
        st.profileDraft = snap;
        if ($('prof-name-in')) $('prof-name-in').value = snap.nickname || '';
        if ($('prof-name-lbl')) $('prof-name-lbl').textContent = snap.nickname || 'Player';
        if ($('prof-tagline-in')) $('prof-tagline-in').value = snap.tagline || '';
        if ($('prof-bio-in')) $('prof-bio-in').value = snap.bio || '';
        document.querySelectorAll('#prof-status-pills [data-status]').forEach((b) => {
          b.classList.toggle('active', b.dataset.status === snap.status_mode);
        });
        renderProfilePreview();
        toast('Reverted unsaved changes.');
      } catch {}
    });

    const bindStyleSel = (id, bucket, field) => {
      $(id)?.addEventListener('change', (e) => {
        if (!st.profileDraft) return;
        st.profileDraft[bucket][field] = e.target.value;
        renderProfilePreview();
      });
    };
    // Visual style card-grid tab handlers (Name/Bio + Fonts/Effects/Colors/Animations)
    document.querySelectorAll('#st-target-tabs [data-st-target]').forEach((b) => {
      b.addEventListener('click', () => {
        st.stTargetBucket = b.dataset.stTarget || 'name_style';
        document.querySelectorAll('#st-target-tabs [data-st-target]').forEach((el) => el.classList.toggle('active', el === b));
        renderProfilePreview();
      });
    });
    document.querySelectorAll('#st-cat-tabs [data-st-cat]').forEach((b) => {
      b.addEventListener('click', () => {
        st.stActiveCat = b.dataset.stCat || 'font';
        document.querySelectorAll('#st-cat-tabs [data-st-cat]').forEach((el) => el.classList.toggle('active', el === b));
        renderStyleCardGrid();
      });
    });

    $('btn-prof-save')?.addEventListener('click', () => {
      if (!st.profileDraft) return;
      const d = st.profileDraft;
      const heroRoles = d.roles.filter((r) => CAT.HERO_IDS.includes(String(r)));
      send({
        type: 'profile:update',
        patch: {
          nickname: (d.nickname || '').trim() || st.self?.nickname || 'Player',
          tagline: (d.tagline || '').trim(),
          bio: d.bio || '',
          avatar_kind: d.avatar_kind || '',
          avatar_value: d.avatar_value || '',
          avatar_nobg: Boolean(d.avatar_nobg),
          banner_value: d.banner_value || BANNER_PRESETS[0],
          banner_effect: d.banner_effect || 'none',
          fav_friends: d.fav_friends || [],
          name_style: d.name_style || {},
          tagline_style: d.tagline_style || {},
          bio_style: d.bio_style || {},
        },
      });
      send({ type: 'profile:set_heroes', role_ids: heroRoles });
      if (d.status_mode) send({ type: 'presence:update', status: d.status_mode });
      const newNick = (d.nickname || '').trim() || null;
      if (IS_WEB) {
        if (st.identity && newNick) { st.identity.nickname = newNick; saveWebIdentity(st.identity); }
      } else {
        invoke('update_identity_links_cmd', { nickname: newNick }).catch(() => {});
      }
      st.profSnapshotJson = JSON.stringify(d);
      updateProfDirtyBar();
      toast('Profile saved.');
    });

    // Image Editor Canvas Controls & Lightbox
    $('lb-close')?.addEventListener('click', closeLightbox);
    $('img-lightbox')?.addEventListener('click', (e) => { if (e.target.id === 'img-lightbox') closeLightbox(); });
    const ieViewport = $('ie-viewport') || $('ie-canvas');
    if (ieViewport) {
      let dragging = false;
      let lastX = 0;
      let lastY = 0;
      ieViewport.addEventListener('pointerdown', (e) => {
        if (!st.ieState) return;
        e.preventDefault();
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        ieViewport.setPointerCapture?.(e.pointerId);
      });
      ieViewport.addEventListener('pointermove', (e) => {
        if (!dragging || !st.ieState) return;
        const rect = ieViewport.getBoundingClientRect();
        const canvas = $('ie-canvas');
        const scaleX = rect.width > 0 ? (canvas?.width || 600) / rect.width : 1;
        const scaleY = rect.height > 0 ? (canvas?.height || 360) / rect.height : 1;
        st.ieState.panX += (e.clientX - lastX) * scaleX;
        st.ieState.panY += (e.clientY - lastY) * scaleY;
        lastX = e.clientX;
        lastY = e.clientY;
        scheduleDrawImageEditor();
      });
      const stopDrag = () => { dragging = false; };
      ieViewport.addEventListener('pointerup', stopDrag);
      ieViewport.addEventListener('pointercancel', stopDrag);
      ieViewport.addEventListener('wheel', (e) => {
        if (!st.ieState) return;
        e.preventDefault();
        const next = Math.max(0.5, Math.min(3.0, st.ieState.zoom + (e.deltaY < 0 ? 0.1 : -0.1)));
        st.ieState.zoom = next;
        if ($('ie-zoom')) $('ie-zoom').value = String(Math.round(next * 100));
        scheduleDrawImageEditor();
      }, { passive: false });
    }
    $('ie-zoom')?.addEventListener('input', (e) => { if (st.ieState) { st.ieState.zoom = Number(e.target.value) / 100; scheduleDrawImageEditor(); } });
    $('ie-bright')?.addEventListener('input', (e) => { if (st.ieState) { st.ieState.bright = Number(e.target.value); scheduleDrawImageEditor(); } });
    $('ie-contrast')?.addEventListener('input', (e) => { if (st.ieState) { st.ieState.contrast = Number(e.target.value); scheduleDrawImageEditor(); } });
    $('ie-sat')?.addEventListener('input', (e) => { if (st.ieState) { st.ieState.sat = Number(e.target.value); scheduleDrawImageEditor(); } });
    $('ie-rot-l')?.addEventListener('click', () => {
      if (!st.ieState) return;
      st.ieState.rot = (st.ieState.rot - 90) % 360;
      const c = $('ie-canvas');
      refitImageEditorBase(st.ieState, c?.width || 600, c?.height || 360);
      drawImageEditor();
    });
    $('ie-rot-r')?.addEventListener('click', () => {
      if (!st.ieState) return;
      st.ieState.rot = (st.ieState.rot + 90) % 360;
      const c = $('ie-canvas');
      refitImageEditorBase(st.ieState, c?.width || 600, c?.height || 360);
      drawImageEditor();
    });
    $('ie-flip-h')?.addEventListener('click', () => { if (st.ieState) { st.ieState.flipH = !st.ieState.flipH; drawImageEditor(); } });
    $('ie-flip-v')?.addEventListener('click', () => { if (st.ieState) { st.ieState.flipV = !st.ieState.flipV; drawImageEditor(); } });
    $('ie-reset')?.addEventListener('click', () => {
      if (!st.ieState) return;
      Object.assign(st.ieState, { zoom: 1, panX: 0, panY: 0, rot: 0, flipH: false, flipV: false, bright: 100, contrast: 100, sat: 100 });
      ['ie-zoom', 'ie-bright', 'ie-contrast', 'ie-sat'].forEach((id) => { if ($(id)) $(id).value = '100'; });
      ['ie-zoom-lbl', 'ie-bright-lbl', 'ie-contrast-lbl', 'ie-sat-lbl'].forEach((id) => { if ($(id)) $(id).textContent = '100%'; });
      const c = $('ie-canvas');
      refitImageEditorBase(st.ieState, c?.width || 600, c?.height || 360);
      drawImageEditor();
    });
    document.querySelectorAll('#ie-aspect-row [data-aspect]').forEach((b) => {
      b.addEventListener('click', () => {
        if (!st.ieState) return;
        st.ieState.aspect = b.dataset.aspect;
        document.querySelectorAll('#ie-aspect-row [data-aspect]').forEach((x) => x.classList.toggle('active', x === b));
        drawImageEditor();
      });
    });
    $('ie-apply')?.addEventListener('click', applyImageEditor);

    // Report Modal
    $('btn-rep-submit')?.addEventListener('click', () => {
      const t = st.reportTarget;
      const reason = $('rep-reason')?.value.trim();
      if (!t || !reason) { toast('Please describe the reason for the report.'); return; }
      send({
        type: 'report:create',
        targetUid: t.targetUid,
        messageId: t.messageId || '',
        reason,
      });
      closeModal('report-modal');
      toast('Report submitted to server staff.');
    });

    // Onboarding Modal
    $('btn-ob-skip')?.addEventListener('click', () => {
      try { localStorage.setItem(ONBOARDING_KEY, '1'); } catch {}
      closeModal('onboarding-modal');
    });
    $('ob-test-mic')?.addEventListener('click', () => {
      closeModal('onboarding-modal');
      openSettings('voice');
      $('btn-begin-test')?.click();
    });
    $('btn-ob-done')?.addEventListener('click', () => {
      if (st.obStep < 3) {
        st.obStep += 1;
        renderOnboardingStep();
        return;
      }
      if (st.obHeroes.length) send({ type: 'profile:set_heroes', role_ids: st.obHeroes });
      try { localStorage.setItem(ONBOARDING_KEY, '1'); } catch {}
      closeModal('onboarding-modal');
      toast('Welcome setup complete!');
    });

    // Identity / Auth Modal
    document.querySelectorAll('#id-tabs [data-idtab]').forEach((b) => {
      b.addEventListener('click', () => {
        const t = b.dataset.idtab;
        document.querySelectorAll('#id-tabs [data-idtab]').forEach((x) => x.classList.toggle('active', x === b));
        $('id-pane-myuid')?.classList.toggle('hidden', t !== 'myuid');
        $('id-pane-transfer')?.classList.toggle('hidden', t !== 'transfer');
      });
    });
    $('btn-copy-uid')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(st.identity?.uid || '').then(() => toast('UID copied.')).catch(() => {});
    });
    $('btn-reveal-rec')?.addEventListener('click', () => {
      const code = getOrCreateRecoveryCode();
      if ($('my-rec-val')) $('my-rec-val').textContent = code;
      toast('Recovery code ready & synced to server.');
    });
    $('btn-copy-rec')?.addEventListener('click', () => {
      const code = getOrCreateRecoveryCode();
      if ($('my-rec-val')) $('my-rec-val').textContent = code;
      navigator.clipboard?.writeText(code).then(() => toast('Recovery code copied.')).catch(() => {});
    });
    $('btn-rec-signin')?.addEventListener('click', () => {
      const recoveryCode = $('in-rec-login')?.value.trim();
      if (!recoveryCode) { toast('Enter a recovery code first.'); return; }
      send({ type: 'auth:recover_uid', recoveryCode });
    });
    $('btn-acct-copy-uid')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(st.self?.uid || st.identity?.uid || '').then(() => toast('UID copied.')).catch(() => {});
    });
    $('btn-acct-save-name')?.addEventListener('click', () => {
      const nextName = $('acct-name-in')?.value.trim();
      if (!nextName || nextName.length < 2) {
        toast('Name must be at least 2 characters.');
        return;
      }
      if ($('prof-name-in')) $('prof-name-in').value = nextName;
      if (st.profileDraft) st.profileDraft.nickname = nextName;
      send({ type: 'profile:update', patch: { nickname: nextName } });
    });
    $('btn-acct-save-pw')?.addEventListener('click', () => {
      const newPw = $('acct-new-pw')?.value || '';
      if (newPw.length < 6) {
        showInlineAuthError('acct-pw-err', 'Password must be at least 6 characters.');
        return;
      }
      showInlineAuthError('acct-pw-err', '');
      send({ type: 'auth:set_password', new_password: newPw });
    });
    window.addEventListener('dlp-link-otp', (ev) => {
      const code = String(ev?.detail?.code || '').trim();
      if (!code) return;
      if ($('btn-dlp-otp-link')) $('btn-dlp-otp-link').disabled = true;
      send({ type: 'auth:link_dlp_otp', code });
    });
    window.addEventListener('dlp-website-linked', (ev) => {
      if (!ev?.detail?.linked) send({ type: 'auth:dlp_linked', linked: false });
    });
    $('btn-sync-steam')?.addEventListener('click', async () => {
      const sid = $('in-steam-id')?.value.trim();
      if (!sid) { toast('Enter a SteamID64 first.'); return; }
      try {
        let res;
        if (IS_WEB) {
          const r = await fetch('./api/steam/rank', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ steam_id: sid }),
          });
          res = await r.json();
          if (!r.ok || !res.ok) throw new Error(res?.error || 'Rank lookup failed.');
          if (st.identity) { st.identity.steam_id = sid; saveWebIdentity(st.identity); }
        } else {
          res = await invoke('sync_steam_rank_cmd', { steamId: sid });
          invoke('update_identity_links_cmd', { steamId: sid }).then((id) => { if (id) st.identity = id; }).catch(() => {});
        }
        send({ type: 'profile:update', patch: { steam_id: sid, steam_rank_sgid: res.sgid } });
        toast(`Synced rank: ${res.badge_name || res.sgid}`);
      } catch (e) { toast(String(e)); }
    });
    $('btn-gate-create')?.addEventListener('click', () => {
      st.pendingLogin = null;
      st.createRandomName = true;
      showInlineAuthError('gate-login-err', '');
      if (IS_WEB && (st.legacyAuthFailed || !st.identity?.uid)) {
        st.legacyAuthFailed = false;
        st.identity = createWebIdentity('Player');
      }
      try { localStorage.setItem(ONBOARDED_KEY, '1'); } catch {}
      $('auth-gate')?.classList.add('hidden');
      connectWs();
    });
    $('btn-gate-login')?.addEventListener('click', () => {
      submitPasswordLogin($('gate-login-name')?.value, $('gate-login-pass')?.value, 'gate-login-err');
    });
    $('gate-login-pass')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('btn-gate-login')?.click();
    });
    $('btn-pw-signin')?.addEventListener('click', () => {
      submitPasswordLogin($('in-login-name')?.value, $('in-login-pw')?.value, 'pw-login-err');
    });
    $('in-login-pw')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('btn-pw-signin')?.click();
    });
    $('btn-save-pw')?.addEventListener('click', () => {
      const newPw = $('in-new-pw')?.value || '';
      if (newPw.length < 6) {
        showInlineAuthError('id-pw-err', 'Password must be at least 6 characters.');
        return;
      }
      showInlineAuthError('id-pw-err', '');
      send({ type: 'auth:set_password', new_password: newPw });
    });
    $('btn-export-id')?.addEventListener('click', () => {
      if (IS_WEB) {
        try {
          const data = exportWebIdentityBackup();
          const blob = new Blob([data], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `dlp-identity-${(st.identity?.nickname || 'backup').replace(/[^a-z0-9_-]/gi, '')}.dlp-id`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          toast('Exported .dlp-id backup.');
        } catch (e) { toast(String(e)); }
        return;
      }
      showQuickDialog({
        title: 'Encrypt Identity Backup',
        confirmLabel: 'Export Encrypted Backup',
        bodyHtml: '<div class="stack-xs"><div class="muted-sm">Enter a passphrase (at least 8 characters) to encrypt your Ed25519 private key before saving.</div><input id="qd-export-pass" type="password" class="field" placeholder="Backup passphrase (min 8 chars)" autocomplete="new-password" /></div>',
        onConfirm: async () => {
          const passphrase = String($('qd-export-pass')?.value || '').trim();
          if (passphrase.length < 8) { toast('Passphrase must be at least 8 characters.', 'err'); return false; }
          try {
            const data = await invoke('export_voice_identity_cmd', { passphrase });
            const blob = new Blob([data], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `dlp-identity-${(st.identity?.nickname || 'backup').replace(/[^a-z0-9_-]/gi, '')}.dlp-id`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            toast('Exported encrypted .dlp-id backup.');
          } catch (e) { toast(String(e), 'err'); }
        },
      });
    });
    bindFilePicker('btn-import-id', 'in-import-id', {
      title: 'Import Identity Backup',
      filterName: 'DLP Identity',
      extensions: ['dlp-id', 'json'],
      maxBytes: 1024 * 1024,
    }, async (file) => {
      try {
        const payload = await file.text();
        if (IS_WEB) {
          st.identity = importWebIdentityBackup(payload);
          try { localStorage.setItem(ONBOARDED_KEY, '1'); } catch {}
          if ($('my-uid-val')) $('my-uid-val').textContent = st.identity.uid;
          toast('Identity imported. Reconnecting…');
          connectWs();
          return;
        }
        let isEnc = false;
        try { isEnc = JSON.parse(payload)?.format === 'DLPID-V3-ENC'; } catch {}
        const doImport = async (passphrase) => {
          st.identity = await invoke('import_voice_identity_cmd', { payload, passphrase: passphrase || null });
          try { localStorage.setItem(ONBOARDED_KEY, '1'); } catch {}
          if ($('my-uid-val')) $('my-uid-val').textContent = st.identity.uid;
          toast('Identity imported. Reconnecting…');
          connectWs();
        };
        if (isEnc) {
          showQuickDialog({
            title: 'Decrypt Identity Backup',
            confirmLabel: 'Import',
            bodyHtml: '<div class="stack-xs"><div class="muted-sm">Enter the passphrase used when exporting this backup.</div><input id="qd-import-pass" type="password" class="field" placeholder="Backup passphrase" autocomplete="current-password" /></div>',
            onConfirm: async () => {
              const pass = String($('qd-import-pass')?.value || '').trim();
              try { await doImport(pass); } catch (err) { toast(String(err), 'err'); return false; }
            },
          });
        } else {
          await doImport(null);
        }
      } catch (err) { toast(String(err), 'err'); }
    });
    $('btn-new-account')?.addEventListener('click', () => {
      showQuickDialog({
        title: 'Create a New Account?',
        confirmLabel: 'Create New Account',
        bodyHtml: '<div class="muted-sm">This replaces your active local identity with a brand-new Ed25519 account and disconnects your current session.</div>',
        onConfirm: async () => {
          try {
            localStorage.removeItem(LAST_VOICE_KEY);
            st.pendingLogin = null;
            st.createRandomName = true;
            st.legacyAuthFailed = false;
            st.identity = IS_WEB
              ? createWebIdentity('Player', { rotateKey: true })
              : await invoke('rotate_voice_identity_cmd');
            if ($('my-uid-val')) $('my-uid-val').textContent = st.identity.uid;
            closeModal('auth-modal');
            toast('Created new account. Connecting…');
            connectWs();
          } catch (e) { toast(String(e)); }
        },
      });
    });
    $('btn-delete-account')?.addEventListener('click', () => {
      showQuickDialog({
        title: 'Delete This Account?',
        danger: true,
        confirmLabel: 'Delete Account',
        bodyHtml: '<div class="muted-sm">Permanently deletes your account, roles, linked keys, friends, and frees your username. This cannot be undone.</div>',
        onConfirm: () => {
          send({ type: 'auth:delete_account' });
        },
      });
    });
    $('btn-rotate-uid')?.addEventListener('click', () => {
      showQuickDialog({
        title: 'Rotate & Revoke Old UID?',
        danger: true,
        confirmLabel: 'Rotate UID',
        bodyHtml: '<div class="muted-sm">This generates a brand-new single UID and replaces your current local identity.</div>',
        onConfirm: async () => {
          try {
            st.identity = IS_WEB
              ? createWebIdentity(st.self?.nickname || st.identity?.nickname || 'Player', { rotateKey: true })
              : await invoke('rotate_voice_identity_cmd');
            if ($('my-uid-val')) $('my-uid-val').textContent = st.identity.uid;
            toast('Rotated UID. Reconnecting…');
            connectWs();
          } catch (e) { toast(String(e)); }
        },
      });
    });

    // Server Management modal
    document.querySelectorAll('#srv-mgmt-modal [data-sm-tab]').forEach((b) => {
      b.addEventListener('click', () => switchServerMgmtTab(b.dataset.smTab));
    });
    document.querySelectorAll('#sm-tier-tabs [data-tier-cat]').forEach((b) => {
      b.addEventListener('click', () => {
        st.smTierCat = b.dataset.tierCat || 'banner_fx';
        renderSmTiers();
      });
    });
    $('btn-sm-tiers-save')?.addEventListener('click', () => {
      const tiers = getSmTierDraft();
      send({ type: 'admin:config_update', patch: { cosmetic_tiers: tiers } });
      st.serverConfig = { ...st.serverConfig, cosmetic_tiers: JSON.parse(JSON.stringify(tiers)) };
      renderBannerMediaPickers();
      renderStyleCardGrid();
      toast('Cosmetic tiers saved.');
    });
    $('btn-sm-tiers-reset')?.addEventListener('click', () => {
      st.smTierDraft = JSON.parse(JSON.stringify(CAT.DEFAULT_COSMETIC_TIERS || {}));
      renderSmTiers();
      toast('Reset tier draft to defaults (click Save Tiers to apply).');
    });
    $('sm-srv-name-col')?.addEventListener('input', (e) => {
      e.target.dataset.activeColor = window.DLP_DIVIDERS?.normalizeColor(e.target.value) || '';
    });
    $('btn-sm-srv-col-rst')?.addEventListener('click', () => {
      const colIn = $('sm-srv-name-col');
      if (colIn) colIn.dataset.activeColor = '';
      toast('Server name style color reset to default.');
    });
    $('sm-srv-icon-url')?.addEventListener('input', updateSmServerIconPreview);
    $('btn-sm-srv-icon-clr')?.addEventListener('click', () => {
      const inp = $('sm-srv-icon-url');
      if (inp) inp.value = '';
      updateSmServerIconPreview();
    });
    $('in-sm-srv-icon')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.onerror = () => reject(new Error('Failed to read image file.'));
          r.readAsDataURL(file);
        });
        const url = await uploadMediaBlob('avatar', file.type || 'image/png', dataUrl);
        const inp = $('sm-srv-icon-url');
        if (inp) inp.value = url;
        updateSmServerIconPreview();
        toast('Server icon uploaded. Click Save to apply.');
      } catch (err) {
        toast(`Icon upload failed: ${err?.message || err}`);
      }
    });
    $('btn-save-srv-ov')?.addEventListener('click', () => {
      const rawStyleId = $('sm-srv-name-style')?.value || '';
      const rawStyleCol = $('sm-srv-name-col')?.dataset?.activeColor || '';
      const rawStylePos = $('sm-srv-name-pos')?.value === 'before' ? 'before' : 'after';
      const name_style = window.DLP_DIVIDERS ? window.DLP_DIVIDERS.formatStyle(rawStyleId, { color: rawStyleCol, trailPos: rawStylePos }) : rawStyleId;
      const icon_url = $('sm-srv-icon-url')?.value.trim() || '';
      const patch = isGlobalAdmin() ? {
        server_name: $('sm-srv-name')?.value.trim() || 'DeadlockPersian',
        name_style,
        icon_url,
        default_bitrate_bps: Number($('sm-srv-codec')?.value || 96000),
        max_slots: Math.max(2, Number($('sm-srv-slots')?.value || 64)),
        welcome_message: $('sm-srv-welcome')?.value.trim() || '',
        community_rules: $('sm-srv-rules')?.value.trim() || '',
        hero_cap_free: Math.max(1, Number($('sm-cap-hero-free')?.value || 3)),
        hero_cap_vip: Math.max(1, Number($('sm-cap-hero-vip')?.value || 6)),
        fun_cap_free: Math.max(0, Number($('sm-cap-fun-free')?.value || 3)),
        fun_cap_vip: Math.max(0, Number($('sm-cap-fun-vip')?.value || 6)),
        auto_afk_mins: Math.max(0, Number($('sm-afk-mins')?.value || 0)),
        auto_afk_channel_id: $('sm-afk-ch')?.value || '',
      } : {
        server_name: $('sm-srv-name')?.value.trim() || st.activeServer?.name || 'Server',
        name_style,
        icon_url,
        welcome_message: $('sm-srv-welcome')?.value.trim() || '',
        community_rules: $('sm-srv-rules')?.value.trim() || '',
        auto_afk_mins: Math.max(0, Number($('sm-afk-mins')?.value || 0)),
        auto_afk_channel_id: $('sm-afk-ch')?.value || '',
      };
      send({ type: 'admin:config_update', patch });
      if (st.activeServer) {
        st.activeServer.name = patch.server_name;
        st.activeServer.name_style = name_style;
        st.activeServer.icon_url = icon_url;
      }
      applyServerNameLabel(patch.server_name, name_style);
      renderServerSwitcher();
      renderVoiceServerPill();
      applyServerConfig(patch);
      toast('Server configuration saved.');
    });
    $('sm-sw-lockdown')?.addEventListener('click', () => {
      const next = !Boolean(st.serverConfig.lockdown_enabled);
      send({ type: 'admin:config_update', patch: { lockdown_enabled: next } });
      applyServerConfig({ lockdown_enabled: next });
      toast(next ? 'Lockdown mode enabled.' : 'Lockdown mode disabled.');
    });
    $('sm-sw-maint')?.addEventListener('click', () => {
      const next = !Boolean(st.serverConfig.maintenance_mode);
      const msg = $('sm-maint-msg')?.value.trim() || st.serverConfig.maintenance_message || '';
      send({ type: 'admin:config_update', patch: { maintenance_mode: next, maintenance_message: msg } });
      applyServerConfig({ maintenance_mode: next, maintenance_message: msg });
      toast(next ? 'Maintenance mode enabled.' : 'Maintenance mode disabled.');
    });
    $('btn-sm-maint-save')?.addEventListener('click', () => {
      const msg = $('sm-maint-msg')?.value.trim() || '';
      send({ type: 'admin:config_update', patch: { maintenance_message: msg } });
      applyServerConfig({ maintenance_message: msg });
      toast('Maintenance message saved.');
    });
    $('btn-sm-bc-post')?.addEventListener('click', () => {
      const txt = $('sm-broadcast-in')?.value.trim() || '';
      send({ type: 'admin:config_update', patch: { broadcast_banner: txt } });
      applyServerConfig({ broadcast_banner: txt });
      toast(txt ? 'Broadcast announcement posted.' : 'Broadcast cleared.');
    });
    $('btn-sm-bc-clear')?.addEventListener('click', () => {
      if ($('sm-broadcast-in')) $('sm-broadcast-in').value = '';
      send({ type: 'admin:config_update', patch: { broadcast_banner: '' } });
      applyServerConfig({ broadcast_banner: '' });
      toast('Broadcast banner cleared.');
    });
    $('btn-sm-tpl-export')?.addEventListener('click', () => {
      send({ type: 'admin:template_export' });
    });
    bindFilePicker('btn-sm-tpl-import', 'in-sm-tpl-import', {
      title: 'Import Server Template JSON',
      filterName: 'JSON Files',
      extensions: ['json'],
      maxBytes: 5 * 1024 * 1024,
    }, async (file) => {
      let parsed;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        toast('Invalid template JSON file.');
        return;
      }
      showQuickDialog({
        title: 'Import Server Template?',
        danger: true,
        confirmLabel: 'Import Template',
        bodyHtml: `<div class="muted-sm">Applying <strong>${esc(file.name)}</strong> will update server config, roles, and channels. This action is audited.</div>`,
        onConfirm: () => {
          send({ type: 'admin:template_import', template: parsed });
          toast('Importing server template…');
        },
      });
    });
    $('btn-sm-health-ref')?.addEventListener('click', () => {
      send({ type: 'admin:health' });
    });
    $('btn-sm-audit-filter')?.addEventListener('click', () => requestAuditQuery(0));
    $('btn-sm-audit-refresh')?.addEventListener('click', () => requestAuditQuery(0));
    $('btn-sm-audit-csv')?.addEventListener('click', exportAuditCsv);
    $('btn-sm-audit-json')?.addEventListener('click', exportAuditJson);
    $('sm-audit-q')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') requestAuditQuery(0); });
    $('cm-temp-gen')?.addEventListener('change', (e) => {
      $('cm-temp-fields')?.classList.toggle('hidden', !e.target.checked);
    });
    $('cm-perm-role')?.addEventListener('change', (e) => {
      st.cmPermRoleId = e.target.value;
      renderChPermOverrides();
    });
    $('btn-cm-save-perms')?.addEventListener('click', () => {
      if (!st.editingChannelId) return;
      send({
        type: 'admin:channel_perms_set',
        channel_id: st.editingChannelId,
        overrides: st.cmDraftOverrides,
      });
      toast('Channel permission overrides saved.');
    });
    // Channel Modal tabs & Banner Designer
    document.querySelectorAll('#cm-tabs [data-cm-tab]').forEach((b) => {
      b.addEventListener('click', () => switchChannelModalTab(b.dataset.cmTab));
    });
    ['cm-bn-enabled', 'cm-bn-pinned', 'cm-bn-title', 'cm-bn-subtitle', 'cm-bn-media-type', 'cm-bn-media-url', 'cm-bn-markdown', 'cm-bn-widget-type', 'cm-w-question', 'cm-w-options', 'cm-w-label', 'cm-w-target', 'cm-w-items', 'cm-w-slots'].forEach((id) => {
      $(id)?.addEventListener('input', () => { syncCmWidgetFields(); renderCmBannerPreview(); });
      $(id)?.addEventListener('change', () => { syncCmWidgetFields(); renderCmBannerPreview(); });
    });
    $('btn-cm-bn-quick-enable')?.addEventListener('click', () => {
      if ($('cm-bn-enabled')) $('cm-bn-enabled').checked = true;
      syncCmWidgetFields();
      renderCmBannerPreview();
      $('cm-bn-title')?.focus();
    });
    $('btn-cm-bn-media-clear')?.addEventListener('click', () => {
      if ($('cm-bn-media-type')) $('cm-bn-media-type').value = 'none';
      if ($('cm-bn-media-url')) $('cm-bn-media-url').value = '';
      syncCmWidgetFields();
      renderCmBannerPreview();
    });
    bindFilePicker('btn-cm-bn-upload', 'in-cm-bn-file', {
      title: 'Upload Channel Banner Media',
      filterName: 'Images & Videos',
      extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm'],
      maxBytes: 12 * 1024 * 1024,
    }, async (file) => {
      if (file.type === 'image/gif' || file.type?.startsWith('video/')) {
        const reader = new FileReader();
        reader.onerror = () => toast('Failed to read banner media file.');
        reader.onload = async () => {
          try {
            const url = await uploadMediaBlob('banner', file.type, String(reader.result));
            if ($('cm-bn-media-type')) $('cm-bn-media-type').value = file.type.startsWith('video/') ? 'video' : 'gif';
            if ($('cm-bn-media-url')) $('cm-bn-media-url').value = url;
            syncCmWidgetFields();
            renderCmBannerPreview();
            toast('Banner media uploaded.');
          } catch (err) { toast(`Upload failed: ${err.message || err}`); }
        };
        reader.readAsDataURL(file);
        return;
      }
      openImageEditor(file, {
        title: 'Edit Channel Banner Image',
        kind: 'banner',
        aspect: '16:5',
        circle: false,
        onDone: (url) => {
          if ($('cm-bn-media-type')) $('cm-bn-media-type').value = 'image';
          if ($('cm-bn-media-url')) $('cm-bn-media-url').value = url;
          syncCmWidgetFields();
          renderCmBannerPreview();
        },
      });
    });

    // Admin 10-tab listeners
    document.querySelectorAll('#sm-member-filters [data-mf]').forEach((b) => {
      b.addEventListener('click', () => { st.memberFilter = b.dataset.mf; renderSmMembers(); });
    });
    $('btn-save-automod')?.addEventListener('click', () => {
      const patch = {
        automod_rate_msgs: Math.max(1, Number($('am-rate-msgs')?.value || 8)),
        automod_rate_window_sec: Math.max(1, Number($('am-rate-win')?.value || 10)),
        automod_max_mentions: Math.max(0, Number($('am-max-mentions')?.value || 5)),
        soundboard_cooldown_sec: Math.max(0, Number($('am-sb-cd')?.value || 5)),
        automod_dup_guard: Boolean($('am-dup-guard')?.checked),
        automod_block_links: Boolean($('am-block-links')?.checked),
        automod_bad_words: $('am-bad-words')?.value || '',
      };
      send({ type: 'admin:config_update', patch });
      applyServerConfig(patch);
      toast('Auto-Mod rules saved.');
    });
    $('btn-inv-create')?.addEventListener('click', () => {
      send({
        type: 'admin:invite_create',
        channel_id: $('inv-ch')?.value || '',
        role_id: $('inv-role')?.value || '',
        max_uses: Math.max(0, Number($('inv-max-uses')?.value || 0)),
        expires_in_mins: Math.max(0, Number($('inv-exp-hours')?.value || 0)) * 60,
      });
    });
    document.querySelectorAll('#rep-filter-tabs [data-rf]').forEach((b) => {
      b.addEventListener('click', () => { st.reportFilter = b.dataset.rf; renderSmReports(); });
    });
    $('btn-sched-add')?.addEventListener('click', () => {
      const msgTxt = $('sched-msg')?.value.trim();
      if (!msgTxt) { toast('Enter an announcement message.'); return; }
      send({
        type: 'admin:sched_create',
        channel_id: $('sched-ch')?.value || 'all',
        interval_mins: Math.max(1, Number($('sched-interval')?.value || 60)),
        message: msgTxt,
      });
      if ($('sched-msg')) $('sched-msg').value = '';
    });
    $('btn-sm-backup-create')?.addEventListener('click', () => {
      send({ type: 'admin:backup_create', label: 'manual' });
    });

    // Divider Style Picker (90 vector styles)
    document.querySelectorAll('#dp-fam-tabs [data-dp-fam]').forEach((b) => {
      b.addEventListener('click', () => {
        st.dpFamily = b.dataset.dpFam || 'all';
        document.querySelectorAll('#dp-fam-tabs [data-dp-fam]').forEach((el) => el.classList.toggle('active', el === b));
        renderDpGrid();
      });
    });
    $('dp-search')?.addEventListener('input', () => renderDpGrid());
    $('sw-dp-num')?.addEventListener('click', () => {
      st.dpShowNum = !st.dpShowNum;
      syncDpNumControls();
      renderDpPreview(st.dpSelectedStyle);
      renderDpGrid();
    });
    $('dp-num-in')?.addEventListener('input', (e) => {
      st.dpCustomNum = String(e.target.value || '').trim().slice(0, 4);
      renderDpPreview(st.dpSelectedStyle);
      renderDpGrid();
    });
    document.querySelectorAll('#dp-trail-ctl [data-dp-pos]').forEach((b) => {
      b.addEventListener('click', () => {
        st.dpTrailPos = b.dataset.dpPos === 'before' ? 'before' : 'after';
        syncDpTrailControls();
        renderDpPreview(st.dpSelectedStyle);
        renderDpGrid();
      });
    });
    document.querySelectorAll('#dp-color-ctl [data-dp-col]').forEach((b) => {
      b.addEventListener('click', () => {
        st.dpColor = window.DLP_DIVIDERS?.normalizeColor(b.dataset.dpCol || '') || '';
        syncDpColorControls();
        renderDpPreview(st.dpSelectedStyle);
        renderDpGrid();
      });
    });
    $('dp-color-in')?.addEventListener('input', (e) => {
      st.dpColor = window.DLP_DIVIDERS?.normalizeColor(e.target.value) || '';
      syncDpColorControls();
      renderDpPreview(st.dpSelectedStyle);
      renderDpGrid();
    });
    $('btn-dp-plain')?.addEventListener('click', () => {
      if (!st.dpChId) return;
      const val = window.DLP_DIVIDERS?.formatStyle('', { color: st.dpColor }) || '';
      send({ type: 'admin:channel_update', id: st.dpChId, patch: { divider_style: val } });
      closeModal('div-picker-modal');
      toast(val ? `Divider set to plain (${st.dpColor.toUpperCase()}).` : 'Divider set to plain text.');
    });
    $('btn-dp-apply')?.addEventListener('click', () => {
      if (!st.dpChId || !window.DLP_DIVIDERS) return;
      const val = window.DLP_DIVIDERS.formatStyle(st.dpSelectedStyle, { showNum: st.dpShowNum, customNum: st.dpCustomNum, color: st.dpColor, trailPos: st.dpTrailPos });
      send({ type: 'admin:channel_update', id: st.dpChId, patch: { divider_style: val } });
      closeModal('div-picker-modal');
      toast(val ? `Applied divider style ${val}.` : 'Divider set to plain text.');
    });
    $('btn-dp-apply-all')?.addEventListener('click', () => {
      if (!window.DLP_DIVIDERS) return;
      const mains = st.channels.filter((c) => c.kind === 'divider' && c.divider_style !== 'thin' && !String(c.id || '').startsWith('sub-') && !c.parent_id);
      if (!mains.length) return;
      const val = window.DLP_DIVIDERS.formatStyle(st.dpSelectedStyle, { showNum: st.dpShowNum, customNum: st.dpCustomNum, color: st.dpColor, trailPos: st.dpTrailPos });
      for (const c of mains) {
        send({ type: 'admin:channel_update', id: c.id, patch: { divider_style: val } });
      }
      closeModal('div-picker-modal');
      toast(val ? `Applied ${val} to ${mains.length} dividers.` : `Reset ${mains.length} dividers to plain text.`);
    });

    $('btn-create-cat')?.addEventListener('click', () => {
      const raw = $('new-cat-name')?.value.trim();
      if (!raw) { toast('Enter a category name.'); return; }
      const style = $('new-cat-style')?.value || 'box';
      const formatted = formatDividerText(raw, style);
      send({
        type: 'admin:channel_create',
        channel: {
          name: formatted,
          kind: 'divider',
          divider_style: style,
          create_clock_child: Boolean($('new-cat-clock')?.checked),
          create_temp_child: Boolean($('new-cat-temp')?.checked),
        },
      });
      if ($('new-cat-name')) $('new-cat-name').value = '';
      toast(`Created category "${raw}".`);
    });
    $('btn-cm-save')?.addEventListener('click', () => {
      const editCh = st.editingChannelId ? st.channels.find((c) => c.id === st.editingChannelId) : null;
      if (editCh?.is_temp) {
        const pw = $('cm-pw')?.value || '';
        const tPatch = {
          channel_id: editCh.id,
          name: $('cm-name')?.value.trim() || editCh.name,
          max_users: Number($('cm-max')?.value || 0),
        };
        if (pw) tPatch.password = pw;
        send({ type: 'temp:update', ...tPatch });
        send({ type: 'temp:set_access', channel_id: editCh.id, access: $('cm-temp-access')?.value || 'everyone' });
        closeModal('ch-modal');
        return;
      }
      const bannerDraft = collectCmBannerDraft();
      const payload = {
        name: $('cm-name')?.value.trim() || 'New Channel',
        kind: $('cm-type')?.value || editCh?.kind || 'voice',
        parent_id: $('cm-cat')?.value || null,
        max_users: Number($('cm-max')?.value || 0),
        bitrate_bps: Number($('cm-bitrate')?.value || 96000),
        slowmode_sec: Math.max(0, Math.min(300, Number($('cm-slowmode')?.value || 0))),
        needed_join_power: Math.max(0, Math.min(100, Number($('cm-join-power')?.value || 0))),
        auto_expand: Boolean($('cm-auto-expand')?.checked),
        auto_expand_min: Math.max(1, Math.min(25, Number($('cm-auto-expand-min')?.value || 1))),
        auto_expand_template: String($('cm-auto-expand-tpl')?.value || '').trim().slice(0, 64),
        banner_card_json: bannerDraft.enabled ? JSON.stringify(bannerDraft) : '',
      };
      const pw = $('cm-pw')?.value || '';
      if (pw) payload.password = pw;
      if (st.editingChannelId) {
        send({ type: 'admin:channel_update', id: st.editingChannelId, patch: payload });
        send({ type: 'admin:channel_banner_update', channelId: st.editingChannelId, bannerCard: bannerDraft.enabled ? bannerDraft : null });
      } else {
        send({ type: 'admin:channel_create', channel: payload });
      }
      closeModal('ch-modal');
    });
    $('btn-new-role')?.addEventListener('click', () => {
      const cat = $('new-role-cat')?.value || 'fun';
      showQuickDialog({
        title: 'Create Server Group',
        confirmLabel: 'Create Group',
        bodyHtml: `<div class="stack-xs"><label class="field-label">Group Name</label><input id="dlp-nr-name" class="field" placeholder="e.g. Tournament Host" maxlength="40" /></div>`,
        onConfirm: () => {
          const name = $('dlp-nr-name')?.value.trim();
          if (!name) return;
          send({ type: 'admin:role_create', role: { name, category: cat, color: '#8b94a3', icon_url: '', permissions: {} } });
        },
      });
    });
    $('sm-member-search')?.addEventListener('input', renderSmMembers);
    $('btn-spawn-all-bots')?.addEventListener('click', () => {
      const bots = st.bots.length ? st.bots : CAT.TS3_BOTS;
      send({ type: 'admin:bots_config_save', config: { bot_bots_enabled: '1' } });
      for (const b of bots) {
        if (b?.id) send({ type: 'admin:bot_action', botId: b.id, action: 'spawn' });
      }
      toast('Spawning all virtual bots…');
    });

    // Poke modals
    $('btn-poke-confirm')?.addEventListener('click', () => {
      if (!st.pokeTargetUid) return;
      const message = $('poke-msg-in')?.value.trim() || 'Hey!';
      send({ type: 'user:poke', target_uid: st.pokeTargetUid, message });
      closeModal('poke-send-modal');
      toast('Poke sent.');
    });
    $('poke-msg-in')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('btn-poke-confirm')?.click();
    });
    $('btn-poke-back')?.addEventListener('click', () => {
      const uid = st.pokeFromUid;
      closeModal('poke-notif-modal');
      if (uid && st.friends.includes(uid)) openPokeModal(uid);
      else if (uid) send({ type: 'user:poke', target_uid: uid, message: 'Poke back!' });
    });
  }

  // ---------- Expose Shared Studio Bridge ----------
  window.DLP_STUDIO = {
    toast,
    invoke,
    switchTab,
    openSettings,
    openModal,
    closeModal,
    showQuickDialog,
    getIdentity: () => st.identity,
    registerCmdkItems: (arr) => {
      if (Array.isArray(arr)) st.cmdkExtra.push(...arr);
    },
  };

  // ---------- Boot ----------
  function openTextInputCtx(e, target) {
    e.preventDefault();
    const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
    const isPassword = isInput && target.type === 'password';
    const isEditable = !target.disabled && !target.readOnly;
    const savedStart = isInput && typeof target.selectionStart === 'number' ? target.selectionStart : null;
    const savedEnd = isInput && typeof target.selectionEnd === 'number' ? target.selectionEnd : null;
    const selectedText = isInput
      ? (savedStart !== null && savedEnd !== null && savedEnd > savedStart ? target.value.slice(savedStart, savedEnd) : '')
      : String(window.getSelection?.() || '');
    const hasSelection = selectedText.length > 0;
    const hasValue = isInput ? target.value.length > 0 : String(target.textContent || '').length > 0;

    const restoreFocus = () => {
      try { target.focus(); } catch {}
      if (isInput && savedStart !== null && savedEnd !== null) {
        try { target.setSelectionRange(savedStart, savedEnd); } catch {}
      }
    };

    const replaceSelection = (text) => {
      restoreFocus();
      if (isInput && savedStart !== null && savedEnd !== null && typeof target.setRangeText === 'function') {
        target.setRangeText(text, savedStart, savedEnd, 'end');
        target.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        document.execCommand('insertText', false, text);
      }
    };

    const items = [
      {
        label: 'Cut',
        hint: 'Ctrl+X',
        icon: UI_SVG.copy,
        disabled: !hasSelection || !isEditable || isPassword,
        onClick: () => {
          navigator.clipboard?.writeText(selectedText).then(() => replaceSelection('')).catch(() => {
            restoreFocus();
            document.execCommand('cut');
          });
        },
      },
      {
        label: 'Copy',
        hint: 'Ctrl+C',
        icon: UI_SVG.copy,
        disabled: !hasSelection || isPassword,
        onClick: () => {
          navigator.clipboard?.writeText(selectedText).catch(() => {
            restoreFocus();
            document.execCommand('copy');
          });
        },
      },
      {
        label: 'Paste',
        hint: 'Ctrl+V',
        disabled: !isEditable,
        onClick: () => {
          if (navigator.clipboard?.readText) {
            navigator.clipboard.readText().then((txt) => replaceSelection(txt)).catch(() => {
              restoreFocus();
              document.execCommand('paste');
            });
          } else {
            restoreFocus();
            document.execCommand('paste');
          }
        },
      },
      {
        label: 'Delete',
        icon: UI_SVG.trash,
        danger: true,
        disabled: !hasSelection || !isEditable,
        onClick: () => replaceSelection(''),
      },
      { sep: true },
      {
        label: 'Select All',
        hint: 'Ctrl+A',
        disabled: !hasValue,
        onClick: () => {
          restoreFocus();
          if (isInput) target.select();
          else document.execCommand('selectAll');
        },
      },
    ];

    openCtxMenu(e.clientX, e.clientY, items);
  }

  async function boot() {
    document.addEventListener('contextmenu', (e) => {
      const target = e.target;
      const textEl = target instanceof Element
        ? target.closest('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable=""], [contenteditable="true"]')
        : null;
      if (textEl) {
        openTextInputCtx(e, textEl);
        return;
      }
      const selected = String(window.getSelection?.()?.toString() || '');
      if (selected) {
        e.preventDefault();
        openCtxMenu(e.clientX, e.clientY, [
          {
            label: 'Copy Text',
            icon: UI_SVG.copy,
            onClick: () => navigator.clipboard?.writeText(selected).then(() => toast('Copied text.')).catch(() => {}),
          },
        ]);
        return;
      }
      e.preventDefault();
    });

    // Mobile long-press (~480ms) dispatches contextmenu on users, channels, dividers, messages, tabs, etc.
    (() => {
      let timer = null;
      let startX = 0;
      let startY = 0;
      let suppressClickUntil = 0;
      const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
      document.addEventListener('touchstart', (e) => {
        if (!isMobileViewport() || e.touches.length !== 1) return clear();
        const t = e.target;
        if (!t || t.closest?.('input, textarea, select, [contenteditable], #ctx-menu, #ctx-sub, #rx-pop, .mobile-nav')) return;
        const target = t.closest?.('.u-row, .ch, .cat, .cat-sub, .chat-msg, .c-tab, .fr-row');
        if (!target) return;
        const touch = e.touches[0];
        startX = touch.clientX;
        startY = touch.clientY;
        clear();
        timer = setTimeout(() => {
          timer = null;
          suppressClickUntil = Date.now() + 650;
          try { navigator.vibrate?.(12); } catch {}
          target.dispatchEvent(new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: startX,
            clientY: startY,
          }));
        }, 480);
      }, { passive: true });
      document.addEventListener('touchmove', (e) => {
        if (!timer || !e.touches.length) return;
        const touch = e.touches[0];
        if (Math.hypot(touch.clientX - startX, touch.clientY - startY) > 10) clear();
      }, { passive: true });
      document.addEventListener('touchend', clear, { passive: true });
      document.addEventListener('touchcancel', clear, { passive: true });
      document.addEventListener('click', (e) => {
        if (Date.now() < suppressClickUntil) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);
    })();
    applyUiPrefs();
    wireWindowControls();
    bindEvents();
    renderChatTabs();
    renderChatHeader();
    renderSelfBar();
    renderTree();

    // Window focus / visibility animation throttling
    window.addEventListener('blur', () => {
      if (st.uiPrefs?.pauseUnfocused !== false) document.body.classList.add('app-unfocused');
    });
    window.addEventListener('focus', () => {
      if (!document.hidden) document.body.classList.remove('app-unfocused');
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        document.body.classList.add('app-unfocused');
      } else if (document.hasFocus()) {
        document.body.classList.remove('app-unfocused');
      }
    });

    // Load TS3 icon atlas asynchronously
    fetch('assets/ts3-icons.json')
      .then((r) => r.json())
      .then((icons) => {
        st.ts3Icons = icons || {};
        renderSelfBar();
        renderTree();
      })
      .catch(() => {});

    // Initialize WebRTC Opus Voice Engine
    if (window.DlpVoiceEngine) {
      st.voiceEngine = new window.DlpVoiceEngine({
        workletUrl: './dsp-worklet.js',
        sendSignal: send,
        onDevicesChanged: ({ inputs, outputs, inputDeviceId, outputDeviceId, inputLost, outputLost, inputRestored, outputRestored }) => {
          st.audio.inputDeviceId = inputDeviceId || '';
          st.audio.outputDeviceId = outputDeviceId || '';
          renderAudioDeviceSelects(inputs, outputs);
          if (inputRestored || outputRestored) toast('Audio device reconnected — switched back automatically.');
          else if (inputLost) toast('Microphone disconnected — switched to Default Microphone.');
          else if (outputLost) toast('Output device disconnected — switched to Default Speakers.');
        },
        onSpeakingChange: (speaking) => send({ type: 'voice:state', speaking }),
        onMicStatusChange: (status, detail) => {
          st.micStatus = status || 'idle';
          st.micErrorDetail = detail || '';
          if (st.joinedChannelId) {
            send({ type: 'voice:state', has_mic: st.micStatus === 'ok' });
          }
          renderSelfBar();
        },
        onPeerSpeaking: (uid, speaking) => {
          const p = st.online.get(uid);
          if (p) { p.speaking = speaking; patchPresenceInTree(uid, p); }
        },
        onScreenState: (info) => {
          if (!info || typeof info !== 'object') return;
          const wasSharing = st.screenSharing;
          st.screenSharing = Boolean(info.sharing);
          if (typeof info.voiceMutedForViewers === 'boolean') {
            st.screenVoiceMutedForViewers = info.voiceMutedForViewers;
          } else if (!st.screenSharing) {
            st.screenVoiceMutedForViewers = false;
          }
          if (st.screenSharing && info.previewStream && !wasSharing) {
            if (st.self?.uid) {
              st.watchingStreams.set(st.self.uid, {
                stream: info.previewStream,
                muted: true,
                volume: 0,
                stats: null,
                isSelf: true,
              });
            }
            if (!isWindowShare()) syncDesktopDrawOverlay('open');
            syncScreenStageUi();
            patchAllPresenceInTree();
          } else if (!st.screenSharing) {
            syncDesktopDrawOverlay('close');
            if (st.self?.uid) {
              st.activeStreams.delete(st.self.uid);
              stopWatchingStream(st.self.uid, false);
            }
            syncSsDrawUi();
            patchAllPresenceInTree();
          }
          renderSelfBar();
        },
        onScreenStream: (streamerUid, stream) => {
          if (!stream) {
            if (st.watchingStreams.has(streamerUid)) stopWatchingStream(streamerUid, false);
            return;
          }
          const existing = st.watchingStreams.get(streamerUid);
          if (existing) {
            // Skip grid rebuild when the same MediaStream object just gained another track (e.g. audio).
            if (existing.stream === stream) return;
            existing.stream = stream;
          } else {
            st.watchingStreams.set(streamerUid, {
              stream,
              muted: false,
              volume: 100,
              stats: null,
              isSelf: false,
            });
          }
          syncScreenStageUi();
          patchAllPresenceInTree();
        },
        onSfuTokenRequest: () => {
          if (st.joinedChannelId) send({ type: 'sfu:refresh_token' });
        },
        onScreenStats: (streamerUid, s) => {
          if (!s) return;
          const entry = st.watchingStreams.get(streamerUid);
          if (!entry) return;
          entry.stats = s;
          updateTileStatsDom(streamerUid);
        },
        onMeter: (db, hot, peakDb) => {
          const fill = $('vad-live-fill');
          if (fill) {
            const ratio = Math.max(0, Math.min(1, (db + 60) / 60));
            fill.style.transform = `scaleX(${ratio.toFixed(4)})`;
            fill.classList.toggle('hot', Boolean(hot));
          }
          const pk = $('vad-peak-hold');
          if (pk && typeof peakDb === 'number') {
            const ratio = Math.max(0, Math.min(1, (peakDb + 60) / 60));
            const trackW = pk.parentElement?.clientWidth || 0;
            pk.style.transform = `translate3d(${(ratio * trackW).toFixed(1)}px, 0, 0)`;
            pk.style.opacity = peakDb > -58 ? '1' : '0';
          }
          $('test-led')?.classList.toggle('on', Boolean(hot));
        },
        onClipping: (clipping) => {
          st.clipping = Boolean(clipping);
          renderClippingBadges();
        },
        onDspStats: (s) => {
          if (!s || !s.transientActive) return;
          const led = $('dsp-click-led');
          if (led) {
            led.classList.add('active');
            clearTimeout(st.clickLedTimer);
            st.clickLedTimer = setTimeout(() => led.classList.remove('active'), 260);
          }
        },
      });
      st.voiceEngine.updateSettings(buildEngineAudioPayload());
    }

    // Load identity (Rust on Desktop, localStorage crypto identity on Web)
    let hadSavedWebId = false;
    if (IS_WEB) {
      try { hadSavedWebId = Boolean(localStorage.getItem(WEB_ID_KEY)); } catch {}
      st.identity = loadOrCreateWebIdentity();
    } else {
      try {
        st.identity = await invoke('get_voice_identity_cmd');
      } catch {
        st.identity = {
          uid: 'desktop-dev-' + Math.random().toString(36).slice(2, 10),
          nickname: 'Player',
          source: 'generated',
          public_fingerprint: '',
          hwid: '',
          steam_id: null,
          website_friend_code: null,
        };
      }
    }
    renderSelfBar();

    // Global Win32 5-hotkey listener (Desktop Tauri only)
    if (!IS_WEB) {
      try {
        if (window.__TAURI__?.event?.listen) {
          window.__TAURI__.event.listen('voice-hotkey', (ev) => {
            if (st.listeningHotkey) return;
            const action = ev.payload?.action;
            const pressed = Boolean(ev.payload?.pressed);
            if (action) handleHotkeyAction(action, pressed);
          });
        }
        pushHotkeysToRust();
      } catch {}
    }

    // In-window keyboard fallback (Web or non-Tauri dev mode)
    if (IS_WEB || !window.__TAURI__) {
      window.addEventListener('keydown', (e) => {
        if (e.repeat || st.listeningHotkey) return;
        const tag = document.activeElement?.tagName;
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || document.activeElement?.isContentEditable) return;
        for (const def of HOTKEY_DEFS) {
          const b = st.hotkeys[def.key];
          if (!b) continue;
          if ((b.code && e.code === b.code) || (b.vk && e.keyCode === b.vk)) {
            handleHotkeyAction(def.key, true);
          }
        }
      });
      window.addEventListener('keyup', (e) => {
        for (const def of HOTKEY_DEFS) {
          const b = st.hotkeys[def.key];
          if (!b) continue;
          if ((b.code && e.code === b.code) || (b.vk && e.keyCode === b.vk)) {
            if (def.key === 'ptt' || def.key === 'push_to_mute' || def.key === 'whisper') {
              handleHotkeyAction(def.key, false);
            }
          }
        }
      });
    }

    let isReturning = false;
    try { isReturning = localStorage.getItem(ONBOARDED_KEY) === '1'; } catch {}
    if (!isReturning) {
      isReturning = IS_WEB ? hadSavedWebId : st.identity?.source === 'ts3_synced';
    }
    if (isReturning) {
      connectWs();
    } else {
      $('auth-gate')?.classList.remove('hidden');
    }

    // Cleanup popout, screen capture, and audio on unload
    window.addEventListener('beforeunload', () => {
      try { closeStreamPopout(false); } catch {}
      try { st.voiceEngine?.destroy(); } catch {}
    });

    // Throttled global error reporting to Rust logs (desktop only, max 10/min)
    if (!IS_WEB) {
      const errTimes = [];
      const reportErr = (source, msg) => {
        const now = Date.now();
        while (errTimes.length && now - errTimes[0] > 60_000) errTimes.shift();
        if (errTimes.length >= 10) return;
        errTimes.push(now);
        invoke('log_client_error', { source: String(source), message: String(msg).slice(0, 500) }).catch(() => {});
      };
      window.addEventListener('error', (ev) => reportErr('window.error', ev?.error?.stack || ev?.message || 'Unknown error'));
      window.addEventListener('unhandledrejection', (ev) => reportErr('unhandledrejection', ev?.reason?.stack || ev?.reason || 'Unhandled rejection'));
    }

    // TS3-style in-app idle tracker (passive events, throttled 10s WS ping — zero polling)
    st.lastUiActivityAt = Date.now();
    let lastActivitySendAt = 0;
    const markUiActivity = () => {
      const now = Date.now();
      st.lastUiActivityAt = now;
      if (st.connected && now - lastActivitySendAt >= 10_000) {
        lastActivitySendAt = now;
        send({ type: 'presence:activity' });
      }
    };
    ['pointermove', 'mousedown', 'keydown', 'wheel', 'touchstart'].forEach((evName) => {
      document.addEventListener(evName, markUiActivity, { passive: true });
    });

    // Desktop Deadlock running presence polling (every 15s, pauses when hidden/offline)
    if (!IS_WEB) {
      const pollGame = async () => {
        if (document.hidden || !st.connected) return;
        try {
          const procs = await invoke('check_running');
          const running = Array.isArray(procs) ? procs.length > 0 : Boolean(procs);
          if (running !== st.deadlockRunning) {
            st.deadlockRunning = running;
            send({
              type: 'presence:update',
              activity: running ? { name: 'Deadlock', detail: 'In Deadlock' } : {},
            });
          }
        } catch {}
      };
      setTimeout(pollGame, 4000);
      setInterval(pollGame, 15000);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
