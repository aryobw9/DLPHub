// DeadlockPersian real TS3 server groups (66 groups across 7 categories),
// default channel tree & engraved ASCII dividers, and profile style catalogs.
// Shared by voice-server (Node ESM) for role/channel seeding and catalog lookup.

export const ROLE_CATEGORIES = [
  { id: 'power', label: 'Power / Role', hasPowers: true, max: 0, vipMax: 0, ids: ['72', '15', '113', '112', '111', '106', '114', '16', '17'] },
  { id: 'rank', label: 'Rank', hasPowers: false, max: 1, vipMax: 1, ids: ['66', '65', '64', '63', '62', '61', '60', '59', '58', '57', '56'] },
  { id: 'heroes', label: 'Heroes', hasPowers: false, max: 3, vipMax: 6, ids: ['22', '73', '23', '32', '39', '77', '34', '46', '47', '49', '45', '26', '31', '44', '52', '28', '51', '38', '20', '21', '48', '50', '29', '35', '36', '24', '19', '79', '41', '37', '25', '78', '27', '42', '30', '43', '33', '40'] },
  { id: 'fun', label: 'Fun', hasPowers: false, max: 3, vipMax: 6, ids: ['100', '103', '99', '69', '74', '75', '76', '96', '97', '98', '101'] },
  { id: 'matchmaking', label: 'Matchmaking', hasPowers: false, max: 0, vipMax: 0, ids: ['85', '86', '87'] },
  { id: 'community', label: 'Community', hasPowers: false, max: 0, vipMax: 0, ids: ['18', '70', '71'] },
];

export const GLOBAL_EVENT_ROLE_IDS = Object.freeze(['320', '324', '321', '322', '323', '325', '326']);
export const GLOBAL_ROLE_IDS = Object.freeze(['global_owner', 'global_admin', ...GLOBAL_EVENT_ROLE_IDS]);
export const HIDDEN_GLOBAL_ROLE_IDS = Object.freeze(['global_owner', 'global_admin']);
export const GLOBAL_BADGE_CATEGORIES = Object.freeze(['rank', 'heroes', 'fun', 'matchmaking', 'community', 'events']);

export const SERVER_ROLE_ALLOWED_PERMS = Object.freeze([
  'manage_channels',
  'manage_roles',
  'manage_invites',
  'manage_reports',
  'manage_emojis',
  'manage_bots',
  'kick_members',
  'mute_members',
  'timeout_members',
  'ban_members',
  'move_members',
  'pin_messages',
  'delete_messages',
  'priority_speaker',
  'join_locked',
  'manage_server_overview',
]);

export const GLOBAL_OWNER_PERMS = Object.freeze({
  is_global_owner: true,
  is_global_admin: true,
  manage_servers: true,
  manage_global_roles: true,
  manage_channels: true,
  manage_roles: true,
  manage_invites: true,
  manage_reports: true,
  manage_emojis: true,
  manage_bots: true,
  kick_members: true,
  mute_members: true,
  timeout_members: true,
  ban_members: true,
  move_members: true,
  pin_messages: true,
  delete_messages: true,
  priority_speaker: true,
  join_locked: true,
  manage_server_overview: true,
  owner: true,
  admin: true,
  manageServer: true,
  manageChannels: true,
  manageRoles: true,
  manageBans: true,
  kick: true,
  move: true,
  serverMute: true,
  serverDeafen: true,
  timeout: true,
  warn: true,
  purgeChat: true,
  pinMessages: true,
  prioritySpeaker: true,
  whisperAll: true,
  bypassChannelCap: true,
  bypassAutomod: true,
  createTemp: true,
  manageInvites: true,
  manageEvents: true,
  soundboard: true,
  uploadMedia: true,
  manageBanners: true,
  forceRename: true,
  joinLocked: true,
  kickBan: true,
  moveUsers: true,
  power_level: 100,
  join_power: 100,
  modify_power: 100,
  kick_power: 100,
  ban_power: 100,
});

