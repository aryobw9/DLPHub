// DeadlockPersian TS3 catalog (desktop global mirror of voice-server/shared/ts3-catalog.mjs)
(function (global) {
  const ROLE_CATEGORIES = [
    { id: 'power', label: 'Power / Role', hasPowers: true, max: 0, vipMax: 0, ids: ['72', '15', '113', '112', '111', '106', '114', '16', '17'] },
    { id: 'rank', label: 'Rank', hasPowers: false, max: 1, vipMax: 1, ids: ['66', '65', '64', '63', '62', '61', '60', '59', '58', '57', '56'] },
    { id: 'heroes', label: 'Heroes', hasPowers: false, max: 3, vipMax: 6, ids: ['22', '73', '23', '32', '39', '77', '34', '46', '47', '49', '45', '26', '31', '44', '52', '28', '51', '38', '20', '21', '48', '50', '29', '35', '36', '24', '19', '79', '41', '37', '25', '78', '27', '42', '30', '43', '33', '40'] },
    { id: 'fun', label: 'Fun', hasPowers: false, max: 3, vipMax: 6, ids: ['100', '103', '99', '69', '74', '75', '76', '96', '97', '98', '101'] },
    { id: 'matchmaking', label: 'Matchmaking', hasPowers: false, max: 0, vipMax: 0, ids: ['85', '86', '87'] },
    { id: 'community', label: 'Community', hasPowers: false, max: 0, vipMax: 0, ids: ['18', '70', '71'] },
  ];

  const GROUP_NAMES = {
    '72': 'Owner', '15': 'Server-Admin', '113': 'DEV', '112': 'Rank-Admin',
    '111': 'Rank-Helper', '106': 'Host', '114': 'BOT', '16': 'Normal', '17': 'Guest',
    '66': 'Eternus', '65': 'Ascendant', '64': 'Phantom', '63': 'Oracle',
    '62': 'Emissary', '61': 'Ritualist', '60': 'Mystic', '59': 'Sentinel',
    '58': 'Acolyte', '57': 'Seeker', '56': 'Initiate',
    '19': 'Shiv', '20': 'Mina', '21': 'Mirage', '22': 'Abrams', '23': 'Bebop',
    '24': 'Seven', '25': 'Vector', '26': 'Holliday', '27': 'Vindicta', '28': 'Lady Geist',
    '29': 'Paradox', '30': 'Vyper', '31': 'Infernus', '32': 'Billy', '33': 'Wraith',
    '34': 'Doorman', '35': 'Pocket', '36': 'Rem', '37': 'Talon', '38': 'McGinnis',
    '39': 'Calico', '40': 'Yamato', '41': 'Sinclair', '42': 'Viscous', '43': 'Warden',
    '44': 'Ivy', '45': 'Haze', '46': 'Drifter', '47': 'Dynamo', '48': 'Mo & Krill',
    '49': 'Graves', '50': 'Paige', '51': 'Lash', '52': 'Kelvin', '73': 'Apollo',
    '77': 'Celeste', '78': 'Venator', '79': 'Silver',
    '100': 'Friends', '103': 'Aryo APPROVED', '99': 'AMIR APPROVED', '69': 'Sinner',
    '74': 'Steve Jobs', '75': 'Neanderthal', '76': 'JeSuS', '96': 'atta',
    '97': 'Priest', '98': 'Nun', '101': 'Shay Toon',
    '85': 'Captain', '86': 'Hidden King', '87': 'Arch Mother',
    '18': 'DeadLock', '70': 'SteamVerified', '71': 'LIVE',
    '320': 'VIP', '324': 'VIP+', '321': 'Tournament Winner', '322': 'MVP', '323': 'DLP Linked', '325': 'Plus', '326': 'Share Screen',
  };

  const ROLE_EMOJIS = {
    // Power / Role (9)
    '72': '👑', '15': '🛡️', '113': '💻', '112': '⚖️',
    '111': '🛟', '106': '🎙️', '114': '🤖', '16': '👤', '17': '👻',
    // Rank (11)
    '66': '🌠', '65': '🔱', '64': '👁️', '63': '🔮',
    '62': '📜', '61': '🕯️', '60': '✨', '59': '🛡️',
    '58': '🗡️', '57': '🧭', '56': '🔰',
    // Heroes (38)
    '19': '🔪', '20': '🥀', '21': '🏜️', '22': '📕', '23': '🤖',
    '24': '⚡', '25': '📐', '26': '🤠', '27': '🦅', '28': '💀',
    '29': '⏳', '30': '🐍', '31': '🔥', '32': '🎸', '33': '🃏',
    '34': '🚪', '35': '🧳', '36': '🌙', '37': '🏹', '38': '🔧',
    '39': '🐈', '40': '⚔️', '41': '🎩', '42': '🫧', '43': '⛓️',
    '44': '🌿', '45': '💨', '46': '🌑', '47': '🌀', '48': '🚇',
    '49': '🪦', '50': '📖', '51': '🥊', '52': '❄️', '73': '☀️',
    '77': '⭐', '78': '🎯', '79': '🪙',
    // Fun (11)
    '100': '🤝', '103': '✅', '99': '💯', '69': '😈',
    '74': '🍏', '75': '🦴', '76': '✝️', '96': '🔥',
    '97': '⛪', '98': '🕊️', '101': '😜',
    // Matchmaking (3)
    '85': '⭐', '86': '♚', '87': '♛',
    // Community (3)
    '18': '🎯', '70': '☑️', '71': '🔴',
    // Status & Events (7)
    '320': '💎', '324': '👑', '321': '🏆', '322': '🥇', '323': '🔗', '325': '⚡', '326': '🖥️',
  };

  const TS3_BOTS = [
    { id: 'dlp', name: 'DLP Bot', role: 'Master Room Coordinator', cid: '171', ch: 'DLP CCM', ping: '2 ms', mode: 'Match Guard', online: true, loop: false },
    { id: 'rem', name: "Rem's jukebox1", role: 'Ambient Music', cid: '63', ch: '-- AFK --', ping: '4 ms', mode: 'Auto-Loop', online: true, loop: true },
    { id: 'door', name: 'Doormans Servant1', role: 'Entrance Jukebox', cid: '14', ch: 'Welcome', ping: '3 ms', mode: 'Auto-Loop', online: true, loop: true },
    { id: 'mb1', name: 'music bot 1', role: 'Team 1 Music', cid: '74', ch: 'Lobby 5', ping: '5 ms', mode: 'Ready', online: true, loop: false },
    { id: 'mb2', name: 'music bot 2', role: 'Team 2 Music', cid: '110', ch: 'Lobby 6', ping: '5 ms', mode: 'Ready', online: true, loop: false },
  ];

  const PROFILE_EFFECTS = [
    { id: 'none', label: 'None' },
    { id: 'rain', label: 'Heavy Rain' }, { id: 'thunder', label: 'Thunderstorm' }, { id: 'snow', label: 'Blizzard Snow' },
    { id: 'sakura', label: 'Sakura Drift' }, { id: 'autumn', label: 'Autumn Leaves' }, { id: 'fireflies', label: 'Firefly Glade' },
    { id: 'mist', label: 'Rolling Mist' }, { id: 'sandstorm', label: 'Sandstorm' }, { id: 'acidrain', label: 'Acid Downpour' },
    { id: 'frost', label: 'Ice Crystals' }, { id: 'starfield', label: 'Deep Starfield' }, { id: 'meteors', label: 'Meteor Shower' },
    { id: 'aurora', label: 'Northern Aurora' }, { id: 'nebula', label: 'Cosmic Nebula' }, { id: 'eclipse', label: 'Solar Corona' },
    { id: 'sunbeams', label: 'Godrays' }, { id: 'prism', label: 'Prism Beams' }, { id: 'warp', label: 'Hyperspace Warp' },
    { id: 'constellation', label: 'Constellation' }, { id: 'moonbeam', label: 'Lunar Shimmer' }, { id: 'embers', label: 'Rising Embers' },
    { id: 'inferno', label: 'Inferno Blaze' }, { id: 'plasma', label: 'Plasma Arc' }, { id: 'shockwave', label: 'Shockwave' },
    { id: 'lasergrid', label: 'Laser Sweep' }, { id: 'voidrift', label: 'Void Vortex' }, { id: 'soulfire', label: 'Occult Soulfire' },
    { id: 'supernova', label: 'Nova Flare' }, { id: 'volcanic', label: 'Magma Veins' }, { id: 'ionstorm', label: 'Ion Surge' },
    { id: 'matrix', label: 'Matrix Rain' }, { id: 'glitch', label: 'Signal Glitch' }, { id: 'scanlines', label: 'CRT Sweep' },
    { id: 'radar', label: 'Tactical Radar' }, { id: 'synthwave', label: 'Synth Horizon' }, { id: 'equalizer', label: 'Audio Spectrum' },
    { id: 'hexpulse', label: 'Hex Lattice' }, { id: 'datastream', label: 'Data Stream' }, { id: 'blueprint', label: 'CAD Reticle' },
    { id: 'hologram', label: 'Holofoil Sheen' }, { id: 'runes', label: 'Occult Sigil' }, { id: 'diamonds', label: 'Brass Diamonds' },
    { id: 'chevrons', label: 'Tactical Wave' }, { id: 'golddust', label: 'Gilded Dust' }, { id: 'confetti', label: 'Victory Ribbons' },
    { id: 'bubbles', label: 'Hydro Shards' }, { id: 'smoke', label: 'Noir Smoke' }, { id: 'ripples', label: 'Echo Ripples' },
    { id: 'spotlight', label: 'Spotlights' }, { id: 'shards', label: 'Obsidian Shards' },
  ];

  const TEXT_FONTS = [
    ['default', 'Default'], ['anton', 'Anton'], ['cinzel', 'Cinzel'], ['oxanium', 'Oxanium'],
    ['teko', 'Teko'], ['audiowide', 'Audiowide'], ['orbitron', 'Orbitron'], ['almendra', 'Almendra Display'],
    ['grenze', 'Grenze Gotisch'], ['metal', 'Metal Mania'], ['creepster', 'Creepster'], ['megrim', 'Megrim'],
    ['silkscreen', 'Silkscreen'], ['mono', 'JetBrains Mono'],
  ];

  const TEXT_EFFECTS = [
    ['none', 'None'], ['italic', 'Italic'], ['3d', '3D Extrude'], ['neon', 'Neon Glow'],
    ['glow', 'Solid Glow'], ['highlight', 'Highlight'], ['outline', 'Outline'],
    ['retro', 'Chromatic Split'], ['chrome', 'Steel Bevel'], ['ember', 'Ember Rim'],
    ['goldleaf', 'Liquid Gold'], ['prismfoil', 'Prismatic Foil'],
    ['brassplate', 'Brass Plate'], ['cyberplate', 'Cyber Plate'],
    ['crimsonplate', 'Crimson Plate'], ['frostglass', 'Frost Plate'],
  ];

  const TEXT_COLORS = [
    ['#f2f3f5', 'White'], ['#4ade80', 'Mint'], ['#38bdf8', 'Cyan'], ['#fbbf24', 'Amber'],
    ['#f87171', 'Crimson'], ['#a78bfa', 'Violet'], ['#fb7185', 'Rose'], ['#eab308', 'Gold'],
    ['#e2c799', 'Brass'], ['#2dd4bf', 'Teal'], ['#fb923c', 'Flame'], ['#94a3b8', 'Silver'],
  ];

  const TEXT_ANIMS = [
    ['none', 'None'], ['wave', 'Wave'], ['bubble', 'Bubble Pop'], ['dissolve', 'Dissolve'],
    ['melt', 'Melt'], ['warmup', 'Neon Warmup'], ['flicker', 'Neon Flicker'], ['glitch', 'Glitch Text'],
    ['shimmer', 'Sparkle Shimmer'], ['heartbeat', 'Heartbeat'], ['breathing', 'Breathing'],
    ['swing', 'Swing'], ['mirrored', 'Mirrored'], ['float', 'Float'], ['rainbow', 'Rainbow'],
  ];

  const REACTION_EMOJIS = ['👍', '❤️', '🔥', '😂', '😮', '✅', '🎯', '💀'];

  const TIER_RANK = { free: 0, vip: 1, vip_plus: 2 };

  const DEFAULT_COSMETIC_TIERS = {
    banner_fx: {
      none: 'free', sakura: 'free', autumn: 'free', snow: 'free',
      rain: 'vip', thunder: 'vip', fireflies: 'vip', mist: 'vip', sandstorm: 'vip',
      acidrain: 'vip', frost: 'vip', starfield: 'vip', meteors: 'vip', moonbeam: 'vip',
      embers: 'vip', smoke: 'vip', bubbles: 'vip', confetti: 'vip', diamonds: 'vip',
      chevrons: 'vip', golddust: 'vip', scanlines: 'vip', radar: 'vip', blueprint: 'vip',
      aurora: 'vip_plus', nebula: 'vip_plus', eclipse: 'vip_plus', sunbeams: 'vip_plus',
      prism: 'vip_plus', warp: 'vip_plus', constellation: 'vip_plus', inferno: 'vip_plus',
      plasma: 'vip_plus', shockwave: 'vip_plus', lasergrid: 'vip_plus', voidrift: 'vip_plus',
      soulfire: 'vip_plus', supernova: 'vip_plus', volcanic: 'vip_plus', ionstorm: 'vip_plus',
      matrix: 'vip_plus', glitch: 'vip_plus', synthwave: 'vip_plus', equalizer: 'vip_plus',
      hexpulse: 'vip_plus', datastream: 'vip_plus', hologram: 'vip_plus', runes: 'vip_plus',
      ripples: 'vip_plus', spotlight: 'vip_plus', shards: 'vip_plus',
    },
    font: {
      default: 'free', anton: 'free', oxanium: 'free',
      cinzel: 'vip', teko: 'vip', almendra: 'vip', grenze: 'vip', orbitron: 'vip',
      audiowide: 'vip_plus', metal: 'vip_plus', creepster: 'vip_plus',
      megrim: 'vip_plus', silkscreen: 'vip_plus', mono: 'vip_plus',
    },
    effect: {
      none: 'free', italic: 'free',
      glow: 'vip',
      '3d': 'vip_plus', neon: 'vip_plus', highlight: 'vip_plus', outline: 'vip_plus',
      retro: 'vip_plus', chrome: 'vip_plus', ember: 'vip_plus', goldleaf: 'vip_plus',
      prismfoil: 'vip_plus', brassplate: 'vip_plus', cyberplate: 'vip_plus',
      crimsonplate: 'vip_plus', frostglass: 'vip_plus',
    },
    color: {
      '#f2f3f5': 'free', '#94a3b8': 'free',
      '#4ade80': 'vip', '#38bdf8': 'vip', '#fb7185': 'vip',
      '#fbbf24': 'vip_plus', '#f87171': 'vip_plus', '#a78bfa': 'vip_plus',
      '#eab308': 'vip_plus', '#e2c799': 'vip_plus', '#2dd4bf': 'vip_plus', '#fb923c': 'vip_plus',
    },
    anim: {
      none: 'free',
      wave: 'vip', bubble: 'vip', dissolve: 'vip', melt: 'vip', warmup: 'vip',
      flicker: 'vip', glitch: 'vip', shimmer: 'vip', heartbeat: 'vip',
      breathing: 'vip', swing: 'vip', mirrored: 'vip', float: 'vip', rainbow: 'vip',
    },
  };

  const SVG_ICONS = {
    owner: '<svg width="13" height="13" viewBox="0 0 24 24" fill="#eab308"><path d="M12 3.3a1.6 1.6 0 0 1 1.45.92l2.38 5.04 4.1-3.17a1.5 1.5 0 0 1 2.4 1.45l-1.58 9.28A2.8 2.8 0 0 1 18 19.15H6a2.8 2.8 0 0 1-2.75-2.33L1.67 7.54a1.5 1.5 0 0 1 2.4-1.45l4.1 3.17 2.38-5.04A1.6 1.6 0 0 1 12 3.3z"/><rect x="4" y="20.4" width="16" height="2.2" rx="1.1"/></svg>',
    admin: '<svg width="13" height="13" viewBox="0 0 24 24" fill="#6b93c8"><path fill-rule="evenodd" d="M11.35 2.25a1.8 1.8 0 0 1 1.3 0l7.1 2.75A2 2 0 0 1 21 6.86v4.66c0 5.18-3.44 9.52-8.46 10.97a1.9 1.9 0 0 1-1.08 0C6.44 21.04 3 16.7 3 11.52V6.86A2 2 0 0 1 4.25 5l7.1-2.75zm4.55 6.45a1.15 1.15 0 0 1 .03 1.63l-4.55 4.7a1.15 1.15 0 0 1-1.64.02l-2.35-2.35a1.15 1.15 0 1 1 1.63-1.63l1.52 1.52 3.73-3.86a1.15 1.15 0 0 1 1.63-.03z"/></svg>',
    afk: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="currentColor"><path d="M14.7 2.6a1.1 1.1 0 0 0-.86 1.9 6.6 6.6 0 0 1-8.35 9.65 1.1 1.1 0 0 0-1.57 1.24A9.4 9.4 0 1 0 14.7 2.6z"/><circle cx="17.8" cy="5.6" r="1.45"/><circle cx="20.8" cy="9.2" r="1.05"/></svg>',
    muted: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="currentColor"><path d="M3.2 2.2a1.25 1.25 0 0 1 1.77 0l16.8 16.8a1.25 1.25 0 0 1-1.77 1.77l-3.05-3.05a6.55 6.55 0 0 1-3.8 1.92v.06h2.35a1.15 1.15 0 0 1 0 2.3H8.5a1.15 1.15 0 0 1 0-2.3h2.35v-2.6a6.6 6.6 0 0 1-5.45-6.5 1.15 1.15 0 0 1 2.3 0 4.3 4.3 0 0 0 7.12 3.24l-1.66-1.66a3.8 3.8 0 0 1-4.96-3.62V7.22L3.2 3.97a1.25 1.25 0 0 1 0-1.77zm12.6 8.38V5.8a3.8 3.8 0 0 0-6.87-2.22l6.87 6.87v.13zm2.8.02a1.15 1.15 0 0 0-2.3 0c0 .6-.12 1.17-.34 1.7l1.73 1.73c.58-1.02.91-2.19.91-3.43z"/></svg>',
    deafened: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="currentColor"><path d="M3.2 2.2a1.25 1.25 0 0 1 1.77 0l16.8 16.8a1.25 1.25 0 0 1-1.77 1.77l-1.65-1.65a4.3 4.3 0 0 1-1.45.25h-.6a1.8 1.8 0 0 1-1.8-1.8v-2.15l-9.1-9.1A6.56 6.56 0 0 0 5.4 11.7v.9h2.3a1.8 1.8 0 0 1 1.8 1.8v5a1.8 1.8 0 0 1-1.8 1.8h-.6a4.3 4.3 0 0 1-4.3-4.3v-5.2c0-2.06.68-3.97 1.82-5.5L3.2 3.97a1.25 1.25 0 0 1 0-1.77zM12 2.5a9.2 9.2 0 0 1 9.2 9.2v5.1l-2.6-2.6v-2.5A6.6 6.6 0 0 0 8.5 6.13L6.6 4.24A9.16 9.16 0 0 1 12 2.5z"/></svg>',
    mic: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="8.2" y="2" width="7.6" height="12.4" rx="3.8"/><path d="M5.4 10.6a1.15 1.15 0 0 1 2.3 0 4.3 4.3 0 0 0 8.6 0 1.15 1.15 0 0 1 2.3 0 6.6 6.6 0 0 1-5.45 6.5V19.7h2.35a1.15 1.15 0 0 1 0 2.3H8.5a1.15 1.15 0 0 1 0-2.3h2.35v-2.6a6.6 6.6 0 0 1-5.45-6.5z"/></svg>',
    headphones: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5A9.2 9.2 0 0 0 2.8 11.7v5.2a4.3 4.3 0 0 0 4.3 4.3h.6a1.8 1.8 0 0 0 1.8-1.8v-5a1.8 1.8 0 0 0-1.8-1.8H5.4v-.9a6.6 6.6 0 0 1 13.2 0v.9h-2.3a1.8 1.8 0 0 0-1.8 1.8v5a1.8 1.8 0 0 0 1.8 1.8h.6a4.3 4.3 0 0 0 4.3-4.3v-5.2A9.2 9.2 0 0 0 12 2.5z"/></svg>',
    lock: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.4a5.3 5.3 0 0 0-5.3 5.3v3.2h2.7V7.7a2.6 2.6 0 1 1 5.2 0v3.2h2.7V7.7A5.3 5.3 0 0 0 12 2.4z"/><path fill-rule="evenodd" d="M7.4 10h9.2a3.4 3.4 0 0 1 3.4 3.4v4.8a3.4 3.4 0 0 1-3.4 3.4H7.4A3.4 3.4 0 0 1 4 18.2v-4.8A3.4 3.4 0 0 1 7.4 10zm4.6 3.3a1.9 1.9 0 0 0-1 3.52V18a1 1 0 1 0 2 0v-1.18a1.9 1.9 0 0 0-1-3.52z"/></svg>',
    hash: '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M4.2 3.5h15.6A2.7 2.7 0 0 1 22.5 6.2v9.4a2.7 2.7 0 0 1-2.7 2.7H10.2l-4.5 3.2A1.1 1.1 0 0 1 4 20.6v-2.3A2.7 2.7 0 0 1 1.5 15.6V6.2A2.7 2.7 0 0 1 4.2 3.5zM7 8.4a1.1 1.1 0 0 0 0 2.2h10a1.1 1.1 0 0 0 0-2.2H7zm0 4.2a1.1 1.1 0 0 0 0 2.2h6.5a1.1 1.1 0 0 0 0-2.2H7z"/></svg>',
    speaker: '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="currentColor"><path d="M11.6 3.7a1.5 1.5 0 0 1 2.4 1.2v14.2a1.5 1.5 0 0 1-2.4 1.2l-4.5-3.4H4a2 2 0 0 1-2-2V9.1a2 2 0 0 1 2-2h3.1l4.5-3.4z"/><path d="M16.5 8.1a1.25 1.25 0 0 1 1.76.12 5.6 5.6 0 0 1 0 7.56 1.25 1.25 0 0 1-1.88-1.64 3.1 3.1 0 0 0 0-4.28 1.25 1.25 0 0 1 .12-1.76z"/><path d="M19.3 5.2a1.25 1.25 0 0 1 1.76.14 9.7 9.7 0 0 1 0 13.32 1.25 1.25 0 0 1-1.9-1.62 7.2 7.2 0 0 0 0-10.08 1.25 1.25 0 0 1 .14-1.76z"/></svg>',
    info: '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M6.2 2.5h8.1l5.2 5.2v11.1a2.7 2.7 0 0 1-2.7 2.7H6.2a2.7 2.7 0 0 1-2.7-2.7V5.2a2.7 2.7 0 0 1 2.7-2.7zm7.1 1.9V8a1 1 0 0 0 1 1h3.6l-4.6-4.6zM7.6 11.4a1.05 1.05 0 0 0 0 2.1h8.8a1.05 1.05 0 0 0 0-2.1H7.6zm0 4a1.05 1.05 0 0 0 0 2.1h5.8a1.05 1.05 0 0 0 0-2.1H7.6z"/></svg>',
    close: '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="currentColor"><path d="M5.4 5.4a1.75 1.75 0 0 1 2.48 0L12 9.52l4.12-4.12a1.75 1.75 0 0 1 2.48 2.48L14.48 12l4.12 4.12a1.75 1.75 0 0 1-2.48 2.48L12 14.48l-4.12 4.12a1.75 1.75 0 0 1-2.48-2.48L9.52 12 5.4 7.88a1.75 1.75 0 0 1 0-2.48z"/></svg>',
    pin: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 3a1 1 0 0 1 .7.3l4 4a1 1 0 0 1-.2 1.56l-3.8 2.28-2.85 2.85.56 3.92a1 1 0 0 1-1.7.85l-3.42-3.41-4.88 4.88a1 1 0 0 1-1.42-1.42l4.88-4.88-3.41-3.41a1 1 0 0 1 .85-1.7l3.92.55 2.85-2.85L15.14 3.5A1 1 0 0 1 16 3z"/></svg>',
    chev: '<svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="currentColor"><path d="M8.6 5.4a1.65 1.65 0 0 1 2.33 0l5.45 5.43a1.65 1.65 0 0 1 0 2.34l-5.45 5.43a1.65 1.65 0 0 1-2.33-2.34L12.88 12 8.6 7.74a1.65 1.65 0 0 1 0-2.34z"/></svg>',
  };

  global.DLP_TS3_CATALOG = {
    ROLE_CATEGORIES,
    GROUP_NAMES,
    ROLE_EMOJIS,
    TS3_BOTS,
    PROFILE_EFFECTS,
    TEXT_FONTS,
    TEXT_EFFECTS,
    TEXT_COLORS,
    TEXT_ANIMS,
    TIER_RANK,
    DEFAULT_COSMETIC_TIERS,
    REACTION_EMOJIS,
    SVG_ICONS,
    HERO_IDS: ROLE_CATEGORIES.find((c) => c.id === 'heroes').ids,
    RANK_IDS: ROLE_CATEGORIES.find((c) => c.id === 'rank').ids,
    FUN_IDS: ROLE_CATEGORIES.find((c) => c.id === 'fun').ids,
    POWER_IDS: ROLE_CATEGORIES.find((c) => c.id === 'power').ids,
    roleCatOf(id) {
      return ROLE_CATEGORIES.find((c) => c.ids.includes(String(id))) || ROLE_CATEGORIES[0];
    },
  };
})(window);
