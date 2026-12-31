/* ==========================================================================
   DeadlockPersian Voice Studio — Game / Latency / LAN Controller
   File: ui/studio-game.js
   Owns:
     1. Lazy Graphics Engine & Details Drawer (#pane-graphic, #perf-drawer)
     2. Latency & Valve SDR Cluster Routing (#pane-latency)
     3. LAN & Dedicated Lobbies (#pane-lan, #vip-key-in / #btn-vip-redeem)
     4. Settings -> Advanced & Maintenance (#set-pane-advanced, modals)
     5. Ctrl+K Quick Jump Registration
   ZERO fake/mock data. Every action invokes real Tauri Rust IPC.
   Boot-order safe: guards every window.DLP_STUDIO access.
   ========================================================================== */
(function () {
  'use strict';

  const CUSTOM_LAT_PRESETS_KEY = 'dlp_custom_lat_presets_v1';
  const MOD_DOWNLOAD_EVENT = 'mod-download-progress';

  // ---------------- Boot-order-safe Studio Bridge ----------------
  const studio = () => window.DLP_STUDIO || null;

  function toast(msg, kind) {
    const text = String(msg || '').trim();
    if (!text) return;
    if (studio() && typeof studio().toast === 'function') {
      try {
        studio().toast(text, kind);
        return;
      } catch (_) {}
    }
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    if (kind === 'error') el.style.borderColor = 'rgba(224,72,74,0.55)';
    else if (kind === 'success') el.style.borderColor = 'rgba(35,165,90,0.55)';
    else if (kind === 'warning') el.style.borderColor = 'rgba(230,169,46,0.55)';
    else el.style.borderColor = '';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  async function invoke(cmd, args) {
    if (studio() && typeof studio().invoke === 'function') {
      return studio().invoke(cmd, args);
    }
    const tauriInvoke = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
    if (typeof tauriInvoke === 'function') {
      return tauriInvoke(cmd, args);
    }
    throw new Error('Desktop backend (Tauri IPC) is unavailable.');
  }

  function openModal(id) {
    if (studio() && typeof studio().openModal === 'function') {
      studio().openModal(id);
      return;
    }
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    if (studio() && typeof studio().closeModal === 'function') {
      studio().closeModal(id);
      return;
    }
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function switchTab(tab) {
    if (studio() && typeof studio().switchTab === 'function') {
      studio().switchTab(tab);
      return;
    }
    const btn = document.querySelector(`.s-tab[data-tab="${tab}"]`);
    if (btn) btn.click();
  }

  function openSettings(tab) {
    if (studio() && typeof studio().openSettings === 'function') {
      studio().openSettings(tab);
      return;
    }
    openModal('settings-modal');
    if (tab) {
      const btn = document.querySelector(`#settings-nav [data-set-tab="${tab}"]`);
      if (btn) btn.click();
    }
  }

  function getIdentity() {
    if (studio() && typeof studio().getIdentity === 'function') {
      try {
        return studio().getIdentity() || null;
      } catch (_) {}
    }
    return null;
  }

  async function getAccountToken() {
    // Rust resolves and attaches the DPAPI-sealed website_token internally.
    return null;
  }

  function showConfirm(title, message, onOk, { confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false } = {}) {
    const st = studio();
    if (st && typeof st.showQuickDialog === 'function') {
      st.showQuickDialog({
        title,
        bodyHtml: `<div class="muted-sm">${esc(message)}</div>`,
        confirmLabel,
        cancelLabel,
        danger,
        onConfirm: () => { if (typeof onOk === 'function') onOk(); },
      });
      return;
    }
    toast(message, 'warning');
  }

  function showPrompt(title, placeholder, onSubmit, { password = false, confirmLabel = 'Submit' } = {}) {
    const st = studio();
    if (st && typeof st.showQuickDialog === 'function') {
      st.showQuickDialog({
        title,
        bodyHtml: `<input id="dlp-q-input" type="${password ? 'password' : 'text'}" class="field w-full" placeholder="${esc(placeholder || '')}" autocomplete="off" />`,
        confirmLabel,
        onMount: (bg) => {
          setTimeout(() => bg.querySelector('#dlp-q-input')?.focus(), 20);
        },
        onConfirm: (bg) => {
          const val = (bg.querySelector('#dlp-q-input')?.value || '').trim();
          if (!val) return false;
          if (typeof onSubmit === 'function') onSubmit(val);
        },
      });
    }
  }

  function getNickname() {
    const id = getIdentity();
    if (id && id.nickname && String(id.nickname).trim()) {
      return String(id.nickname).trim();
    }
    return 'Player';
  }

  // ---------------- Small Utilities ----------------
  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function cleanErr(err) {
    const s = String(err || 'Unknown error');
    if (s.includes('SIGN_IN_REQUIRED')) {
      return 'Sign in with TeamSpeak / link your account to use VIP features.';
    }
    if (s.includes('NeedsAdmin')) {
      return 'Administrator permission required to write to the Deadlock folder.';
    }
    if (s.includes('MOD_BUNDLE_UNAVAILABLE')) {
      return 'One or more optimization mod bundles are temporarily unavailable on the server.';
    }
    if (s.includes('game running') || s.includes('close Deadlock')) {
      return 'Deadlock is currently running — please close the game first.';
    }
    return s;
  }

  async function copyText(text, label) {
    const val = String(text || '').trim();
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      toast(label ? `Copied ${label}` : 'Copied to clipboard', 'success');
    } catch (_) {
      try {
        const ta = document.createElement('textarea');
        ta.value = val;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        toast(label ? `Copied ${label}` : 'Copied to clipboard', 'success');
      } catch (e) {
        toast('Could not copy to clipboard', 'error');
      }
    }
  }

  function $(id) {
    return document.getElementById(id);
  }

  function setActiveInGroup(buttons, activeEl) {
    buttons.forEach((b) => b.classList.toggle('active', b === activeEl));
  }

  function clamp(num, lo, hi) {
    return Math.min(hi, Math.max(lo, num));
  }

  function parseHostPort(input, defaultPort) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    const m = raw.match(/^\[?([^\]\s:]+)\]?(?::(\d+))?$/);
    if (!m) return null;
    const ip = m[1];
    const port = m[2] ? parseInt(m[2], 10) : (defaultPort || 27005);
    if (!Number.isFinite(port) || port < 1 || port > 65535) return null;
    return { ip, port };
  }

  // ---------------- State ----------------
  const gfxState = {
    catalog: null,
    catalogPromise: null,
    convarMap: {},
    activeLevel: 2,
    activePresetId: 'optilock-fps',
    includeEngineSections: false,
    userOverrides: {},
    editorFilter: 'all',
    editorSearch: '',
    editorLimit: 100,
    gamePath: '',
    appVersion: '',
    fov: 90,
    aspectRatio: '2.15',
    aspectRatioEnabled: true,
    fpsLimit: 'DEFAULT',
    betterBreakables: false,
    higherBrightness: false,
    reduceClutter: false,
    heroPotato: false,
    applying: false,
    progressUnlisten: null,
  };

  const latState = {
    loaded: false,
    loading: false,
    busy: false,
    clusters: [],
    regionFilter: 'all',
    activePresetId: 'all_open',
    isAdmin: null,
  };

  const lanState = {
    initialized: false,
    mode: 'vip',        // 'vip' | 'direct'
    vipRole: 'host',    // 'host' | 'join'
    dirRole: 'host',    // 'host' | 'join'
    isVip: false,
    vipDays: null,
    vipDevices: [],
    vipCap: null,
    localIps: [],
    activeSession: null, // { kind: 'vip'|'direct', isHost, roomCode, connectTarget, clientConnectCmd, modMode, serverRunning, connMode }
    pollTimer: null,
  };

  const advState = {
    versionLoaded: false,
  };

  // ---------------- Region & Preset Definitions ----------------
  const BUILTIN_LAT_PRESETS = {
    all_open: {
      label: 'All Open (Default)',
      getBlockedIds: () => [],
    },
    bypass_germany: {
      label: 'Bypass Germany / Falkenstein',
      getBlockedIds: (clusters) => {
        const safe = new Set(['sto', 'sto2', 'dsto', 'hel', 'lhr', 'dlhr', 'ams', 'par', 'mad']);
        return clusters.filter((c) => !safe.has(c.id)).map((c) => c.id);
      },
    },
    eu_only: {
      label: 'Europe Only (15)',
      getBlockedIds: (clusters) => clusters.filter((c) => c.region !== 'europe').map((c) => c.id),
    },
    eu_west_north: {
      label: 'Europe West & North',
      getBlockedIds: (clusters) => {
        const allowed = new Set(['fra', 'dfra', 'fsn', 'ams', 'lhr', 'dlhr', 'par', 'mad', 'sto', 'sto2', 'dsto', 'hel']);
        return clusters.filter((c) => !allowed.has(c.id)).map((c) => c.id);
      },
    },
    dubai_only: {
      label: 'Middle East (Dubai Only)',
      getBlockedIds: (clusters) => clusters.filter((c) => c.id !== 'dxb').map((c) => c.id),
    },
    nordic_only: {
      label: 'Nordic (Sweden & Finland)',
      getBlockedIds: (clusters) => {
        const nordic = new Set(['sto', 'sto2', 'dsto', 'hel']);
        return clusters.filter((c) => !nordic.has(c.id)).map((c) => c.id);
      },
    },
    top5: {
      label: 'Auto Low-Ping (Top 5)',
      getBlockedIds: (clusters) => {
        const top = getOptimalClusterIds(clusters, 5);
        const topSet = new Set(top);
        return clusters.filter((c) => !topSet.has(c.id)).map((c) => c.id);
      },
    },
  };

  function getOptimalClusterIds(clusters, count) {
    const scored = clusters
      .map((c) => {
        const ping = Number(c.avg_ms ?? c.ping_ms);
        return { id: c.id, ping: Number.isFinite(ping) && ping > 0 ? ping : Infinity };
      })
      .sort((a, b) => a.ping - b.ping);
    const reachable = scored.filter((x) => Number.isFinite(x.ping));
    const pick = (reachable.length > 0 ? reachable : scored).slice(0, count || 5);
    return pick.map((x) => x.id);
  }

  function clusterRegionBucket(region) {
    if (region === 'europe' || region === 'middle_east' || region === 'asia' || region === 'north_america') {
      return region;
    }
    return 'other';
  }

  // ========================================================================
  // 1. GRAPHICS ENGINE & DETAILS DRAWER (#pane-graphic, #perf-drawer)
  // ========================================================================
  function getActivePreset() {
    if (!gfxState.catalog || !Array.isArray(gfxState.catalog.presets)) return null;
    return (
      gfxState.catalog.presets.find((p) => p.id === gfxState.activePresetId) ||
      gfxState.catalog.presets[0] ||
      null
    );
  }

  function updateVersionBadges(version) {
    if (!version) return;
    gfxState.appVersion = version;
    const label = `v${version}`;
    const gfxPill = document.querySelector('#pane-graphic .page-head .stat-pill');
    if (gfxPill) gfxPill.textContent = label;
    const updBtn = $('btn-adv-update');
    if (updBtn) {
      const sub = updBtn.parentElement && updBtn.parentElement.querySelector('.muted-xs');
      if (sub) sub.textContent = `Installed: ${label}`;
    }
  }

  function updateGamePathDisplays(path) {
    const display = path || 'Not located — click Browse to select Deadlock folder';
    const browseBtn = $('btn-open-gamepath');
    if (browseBtn) {
      const pathEl = browseBtn.parentElement && browseBtn.parentElement.querySelector('.muted-xs.mono-xs');
      if (pathEl) {
        pathEl.textContent = display;
        pathEl.title = display;
      }
    }
    const modalInput = document.querySelector('#game-path-modal input');
    if (modalInput && path) {
      modalInput.value = path;
    }
  }

  function setStepLog(text, tone) {
    const el = $('step-log');
    if (!el) return;
    el.textContent = text;
    el.title = text;
    el.classList.remove('text-green', 'text-amber', 'text-danger');
    if (tone === 'ok') el.classList.add('text-green');
    else if (tone === 'warn') el.classList.add('text-amber');
    else if (tone === 'err') el.classList.add('text-danger');
  }

  function syncGraphicsControlsFromState() {
    // Levels
    document.querySelectorAll('#gfx-levels .lvl-card[data-lvl]').forEach((card) => {
      card.classList.toggle('active', Number(card.dataset.lvl) === gfxState.activeLevel);
    });
    const heroChk = $('sw-hero-potato');
    if (heroChk) heroChk.checked = !!gfxState.heroPotato;

    // FOV
    const fovSl = $('fov-sl');
    const fovVal = $('fov-val');
    if (fovSl) fovSl.value = String(gfxState.fov);
    if (fovVal) fovVal.textContent = `${gfxState.fov}°`;

    // Aspect ratio
    const arSw = $('sw-ar-enable');
    const arIn = $('ar-in');
    const arSl = $('ar-sl');
    const arMsg = $('ar-disabled-msg');
    if (arSw) arSw.classList.toggle('on', !!gfxState.aspectRatioEnabled);
    if (arIn) {
      arIn.value = gfxState.aspectRatio;
      arIn.disabled = !gfxState.aspectRatioEnabled;
    }
    if (arSl) {
      const parsed = parseFloat(gfxState.aspectRatio);
      if (Number.isFinite(parsed)) arSl.value = String(clamp(parsed, 1.33, 3.20).toFixed(2));
      arSl.disabled = !gfxState.aspectRatioEnabled;
    }
    if (arMsg) arMsg.classList.toggle('hidden', !!gfxState.aspectRatioEnabled);

    // Mod switches
    document.querySelectorAll('#pane-graphic .divide-y .sw').forEach((sw) => {
      const mod = sw.dataset.mod;
      if (mod === 'better_breakables') sw.classList.toggle('on', !!gfxState.betterBreakables);
      else if (mod === 'higher_brightness') sw.classList.toggle('on', !!gfxState.higherBrightness);
      else if (mod === 'reduce_clutter') sw.classList.toggle('on', !!gfxState.reduceClutter);
    });

    // FPS strip
    document.querySelectorAll('#fps-group .fps-pill[data-fps]').forEach((pill) => {
      pill.classList.toggle('active', String(pill.dataset.fps) === String(gfxState.fpsLimit));
    });

    // Active config label
    const preset = getActivePreset();
    const sel = $('perf-preset-select');
    const selectedText = preset
      ? preset.name
      : (sel && sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text.replace(/\s*\(\d+\)\s*$/, '') : 'OptiLock FPS (Recommended)');
    const lvlNames = { 1: 'High Graphics', 2: 'Recommended', 3: 'PotatoLock' };
    const lbl = $('active-cfg-lbl');
    if (lbl) lbl.textContent = `${selectedText} · ${lvlNames[gfxState.activeLevel] || 'Level ' + gfxState.activeLevel}`;
  }

  function updatePresetStatPills(preset) {
    if (!preset) return;
    const entries = preset.entries || [];
    const total = Array.isArray(gfxState.catalog?.convars)
      ? gfxState.catalog.convars.filter((c) => c.status !== 'removed' && c.status !== 'notConvar' && c.status !== 'blocked').length
      : entries.length;
    const applied = entries.filter((e) => {
      if (!e.path || e.path.length < 2) return false;
      const k = e.path[1].toLowerCase();
      const meta = gfxState.convarMap[k];
      if (meta && (meta.status === 'removed' || meta.status === 'blocked' || meta.status === 'notConvar')) return false;
      return true;
    }).length;
    const unused = Math.max(0, total - applied);

    const inlinePill = document.querySelector('#pane-graphic .stat-pill.btn-open-perf');
    if (inlinePill) inlinePill.textContent = `${applied} applied · ${unused} unused`;

    const drTitle = $('drawer-preset-title');
    if (drTitle) drTitle.textContent = preset.name;
    const drPill = document.querySelector('#perf-drawer .drawer-hdr .stat-pill');
    if (drPill) drPill.innerHTML = `<strong>${applied}</strong> applied · <strong>${unused}</strong> unused`;
  }

  async function ensureCatalogLoaded() {
    if (gfxState.catalog) return gfxState.catalog;
    if (gfxState.catalogPromise) return gfxState.catalogPromise;

    gfxState.catalogPromise = (async () => {
      const res = await fetch('catalog.json');
      if (!res.ok) throw new Error(`Failed to load catalog.json (HTTP ${res.status})`);
      const data = await res.json();
      gfxState.catalog = data;
      const map = {};
      if (Array.isArray(data.convars)) {
        for (const cv of data.convars) {
          if (cv && cv.name) {
            map[String(cv.name).toLowerCase()] = cv;
          }
        }
      }
      gfxState.convarMap = map;

      // Populate preset select
      const sel = $('perf-preset-select');
      if (sel && Array.isArray(data.presets) && data.presets.length > 0) {
        const keep = gfxState.activePresetId || sel.value || 'optilock-fps';
        sel.innerHTML = '';
        for (const p of data.presets) {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = `${p.name} (${(p.entries || []).length})`;
          if (p.id === keep) opt.selected = true;
          sel.appendChild(opt);
        }
        const match = data.presets.find((p) => p.id === keep);
        gfxState.activePresetId = match ? match.id : data.presets[0].id;
        sel.value = gfxState.activePresetId;
      }

      const active = getActivePreset();
      if (active) {
        updatePresetStatPills(active);
        syncGraphicsControlsFromState();
      }
      return data;
    })();

    try {
      return await gfxState.catalogPromise;
    } catch (err) {
      gfxState.catalogPromise = null;
      throw err;
    }
  }

  function resolvePresetEntries(preset) {
    const out = [];
    const seen = new Set();
    const entries = (preset && Array.isArray(preset.entries)) ? preset.entries : [];

    for (const e of entries) {
      if (!e || !Array.isArray(e.path) || e.path.length < 2) continue;
      const section = String(e.path[0] || '');
      if (!gfxState.includeEngineSections && section.toLowerCase() !== 'convars') {
        continue;
      }
      const key = String(e.path[1]).toLowerCase();
      seen.add(key);
      const val = Object.prototype.hasOwnProperty.call(gfxState.userOverrides, key)
        ? String(gfxState.userOverrides[key])
        : (e.value === null || e.value === undefined ? null : String(e.value));
      out.push({ path: e.path.map(String), value: val });
    }

    for (const [key, val] of Object.entries(gfxState.userOverrides)) {
      const k = key.toLowerCase();
      if (!seen.has(k)) {
        const meta = gfxState.convarMap[k];
        const name = (meta && meta.name) ? meta.name : key;
        out.push({ path: ['ConVars', name], value: String(val) });
      }
    }
    return out;
  }

  async function savePrefsPatch(patch) {
    try {
      await invoke('set_settings', { patch });
    } catch (_) {
      // Non-fatal preference persistence
    }
  }

  async function ensureGamePath() {
    if (gfxState.gamePath) return gfxState.gamePath;
    try {
      const found = await invoke('find_game');
      if (found && found.deadlock) {
        gfxState.gamePath = found.deadlock;
        updateGamePathDisplays(found.deadlock);
        return found.deadlock;
      }
    } catch (_) {}
    openModal('game-path-modal');
    toast('Locate your Deadlock install folder first.', 'warning');
    return null;
  }

  async function ensureModProgressListener() {
    if (gfxState.progressUnlisten) return;
    const listen = window.__TAURI__ && window.__TAURI__.event && window.__TAURI__.event.listen;
    if (typeof listen !== 'function') return;
    try {
      gfxState.progressUnlisten = await listen(MOD_DOWNLOAD_EVENT, (ev) => {
        const p = ev && ev.payload;
        if (!p) return;
        const pct = Number.isFinite(p.percent) ? p.percent : 0;
        const name = p.display_name_en || p.filename || 'mod';
        if (p.status === 'downloading') {
          setStepLog(`Downloading ${name}… ${pct}% (${p.speed_kbps || 0} KB/s)`);
        } else if (p.status === 'verifying') {
          setStepLog(`Verifying ${name} SHA-256…`);
        } else if (p.status === 'error') {
          setStepLog(`Download failed: ${name}`, 'err');
        }
      });
    } catch (_) {}
  }

  async function applyGraphicsOptimization() {
    if (gfxState.applying) return;
    const gamePath = await ensureGamePath();
    if (!gamePath) return;

    let preset;
    try {
      await ensureCatalogLoaded();
      preset = getActivePreset();
    } catch (err) {
      toast(`Failed to load graphics catalog: ${cleanErr(err)}`, 'error');
      setStepLog(`Catalog error: ${cleanErr(err)}`, 'err');
      return;
    }
    if (!preset) {
      toast('No graphics preset selected.', 'error');
      return;
    }

    gfxState.applying = true;
    const applyBtn = $('btn-apply-gfx');
    const drApplyBtn = $('btn-dr-apply');
    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.dataset.orig = applyBtn.textContent;
      applyBtn.textContent = 'Applying…';
    }
    if (drApplyBtn) drApplyBtn.disabled = true;
    setStepLog(`Applying ${preset.name} (Level ${gfxState.activeLevel})…`);
    await ensureModProgressListener();

    try {
      const entries = resolvePresetEntries(preset);
      const rawVs = preset.videoSettings || preset.video_settings || [];
      const videoSettings = rawVs
        .filter((v) => v && v.key !== undefined && v.value !== undefined)
        .map((v) => ({ key: String(v.key), value: String(v.value) }));

      const req = {
        level: gfxState.activeLevel,
        preset_id: preset.id,
        preset_name: preset.name,
        entries,
        video_settings: videoSettings,
        include_engine_sections: !!gfxState.includeEngineSections,
        fov: Number(gfxState.fov) || 90,
        aspect_ratio: String(gfxState.aspectRatio || '2.15'),
        aspect_ratio_enabled: !!gfxState.aspectRatioEnabled,
        fps_limit: String(gfxState.fpsLimit || 'DEFAULT'),
        cloth_sim_stop: false,
        ragdoll_fade: false,
        better_breakables: !!gfxState.betterBreakables,
        higher_brightness: !!gfxState.higherBrightness,
        reduce_clutter: !!gfxState.reduceClutter,
        hero_potato: !!gfxState.heroPotato,
        deadlock_path: gamePath,
      };

      const log = await invoke('apply_perf_optimization_cmd', { req });
      const stepsDone = Array.isArray(log) ? log.filter((l) => !l.skipped).length : 0;
      const last = Array.isArray(log) && log.length > 0 ? log[log.length - 1] : null;
      const summary = last ? `Applied (${stepsDone} steps) — ${last.step}: ${last.detail}` : `Applied ${preset.name}`;
      setStepLog(summary, 'ok');
      toast(`Applied ${preset.name} to Deadlock (${stepsDone} steps).`, 'success');

      await savePrefsPatch({
        last_path: gamePath,
        fov: Number(gfxState.fov) || 90,
        aspect_ratio: String(gfxState.aspectRatio || '2.15'),
        aspect_ratio_enabled: !!gfxState.aspectRatioEnabled,
        better_breakables: !!gfxState.betterBreakables,
        higher_brightness: !!gfxState.higherBrightness,
        reduce_clutter: !!gfxState.reduceClutter,
        hero_potato: !!gfxState.heroPotato,
        fps_max: gfxState.fpsLimit === 'DEFAULT' ? -1 : parseInt(gfxState.fpsLimit, 10),
      });
    } catch (err) {
      const msg = cleanErr(err);
      setStepLog(msg, 'err');
      toast(msg, 'error');
    } finally {
      gfxState.applying = false;
      if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.textContent = applyBtn.dataset.orig || 'Apply to Deadlock';
      }
      if (drApplyBtn) drApplyBtn.disabled = false;
    }
  }

  // ---- Details & Tweaks Drawer ----
  function getDrawerCameraSwitches() {
    const out = [];
    document.querySelectorAll('#dr-pane-camera .inset-row').forEach((row) => {
      const mono = row.querySelector('.mono-xs');
      const sw = row.querySelector('.sw');
      if (!mono || !sw) return;
      const raw = mono.textContent.trim().split(/\s+/);
      const key = raw[0].toLowerCase();
      const onVal = raw[1] !== undefined ? raw[1] : 'true';
      const offVal = onVal === '0' ? '1' : (onVal === '1' ? '0' : 'false');
      out.push({ key, onVal, offVal, sw });
    });
    return out;
  }

  function syncCameraSwitchesFromPreset(preset) {
    const entryMap = {};
    for (const e of (preset?.entries || [])) {
      if (e.path && e.path.length >= 2) {
        entryMap[e.path[1].toLowerCase()] = String(e.value ?? '');
      }
    }
    for (const item of getDrawerCameraSwitches()) {
      const cur = Object.prototype.hasOwnProperty.call(gfxState.userOverrides, item.key)
        ? String(gfxState.userOverrides[item.key])
        : (entryMap[item.key] !== undefined ? entryMap[item.key] : item.onVal);
      const isOn = cur.toLowerCase() === item.onVal.toLowerCase();
      item.sw.classList.toggle('on', isOn);
    }
  }

  function getTunableConvars(preset) {
    if (!gfxState.catalog) return [];
    const presetVals = {};
    for (const e of (preset?.entries || [])) {
      if (e.path && e.path.length >= 2) {
        presetVals[e.path[1].toLowerCase()] = String(e.value ?? '');
      }
    }
    const keys = new Map();
    for (const pr of (gfxState.catalog.presets || [])) {
      for (const e of (pr.entries || [])) {
        if (!e.path || e.path.length < 2) continue;
        const k = e.path[1].toLowerCase();
        if (k.startsWith('/')) continue;
        const meta = gfxState.convarMap[k] || { name: e.path[1], default: 'default' };
        if (meta.status === 'blocked' || meta.status === 'notConvar' || (meta.flags && meta.flags.includes('gameinfo_cannot_override'))) continue;
        if (!keys.has(k)) keys.set(k, { key: k, name: meta.name || e.path[1], meta });
      }
    }
    for (const kRaw of Object.keys(gfxState.userOverrides)) {
      const k = kRaw.toLowerCase();
      if (!keys.has(k)) {
        const meta = gfxState.convarMap[k] || { name: kRaw, default: 'default' };
        keys.set(k, { key: k, name: meta.name || kRaw, meta });
      }
    }

    const list = [];
    for (const item of keys.values()) {
      const meta = item.meta || {};
      const defaultVal = meta.default !== undefined ? String(meta.default) : 'default';
      const isOverridden = Object.prototype.hasOwnProperty.call(gfxState.userOverrides, item.key);
      const currentVal = isOverridden
        ? String(gfxState.userOverrides[item.key])
        : (presetVals[item.key] !== undefined ? presetVals[item.key] : (defaultVal !== 'default' ? defaultVal : ''));
      const isDiff = currentVal !== '' && defaultVal !== 'default' && currentVal.toLowerCase() !== defaultVal.toLowerCase();
      const isBool = meta.kind === 'bool' ||
        currentVal.toLowerCase() === 'true' || currentVal.toLowerCase() === 'false' ||
        defaultVal.toLowerCase() === 'true' || defaultVal.toLowerCase() === 'false';
      const desc = meta.description || meta.label || meta.help || '';
      list.push({ key: item.key, name: item.name, meta, defaultVal, currentVal, isOverridden, isDiff, isBool, desc });
    }
    list.sort((a, b) => a.key.localeCompare(b.key));
    return list;
  }

  function renderCategoryBars(preset) {
    const container = $('dr-cat-bars');
    if (!container || !gfxState.catalog) return;
    const catCounts = {};
    for (const e of (preset?.entries || [])) {
      if (!e.path || e.path.length < 2) continue;
      const k = e.path[1].toLowerCase();
      const meta = gfxState.convarMap[k];
      const cat = (meta && meta.category) ? meta.category : 'other';
      catCounts[cat] = (catCounts[cat] || 0) + 1;
    }
    const cats = (gfxState.catalog.categories || []).slice();
    cats.sort((a, b) => (catCounts[b.id] || 0) - (catCounts[a.id] || 0));
    const maxCount = Math.max(1, ...Object.values(catCounts));

    container.innerHTML = '';
    for (const c of cats) {
      const n = catCounts[c.id] || 0;
      const pct = Math.round((n / maxCount) * 100);
      const row = document.createElement('div');
      row.className = 'cat-bar-row';
      row.innerHTML = `
        <div class="row-between">
          <span class="strong-xs">${esc(c.label || c.id)}</span>
          <span class="mono-xs muted-xs tabular">${n}</span>
        </div>
        <div class="prog-track sm"><div class="prog-fill" style="width:${pct}%"></div></div>
      `;
      container.appendChild(row);
    }
  }

  function updateConvarEditorCounters(allItems) {
    const cAll = $('cv-cnt-all');
    const cDiff = $('cv-cnt-diff');
    const cOvr = $('cv-cnt-ovr');
    if (cAll) cAll.textContent = String(allItems.length);
    if (cDiff) cDiff.textContent = String(allItems.filter((x) => x.isDiff).length);
    if (cOvr) cOvr.textContent = String(Object.keys(gfxState.userOverrides).length);
  }

  function renderConvarEditor(preset) {
    const listEl = $('dr-cv-list');
    if (!listEl || !gfxState.catalog) return;

    const allItems = getTunableConvars(preset);
    updateConvarEditorCounters(allItems);

    let filtered = allItems;
    if (gfxState.editorFilter === 'differs') filtered = filtered.filter((x) => x.isDiff);
    else if (gfxState.editorFilter === 'overridden') filtered = filtered.filter((x) => x.isOverridden);

    const q = (gfxState.editorSearch || '').trim().toLowerCase();
    if (q) {
      filtered = filtered.filter((x) => x.key.includes(q) || x.desc.toLowerCase().includes(q));
    }

    listEl.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted-xs center-pad';
      empty.textContent = gfxState.editorFilter === 'overridden'
        ? 'No convars overridden yet. Edit any value to override.'
        : 'No matching convars found.';
      listEl.appendChild(empty);
      return;
    }

    const slice = filtered.slice(0, gfxState.editorLimit);
    const frag = document.createDocumentFragment();
    for (const item of slice) {
      const row = document.createElement('div');
      row.className = 'cv-row';
      row.dataset.cvarRow = item.key;

      const left = document.createElement('div');
      left.className = 'min-w-0 flex-1';
      left.innerHTML = `
        <div class="row-gap-sm min-w-0">
          <code class="mono-xs text-hi truncate" title="${esc(item.key)}">${esc(item.key)}</code>
          ${item.isOverridden ? '<span class="badge-amber">OVR</span>' : (item.isDiff ? '<span class="dot dot-blue" title="Differs from default"></span>' : '')}
        </div>
        <div class="muted-xs truncate" title="${esc(item.desc || ('Default: ' + item.defaultVal))}">def: ${esc(item.defaultVal)}${item.desc ? ' · ' + esc(item.desc) : ''}</div>
      `;

      const right = document.createElement('div');
      right.className = 'row-gap-sm';
      if (item.isBool) {
        const isTrue = String(item.currentVal).toLowerCase() === 'true' || String(item.currentVal) === '1';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `btn btn-xs ${isTrue ? 'btn-primary' : ''}`;
        btn.style.minWidth = '54px';
        btn.textContent = isTrue ? 'true' : 'false';
        btn.addEventListener('click', () => {
          const next = isTrue ? 'false' : 'true';
          gfxState.userOverrides[item.key] = next;
          renderConvarEditor(preset);
          syncCameraSwitchesFromPreset(preset);
        });
        right.appendChild(btn);
      } else {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'field mono-xs tabular';
        inp.style.width = '78px';
        inp.style.height = '26px';
        inp.style.textAlign = 'center';
        inp.value = item.currentVal;
        inp.addEventListener('change', () => {
          gfxState.userOverrides[item.key] = inp.value.trim();
          updateConvarEditorCounters(getTunableConvars(preset));
          row.querySelector('.badge-amber')?.remove();
          if (!row.querySelector('.badge-amber')) {
            const nameRow = left.querySelector('.row-gap-sm');
            if (nameRow) {
              const badge = document.createElement('span');
              badge.className = 'badge-amber';
              badge.textContent = 'OVR';
              nameRow.appendChild(badge);
            }
          }
        });
        right.appendChild(inp);
      }

      if (item.isOverridden) {
        const rst = document.createElement('button');
        rst.type = 'button';
        rst.className = 'ic-btn';
        rst.style.width = '22px';
        rst.style.height = '22px';
        rst.title = 'Revert override';
        rst.textContent = '×';
        rst.addEventListener('click', () => {
          delete gfxState.userOverrides[item.key];
          renderConvarEditor(preset);
          syncCameraSwitchesFromPreset(preset);
        });
        right.appendChild(rst);
      }

      row.appendChild(left);
      row.appendChild(right);
      frag.appendChild(row);
    }
    listEl.appendChild(frag);

    if (filtered.length > gfxState.editorLimit) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'btn btn-sm w-full';
      more.textContent = `Show more (${filtered.length - gfxState.editorLimit} remaining)`;
      more.addEventListener('click', () => {
        gfxState.editorLimit += 120;
        renderConvarEditor(preset);
      });
      listEl.appendChild(more);
    }
  }

  async function openPerfDrawer() {
    const drawer = $('perf-drawer');
    if (!drawer) return;
    drawer.classList.remove('hidden');
    try {
      await ensureCatalogLoaded();
    } catch (err) {
      toast(`Could not load catalog.json: ${cleanErr(err)}`, 'error');
      return;
    }
    const preset = getActivePreset();
    if (!preset) return;
    updatePresetStatPills(preset);
    renderCategoryBars(preset);
    syncCameraSwitchesFromPreset(preset);
    renderConvarEditor(preset);
  }

  function bindGraphicsDomain() {
    // Assign data-mod attributes to the 3 Visual & HUD Mod switches in order
    const modKeys = ['better_breakables', 'higher_brightness', 'reduce_clutter'];
    const modSwitches = document.querySelectorAll('#pane-graphic .divide-y .sw');
    modSwitches.forEach((sw, idx) => {
      if (modKeys[idx]) sw.dataset.mod = modKeys[idx];
      sw.addEventListener('click', () => {
        const next = !sw.classList.contains('on');
        sw.classList.toggle('on', next);
        if (sw.dataset.mod === 'better_breakables') gfxState.betterBreakables = next;
        else if (sw.dataset.mod === 'higher_brightness') gfxState.higherBrightness = next;
        else if (sw.dataset.mod === 'reduce_clutter') gfxState.reduceClutter = next;
      });
    });

    // Level cards (1-3)
    const lvlCards = Array.from(document.querySelectorAll('#gfx-levels .lvl-card[data-lvl]'));
    lvlCards.forEach((card) => {
      const pick = () => {
        gfxState.activeLevel = Number(card.dataset.lvl) || 2;
        syncGraphicsControlsFromState();
      };
      card.addEventListener('click', pick);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pick();
        }
      });
    });

    // Hero potato checkbox (bound without inline onclick so strict CSP passes)
    const heroLbl = $('lbl-hero-potato');
    if (heroLbl) heroLbl.addEventListener('click', (e) => e.stopPropagation());
    const heroChk = $('sw-hero-potato');
    if (heroChk) {
      heroChk.addEventListener('change', () => {
        gfxState.heroPotato = !!heroChk.checked;
        if (gfxState.heroPotato && gfxState.activeLevel < 3) {
          gfxState.activeLevel = 3;
          syncGraphicsControlsFromState();
        }
      });
    }

    // Preset select
    const presetSel = $('perf-preset-select');
    if (presetSel) {
      presetSel.addEventListener('change', async () => {
        gfxState.activePresetId = presetSel.value;
        try {
          await ensureCatalogLoaded();
        } catch (_) {}
        const preset = getActivePreset();
        if (preset) {
          updatePresetStatPills(preset);
          syncGraphicsControlsFromState();
          const dr = $('perf-drawer');
          if (dr && !dr.classList.contains('hidden')) {
            renderCategoryBars(preset);
            syncCameraSwitchesFromPreset(preset);
            renderConvarEditor(preset);
          }
        }
      });
    }

    // FOV slider & apply button
    const fovSl = $('fov-sl');
    const fovVal = $('fov-val');
    if (fovSl) {
      fovSl.addEventListener('input', () => {
        gfxState.fov = Number(fovSl.value) || 90;
        if (fovVal) fovVal.textContent = `${gfxState.fov}°`;
      });
    }
    const btnFov = $('btn-apply-fov');
    if (btnFov) {
      btnFov.addEventListener('click', async () => {
        const gamePath = await ensureGamePath();
        if (!gamePath) return;
        btnFov.disabled = true;
        try {
          const msg = await invoke('apply_fov_only_cmd', {
            path: gamePath,
            fov: Number(gfxState.fov) || 90,
            aspectRatio: String(gfxState.aspectRatio || '2.15'),
            aspectRatioEnabled: !!gfxState.aspectRatioEnabled,
          });
          setStepLog(msg || `Applied FOV ${gfxState.fov}°`, 'ok');
          toast(msg || `FOV ${gfxState.fov}° applied.`, 'success');
          await savePrefsPatch({
            last_path: gamePath,
            fov: Number(gfxState.fov) || 90,
            aspect_ratio: String(gfxState.aspectRatio || '2.15'),
            aspect_ratio_enabled: !!gfxState.aspectRatioEnabled,
          });
        } catch (err) {
          const msg = cleanErr(err);
          setStepLog(msg, 'err');
          toast(msg, 'error');
        } finally {
          btnFov.disabled = false;
        }
      });
    }

    // Aspect ratio switch & sliders
    const arSw = $('sw-ar-enable');
    const arIn = $('ar-in');
    const arSl = $('ar-sl');
    if (arSw) {
      arSw.addEventListener('click', () => {
        gfxState.aspectRatioEnabled = !gfxState.aspectRatioEnabled;
        syncGraphicsControlsFromState();
      });
    }
    if (arSl) {
      arSl.addEventListener('input', () => {
        const v = clamp(parseFloat(arSl.value) || 2.15, 1.33, 3.20).toFixed(2);
        gfxState.aspectRatio = v;
        if (arIn) arIn.value = v;
      });
    }
    if (arIn) {
      arIn.addEventListener('change', () => {
        const v = clamp(parseFloat(arIn.value) || 2.15, 1.33, 3.20).toFixed(2);
        gfxState.aspectRatio = v;
        arIn.value = v;
        if (arSl) arSl.value = v;
      });
    }

    // FPS strip & apply button
    const fpsPills = Array.from(document.querySelectorAll('#fps-group .fps-pill[data-fps]'));
    fpsPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        setActiveInGroup(fpsPills, pill);
        gfxState.fpsLimit = pill.dataset.fps || 'DEFAULT';
      });
    });
    const btnFps = $('btn-apply-fps');
    if (btnFps) {
      btnFps.addEventListener('click', async () => {
        const gamePath = await ensureGamePath();
        if (!gamePath) return;
        btnFps.disabled = true;
        try {
          const msg = await invoke('apply_fps_only_cmd', {
            path: gamePath,
            fpsLimit: String(gfxState.fpsLimit || 'DEFAULT'),
          });
          setStepLog(msg || `FPS limit updated (${gfxState.fpsLimit})`, 'ok');
          toast(msg || `FPS limit set to ${gfxState.fpsLimit}.`, 'success');
          await savePrefsPatch({
            last_path: gamePath,
            fps_max: gfxState.fpsLimit === 'DEFAULT' ? -1 : parseInt(gfxState.fpsLimit, 10),
          });
        } catch (err) {
          const msg = cleanErr(err);
          setStepLog(msg, 'err');
          toast(msg, 'error');
        } finally {
          btnFps.disabled = false;
        }
      });
    }

    // Main Apply button
    const btnApply = $('btn-apply-gfx');
    if (btnApply) btnApply.addEventListener('click', applyGraphicsOptimization);

    // Details & Tweaks drawer openers
    document.querySelectorAll('.btn-open-perf').forEach((btn) => {
      btn.addEventListener('click', openPerfDrawer);
    });
    document.querySelectorAll('[data-close="perf-drawer"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dr = $('perf-drawer');
        if (dr) dr.classList.add('hidden');
      });
    });

    // Drawer subtabs
    const drTabs = Array.from(document.querySelectorAll('#dr-tabs [data-dr-tab]'));
    drTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        setActiveInGroup(drTabs, tab);
        const which = tab.dataset.drTab;
        $('dr-pane-overview')?.classList.toggle('hidden', which !== 'overview');
        $('dr-pane-camera')?.classList.toggle('hidden', which !== 'camera');
        $('dr-pane-editor')?.classList.toggle('hidden', which !== 'editor');
      });
    });

    // Camera & Vision switches
    for (const item of getDrawerCameraSwitches()) {
      item.sw.addEventListener('click', () => {
        const nextOn = !item.sw.classList.contains('on');
        item.sw.classList.toggle('on', nextOn);
        gfxState.userOverrides[item.key] = nextOn ? item.onVal : item.offVal;
        const preset = getActivePreset();
        if (preset) renderConvarEditor(preset);
      });
    }

    // ConVar Editor search & filter chips
    const cvSearch = $('dr-cv-search');
    if (cvSearch) {
      cvSearch.addEventListener('input', () => {
        gfxState.editorSearch = cvSearch.value;
        gfxState.editorLimit = 100;
        const preset = getActivePreset();
        if (preset) renderConvarEditor(preset);
      });
    }
    const cvChips = Array.from(document.querySelectorAll('#dr-cv-chips [data-cv-filter]'));
    cvChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        setActiveInGroup(cvChips, chip);
        gfxState.editorFilter = chip.dataset.cvFilter || 'all';
        gfxState.editorLimit = 100;
        const preset = getActivePreset();
        if (preset) renderConvarEditor(preset);
      });
    });

    // Drawer Apply / Reset
    const btnDrApply = $('btn-dr-apply');
    if (btnDrApply) {
      btnDrApply.addEventListener('click', () => {
        $('perf-drawer')?.classList.add('hidden');
        applyGraphicsOptimization();
      });
    }
    const btnDrReset = $('btn-dr-reset');
    if (btnDrReset) {
      btnDrReset.addEventListener('click', () => {
        gfxState.userOverrides = {};
        const preset = getActivePreset();
        if (preset) {
          syncCameraSwitchesFromPreset(preset);
          renderConvarEditor(preset);
        }
        toast('Cleared all custom ConVar overrides.', 'success');
      });
    }
  }

  // ========================================================================
  // 2. LATENCY & VALVE SDR CLUSTER ROUTING (#pane-latency)
  // ========================================================================
  function loadCustomLatPresets() {
    try {
      const raw = localStorage.getItem(CUSTOM_LAT_PRESETS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveCustomLatPresets(list) {
    try {
      localStorage.setItem(CUSTOM_LAT_PRESETS_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  function refreshLatPresetSelect() {
    const sel = $('preset-select');
    const delBtn = $('btn-del-preset');
    if (!sel) return;
    const customs = loadCustomLatPresets();
    const cur = latState.activePresetId || 'all_open';

    sel.innerHTML = '';
    for (const [id, def] of Object.entries(BUILTIN_LAT_PRESETS)) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = def.label;
      if (id === cur) opt.selected = true;
      sel.appendChild(opt);
    }
    if (customs.length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = 'Saved Layouts';
      for (const cp of customs) {
        const opt = document.createElement('option');
        opt.value = cp.id;
        opt.textContent = `★ ${cp.name}`;
        if (cp.id === cur) opt.selected = true;
        grp.appendChild(opt);
      }
      sel.appendChild(grp);
    }
    const isCustom = customs.some((x) => x.id === cur);
    if (delBtn) delBtn.classList.toggle('hidden', !isCustom);
  }

  function setLatProgress(visible, label, pct) {
    const wrap = $('lat-progress-wrap');
    const lbl = $('lat-prog-lbl');
    const pctEl = $('lat-prog-pct');
    const fill = $('lat-prog-fill');
    if (!wrap) return;
    wrap.classList.toggle('hidden', !visible);
    if (!visible) return;
    const clamped = clamp(Math.round(pct || 0), 0, 100);
    if (lbl && label) lbl.textContent = label;
    if (pctEl) pctEl.textContent = `${clamped}%`;
    if (fill) fill.style.width = `${clamped}%`;
  }

  function promptRestartAsAdmin(message) {
    showConfirm(
      'Administrator Required',
      message,
      async () => {
        try {
          await invoke('restart_as_admin');
        } catch (err) {
          toast(cleanErr(err), 'error');
        }
      },
      { confirmLabel: 'Restart as Admin' }
    );
  }

  async function requireAdminForFirewall() {
    try {
      const elevated = await invoke('check_admin_status');
      latState.isAdmin = !!elevated;
      if (elevated) return true;
    } catch (_) {
      return true;
    }
    promptRestartAsAdmin('Windows Firewall relay blocking requires Administrator privileges. Restart DeadlockPersian Voice Studio as Administrator now?');
    return false;
  }

  function renderLatencyView() {
    const clusters = latState.clusters || [];
    const grid = $('cluster-grid');
    if (!grid) return;

    grid.innerHTML = '';
    if (clusters.length === 0) {
      grid.innerHTML = `<div class="muted-xs col-span-full center-pad">${latState.loading ? 'Loading Valve SDR relays…' : 'No Valve SDR relays available.'}</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const c of clusters) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `cluster-card ${c.is_blocked ? 'is-blocked' : ''}`;
      card.dataset.cid = c.id;
      const ping = Number(c.avg_ms ?? c.ping_ms);
      const hasPing = Number.isFinite(ping) && ping > 0;
      const pingTone = !hasPing ? 'muted-xs' : (ping <= 70 ? 'text-green' : (ping <= 120 ? 'text-amber' : 'text-danger'));
      const jit = Number.isFinite(Number(c.jitter_ms)) && Number(c.jitter_ms) > 0 ? ` ±${Math.round(Number(c.jitter_ms))}ms` : '';
      card.innerHTML = `
        <div class="cluster-main">
          <span class="cluster-led" aria-hidden="true"></span>
          <div class="min-w-0">
            <div class="strong-sm truncate">${esc(c.name)}</div>
            <div class="cluster-sub truncate"><span>${esc(c.region_name || c.region)}</span><span>·</span><span class="mono-xs">${esc(c.id.toUpperCase())}</span></div>
          </div>
        </div>
        <div class="cluster-right">
          <span class="cluster-ping ${pingTone}">${hasPing ? Math.round(ping) + ' ms' : '—'}</span>
          <span class="cluster-state tabular">${c.is_blocked ? 'Blocked' : (jit ? jit.trim() : 'Open')}</span>
        </div>
      `;
      card.addEventListener('click', () => toggleCluster(c));
      frag.appendChild(card);
    }
    grid.appendChild(frag);
  }

  async function ensureClustersLoaded(force) {
    if (latState.loading) return;
    if (latState.loaded && !force) return;
    latState.loading = true;
    renderLatencyView();
    try {
      const list = await invoke('get_valve_clusters');
      latState.clusters = Array.isArray(list) ? list : [];
      latState.loaded = true;
    } catch (err) {
      toast(`Failed to load Valve clusters: ${cleanErr(err)}`, 'error');
    } finally {
      latState.loading = false;
      renderLatencyView();
    }
  }

  async function toggleCluster(c) {
    if (latState.busy) return;
    if (!(await requireAdminForFirewall())) return;
    const nextBlocked = !c.is_blocked;
    try {
      await invoke('toggle_cluster_block', { id: c.id, blocked: nextBlocked });
      c.is_blocked = nextBlocked;
      renderLatencyView();
      toast(`${c.name} ${nextBlocked ? 'blocked' : 'opened'}.`, 'success');
    } catch (err) {
      toast(cleanErr(err), 'error');
    }
  }

  async function runQuickPing() {
    if (latState.busy) return null;
    latState.busy = true;
    setLatProgress(true, 'Measuring Valve SDR relay latency…', 35);
    try {
      const res = await invoke('ping_valve_clusters');
      if (Array.isArray(res)) {
        latState.clusters = res;
        latState.loaded = true;
      }
      setLatProgress(true, 'Ping scan complete.', 100);
      renderLatencyView();
      setTimeout(() => setLatProgress(false), 600);
      return latState.clusters;
    } catch (err) {
      setLatProgress(false);
      toast(`Quick test failed: ${cleanErr(err)}`, 'error');
      return null;
    } finally {
      latState.busy = false;
    }
  }

  async function runDeepBenchmark() {
    if (latState.busy) return;
    latState.busy = true;
    const duration = 30;
    const start = Date.now();
    setLatProgress(true, 'Deep Test running (30s multi-packet)…', 5);
    const timer = setInterval(() => {
      const elapsed = (Date.now() - start) / 1000;
      const pct = Math.min(95, Math.round((elapsed / duration) * 95) + 3);
      setLatProgress(true, `Deep Test running (${Math.max(0, Math.ceil(duration - elapsed))}s left)…`, pct);
    }, 500);
    try {
      const res = await invoke('deep_benchmark_clusters_cmd', { durationSecs: duration });
      clearInterval(timer);
      if (Array.isArray(res)) {
        latState.clusters = res;
        latState.loaded = true;
      }
      setLatProgress(true, 'Deep benchmark complete.', 100);
      renderLatencyView();
      toast('Deep latency benchmark completed.', 'success');
      setTimeout(() => setLatProgress(false), 800);
    } catch (err) {
      clearInterval(timer);
      setLatProgress(false);
      toast(`Deep benchmark failed: ${cleanErr(err)}`, 'error');
    } finally {
      latState.busy = false;
    }
  }

  async function applyTop5Optimal() {
    if (!(await requireAdminForFirewall())) return;
    let clusters = latState.clusters;
    const hasPing = clusters.some((c) => Number(c.avg_ms ?? c.ping_ms) > 0);
    if (!hasPing) {
      clusters = await runQuickPing();
      if (!clusters) return;
    }
    const top5Ids = getOptimalClusterIds(clusters, 5);
    if (top5Ids.length === 0) {
      toast('No reachable clusters found.', 'warning');
      return;
    }
    setLatProgress(true, 'Applying top 5 low-latency relays…', 85);
    try {
      await invoke('apply_top5_clusters', { top5Ids });
      const topSet = new Set(top5Ids);
      latState.clusters.forEach((c) => { c.is_blocked = !topSet.has(c.id); });
      latState.activePresetId = 'top5';
      refreshLatPresetSelect();
      renderLatencyView();
      setLatProgress(true, 'Optimized to top 5 relays.', 100);
      toast(`Optimized routing: keeping ${top5Ids.length} lowest-latency servers open.`, 'success');
      setTimeout(() => setLatProgress(false), 700);
    } catch (err) {
      setLatProgress(false);
      toast(cleanErr(err), 'error');
    }
  }

  async function smartOptimizeLatency() {
    if (latState.busy) return;
    switchTab('latency');
    if (!(await requireAdminForFirewall())) return;
    const clusters = await runQuickPing();
    if (!clusters) return;
    await applyTop5Optimal();
  }

  async function openAllClusters() {
    if (latState.busy) return;
    if (!(await requireAdminForFirewall())) return;
    try {
      await invoke('unblock_all_clusters');
      latState.clusters.forEach((c) => { c.is_blocked = false; });
      latState.activePresetId = 'all_open';
      refreshLatPresetSelect();
      renderLatencyView();
      toast('All Valve SDR relays are now open.', 'success');
    } catch (err) {
      toast(cleanErr(err), 'error');
    }
  }

  async function applyLatPresetById(presetId) {
    if (!(await requireAdminForFirewall())) return;
    await ensureClustersLoaded(false);
    const clusters = latState.clusters;
    let blockedIds = [];
    let label = presetId;
    if (BUILTIN_LAT_PRESETS[presetId]) {
      blockedIds = BUILTIN_LAT_PRESETS[presetId].getBlockedIds(clusters);
      label = BUILTIN_LAT_PRESETS[presetId].label;
    } else {
      const custom = loadCustomLatPresets().find((x) => x.id === presetId);
      if (!custom) return;
      blockedIds = Array.isArray(custom.blocked_ids) ? custom.blocked_ids : [];
      label = custom.name;
    }
    try {
      if (blockedIds.length === 0) {
        await invoke('unblock_all_clusters');
      } else {
        await invoke('apply_cluster_preset_cmd', { blockedIds });
      }
      const blkSet = new Set(blockedIds);
      latState.clusters.forEach((c) => { c.is_blocked = blkSet.has(c.id); });
      latState.activePresetId = presetId;
      refreshLatPresetSelect();
      renderLatencyView();
      toast(`Applied preset: ${label}`, 'success');
    } catch (err) {
      toast(cleanErr(err), 'error');
    }
  }

  function bindLatencyDomain() {
    refreshLatPresetSelect();

    $('btn-smart-opt')?.addEventListener('click', smartOptimizeLatency);
    $('btn-quick-bench')?.addEventListener('click', async () => {
      const res = await runQuickPing();
      if (res) toast(`Measured ${res.length} Valve SDR relays.`, 'success');
    });
    $('btn-deep-bench')?.addEventListener('click', runDeepBenchmark);
    $('btn-revert-net')?.addEventListener('click', openAllClusters);
    $('btn-open-all')?.addEventListener('click', openAllClusters);
    $('btn-top5')?.addEventListener('click', applyTop5Optimal);
    $('btn-eu-only')?.addEventListener('click', () => applyLatPresetById('eu_only'));
  }

  // ========================================================================
  // 3. LAN & DEDICATED LOBBIES (#pane-lan)
  // ========================================================================
  function getLanInputs() {
    const vipHost = $('vip-host-pane');
    const vipJoin = $('vip-join-pane');
    const dirHost = $('dir-host-pane');
    const dirJoin = $('dir-join-pane');
    const sessHost = $('sess-host-view');

    const vipHostSelects = vipHost ? Array.from(vipHost.querySelectorAll('select')) : [];
    const maxSel = vipHostSelects.find((s) => s.id !== 'vip-host-mod' && Array.from(s.options).some((o) => o.value === '12'));
    const connSel = vipHostSelects.find((s) => Array.from(s.options).some((o) => o.value === 'wintun' || o.value === 'relay'));

    return {
      vipHostName: vipHost?.querySelector('input[maxlength="16"]') || null,
      vipHostMod: $('vip-host-mod'),
      vipHostRoomName: vipHost?.querySelector('input[maxlength="32"]') || null,
      vipHostMaxPlayers: maxSel || null,
      vipHostConnMode: connSel || null,
      vipHasPw: $('vip-has-pw'),
      vipPw: $('vip-pw-in'),
      vipHidden: vipHost?.querySelector('.col-span-full input[type="checkbox"]') || null,

      vipJoinName: vipJoin?.querySelector('input[maxlength="16"]') || null,
      vipJoinCode: vipJoin?.querySelector('input.mono-sm') || null,
      vipJoinPw: vipJoin?.querySelector('input[type="password"]') || null,

      dirHostName: dirHost?.querySelector('input[maxlength="16"]') || null,
      dirHostMod: $('dir-host-mod') || dirHost?.querySelector('select:not(#dir-ip-sel)') || null,
      dirIpSel: $('dir-ip-sel'),
      dirIpCustom: $('dir-ip-custom'),
      dirHostPort: dirHost?.querySelector('input[type="number"]') || null,

      dirJoinName: dirJoin?.querySelector('input[maxlength="16"]') || null,
      dirJoinAddr: dirJoin?.querySelector('input.mono-sm') || null,

      sessMap: sessHost?.querySelector('input.mono-xs:not(#vc-in)') || null,
      sessMaxPlayers: sessHost?.querySelector('input[type="number"]') || null,
      sessRosterPill: sessHost?.querySelector('.stat-pill') || null,
    };
  }

  function prefillLanNicknames() {
    const nick = getNickname();
    if (!nick || nick === 'Player') return;
    const f = getLanInputs();
    [f.vipHostName, f.vipJoinName, f.dirHostName, f.dirJoinName].forEach((el) => {
      if (el && !el.value.trim()) {
        el.value = nick.slice(0, 16);
      }
    });
  }

  async function refreshLocalIps() {
    const sel = $('dir-ip-sel');
    if (!sel) return;
    try {
      const ips = await invoke('get_lan_local_ips');
      lanState.localIps = Array.isArray(ips) ? ips : [];
      const prev = sel.value;
      sel.innerHTML = '';
      const allOpt = document.createElement('option');
      allOpt.value = '0.0.0.0';
      allOpt.textContent = '0.0.0.0 (All Adapters)';
      sel.appendChild(allOpt);
      for (const item of lanState.localIps) {
        const opt = document.createElement('option');
        opt.value = item.ip;
        opt.textContent = `${item.ip} (${item.interface_name || 'Adapter'})`;
        sel.appendChild(opt);
      }
      const custOpt = document.createElement('option');
      custOpt.value = 'custom';
      custOpt.textContent = 'Custom IP...';
      sel.appendChild(custOpt);
      if (prev && Array.from(sel.options).some((o) => o.value === prev)) {
        sel.value = prev;
      }
    } catch (err) {
      toast(`Could not list network adapters: ${cleanErr(err)}`, 'error');
    }
  }

  async function refreshVipStatus() {
    const badge = $('vip-status-badge');
    const profBadge = $('prof-vip-badge');
    const profSub = $('prof-vip-sub');
    const dlpBadge = $('dlp-link-badge');
    const logoutBtn = $('btn-ts-logout');
    const id = getIdentity();
    const siteLinked = Boolean(id && id.website_linked);
    if (logoutBtn) logoutBtn.classList.toggle('hidden', !siteLinked);
    if (dlpBadge) {
      dlpBadge.className = siteLinked ? 'badge-green' : 'badge-amber';
      dlpBadge.textContent = siteLinked ? 'DLP LINKED' : 'NOT LINKED';
    }
    try {
      const res = await invoke('check_vip_status_cmd', { apiUrl: null, accountToken: null });
      lanState.isVip = !!res.is_vip;
      lanState.vipDays = res.days_remaining;
      if (badge) {
        if (res.error && !res.sign_in_required) {
          badge.className = 'badge-red';
          badge.textContent = 'VPS UPDATE NEEDED';
        } else if (res.sign_in_required) {
          badge.className = 'badge-amber';
          badge.textContent = 'SIGN IN';
        } else if (res.is_vip) {
          badge.className = 'badge-green';
          const days = Number.isFinite(Number(res.days_remaining)) ? ` · ${Math.ceil(res.days_remaining)}d` : '';
          badge.textContent = `VIP ACTIVE${days}`;
        } else {
          badge.className = 'badge-red';
          badge.textContent = 'NO VIP';
        }
      }
      if (profBadge) {
        profBadge.className = (res.error && !res.sign_in_required) ? 'badge-red' : (res.sign_in_required ? 'badge-amber' : (res.is_vip ? 'badge-green' : 'badge-red'));
        profBadge.textContent = (res.error && !res.sign_in_required) ? 'SERVER ERROR' : (res.sign_in_required ? 'SIGN IN REQUIRED' : (res.is_vip ? 'VIP ACTIVE' : 'VIP INACTIVE'));
      }
      if (profSub) {
        if (res.error && !res.sign_in_required) profSub.textContent = cleanErr(res.error);
        else if (res.sign_in_required) profSub.textContent = 'Connect to your DLP account to check or redeem VIP.';
        else if (res.is_vip) {
          profSub.textContent = Number.isFinite(Number(res.days_remaining))
            ? `${Math.ceil(res.days_remaining)} days remaining.`
            : 'VIP active on your DLP account.';
        } else profSub.textContent = 'No active VIP license on this account.';
      }
    } catch (err) {
      lanState.isVip = false;
      if (badge) {
        badge.className = 'badge-red';
        badge.textContent = String(err).includes('SIGN_IN_REQUIRED') ? 'SIGN IN REQUIRED' : 'VIP UNAVAILABLE';
      }
      if (profBadge) {
        profBadge.className = 'badge-red';
        profBadge.textContent = 'UNAVAILABLE';
      }
      if (profSub) profSub.textContent = cleanErr(err);
    }
  }

  async function refreshPublicVipLobbies() {
    const box = $('vip-public-lobbies');
    if (!box) return;
    box.innerHTML = '<div class="muted-xs">Loading public VIP lobbies…</div>';
    try {
      const rooms = await invoke('list_vip_rooms_cmd', { apiUrl: null });
      const list = Array.isArray(rooms) ? rooms : [];
      box.innerHTML = '';
      if (list.length === 0) {
        box.innerHTML = '<div class="muted-xs">No active public VIP lobbies right now.</div>';
        return;
      }
      for (const r of list) {
        const row = document.createElement('div');
        row.className = 'inset-row';
        const title = r.room_name || `${r.host_nickname || 'Host'}'s Lobby`;
        const mod = r.mod_mode || (r.is_modded ? 'modded' : 'vanilla');
        const peers = `${r.peer_count ?? 1} / ${r.max_players ?? 12}`;
        row.innerHTML = `
          <div class="min-w-0">
            <div class="row-gap-sm">
              <strong class="strong-sm truncate">${esc(title)}</strong>
              ${r.has_password ? '<span class="badge-amber">LOCKED</span>' : ''}
              <span class="badge-blue">${esc(mod)}</span>
            </div>
            <div class="muted-xs tabular">Code: ${esc(r.room_code)} · Host: ${esc(r.host_nickname || '—')} · ${esc(peers)}</div>
          </div>
          <button type="button" class="btn btn-sm btn-primary">Join</button>
        `;
        row.querySelector('button').addEventListener('click', () => {
          const f = getLanInputs();
          if (f.vipJoinCode) f.vipJoinCode.value = r.room_code;
          joinVipRoom(r.room_code, r.has_password);
        });
        box.appendChild(row);
      }
    } catch (err) {
      box.innerHTML = `<div class="muted-xs text-danger">${esc(cleanErr(err))}</div>`;
    }
  }

  function modModeLabel(mode) {
    const m = String(mode || '').toLowerCase().trim();
    if (m === 'direct' || m === 'none') return 'Direct';
    return 'DeadWorks';
  }

  async function refreshDeadworksEnv() {
    try {
      const env = await invoke('check_deadworks_env_cmd');
      if (!env) return;
      const setEnv = (id, ok, yes = 'OK', no = 'MISSING') => {
        const el = $(id);
        if (!el) return;
        el.className = ok ? 'badge-green' : 'badge-amber';
        el.textContent = ok ? yes : no;
      };
      setEnv('env-dotnet', Boolean(env.dotnet_ok ?? env.dotnet10));
      setEnv('env-deadworks', Boolean(env.bootstrap_cached));
      setEnv('env-addons', Boolean(env.stat_mod_cached), 'READY', 'ON DEMAND');
    } catch (_) {}
  }

  function enterLanSession(sess) {
    lanState.activeSession = sess;
    $('lan-browser-view')?.classList.add('hidden');
    $('lan-active-session')?.classList.remove('hidden');

    const badge = $('sess-mod-badge');
    if (badge) badge.textContent = modModeLabel(sess.modMode);
    const codeVal = $('sess-code-val');
    if (codeVal) codeVal.textContent = sess.roomCode || 'DIRECT';
    const cmdPill = $('sess-cmd-pill');
    if (cmdPill) cmdPill.textContent = sess.clientConnectCmd || `connect ${sess.connectTarget}`;

    $('sess-host-view')?.classList.toggle('hidden', !sess.isHost);
    $('sess-client-view')?.classList.toggle('hidden', !!sess.isHost);
    if (!sess.isHost) refreshDeadworksEnv();

    // Sync active mode card
    document.querySelectorAll('#sess-mode-cards .mode-card[data-smode]').forEach((card) => {
      card.classList.toggle('active', card.dataset.smode === (sess.modMode || 'vanilla'));
    });
    updateServerControlUi(!!sess.serverRunning);
    startSessionPolling();
  }

  function updateServerControlUi(running) {
    const srvBadge = $('sess-srv-badge');
    const toggleBtn = $('btn-srv-toggle');
    if (srvBadge) {
      srvBadge.textContent = running ? 'RUNNING' : 'STOPPED';
      srvBadge.className = running ? 'badge-green' : 'badge-amber';
    }
    if (toggleBtn) {
      toggleBtn.textContent = running ? 'Stop Dedicated Server' : 'Start Dedicated Server';
      toggleBtn.className = running ? 'btn btn-danger-solid' : 'btn btn-primary';
    }
  }

  function stopSessionPolling() {
    if (lanState.pollTimer) {
      clearInterval(lanState.pollTimer);
      lanState.pollTimer = null;
    }
  }

  function renderSessionRoster(peers, maxPlayers) {
    const box = $('sess-roster');
    const f = getLanInputs();
    const list = Array.isArray(peers) ? peers : [];
    const sess = lanState.activeSession;
    const canMod = Boolean(sess && sess.kind === 'vip' && sess.isHost && sess.roomCode);
    if (f.sessRosterPill) f.sessRosterPill.textContent = `${list.length} / ${maxPlayers || 12}`;
    if (!box) return;
    box.innerHTML = '';
    if (list.length === 0) {
      box.innerHTML = '<div class="muted-xs">No players connected yet.</div>';
      return;
    }
    for (const p of list) {
      const row = document.createElement('div');
      row.className = 'inset-row';
      const peerName = String(p.name || 'Player');
      const showActions = canMod && !p.is_host;
      row.innerHTML = `
        <div class="row-gap-sm min-w-0">
          <span class="dot ${p.online === false ? 'dot-dim' : 'dot-green'}"></span>
          <span class="strong-sm truncate">${esc(peerName)}</span>
          ${p.is_host ? '<span class="badge-amber">HOST</span>' : ''}
          ${p.is_banned ? '<span class="badge-red">BANNED</span>' : ''}
        </div>
        <div class="row-gap-sm">
          <span class="mono-xs muted-xs">${esc(p.ip || '')}</span>
          ${showActions ? (p.is_banned
            ? '<button type="button" class="btn btn-xs" data-peer-act="unban">Unban</button>'
            : '<button type="button" class="btn btn-xs" data-peer-act="kick">Kick</button><button type="button" class="btn btn-danger btn-xs" data-peer-act="ban">Ban</button>') : ''}
        </div>
      `;
      if (showActions) {
        row.querySelector('[data-peer-act="kick"]')?.addEventListener('click', async () => {
          try {
            await invoke('kick_vip_peer_cmd', { apiUrl: null, roomCode: sess.roomCode, peerName, accountToken: null });
            toast(`Kicked ${peerName}.`, 'success');
          } catch (err) { toast(cleanErr(err), 'error'); }
        });
        row.querySelector('[data-peer-act="ban"]')?.addEventListener('click', () => {
          showConfirm('Ban Player', `Ban "${peerName}" from this VIP lobby?`, async () => {
            try {
              await invoke('ban_vip_peer_cmd', { apiUrl: null, roomCode: sess.roomCode, peerName, accountToken: null });
              toast(`Banned ${peerName}.`, 'success');
            } catch (err) { toast(cleanErr(err), 'error'); }
          }, { confirmLabel: 'Ban', danger: true });
        });
        row.querySelector('[data-peer-act="unban"]')?.addEventListener('click', async () => {
          try {
            await invoke('unban_vip_peer_cmd', { apiUrl: null, roomCode: sess.roomCode, peerName, accountToken: null });
            toast(`Unbanned ${peerName}.`, 'success');
          } catch (err) { toast(cleanErr(err), 'error'); }
        });
      }
      box.appendChild(row);
    }
  }

  function startSessionPolling() {
    stopSessionPolling();
    const tick = async () => {
      const s = lanState.activeSession;
      if (!s) {
        stopSessionPolling();
        return;
      }
      if (s.kind === 'vip' && s.roomCode) {
        try {
          const st = await invoke('get_vip_room_status_cmd', { apiUrl: null, roomCode: s.roomCode, accountToken: null });
          if (st && Array.isArray(st.peers)) {
            renderSessionRoster(st.peers, st.max_players || s.maxPlayers || 12);
          }
        } catch (_) {}
      }
      const pingPill = $('sess-ping-pill');
      if (s.connectTarget) {
        const parsed = parseHostPort(s.connectTarget, 27005);
        if (parsed) {
          invoke('query_lan_server', { ip: parsed.ip, port: parsed.port }).then((info) => {
            if (info && pingPill && Number.isFinite(Number(info.ping_ms))) {
              pingPill.innerHTML = `<span class="dot dot-green"></span><strong class="tabular">${Math.round(info.ping_ms)} ms</strong>`;
            }
            if (info && s.kind === 'direct' && s.isHost) {
              const f = getLanInputs();
              const maxP = info.max_players || s.maxPlayers || 12;
              const curP = info.players ?? 0;
              if (f.sessRosterPill) f.sessRosterPill.textContent = `${curP} / ${maxP}`;
              const box = $('sess-roster');
              if (box) {
                box.innerHTML = `
                  <div class="inset-row">
                    <div class="row-gap-sm min-w-0">
                      <span class="dot dot-green"></span>
                      <span class="strong-sm truncate">${esc(info.server_name || 'Direct LAN Server')}</span>
                    </div>
                    <span class="mono-xs muted-xs">${esc(info.map_name || 'dl_midtown')}</span>
                  </div>
                  <div class="muted-xs">Direct LAN mode shows live player count from A2S_INFO (${curP} / ${maxP}). Share <code>${esc(s.clientConnectCmd || '')}</code> with players on your network.</div>
                `;
              }
            }
          }).catch(() => {
            if (s.kind === 'direct' && s.isHost) {
              const box = $('sess-roster');
              if (box && !box.children.length) {
                box.innerHTML = `<div class="muted-xs">Waiting for dedicated server A2S response… Share <code>${esc(s.clientConnectCmd || '')}</code> with players on your network.</div>`;
              }
            }
          });
        }
      }
      if (s.isHost) {
        try {
          const srv = await invoke('get_lan_server_status');
          if (srv) {
            s.serverRunning = !!srv.is_running;
            updateServerControlUi(s.serverRunning);
          }
        } catch (_) {}
      }
    };
    tick();
    lanState.pollTimer = setInterval(tick, 4000);
  }

  async function leaveLanSession() {
    const s = lanState.activeSession;
    stopSessionPolling();
    if (s) {
      if (s.kind === 'vip' && s.roomCode) {
        try {
          const token = await getAccountToken();
          await invoke('leave_vip_room_cmd', { apiUrl: null, roomCode: s.roomCode, accountToken: token });
        } catch (err) {
          toast(`Leave notice: ${cleanErr(err)}`, 'warning');
        }
      }
      if (s.isHost && s.serverRunning) {
        try {
          await invoke('stop_lan_server');
        } catch (_) {}
      }
    }
    lanState.activeSession = null;
    $('lan-active-session')?.classList.add('hidden');
    $('lan-browser-view')?.classList.remove('hidden');

    try {
      const status = await invoke('restore_vanilla_client_cmd', { forceClose: false });
      if (status === 'reverted') {
        toast('Left lobby and restored vanilla Deadlock files.', 'success');
      } else if (status === 'game_running') {
        toast('Left lobby.', 'success');
        showConfirm(
          'Game Modified',
          'Your game has been modified. If you want to play ONLINE-Deadlock, the app needs to close your game and delete extra mods.',
          async () => {
            try {
              await invoke('restore_vanilla_client_cmd', { forceClose: true });
              toast('Closed Deadlock and reverted changes.', 'success');
            } catch (err) {
              toast(cleanErr(err), 'error');
            }
          },
          { cancelLabel: 'Ignore', confirmLabel: 'Close And revert changes', danger: true }
        );
      } else {
        toast('Left lobby.', 'success');
      }
    } catch (_) {
      toast('Left lobby.', 'success');
    }
  }

  async function createVipRoom() {
    const f = getLanInputs();
    const btn = $('btn-vip-create');
    const nickname = (f.vipHostName?.value || getNickname()).trim();
    const modVal = f.vipHostMod?.value || 'vanilla';
    const isDirect = modVal === 'direct';
    const chosenMod = isDirect ? 'none' : modVal;
    const connMode = f.vipHostConnMode?.value || 'relay';
    const roomName = f.vipHostRoomName?.value?.trim() || null;
    const maxPlayers = parseInt(f.vipHostMaxPlayers?.value || '12', 10);
    const isHidden = !!f.vipHidden?.checked;
    const password = (f.vipHasPw?.checked && f.vipPw?.value?.trim()) ? f.vipPw.value.trim() : null;

    if (btn) btn.disabled = true;
    try {
      if (connMode === 'wintun') {
        const elevated = await invoke('check_admin_status').catch(() => true);
        if (!elevated) {
          promptRestartAsAdmin('Wintun P2P Mesh needs Administrator privileges to create the virtual network adapter. Restart DeadlockPersian Voice Studio as Administrator now? (Or switch Connection Mode to High-Speed Server Relay.)');
          return;
        }
        const hasBins = await invoke('check_vip_binaries_cmd');
        if (!hasBins) {
          toast('Wintun driver not detected — switch Connection Mode to High-Speed Server Relay.', 'warning');
          return;
        }
      }
      const res = await invoke('create_vip_room_cmd', {
        apiUrl: null,
        nickname,
        mode: connMode,
        isModded: !isDirect,
        modMode: chosenMod,
        enableSdr: false,
        roomName,
        isHidden,
        password,
        maxPlayers,
        accountToken: null,
      });
      if (!res || !res.success || !res.room_code) {
        toast(cleanErr(res?.error || 'Could not create VIP lobby.'), 'error');
        return;
      }
      const hostIp = res.host_ip || '10.10.1.1';
      const target = connMode === 'relay' ? 'localhost:27005' : `${hostIp}:27005`;
      const clientCmd = res.client_connect_cmd || (connMode === 'relay' ? 'connect localhost:27016' : `connect ${hostIp}:27005`);
      enterLanSession({
        kind: 'vip',
        isHost: true,
        roomCode: res.room_code,
        connectTarget: target,
        clientConnectCmd: clientCmd,
        modMode: chosenMod,
        maxPlayers,
        connMode,
        serverRunning: false,
      });
      toast(`VIP lobby ${res.room_code} created.`, 'success');
    } catch (err) {
      const msg = cleanErr(err);
      if (/administrator privileges|wintun adapter error/i.test(msg)) {
        promptRestartAsAdmin('Wintun P2P Mesh needs Administrator privileges to create the virtual network adapter. Restart DeadlockPersian Voice Studio as Administrator now?');
      } else {
        toast(msg, 'error');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function joinVipRoom(overrideCode, needsPassword, suppliedPassword = null) {
    const f = getLanInputs();
    const btn = $('btn-vip-join');
    const nickname = (f.vipJoinName?.value || getNickname()).trim();
    const roomCode = String(overrideCode || f.vipJoinCode?.value || '').trim();
    if (!roomCode) {
      toast('Enter a 6-digit VIP lobby code.', 'warning');
      return;
    }
    const password = suppliedPassword ?? (f.vipJoinPw?.value?.trim() || null);
    if (needsPassword && !password) {
      showPrompt(`Lobby ${roomCode} Password`, 'Enter lobby password', (pw) => {
        joinVipRoom(roomCode, false, pw);
      }, { password: true, confirmLabel: 'Join' });
      return;
    }
    if (btn) btn.disabled = true;
    try {
      const res = await invoke('join_vip_room_cmd', {
        apiUrl: null,
        roomCode,
        nickname,
        password,
        accountToken: null,
      });
      if (!res || !res.success) {
        toast(cleanErr(res?.error || 'Failed to join VIP lobby.'), 'error');
        return;
      }
      const cmd = res.connect_cmd || `connect ${res.host_ip || '10.10.1.1'}:27005`;
      const target = cmd.replace(/^connect\s+/i, '').trim();
      enterLanSession({
        kind: 'vip',
        isHost: false,
        roomCode: res.room_code || roomCode,
        connectTarget: target,
        clientConnectCmd: cmd,
        modMode: res.mod_mode || 'vanilla',
        maxPlayers: res.max_players || 12,
        connMode: res.connection_mode || 'relay',
        serverRunning: false,
      });
      toast(`Connected to VIP lobby ${res.room_code || roomCode}.`, 'success');
    } catch (err) {
      const msg = cleanErr(err);
      if (/administrator privileges|wintun adapter error/i.test(msg)) {
        promptRestartAsAdmin('This lobby uses Wintun P2P Mesh, which needs Administrator privileges to create the virtual network adapter. Restart DeadlockPersian Voice Studio as Administrator now?');
      } else {
        toast(msg, 'error');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function mapDirModLabel(text) {
    const t = String(text || '').toLowerCase().trim();
    if (t === 'direct' || t === 'none' || t.includes('direct')) return 'none';
    return 'vanilla';
  }

  async function startDedicatedServerFromSession() {
    const s = lanState.activeSession;
    const f = getLanInputs();
    const modMode = s?.modMode === 'none' || s?.modMode === 'direct' ? 'none' : 'vanilla';
    const mapName = f.sessMap?.value?.trim() || 'dl_midtown';
    const maxPlayers = parseInt(f.sessMaxPlayers?.value || String(s?.maxPlayers || 12), 10);
    const isVip = s?.kind === 'vip';
    const port = isVip ? 27005 : (parseInt(f.dirHostPort?.value || '27005', 10) || 27005);
    let hostIp = '0.0.0.0';
    if (!isVip && f.dirIpSel) {
      hostIp = f.dirIpSel.value === 'custom' ? (f.dirIpCustom?.value?.trim() || '0.0.0.0') : f.dirIpSel.value;
    }
    const config = {
      host_ip: hostIp,
      public_port: port,
      internal_port: port + 1,
      map_name: mapName,
      max_players: maxPlayers,
      enable_bots: false,
      bot_count: 0,
      street_brawl: false,
      enable_cheats: false,
      mod_auto_match: false,
      mod_ability_brawl: false,
      mod_cursed_arena: false,
      enable_sdr: false,
      offline_mode: true,
      server_mode: modMode,
    };
    const btn = $('btn-srv-toggle');
    if (btn) btn.disabled = true;
    try {
      await invoke('start_lan_server', { config });
      if (s) s.serverRunning = true;
      updateServerControlUi(true);
      toast('Dedicated server launched.', 'success');
    } catch (err) {
      toast(cleanErr(err), 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function createDirectLanLobby() {
    const f = getLanInputs();
    const btn = $('btn-dir-create');
    const modMode = mapDirModLabel(f.dirHostMod?.value);
    const port = parseInt(f.dirHostPort?.value || '27005', 10) || 27005;
    const hostIp = f.dirIpSel?.value === 'custom'
      ? (f.dirIpCustom?.value?.trim() || '0.0.0.0')
      : (f.dirIpSel?.value || '0.0.0.0');
    const shareIp = hostIp === '0.0.0.0'
      ? (lanState.localIps.find((x) => x && x.ip && x.ip !== '0.0.0.0')?.ip || '127.0.0.1')
      : hostIp;
    const hostTarget = hostIp === '0.0.0.0' ? `127.0.0.1:${port}` : `${hostIp}:${port}`;

    if (btn) btn.disabled = true;
    try {
      await invoke('start_lan_server', {
        config: {
          host_ip: hostIp,
          public_port: port,
          internal_port: port + 1,
          map_name: 'dl_midtown',
          max_players: 12,
          enable_bots: false,
          bot_count: 0,
          street_brawl: false,
          enable_cheats: false,
          mod_auto_match: false,
          mod_ability_brawl: false,
          mod_cursed_arena: false,
          enable_sdr: false,
          offline_mode: true,
          server_mode: modMode,
        },
      });
      enterLanSession({
        kind: 'direct',
        isHost: true,
        roomCode: 'DIRECT',
        connectTarget: hostTarget,
        clientConnectCmd: `connect ${shareIp}:${port}`,
        modMode,
        maxPlayers: 12,
        serverRunning: true,
      });
      toast('Direct LAN server started.', 'success');
    } catch (err) {
      toast(cleanErr(err), 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function probeDirectServer() {
    const f = getLanInputs();
    const parsed = parseHostPort(f.dirJoinAddr?.value, 27005);
    if (!parsed) {
      toast('Enter a valid host address (e.g. 192.168.1.15:27005).', 'warning');
      return;
    }
    const card = $('lan-probe-result');
    const btn = $('btn-probe-srv');
    if (btn) btn.disabled = true;
    try {
      const info = await invoke('query_lan_server', { ip: parsed.ip, port: parsed.port });
      if (card) {
        card.classList.remove('hidden');
        card.innerHTML = `
          <div>
            <div class="row-gap-sm"><span class="dot dot-green"></span><strong class="strong-sm">${esc(info.server_name || 'Deadlock Server')}</strong></div>
            <div class="muted-xs tabular">Map: ${esc(info.map_name || '—')} · Players: ${info.players ?? 0} / ${info.max_players ?? 12}</div>
          </div>
          <span class="mono-sm text-green">${info.ping_ms ?? 0} ms</span>
        `;
      }
      toast(`Server online (${info.ping_ms ?? 0} ms).`, 'success');
    } catch (err) {
      if (card) {
        card.classList.remove('hidden');
        card.innerHTML = `
          <div class="row-gap-sm"><span class="dot" style="background:var(--red);"></span><span class="muted-sm">${esc(cleanErr(err))}</span></div>
        `;
      }
      toast(cleanErr(err), 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function initLanOnce() {
    if (lanState.initialized) return;
    lanState.initialized = true;
    prefillLanNicknames();
    await Promise.allSettled([
      refreshLocalIps(),
      refreshVipStatus(),
      refreshPublicVipLobbies(),
    ]);
  }

  function bindLanDomain() {
    // Mode tabs (vip / direct)
    const modeTabs = Array.from(document.querySelectorAll('#lan-mode-tabs [data-lan-tab]'));
    modeTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        setActiveInGroup(modeTabs, tab);
        lanState.mode = tab.dataset.lanTab || 'vip';
        $('lan-view-vip')?.classList.toggle('hidden', lanState.mode !== 'vip');
        $('lan-view-direct')?.classList.toggle('hidden', lanState.mode !== 'direct');
      });
    });

    // VIP role tabs
    const vipRoleTabs = Array.from(document.querySelectorAll('#vip-role-tabs [data-vip-role]'));
    vipRoleTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        setActiveInGroup(vipRoleTabs, tab);
        lanState.vipRole = tab.dataset.vipRole || 'host';
        $('vip-host-pane')?.classList.toggle('hidden', lanState.vipRole !== 'host');
        $('vip-join-pane')?.classList.toggle('hidden', lanState.vipRole !== 'join');
        if (lanState.vipRole === 'join') refreshPublicVipLobbies();
      });
    });

    // Direct role tabs
    const dirRoleTabs = Array.from(document.querySelectorAll('#dir-role-tabs [data-dir-role]'));
    dirRoleTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        setActiveInGroup(dirRoleTabs, tab);
        lanState.dirRole = tab.dataset.dirRole || 'host';
        $('dir-host-pane')?.classList.toggle('hidden', lanState.dirRole !== 'host');
        $('dir-join-pane')?.classList.toggle('hidden', lanState.dirRole !== 'join');
      });
    });

    // Password toggle
    const hasPw = $('vip-has-pw');
    const pwIn = $('vip-pw-in');
    if (hasPw && pwIn) {
      hasPw.addEventListener('change', () => {
        pwIn.classList.toggle('hidden', !hasPw.checked);
        if (hasPw.checked) pwIn.focus();
      });
    }

    // Custom IP toggle
    const ipSel = $('dir-ip-sel');
    const ipCustom = $('dir-ip-custom');
    if (ipSel && ipCustom) {
      ipSel.addEventListener('change', () => {
        ipCustom.classList.toggle('hidden', ipSel.value !== 'custom');
        if (ipSel.value === 'custom') ipCustom.focus();
      });
    }

    // Action buttons
    $('btn-dir-refresh-ips')?.addEventListener('click', refreshLocalIps);
    $('btn-vip-refresh-lobbies')?.addEventListener('click', refreshPublicVipLobbies);
    $('btn-vip-create')?.addEventListener('click', createVipRoom);
    $('btn-vip-join')?.addEventListener('click', () => joinVipRoom());
    $('btn-dir-create')?.addEventListener('click', createDirectLanLobby);
    $('btn-probe-srv')?.addEventListener('click', probeDirectServer);
    $('btn-dir-join')?.addEventListener('click', () => {
      const f = getLanInputs();
      const parsed = parseHostPort(f.dirJoinAddr?.value, 27005);
      if (!parsed) {
        toast('Enter a valid host address (e.g. 192.168.1.15:27005).', 'warning');
        return;
      }
      const target = `${parsed.ip}:${parsed.port}`;
      enterLanSession({
        kind: 'direct',
        isHost: false,
        roomCode: 'DIRECT',
        connectTarget: target,
        clientConnectCmd: `connect ${target}`,
        modMode: 'vanilla',
        maxPlayers: 12,
        serverRunning: false,
      });
    });

    // VIP Key Redemption & deadlockpersian.ir OTP Link (inside Profile Account tab)
    $('btn-vip-refresh-status')?.addEventListener('click', refreshVipStatus);
    $('btn-ts-logout')?.addEventListener('click', () => {
      showConfirm('Disconnect Site Link', 'Disconnect your linked deadlockpersian.ir account?', async () => {
        try {
          await invoke('sign_out_website_cmd');
          window.dispatchEvent(new CustomEvent('dlp-website-linked', { detail: { linked: false } }));
          toast('Disconnected deadlockpersian.ir link.', 'success');
          await refreshVipStatus();
        } catch (err) { toast(cleanErr(err), 'error'); }
      }, { confirmLabel: 'Disconnect', danger: true });
    });

    $('btn-dlp-otp-link')?.addEventListener('click', () => {
      const otp = ($('in-dlp-otp')?.value || '').trim();
      if (!otp) { toast('Enter your OTP code from deadlockpersian.ir.', 'warning'); return; }
      window.dispatchEvent(new CustomEvent('dlp-link-otp', { detail: { code: otp } }));
    });

    // Refresh VIP status whenever the Profile Account section is opened
    document.querySelectorAll('#prof-nav [data-prof-sec="account"]').forEach((b) => {
      b.addEventListener('click', () => refreshVipStatus());
    });

    // Profile Match History & Full DPI Scorecard (ported from master)
    const HERO_ASSET_NAMES = {
      1: 'Infernus', 2: 'Seven', 3: 'Vindicta', 4: 'LadyGeist', 6: 'Abrams',
      7: 'Wraith', 8: 'McGinnis', 10: 'Paradox', 11: 'Dynamo', 12: 'Kelvin',
      13: 'Haze', 14: 'Holliday', 15: 'Bebop', 16: 'GreyTalon', 18: 'Mo',
      19: 'Shiv', 20: 'Ivy', 25: 'Warden', 27: 'Yamato', 31: 'Lash',
      35: 'Viscous', 48: 'Mirage', 50: 'Vyper', 52: 'Pocket', 60: 'Sinclair',
      66: 'Victor', 67: 'Paige', 76: 'Graves', 78: 'Deadman_Danny',
      81: 'Celeste', 84: 'RatKing', 87: 'Nurse_Harrow',
    };
    function getHeroImageUrl(heroId, heroName) {
      const hName = String(heroName || '').trim().toLowerCase();
      if (heroId === 18 || (hName.includes('mo') && (hName.includes('krill') || hName.length <= 4))) {
        return 'https://deadlockpersian.ir/assets/images/patch/head-heroes/Mo.webp';
      }
      if (heroId === 84 || (hName.includes('rat') && hName.includes('king'))) {
        return 'https://deadlockpersian.ir/assets/images/patch/head-heroes/RatKing.webp';
      }
      if (heroId === 4 || hName.includes('lady') || hName.includes('geist')) {
        return 'https://deadlockpersian.ir/assets/images/patch/head-heroes/LadyGeist.webp';
      }
      if (heroId === 16 || hName.includes('grey') || hName.includes('talon')) {
        return 'https://deadlockpersian.ir/assets/images/patch/head-heroes/GreyTalon.webp';
      }
      let assetName = HERO_ASSET_NAMES[Number(heroId)];
      if (!assetName && heroName) {
        assetName = String(heroName).trim().replace(/[\s&]+/g, '').replace(/_+/g, '');
      }
      if (!assetName) assetName = 'Sinclair';
      return `https://deadlockpersian.ir/assets/images/patch/head-heroes/${assetName}.webp`;
    }
    function handleHeroImgError(img) {
      if (!img) return;
      img.onerror = null;
      img.src = './assets/logo.png';
    }
    const fmtDur = (sec) => {
      const s = Math.max(0, Math.round(Number(sec) || 0));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    const fmtWhen = (ts) => {
      const n = Number(ts) || 0;
      if (!n) return '—';
      try {
        return new Date(n * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      } catch (_) { return '—'; }
    };

    let cachedMatches = [];
    let activeMatchFilter = 'all';

    function openMatchDpiView(m) {
      const playersRaw = Array.isArray(m.players) ? m.players : [];
      const isHkWin = Number(m.winning_team) === 0;
      const winnerLabel = isHkWin ? 'HIDDEN KING' : 'ARCH MOTHER';

      if ($('dpi-match-num')) $('dpi-match-num').textContent = `Match #${m.match_id || '—'}`;
      const winPill = $('dpi-winner-pill');
      if (winPill) {
        winPill.textContent = `${winnerLabel} VICTORY`;
        winPill.className = `dpi-badge-pill ${isHkWin ? 'gold-border' : 'blue-border'}`;
      }
      if ($('dpi-date')) $('dpi-date').textContent = fmtWhen(m.recorded_at);
      if ($('dpi-duration')) $('dpi-duration').textContent = fmtDur(m.duration_s);

      const tbody = $('dpi-table-body');
      if (!tbody) return;
      tbody.innerHTML = '';

      // Compute team kill totals for KP% and sort players by rank/score/KDA
      const teamKills = { 0: 0, 1: 0 };
      for (const p of playersRaw) {
        const t = Number(p.team) === 0 ? 0 : 1;
        teamKills[t] += Number(p.kills) || 0;
      }
      const players = [...playersRaw].sort((a, b) => {
        const ra = Number(a.rank) || 999;
        const rb = Number(b.rank) || 999;
        if (ra !== rb) return ra - rb;
        const sa = Number(a.mvp_score) || 0;
        const sb = Number(b.mvp_score) || 0;
        if (sb !== sa) return sb - sa;
        return ((Number(b.kills) || 0) * 2 + (Number(b.assists) || 0) - (Number(b.deaths) || 0))
          - ((Number(a.kills) || 0) * 2 + (Number(a.assists) || 0) - (Number(a.deaths) || 0));
      });

      const norm = players.map((p, idx) => {
        const team = Number(p.team) === 0 ? 0 : 1;
        const kills = Number(p.kills) || 0;
        const deaths = Number(p.deaths) || 0;
        const assists = Number(p.assists) || 0;
        const souls = Number(p.net_worth) || 0;
        const dmg = Number(p.player_damage ?? ((Number(p.early_player_damage) || 0) + (Number(p.late_player_damage) || 0)));
        const obj = (Number(p.prebase_objective_damage) || 0) + (Number(p.base_objective_damage) || 0);
        const heal = Number(p.teammate_healing ?? p.player_healing ?? 0);
        const tk = teamKills[team] || 0;
        const kpVal = tk > 0 ? Math.min(100, ((kills + assists) / tk) * 100) : 0;
        // Exact grade thresholds matching DLPStatMod MVPScorer.cs
        const GRADE_THRESHOLDS = [
          [96.6, 'S+'], [93.3, 'S'], [90.0, 'S-'],
          [85.0, 'A+'], [80.0, 'A'], [75.0, 'A-'],
          [70.0, 'B+'], [65.0, 'B'], [57.5, 'B-'],
          [50.0, 'C+'], [45.0, 'C'], [40.0, 'C-'],
          [35.0, 'D+'], [30.0, 'D'], [25.0, 'D-'],
          [20.0, 'E+'], [15.0, 'E'], [10.0, 'E-'],
          [0.0, 'F'],
        ];
        const gradeFromScore = (s) => (GRADE_THRESHOLDS.find(([th]) => s >= th) || [0, 'F'])[1];

        let score = Number(p.mvp_score) || 0;
        let grade = String(p.grade || '');
        if (score <= 0) {
          const kdaRatio = deaths > 0 ? (kills + assists) / deaths : (kills + assists);
          score = Math.min(98.5, Math.max(5.0, 40 + (kdaRatio * 6) + (souls / 1500)));
        }
        if (!grade) grade = gradeFromScore(score);
        const player = (p.player_name && String(p.player_name).trim())
          ? String(p.player_name).trim()
          : (p.account_id ? `Player #${p.account_id}` : `Slot ${(p.player_slot ?? idx) + 1}`);
        const hero = (p.hero_name && String(p.hero_name).trim())
          || HERO_ASSET_NAMES[Number(p.hero_id)]
          || (p.hero_id ? `Hero #${p.hero_id}` : 'Unknown');
        return {
          rank: Number(p.rank) || (idx + 1),
          player,
          hero,
          hero_id: Number(p.hero_id) || 0,
          team,
          kills, deaths, assists, souls, dmg, obj, heal, kpVal,
          score,
          grade,
        };
      });

      const losingTeam = isHkWin ? 1 : 0;
      const losingTop = norm.find((p) => p.team === losingTeam) || null;
      const losingKp = (losingTop && losingTop.rank >= 3 && losingTop.rank <= 5)
        ? losingTop.player
        : (norm[2]?.player || null);

      const maxKills = Math.max(0, ...norm.map((p) => p.kills));
      const minDeaths = norm.length ? Math.min(...norm.map((p) => p.deaths)) : 999;
      const maxAssists = Math.max(0, ...norm.map((p) => p.assists));
      const maxDmg = Math.max(0, ...norm.map((p) => p.dmg));
      const maxObj = Math.max(0, ...norm.map((p) => p.obj));
      const maxHeal = Math.max(0, ...norm.map((p) => p.heal));
      const maxKp = Math.max(0, ...norm.map((p) => p.kpVal));

      for (const p of norm) {
        const isMvp = p.rank === 1;
        const isKp = p.rank === 2 || (losingKp && p.player === losingKp);
        const roleTag = isMvp
          ? '<span class="player-role-label role-mvp">MVP</span>'
          : (isKp ? '<span class="player-role-label role-kp">KEY PLAYER</span>' : '');
        const teamCls = p.team === 0 ? 'team-hidden-king' : 'team-arch-mother';
        const teamTxt = p.team === 0 ? 'HIDDEN KING' : 'ARCH MOTHER';
        const gradeCls = p.grade.startsWith('S') ? 'grade-s' : (p.grade.startsWith('A') ? 'grade-a' : '');
        const scoreHtml = p.score > 0
          ? `<span class="dpi-score-badge"><strong>${p.score.toFixed(1)}</strong>${p.grade ? `<span class="dpi-grade-box ${gradeCls}">${esc(p.grade)}</span>` : ''}</span>`
          : '<span class="muted-xs">—</span>';

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="rank-cell">#${p.rank}</td>
          <td>
            <div class="player-cell">
              <img src="${esc(getHeroImageUrl(p.hero_id, p.hero))}" class="table-hero-avatar-img" alt="${esc(p.hero)}" />
              <div class="min-w-0">
                <div class="row-gap-sm"><strong class="strong-xs truncate" dir="auto">${esc(p.player)}</strong>${roleTag}</div>
                <div class="muted-xs">${esc(p.hero)}</div>
              </div>
            </div>
          </td>
          <td><span class="${teamCls}">${teamTxt}</span></td>
          <td>${scoreHtml}</td>
          <td class="mono-xs">
            <span class="${p.kills === maxKills && maxKills > 0 ? 'stat-highlight' : ''}">${p.kills}</span> /
            <span class="${p.deaths === minDeaths ? 'stat-highlight' : ''}">${p.deaths}</span> /
            <span class="${p.assists === maxAssists && maxAssists > 0 ? 'stat-highlight' : ''}">${p.assists}</span>
          </td>
          <td class="td-stat-col mono-xs">${p.souls.toLocaleString()}</td>
          <td class="td-stat-col mono-xs"><span class="${p.dmg === maxDmg && maxDmg > 0 ? 'stat-highlight' : ''}">${p.dmg.toLocaleString()}</span></td>
          <td class="td-stat-col mono-xs"><span class="${p.obj === maxObj && maxObj > 0 ? 'stat-highlight' : ''}">${p.obj.toLocaleString()}</span></td>
          <td class="td-stat-col mono-xs"><span class="${p.heal === maxHeal && maxHeal > 0 ? 'stat-highlight' : ''}">${p.heal.toLocaleString()}</span></td>
          <td class="td-stat-col mono-xs"><span class="${p.kpVal === maxKp && maxKp > 0 ? 'stat-highlight' : ''}">${p.kpVal.toFixed(1)}%</span></td>
        `;
        tr.querySelector('img')?.addEventListener('error', (e) => handleHeroImgError(e.currentTarget), { once: true });
        tbody.appendChild(tr);
      }

      openModal('match-dpi-modal');
    }

    function renderMatchHistoryList(filter = activeMatchFilter) {
      activeMatchFilter = filter;
      const listEl = $('prof-matches-list');
      const cntEl = $('prof-matches-count');
      if (!listEl) return;

      let list = cachedMatches;
      if (filter === 'hk') list = list.filter((m) => Number(m.winning_team) === 0);
      else if (filter === 'am') list = list.filter((m) => Number(m.winning_team) !== 0);

      if (cntEl) cntEl.textContent = String(list.length);
      if (!list.length) {
        listEl.innerHTML = '<div class="muted-xs" style="text-align:center; padding:28px 12px;">No recorded matches yet. Finish a DeadWorks match or run <code>/export_stats</code> in-game.</div>';
        return;
      }

      listEl.innerHTML = '';
      for (const m of list) {
        const players = Array.isArray(m.players) ? m.players : [];
        const teamHk = players.filter((p) => Number(p.team) === 0);
        const teamAm = players.filter((p) => Number(p.team) !== 0);
        const hkSouls = teamHk.reduce((s, p) => s + (Number(p.net_worth) || 0), 0);
        const amSouls = teamAm.reduce((s, p) => s + (Number(p.net_worth) || 0), 0);
        const isHkWin = Number(m.winning_team) === 0;

        const fmtItem = (p, idx) => {
          const pName = (p.player_name && String(p.player_name).trim())
            ? String(p.player_name).trim()
            : (p.account_id ? `#${p.account_id}` : `P${idx + 1}`);
          const hName = (p.hero_name && String(p.hero_name).trim())
            || HERO_ASSET_NAMES[Number(p.hero_id)]
            || 'Hero';
          return `
            <div class="match-player-hero-item" title="${esc(pName)} (${esc(hName)})">
              <img src="${esc(getHeroImageUrl(p.hero_id, hName))}" class="match-hero-avatar-icon" alt="${esc(hName)}" />
              <span class="match-player-name" dir="auto">${esc(pName)}</span>
            </div>
          `;
        };

        const card = document.createElement('div');
        card.className = 'match-card-row simplified-match-card';
        card.setAttribute('dir', 'ltr');
        card.innerHTML = `
          <div class="match-team-heroes team-hk">${teamHk.map(fmtItem).join('')}</div>
          <div class="match-center-wrap">
            <div class="match-winner-title ${isHkWin ? 'winner-hk' : 'winner-am'}">${isHkWin ? 'HIDDEN KING' : 'ARCH MOTHER'}</div>
            <div class="match-souls-row">
              <span class="souls-val hk-souls">${hkSouls.toLocaleString()}</span>
              <span class="souls-vs">VS</span>
              <span class="souls-val am-souls">${amSouls.toLocaleString()}</span>
            </div>
            <div class="match-sub-meta">${esc(fmtDur(m.duration_s))} · ${esc(fmtWhen(m.recorded_at))}</div>
          </div>
          <div class="match-team-heroes team-am">${teamAm.map(fmtItem).join('')}</div>
        `;
        card.querySelectorAll('img').forEach((img) => {
          img.addEventListener('error', (e) => handleHeroImgError(e.currentTarget), { once: true });
        });
        card.addEventListener('click', () => openMatchDpiView(m));
        listEl.appendChild(card);
      }
    }

    async function refreshMatchHistory() {
      const listEl = $('prof-matches-list');
      if (listEl) listEl.innerHTML = '<div class="muted-xs" style="padding:12px;">Loading recorded matches…</div>';
      try {
        const matches = await invoke('list_lan_match_history_cmd');
        cachedMatches = Array.isArray(matches) ? matches : [];
        renderMatchHistoryList(activeMatchFilter);
      } catch (err) {
        if (listEl) listEl.innerHTML = `<div class="muted-xs text-danger">${esc(cleanErr(err))}</div>`;
      }
    }

    const matchFilterBtns = Array.from(document.querySelectorAll('#prof-match-filters [data-mfilter]'));
    matchFilterBtns.forEach((b) => {
      b.addEventListener('click', () => {
        setActiveInGroup(matchFilterBtns, b);
        renderMatchHistoryList(b.dataset.mfilter || 'all');
      });
    });
    window.addEventListener('dlp-profile-matches-open', refreshMatchHistory);
    $('btn-prof-matches-refresh')?.addEventListener('click', refreshMatchHistory);

    $('btn-vip-redeem')?.addEventListener('click', async () => {
      const key = ($('vip-key-in')?.value || '').trim();
      if (!key) {
        toast('Enter a VIP license key.', 'warning');
        return;
      }
      const btn = $('btn-vip-redeem');
      if (btn) btn.disabled = true;
      try {
        const res = await invoke('redeem_vip_key_cmd', {
          apiUrl: null,
          key,
          nickname: getNickname(),
          accountToken: null,
        });
        if (!res || !res.success) {
          toast(cleanErr(res?.error || 'Key redemption failed.'), 'error');
          return;
        }
        toast(res.message || 'VIP key redeemed!', 'success');
        if ($('vip-key-in')) $('vip-key-in').value = '';
        await refreshVipStatus();
      } catch (err) {
        toast(cleanErr(err), 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Active session controls
    $('sess-code-pill')?.addEventListener('click', () => copyText($('sess-code-val')?.textContent, 'room code'));
    $('sess-cmd-pill')?.addEventListener('click', () => copyText($('sess-cmd-pill')?.textContent, 'connect command'));
    $('btn-sess-leave')?.addEventListener('click', leaveLanSession);

    const modeCards = Array.from(document.querySelectorAll('#sess-mode-cards .mode-card[data-smode]'));
    modeCards.forEach((card) => {
      card.addEventListener('click', () => {
        setActiveInGroup(modeCards, card);
        if (lanState.activeSession) {
          lanState.activeSession.modMode = card.dataset.smode || 'vanilla';
          const badge = $('sess-mod-badge');
          if (badge) badge.textContent = modModeLabel(lanState.activeSession.modMode);
        }
      });
    });

    $('btn-srv-toggle')?.addEventListener('click', async () => {
      const s = lanState.activeSession;
      if (!s) return;
      if (s.serverRunning) {
        try {
          await invoke('stop_lan_server');
          s.serverRunning = false;
          updateServerControlUi(false);
          toast('Dedicated server stopped.', 'success');
        } catch (err) {
          toast(cleanErr(err), 'error');
        }
      } else {
        await startDedicatedServerFromSession();
      }
    });

    const launchIntoMatch = async () => {
      const s = lanState.activeSession;
      if (!s || !s.connectTarget) {
        toast('No active server target to join.', 'warning');
        return;
      }
      try {
        await invoke('auto_join_deadlock_cmd', {
          connectTarget: s.connectTarget,
          mode: s.modMode && s.modMode !== 'none' ? s.modMode : null,
        });
        toast(`Launching Deadlock → ${s.connectTarget}`, 'success');
      } catch (err) {
        toast(cleanErr(err), 'error');
      }
    };
    $('btn-sess-host-launch')?.addEventListener('click', launchIntoMatch);
    $('btn-sess-client-join')?.addEventListener('click', launchIntoMatch);

    const sendVc = async () => {
      const inp = $('vc-in');
      const cmd = (inp?.value || '').trim();
      if (!cmd) return;
      try {
        await invoke('send_lan_server_command', { command: cmd });
        toast(`Sent: ${cmd}`, 'success');
        if (inp) inp.value = '';
      } catch (err) {
        toast(cleanErr(err), 'error');
      }
    };
    $('btn-vc-send')?.addEventListener('click', sendVc);
    $('vc-in')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendVc();
      }
    });
  }

  // ========================================================================
  // 4. SETTINGS -> ADVANCED & MAINTENANCE (#set-pane-advanced & modals)
  // ========================================================================
  async function refreshBackups() {
    const listEl = $('backup-list');
    if (!listEl) return;
    listEl.innerHTML = '<div class="muted-xs">Loading backups…</div>';
    try {
      const backups = await invoke('list_backups');
      const list = Array.isArray(backups) ? backups : [];
      listEl.innerHTML = '';
      if (list.length === 0) {
        listEl.innerHTML = '<div class="muted-xs">No backups yet. Click Backup Now to create one.</div>';
        return;
      }
      for (const b of list) {
        const row = document.createElement('div');
        row.className = 'inset-row';
        row.innerHTML = `
          <div class="min-w-0">
            <div class="row-gap-sm">
              <span class="mono-xs text-hi truncate" title="${esc(b.name)}">${esc(b.name)}</span>
            </div>
            <div class="muted-xs tabular">${fmtBytes(b.size_bytes)}</div>
          </div>
          <div class="row-gap-sm">
            <button type="button" class="btn btn-xs" data-act="restore">Restore</button>
            ${b.is_main ? '' : '<button type="button" class="btn btn-danger btn-xs" data-act="delete">Delete</button>'}
          </div>
        `;
        row.querySelector('[data-act="restore"]').addEventListener('click', async () => {
          const gamePath = await ensureGamePath();
          if (!gamePath) return;
          showConfirm('Restore Backup', `Restore backup "${b.name}"? Deadlock must be closed.`, async () => {
            try {
              await invoke('do_restore', { name: b.name, path: gamePath });
              toast(`Restored backup ${b.name}.`, 'success');
            } catch (err) {
              toast(cleanErr(err), 'error');
            }
          }, { confirmLabel: 'Restore' });
        });
        const delBtn = row.querySelector('[data-act="delete"]');
        if (delBtn) {
          delBtn.addEventListener('click', () => {
            showConfirm('Delete Backup', `Delete backup "${b.name}" permanently?`, async () => {
              try {
                await invoke('delete_backup_cmd', { name: b.name });
                toast(`Deleted backup ${b.name}.`, 'success');
                refreshBackups();
              } catch (err) {
                toast(cleanErr(err), 'error');
              }
            }, { confirmLabel: 'Delete', danger: true });
          });
        }
        listEl.appendChild(row);
      }
    } catch (err) {
      listEl.innerHTML = `<div class="muted-xs text-danger">${esc(cleanErr(err))}</div>`;
    }
  }

  async function refreshModCache() {
    const grid = $('mod-cache-list');
    if (!grid) return;
    grid.innerHTML = '<div class="muted-xs col-span-full">Checking cache…</div>';
    try {
      const mods = await invoke('get_mod_cache_status_cmd');
      const list = Array.isArray(mods) ? mods : [];
      grid.innerHTML = '';
      for (const m of list) {
        const card = document.createElement('div');
        card.className = 'cache-item';
        card.innerHTML = `
          <div class="row-between">
            <span class="strong-xs truncate" title="${esc(m.display_name_en)}">${esc(m.display_name_en)}</span>
            <span class="${m.is_cached ? 'badge-green' : 'muted-xs'}" style="${m.is_cached ? '' : 'font-size:9.5px;'}">${m.is_cached ? 'CACHED' : 'REMOTE'}</span>
          </div>
          <div class="muted-xs mono-xs truncate">${esc(m.filename)} · ${fmtBytes(m.size_bytes)}</div>
        `;
        grid.appendChild(card);
      }
    } catch (err) {
      grid.innerHTML = `<div class="muted-xs text-danger col-span-full">${esc(cleanErr(err))}</div>`;
    }
  }

  function refreshAdvancedPane() {
    updateGamePathDisplays(gfxState.gamePath);
    refreshBackups();
    refreshModCache();
  }

  async function doBackupNow() {
    const gamePath = await ensureGamePath();
    if (!gamePath) return;
    const btn = $('btn-backup-now');
    if (btn) btn.disabled = true;
    try {
      const name = await invoke('do_backup_cmd', { path: gamePath });
      toast(`Backup created: ${name}`, 'success');
      refreshBackups();
    } catch (err) {
      toast(cleanErr(err), 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function bindAdvancedDomain() {
    // Single visibility check when opening the Advanced settings pane
    document.querySelectorAll('[data-set-tab="advanced"]').forEach((btn) => {
      btn.addEventListener('click', () => setTimeout(refreshAdvancedPane, 20));
    });
    const pane = $('set-pane-advanced');
    if (pane && typeof MutationObserver !== 'undefined') {
      let lastHidden = pane.classList.contains('hidden');
      const obs = new MutationObserver(() => {
        const curHidden = pane.classList.contains('hidden');
        if (lastHidden && !curHidden) refreshAdvancedPane();
        lastHidden = curHidden;
      });
      obs.observe(pane, { attributes: true, attributeFilter: ['class'] });
    }

    // Buttons
    $('btn-backup-now')?.addEventListener('click', doBackupNow);

    $('btn-clear-cache')?.addEventListener('click', () => {
      showConfirm('Clear Mod Cache', 'Clear all cached optimization VPK files?', async () => {
        try {
          const freed = await invoke('clear_mod_cache_cmd');
          toast(`Cleared mod cache (${fmtBytes(freed)} freed).`, 'success');
          refreshModCache();
        } catch (err) {
          toast(cleanErr(err), 'error');
        }
      }, { confirmLabel: 'Clear Cache', danger: true });
    });

    $('btn-adv-logs')?.addEventListener('click', async () => {
      try {
        await invoke('open_logs_folder');
      } catch (err) {
        toast(cleanErr(err), 'error');
      }
    });

    // Revert modal
    $('btn-open-revert')?.addEventListener('click', () => openModal('revert-modal'));
    $('btn-confirm-revert')?.addEventListener('click', async () => {
      const gamePath = await ensureGamePath();
      if (!gamePath) return;
      const btn = $('btn-confirm-revert');
      if (btn) btn.disabled = true;
      try {
        await invoke('revert_original_cmd', { path: gamePath });
        closeModal('revert-modal');
        setStepLog('Reverted Deadlock to vanilla files.', 'ok');
        toast('Deadlock reverted to vanilla files.', 'success');
      } catch (err) {
        toast(cleanErr(err), 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Game path modal
    $('btn-open-gamepath')?.addEventListener('click', () => {
      const inp = document.querySelector('#game-path-modal input');
      if (inp && gfxState.gamePath) inp.value = gfxState.gamePath;
      openModal('game-path-modal');
    });
    $('btn-save-game-path')?.addEventListener('click', async () => {
      const inp = document.querySelector('#game-path-modal input');
      const path = (inp ? inp.value : '').trim();
      if (!path) {
        toast('Enter a Deadlock installation path.', 'warning');
        return;
      }
      try {
        const found = await invoke('pick_game', { path });
        if (!found || !found.deadlock) {
          toast('Invalid Deadlock folder (expected game/citadel inside).', 'error');
          return;
        }
        gfxState.gamePath = found.deadlock;
        updateGamePathDisplays(found.deadlock);
        await savePrefsPatch({ last_path: found.deadlock });
        closeModal('game-path-modal');
        toast('Deadlock directory updated.', 'success');
      } catch (err) {
        toast(cleanErr(err), 'error');
      }
    });

    // Updates
    $('btn-adv-update')?.addEventListener('click', async () => {
      const btn = $('btn-adv-update');
      if (btn) btn.disabled = true;
      try {
        const info = await invoke('check_for_updates');
        if (info && info.should_update) {
          toast(`Update available: ${info.version} (current v${info.current_version})`, 'success');
          if (info.download_url) {
            showConfirm('Update Available', `New version ${info.version} is available! Open download page in browser?`, async () => {
              await invoke('open_download_url', { url: info.download_url });
            }, { confirmLabel: 'Open Download' });
          }
        } else {
          toast(`You are up to date (v${info?.current_version || gfxState.appVersion || ''}).`, 'success');
        }
      } catch (err) {
        toast(`Update check failed: ${cleanErr(err)}`, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Reset graphics settings
    $('btn-adv-reset')?.addEventListener('click', () => {
      showConfirm('Reset Graphics Settings', 'Reset graphics preferences to defaults? Your game files and backups are unaffected.', async () => {
        try {
          const s = await invoke('reset_settings_cmd');
          if (s) {
            gfxState.fov = s.fov ?? 90;
            gfxState.aspectRatio = s.aspect_ratio || '2.15';
            gfxState.aspectRatioEnabled = s.aspect_ratio_enabled !== false;
            gfxState.fpsLimit = s.fps_max === null || s.fps_max === undefined ? 'DEFAULT' : String(s.fps_max);
            gfxState.betterBreakables = !!s.better_breakables;
            gfxState.higherBrightness = !!s.higher_brightness;
            gfxState.reduceClutter = !!s.reduce_clutter;
            gfxState.heroPotato = !!s.hero_potato;
            syncGraphicsControlsFromState();
          }
          toast('App settings reset to defaults.', 'success');
        } catch (err) {
          toast(cleanErr(err), 'error');
        }
      }, { confirmLabel: 'Reset' });
    });

    // Diagnostics
    $('btn-adv-diag')?.addEventListener('click', async () => {
      try {
        const report = await invoke('get_diagnostics');
        await copyText(report, 'diagnostics report');
      } catch (err) {
        toast(cleanErr(err), 'error');
      }
    });
  }

  // ========================================================================
  // 5. LAZY TAB HOOKS & BACKGROUND BOOT
  // ========================================================================
  function bindTabLazyHooks() {
    // Single visibility observer per tab pane (avoids click + observer double-fire)
    const watchPane = (id, fn) => {
      const el = $(id);
      if (!el || typeof MutationObserver === 'undefined') return;
      let lastHidden = el.classList.contains('hidden');
      const obs = new MutationObserver(() => {
        const curHidden = el.classList.contains('hidden');
        if (lastHidden && !curHidden) fn();
        lastHidden = curHidden;
      });
      obs.observe(el, { attributes: true, attributeFilter: ['class'] });
    };
    watchPane('pane-graphic', () => ensureCatalogLoaded().catch((e) => toast(`Catalog error: ${cleanErr(e)}`, 'error')));
    watchPane('pane-latency', () => ensureClustersLoaded(false));
    watchPane('pane-lan', () => { initLanOnce(); refreshVipStatus(); });
  }

  async function backgroundHydrate() {
    if (advState.versionLoaded) return;
    advState.versionLoaded = true;
    try {
      const [ver, settings] = await Promise.all([
        invoke('get_app_version').catch(() => ''),
        invoke('get_settings').catch(() => null),
      ]);
      if (ver) updateVersionBadges(ver);
      if (settings) {
        if (settings.last_path) gfxState.gamePath = settings.last_path;
        if (Number.isFinite(Number(settings.fov))) gfxState.fov = Number(settings.fov);
        if (settings.aspect_ratio) gfxState.aspectRatio = String(settings.aspect_ratio);
        gfxState.aspectRatioEnabled = settings.aspect_ratio_enabled !== false;
        gfxState.fpsLimit = settings.fps_max === null || settings.fps_max === undefined ? 'DEFAULT' : String(settings.fps_max);
        gfxState.betterBreakables = !!settings.better_breakables;
        gfxState.higherBrightness = !!settings.higher_brightness;
        gfxState.reduceClutter = !!settings.reduce_clutter;
        gfxState.heroPotato = !!settings.hero_potato;
        syncGraphicsControlsFromState();
      }
      if (!gfxState.gamePath) {
        const found = await invoke('find_game').catch(() => null);
        if (found && found.deadlock) {
          gfxState.gamePath = found.deadlock;
        }
      }
      updateGamePathDisplays(gfxState.gamePath);
      setStepLog(gfxState.gamePath ? 'Ready' : 'Deadlock folder not located');
    } catch (_) {}
  }

  function registerCmdk() {
    if (registerCmdk._done) return;
    const reg = studio() && studio().registerCmdkItems;
    if (typeof reg !== 'function') return;
    registerCmdk._done = true;
    reg([
      {
        label: 'Graphics Settings',
        sub: 'Presets, FOV, Aspect Ratio, FPS Limit',
        run: () => switchTab('graphic'),
      },
      {
        label: 'Latency & Routing',
        sub: 'Valve SDR Clusters & Firewall Routing',
        run: () => switchTab('latency'),
      },
      {
        label: 'LAN & Dedicated Lobbies',
        sub: 'VIP Mesh & Direct LAN Hosting',
        run: () => switchTab('lan'),
      },
      {
        label: 'Advanced & Maintenance',
        sub: 'Backups, VPK Mod Cache, Revert & Diagnostics',
        run: () => openSettings('advanced'),
      },
      {
        label: 'Details & Tweaks Drawer',
        sub: 'Category Overview, Camera Switches & ConVar Editor',
        run: () => {
          switchTab('graphic');
          openPerfDrawer();
        },
      },
      {
        label: 'Backup Now',
        sub: 'Create snapshot of Deadlock config files',
        run: () => doBackupNow(),
      },
      {
        label: 'Smart Optimize Latency',
        sub: 'Ping Valve SDR relays and keep top 5 open',
        run: () => smartOptimizeLatency(),
      },
    ]);
  }

  // ---------------- Boot ----------------
  function init() {
    bindGraphicsDomain();
    bindLatencyDomain();
    bindLanDomain();
    bindAdvancedDomain();
    bindTabLazyHooks();
    registerCmdk();
    // Retry Ctrl+K registration briefly in case studio-voice.js finishes initializing after us
    setTimeout(registerCmdk, 250);
    setTimeout(registerCmdk, 1000);
    // Defer backend hydration so cold boot stays instant
    setTimeout(backgroundHydrate, 150);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