export const GLOBAL_ADMIN_PERMS = Object.freeze({
  is_global_owner: false,
  is_global_admin: true,
  manage_servers: true,
  manage_global_roles: true,
  manage_channels: true,
  manage_roles: true,
  manage_invites: true,
  manage_reports: true,
  manage_emojis: true,
  manage_bots: true,
  kick_members: true,
  mute_members: true,
  timeout_members: true,
  ban_members: true,
  move_members: true,
  pin_messages: true,
  delete_messages: true,
  priority_speaker: true,
  join_locked: true,
  manage_server_overview: true,
  owner: false,
  admin: true,
  manageServer: true,
  manageChannels: true,
  manageRoles: true,
  manageBans: true,
  kick: true,
  move: true,
  serverMute: true,
  serverDeafen: true,
  timeout: true,
  warn: true,
  purgeChat: true,
  pinMessages: true,
  prioritySpeaker: true,
  whisperAll: true,
  bypassChannelCap: true,
  bypassAutomod: true,
  createTemp: true,
  manageInvites: true,
  manageEvents: true,
  soundboard: true,
  uploadMedia: true,
  manageBanners: true,
  forceRename: true,
  joinLocked: true,
  kickBan: true,
  moveUsers: true,
  power_level: 95,
  join_power: 95,
  modify_power: 95,
  kick_power: 95,
  ban_power: 95,
});

export const GROUP_NAMES = {
  'global_owner': 'Global Owner', 'global_admin': 'Global Admin',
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

export const ROLE_EMOJIS = {
  // Global Power (2)
  'global_owner': '👑', 'global_admin': '🛡️',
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

export const RANK_TIER_TO_SGID = [
  '56', '57', '58', '59', '60', '61', '62', '63', '64', '65', '66',
];

export const DEFAULT_POWER_PERMS = {
  '72': { joinLocked: true, kickBan: true, createTemp: true, moveUsers: true, manageRoles: true, manageChannels: true, prioritySpeaker: true, owner: true },
  '15': { joinLocked: true, kickBan: true, createTemp: true, moveUsers: true, manageRoles: true, manageChannels: true, prioritySpeaker: true },
  '113': { joinLocked: true, kickBan: true, createTemp: true, moveUsers: true, manageRoles: true, manageChannels: true, prioritySpeaker: true },
  '112': { joinLocked: true, kickBan: true, createTemp: true, moveUsers: true, manageRoles: false, manageChannels: false, prioritySpeaker: false },
  '111': { joinLocked: true, kickBan: false, createTemp: true, moveUsers: true, manageRoles: false, manageChannels: false, prioritySpeaker: false },
  '106': { joinLocked: true, kickBan: false, createTemp: true, moveUsers: true, manageRoles: false, manageChannels: false, prioritySpeaker: true },
  '114': { joinLocked: false, kickBan: false, createTemp: false, moveUsers: false, manageRoles: false, manageChannels: false, prioritySpeaker: false },
  '16': { joinLocked: false, kickBan: false, createTemp: true, moveUsers: false, manageRoles: false, manageChannels: false, prioritySpeaker: false },
  '17': { joinLocked: false, kickBan: false, createTemp: false, moveUsers: false, manageRoles: false, manageChannels: false, prioritySpeaker: false },
};

export function buildSeedRoles() {
  const roles = [];
  let sort = 1;
  for (const cat of ROLE_CATEGORIES) {
    for (const id of cat.ids) {
      roles.push({
        id: String(id),
        name: GROUP_NAMES[id] || `Group ${id}`,
        category: cat.id,
        icon_key: String(id),
        color: cat.id === 'power'
          ? (id === '72' ? '#eab308' : id === '15' || id === '113' ? '#6b93c8' : '#8b94a3')
          : cat.id === 'events' && id === '320' ? '#eab308'
          : cat.id === 'events' && id === '324' ? '#f59e0b'
          : id === '323' ? '#38bdf8' : '#8b94a3',
        permissions: cat.hasPowers ? (DEFAULT_POWER_PERMS[id] || {}) : {},
        sort_order: sort++,
      });
    }
  }
  for (const id of GLOBAL_EVENT_ROLE_IDS) {
    roles.push({
      id: String(id),
      name: GROUP_NAMES[id] || `Group ${id}`,
      category: 'events',
      icon_key: String(id),
      color: id === '320' ? '#eab308' : id === '324' ? '#f59e0b' : id === '323' || id === '325' ? '#38bdf8' : id === '326' ? '#a78bfa' : '#8b94a3',
      permissions: {},
      sort_order: sort++,
    });
  }
  return roles;
}

export const DEFAULT_CHANNELS = [
  { id: 'div-admin', kind: 'divider', name: '╔══ ADMINISTRATION ══╗', divider_style: 'double', parent_id: null, topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 10 },
  { id: '5', kind: 'voice', name: '• Owner', parent_id: 'div-admin', topic: 'Owner private office', bitrate: 96000, max_users: 0, is_locked: true, is_default: false, sort_order: 11 },
  { id: '6', kind: 'voice', name: '• Admin', parent_id: 'div-admin', topic: 'Server-Admin lounge', bitrate: 96000, max_users: 0, is_locked: true, is_default: false, sort_order: 12 },
  { id: '153', kind: 'voice', name: '• Chill gaming', parent_id: 'div-admin', topic: 'Casual staff voice', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 13 },

  { id: 'div-conn', kind: 'divider', name: '◆── CONNECTION ──◆', divider_style: 'diamond', parent_id: null, topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 20 },
  { id: '9', kind: 'voice', name: 'Support', parent_id: 'div-conn', topic: '', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 21 },

  { id: 'div-info', kind: 'divider', name: '◈═ WELCOME & INFO ═◈', divider_style: 'ornate', parent_id: null, topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 30 },
  { id: '14', kind: 'voice', name: '»•● Welcome ●•«', parent_id: 'div-info', topic: 'Default entrance lobby — DeadlockPersian', bitrate: 96000, max_users: 0, is_locked: false, is_default: true, sort_order: 31 },
  { id: '63', kind: 'voice', name: '-- AFK --', parent_id: 'div-info', topic: 'Away from keyboard', bitrate: 48000, max_users: 0, is_locked: false, is_default: false, sort_order: 32 },
  { id: '13', kind: 'info', name: '─(COMMUNITY RULES)─', parent_id: 'div-info', topic: 'Respect everyone. No mic spam, doxxing, or toxicity.', bitrate: 0, max_users: 0, is_locked: true, is_default: false, sort_order: 33 },
  { id: '64', kind: 'info', name: '─(CUSTOM ROOM RULES)─', parent_id: 'div-info', topic: 'Keep custom matches balanced and listen to Host / Rank-Admin.', bitrate: 0, max_users: 0, is_locked: true, is_default: false, sort_order: 34 },
  { id: '51', kind: 'info', name: '─(NEW PLAYER GUIDE)─', parent_id: 'div-info', topic: 'Link your Steam ID in Profile to sync your Deadlock rank automatically.', bitrate: 0, max_users: 0, is_locked: true, is_default: false, sort_order: 35 },

  { id: 'div-std', kind: 'divider', name: '╔═══ STANDARD ═══╗', divider_style: 'double', parent_id: null, topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 40 },
  { id: '81', kind: 'voice', name: 'Lobby 1', parent_id: 'div-std', topic: 'Standard Deadlock lobby', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 41 },
  { id: '70', kind: 'voice', name: 'Lobby 2', parent_id: 'div-std', topic: 'Standard Deadlock lobby', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 42 },
  { id: '71', kind: 'voice', name: 'Lobby 3', parent_id: 'div-std', topic: 'Standard Deadlock lobby', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 43 },
  { id: '108', kind: 'voice', name: 'Lobby 4', parent_id: 'div-std', topic: 'Standard Deadlock lobby', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 44 },
  { id: '74', kind: 'voice', name: 'Lobby 5', parent_id: 'div-std', topic: 'Standard lobby + music bot', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 45 },
  { id: '110', kind: 'voice', name: 'Lobby 6', parent_id: 'div-std', topic: 'Standard lobby + music bot', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 46 },
  { id: '111', kind: 'voice', name: 'Lobby 7', parent_id: 'div-std', topic: 'Private lobby', bitrate: 96000, max_users: 12, is_locked: true, is_default: false, sort_order: 47 },
  { id: '176', kind: 'voice', name: 'Lobby 8', parent_id: 'div-std', topic: 'Standard Deadlock lobby', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 48 },
  { id: '177', kind: 'voice', name: 'Lobby 9', parent_id: 'div-std', topic: 'Standard Deadlock lobby', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 49 },
  { id: '179', kind: 'voice', name: 'Lobby 10', parent_id: 'div-std', topic: 'Standard Deadlock lobby', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 50 },
  { id: '180', kind: 'voice', name: 'Lobby 11', parent_id: 'div-std', topic: 'Standard Deadlock lobby', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 51 },
  { id: '181', kind: 'voice', name: 'Lobby 12', parent_id: 'div-std', topic: 'Standard Deadlock lobby', bitrate: 96000, max_users: 12, is_locked: false, is_default: false, sort_order: 52 },

  { id: 'div-ranked', kind: 'divider', name: '╔═ RANKED LOBBIES ═╗', divider_style: 'double', parent_id: null, topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 60 },
  { id: 'sub-high', kind: 'divider', name: '── High Rank ──', divider_style: 'thin', parent_id: 'div-ranked', topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 61 },
  { id: '80', kind: 'voice', name: 'High Rank I', parent_id: 'div-ranked', topic: 'High Rank ranked queue', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 62 },
  { id: '109', kind: 'voice', name: 'High Rank II', parent_id: 'div-ranked', topic: 'High Rank ranked queue', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 63 },
  { id: '72', kind: 'voice', name: 'High Rank III (Try Hard)', parent_id: 'div-ranked', topic: 'Duo try-hard', bitrate: 96000, max_users: 2, is_locked: false, is_default: false, sort_order: 64 },
  { id: '73', kind: 'voice', name: 'High Rank IV (Try Hard)', parent_id: 'div-ranked', topic: 'Duo try-hard', bitrate: 96000, max_users: 2, is_locked: false, is_default: false, sort_order: 65 },
  { id: 'sub-mid', kind: 'divider', name: '── Mid Rank ──', divider_style: 'thin', parent_id: 'div-ranked', topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 66 },
  { id: '78', kind: 'voice', name: 'Mid Rank I', parent_id: 'div-ranked', topic: 'Mid Rank ranked queue', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 67 },
  { id: '75', kind: 'voice', name: 'Mid Rank II', parent_id: 'div-ranked', topic: 'Mid Rank ranked queue', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 68 },
  { id: '76', kind: 'voice', name: 'Mid Rank IV (Try Hard)', parent_id: 'div-ranked', topic: 'Duo try-hard', bitrate: 96000, max_users: 2, is_locked: false, is_default: false, sort_order: 69 },
  { id: '77', kind: 'voice', name: 'Mid Rank VI (Try Hard)', parent_id: 'div-ranked', topic: 'Duo try-hard', bitrate: 96000, max_users: 2, is_locked: false, is_default: false, sort_order: 70 },
  { id: 'sub-low', kind: 'divider', name: '── Low Rank ──', divider_style: 'thin', parent_id: 'div-ranked', topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 71 },
  { id: '112', kind: 'voice', name: 'Low Rank I', parent_id: 'div-ranked', topic: 'Low Rank ranked queue', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 72 },
  { id: '113', kind: 'voice', name: 'Low Rank II', parent_id: 'div-ranked', topic: 'Low Rank ranked queue', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 73 },
  { id: '79', kind: 'voice', name: 'Low Rank III (Try Hard)', parent_id: 'div-ranked', topic: 'Duo try-hard', bitrate: 96000, max_users: 2, is_locked: false, is_default: false, sort_order: 74 },

  { id: 'div-ccm', kind: 'divider', name: '╠─── DLP CCM ───╣', divider_style: 'box', parent_id: null, topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 80 },
  { id: '171', kind: 'voice', name: 'DLP CCM', parent_id: 'div-ccm', topic: 'Custom competitive matchmaking room', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 81 },
  { id: '60', kind: 'voice', name: 'Waiting Room', parent_id: 'div-ccm', topic: 'Wait here for draft assignment', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 82 },

  { id: 'div-other', kind: 'divider', name: '═◈══ OTHER ══◈═', divider_style: 'ornate', parent_id: null, topic: '', bitrate: 0, max_users: 0, is_locked: false, is_default: false, sort_order: 90 },
  { id: '40', kind: 'voice', name: '•°• Voice 1 •°•', parent_id: 'div-other', topic: 'Open voice room', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 91 },
  { id: '41', kind: 'voice', name: '•°• Voice 2 •°•', parent_id: 'div-other', topic: 'Open voice room', bitrate: 96000, max_users: 0, is_locked: false, is_default: false, sort_order: 92 },
];

export const TS3_BOTS = [
  { id: 'dlp', name: 'DLP Bot', role: 'Master Room Coordinator', cid: '171', ch: 'DLP CCM', ping: '2 ms', mode: 'Match Guard', online: true, loop: false },
  { id: 'rem', name: "Rem's jukebox1", role: 'Ambient Music', cid: '63', ch: '-- AFK --', ping: '4 ms', mode: 'Auto-Loop', online: true, loop: true },
  { id: 'door', name: 'Doormans Servant1', role: 'Entrance Jukebox', cid: '14', ch: 'Welcome', ping: '3 ms', mode: 'Auto-Loop', online: true, loop: true },
  { id: 'mb1', name: 'music bot 1', role: 'Team 1 Music', cid: '74', ch: 'Lobby 5', ping: '5 ms', mode: 'Ready', online: true, loop: false },
  { id: 'mb2', name: 'music bot 2', role: 'Team 2 Music', cid: '110', ch: 'Lobby 6', ping: '5 ms', mode: 'Ready', online: true, loop: false },
];

export const BANNER_PRESET_IDS = [
  'preset:art-citadel-dusk', 'preset:art-astral-rift', 'preset:art-obsidian-forge', 'preset:art-emerald-sanctum',
  'preset:art-crimson-eclipse', 'preset:art-cyber-alley', 'preset:art-arctic-spire', 'preset:art-gilded-vault',
  'preset:deadlock-brass', 'preset:obsidian-forge', 'preset:crimson-citadel', 'preset:emerald-sanctum',
  'preset:abyssal-tide', 'preset:astral-rift', 'preset:solar-eclipse', 'preset:cyber-grid',
  'preset:carbon-steel', 'preset:velvet-rose', 'preset:arctic-glacier', 'preset:toxic-reactor',
  'preset:sunset-noir', 'preset:imperial-gold', 'preset:plasma-cobalt', 'preset:blood-velvet',
  'preset:blueprint-hud', 'preset:ash-monolith', 'preset:matte-graphite', 'preset:midnight-steel',
  'preset:dusk-violet', 'preset:forest-slate', 'preset:ember-iron', 'preset:ocean-abyss',
  'preset:crimson-dark', 'preset:antique-bronze', 'preset:teal-shadow', 'preset:plum-obsidian',
  'preset:cobalt-matte', 'preset:pure-pitch',
];

export const PROFILE_EFFECTS = [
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

export const TEXT_FONTS = [
  ['default', 'Default'], ['anton', 'Anton'], ['cinzel', 'Cinzel'], ['oxanium', 'Oxanium'],
  ['teko', 'Teko'], ['audiowide', 'Audiowide'], ['orbitron', 'Orbitron'], ['almendra', 'Almendra Display'],
  ['grenze', 'Grenze Gotisch'], ['metal', 'Metal Mania'], ['creepster', 'Creepster'], ['megrim', 'Megrim'],
  ['silkscreen', 'Silkscreen'], ['mono', 'JetBrains Mono'],
];

export const TEXT_EFFECTS = [
  ['none', 'None'], ['italic', 'Italic'], ['3d', '3D Extrude'], ['neon', 'Neon Glow'],
  ['glow', 'Solid Glow'], ['highlight', 'Highlight'], ['outline', 'Outline'],
  ['retro', 'Chromatic Split'], ['chrome', 'Steel Bevel'], ['ember', 'Ember Rim'],
  ['goldleaf', 'Liquid Gold'], ['prismfoil', 'Prismatic Foil'],
  ['brassplate', 'Brass Plate'], ['cyberplate', 'Cyber Plate'],
  ['crimsonplate', 'Crimson Plate'], ['frostglass', 'Frost Plate'],
];

export const TEXT_COLORS = [
  ['#f2f3f5', 'White'], ['#4ade80', 'Mint'], ['#38bdf8', 'Cyan'], ['#fbbf24', 'Amber'],
  ['#f87171', 'Crimson'], ['#a78bfa', 'Violet'], ['#fb7185', 'Rose'], ['#eab308', 'Gold'],
  ['#e2c799', 'Brass'], ['#2dd4bf', 'Teal'], ['#fb923c', 'Flame'], ['#94a3b8', 'Silver'],
];

export const TEXT_ANIMS = [
  ['none', 'None'], ['wave', 'Wave'], ['bubble', 'Bubble Pop'], ['dissolve', 'Dissolve'],
  ['melt', 'Melt'], ['warmup', 'Neon Warmup'], ['flicker', 'Neon Flicker'], ['glitch', 'Glitch Text'],
  ['shimmer', 'Sparkle Shimmer'], ['heartbeat', 'Heartbeat'], ['breathing', 'Breathing'],
  ['swing', 'Swing'], ['mirrored', 'Mirrored'], ['float', 'Float'], ['rainbow', 'Rainbow'],
];

export const REACTION_EMOJIS = ['👍', '❤️', '🔥', '😂', '😮', '✅', '🎯', '💀'];

export const TIER_RANK = { free: 0, vip: 1, vip_plus: 2 };

export const DEFAULT_COSMETIC_TIERS = {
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

export const HERO_IDS = ROLE_CATEGORIES.find((c) => c.id === 'heroes').ids;
export const RANK_IDS = ROLE_CATEGORIES.find((c) => c.id === 'rank').ids;
export const FUN_IDS = ROLE_CATEGORIES.find((c) => c.id === 'fun').ids;
export const POWER_IDS = ROLE_CATEGORIES.find((c) => c.id === 'power').ids;
