/* DLPBooster Clean Tactical Motion (Zero-Dep GPU-Composited CSS + Minimal JS)
 * Performance-first design:
 * - GPU-only FLIP gliding indicators (transform: translate3d + scaleX/scaleY, no width/height animation)
 * - Cached-rect pointer sheen strictly on small cards (zero mask-composite, zero large-panel repaints)
 * - Smooth Number Ticker for live counters & pings (sliders excluded for instant drag response)
 * - Single CSS entrance animations for modals/toasts/menus (no competing WAAPI loops)
 * - Unified UI Motion toggle (Full / Reduced) + game-safe blur pause
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'dlp.ui.motion';
  const XMAS_STORAGE_KEY = 'dlp.ui.xmas';
  const REDUCED_MQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function resolveInitialMode() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'full' || saved === 'reduced') return saved;
    } catch (_) {}
    return REDUCED_MQ && REDUCED_MQ.matches ? 'reduced' : 'full';
  }

  function isXmasSeason(now = new Date()) {
    const m = now.getMonth(); // 0 = Jan, 11 = Dec
    const d = now.getDate();
    return (m === 11 && d >= 28) || (m === 0 && d <= 13);
  }

  function resolveInitialXmas() {
    if (!isXmasSeason()) return 'off';
    try {
      const saved = localStorage.getItem(XMAS_STORAGE_KEY);
      if (saved === 'off' || saved === 'whisper' || saved === 'cozy') return saved;
    } catch (_) {}
    return 'cozy';
  }

  let motionMode = resolveInitialMode();
  let xmasMode = resolveInitialXmas();
  let windowPaused = false;

  function syncRootAttrs() {
    const root = document.documentElement;
    if (root.dataset.motion !== motionMode) root.dataset.motion = motionMode;
    if (xmasMode === 'off') {
      if (root.dataset.xmas) delete root.dataset.xmas;
    } else if (root.dataset.xmas !== xmasMode) {
      root.dataset.xmas = xmasMode;
    }
    if (windowPaused) {
      if (root.dataset.motionPaused !== '1') root.dataset.motionPaused = '1';
    } else if (root.dataset.motionPaused) {
      delete root.dataset.motionPaused;
    }
    document.querySelectorAll('[data-motion-opt]').forEach((btn) => {
      const active = btn.getAttribute('data-motion-opt') === motionMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-xmas-opt]').forEach((btn) => {
      const active = btn.getAttribute('data-xmas-opt') === xmasMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (!windowPaused && motionMode === 'full') {
      window.DLP_BANNER_FX?.ensureLoop?.();
    }
    syncXmasFx();
  }

  function isMotionActive() {
    return motionMode === 'full' && !windowPaused && !document.hidden;
  }

  function setMode(next) {
    motionMode = next === 'reduced' ? 'reduced' : 'full';
    try { localStorage.setItem(STORAGE_KEY, motionMode); } catch (_) {}
    syncRootAttrs();
  }

  function setXmasMode(next) {
    xmasMode = next === 'off' || next === 'whisper' ? next : 'cozy';
    try { localStorage.setItem(XMAS_STORAGE_KEY, xmasMode); } catch (_) {}
    syncRootAttrs();
  }

  function updatePaused() {
    windowPaused = Boolean(document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus()));
    syncRootAttrs();
  }
  document.addEventListener('visibilitychange', updatePaused);
  window.addEventListener('blur', updatePaused);
  window.addEventListener('focus', updatePaused);
  if (REDUCED_MQ && REDUCED_MQ.addEventListener) {
    REDUCED_MQ.addEventListener('change', () => {
      try {
        if (!localStorage.getItem(STORAGE_KEY)) {
          motionMode = REDUCED_MQ.matches ? 'reduced' : 'full';
          syncRootAttrs();
        }
      } catch (_) {}
    });
  }

  // ---- 1. GPU-Only Gliding Indicators (translate3d + scaleX/scaleY, Native CSS Transition) ----
  const glideMap = new WeakMap();

  function ensureGlideEl(container, className) {
    let el = container.querySelector(`:scope > .${className}`);
    if (!el) {
      el = document.createElement('span');
      el.className = className;
      el.setAttribute('aria-hidden', 'true');
      container.appendChild(el);
    }
    return el;
  }

  function updateGlide(container, tabSelector, mode, forceSnap) {
    if (!container) return;
    const active = container.querySelector(`${tabSelector}.active`);
    const cls = mode === 'pill' ? 'motion-glide-pill' : mode === 'vertical' ? 'motion-glide-vbar' : 'motion-glide-bar';
    const bar = ensureGlideEl(container, cls);
    if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
      bar.style.opacity = '0';
      return;
    }

    const left = active.offsetLeft;
    const top = active.offsetTop;
    const width = active.offsetWidth;
    const height = active.offsetHeight;
    const prev = glideMap.get(container);
    if (
      !forceSnap &&
      prev &&
      prev.el === active &&
      Math.abs(prev.left - left) < 1 &&
      Math.abs(prev.top - top) < 1 &&
      Math.abs(prev.width - width) < 1 &&
      Math.abs(prev.height - height) < 1
    ) {
      return;
    }
    glideMap.set(container, { el: active, left, top, width, height });

    const snap = forceSnap || !prev || !isMotionActive();
    if (snap) bar.classList.add('is-snap');
    bar.style.opacity = '1';

    if (mode === 'vertical') {
      // Base height is 100px; scaleY keeps transform 100% GPU-composited.
      bar.style.transform = `translate3d(0, ${top}px, 0) scaleY(${(height / 100).toFixed(4)})`;
    } else if (mode === 'pill') {
      bar.style.transform = `translate3d(${left}px, ${top}px, 0) scale(${(width / 100).toFixed(4)}, ${(height / 100).toFixed(4)})`;
    } else {
      // Base width is 100px; scaleX keeps transform 100% GPU-composited.
      bar.style.transform = `translate3d(${left}px, 0, 0) scaleX(${(width / 100).toFixed(4)})`;
    }

    if (snap) {
      void bar.offsetWidth;
      bar.classList.remove('is-snap');
    }
  }

  function initGlideContainers() {
    const specs = [
      { sel: '.nav-tabs', tab: '.s-tab', mode: 'bar' },
      { sel: '#chat-tabs-bar', tab: '.c-tab', mode: 'bar' },
      { sel: '.seg-tabs', tab: '.seg-tab', mode: 'pill' },
      { sel: '#fps-group', tab: '.fps-pill', mode: 'pill' },
      { sel: '.settings-nav', tab: '.srv-nav-btn', mode: 'vertical' },
    ];
    for (const spec of specs) {
      document.querySelectorAll(spec.sel).forEach((el) => {
        el.classList.add('has-motion-glide');
        if (spec.mode === 'pill') el.classList.add('has-motion-pill');
        let rafPending = false;
        const schedule = (snap) => {
          if (rafPending) return;
          rafPending = true;
          requestAnimationFrame(() => {
            rafPending = false;
            updateGlide(el, spec.tab, spec.mode, snap);
          });
        };
        schedule(true);
        let lastActive = el.querySelector(`${spec.tab}.active`);
        const mo = new MutationObserver((muts) => {
          let relevant = false;
          for (const m of muts) {
            if (m.target && m.target.classList && m.target.classList.contains('motion-glide-bar')) continue;
            if (m.target && m.target.classList && m.target.classList.contains('motion-glide-pill')) continue;
            if (m.target && m.target.classList && m.target.classList.contains('motion-glide-vbar')) continue;
            if (m.type === 'childList') { relevant = true; break; }
            if (m.type === 'attributes' && m.target.matches?.(spec.tab)) { relevant = true; break; }
          }
          if (!relevant) return;
          const nextActive = el.querySelector(`${spec.tab}.active`);
          if (nextActive !== lastActive) {
            lastActive = nextActive;
            schedule(false);
          } else {
            schedule(true);
          }
        });
        mo.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
        if (typeof ResizeObserver === 'function') {
          const ro = new ResizeObserver(() => schedule(true));
          ro.observe(el);
        }
      });
    }
  }

  // ---- 2. Number Ticker / CountUp (Metrics Only — Never Sliders) ----
  const tickerState = new WeakMap();
  const NUM_RE = /^([^\d-]*)(-?\d+(?:\.\d+)?)(.*)$/;

  function countUpElement(el, rawText) {
    if (!el) return;
    const text = String(rawText != null ? rawText : el.textContent || '');
    const m = NUM_RE.exec(text.trim());
    const prev = tickerState.get(el);

    if (!m) {
      tickerState.delete(el);
      return;
    }
    const prefix = m[1];
    const target = parseFloat(m[2]);
    const suffix = m[3];
    const decimals = m[2].includes('.') ? m[2].split('.')[1].length : 0;

    if (!isMotionActive() || !prev || prev.target === target || prev.prefix !== prefix || prev.suffix !== suffix) {
      tickerState.set(el, { target, prefix, suffix, raf: 0, writing: false });
      return;
    }

    if (prev.raf) cancelAnimationFrame(prev.raf);
    const from = prev.current != null ? prev.current : prev.target;
    const start = performance.now();
    const dur = 220;
    const state = { target, current: from, prefix, suffix, raf: 0, writing: false };
    tickerState.set(el, state);

    function step(now) {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      const val = from + (target - from) * eased;
      state.current = val;
      state.writing = true;
      el.textContent = `${prefix}${decimals ? val.toFixed(decimals) : Math.round(val)}${suffix}`;
      state.writing = false;
      if (t < 1 && isMotionActive()) {
        state.raf = requestAnimationFrame(step);
      } else {
        state.raf = 0;
        state.current = target;
        state.writing = true;
        el.textContent = `${prefix}${decimals ? target.toFixed(decimals) : Math.round(target)}${suffix}`;
        state.writing = false;
      }
    }
    state.raf = requestAnimationFrame(step);
  }

  function observeTicker(el) {
    if (!el || el._dlpTickerObs) return;
    el._dlpTickerObs = true;
    countUpElement(el, el.textContent);
    const mo = new MutationObserver(() => {
      const st = tickerState.get(el);
      if (st && st.writing) return;
      countUpElement(el, el.textContent);
    });
    mo.observe(el, { characterData: true, childList: true, subtree: true });
  }

  // ---- 4. Subtle Christmas Canvas FX (Single Low-CPU Canvas: Snowfall + ClickSpark) ----
  let xmasCanvas = null;
  let xmasCtx = null;
  let xmasFlakes = [];
  let xmasSparks = [];
  let xmasTimer = 0;
  let xmasResizeTimer = 0;

  function sizeXmasCanvas() {
    if (!xmasCanvas) return;
    xmasCanvas.width = Math.max(1, Math.floor(window.innerWidth));
    xmasCanvas.height = Math.max(1, Math.floor(window.innerHeight));
  }

  function stopXmasLoop() {
    if (xmasTimer) { clearTimeout(xmasTimer); xmasTimer = 0; }
  }

  function teardownXmasCanvas() {
    stopXmasLoop();
    xmasSparks = [];
    if (xmasCanvas) { xmasCanvas.remove(); xmasCanvas = null; xmasCtx = null; }
  }

  function ensureXmasCanvas() {
    if (!document.body) return false;
    try {
      if (!xmasCanvas) {
        xmasCanvas = document.createElement('canvas');
        xmasCanvas.id = 'xmas-fx-canvas';
        xmasCanvas.setAttribute('aria-hidden', 'true');
        document.body.appendChild(xmasCanvas);
        xmasCtx = xmasCanvas.getContext('2d');
      }
      sizeXmasCanvas();
      if (!xmasFlakes.length) {
        const count = window.innerWidth < 768 ? 14 : 24;
        for (let i = 0; i < count; i++) {
          xmasFlakes.push({
            x: Math.random() * window.innerWidth,
            y: Math.random() * window.innerHeight,
            r: Math.random() * 1.5 + 0.75,
            vy: Math.random() * 0.65 + 0.35,
            vx: (Math.random() - 0.5) * 0.3,
            ph: Math.random() * Math.PI * 2,
            a: Math.random() * 0.32 + 0.16,
          });
        }
      }
      return Boolean(xmasCtx);
    } catch (_) {
      teardownXmasCanvas();
      return false;
    }
  }

  function xmasTick() {
    xmasTimer = 0;
    if (xmasMode !== 'cozy' || !isMotionActive() || !xmasCtx || !xmasCanvas) return;
    const w = xmasCanvas.width;
    const h = xmasCanvas.height;
    const now = performance.now();

    xmasCtx.clearRect(0, 0, w, h);

    for (let i = 0; i < xmasFlakes.length; i++) {
      const f = xmasFlakes[i];
      f.ph += 0.025;
      f.y += f.vy;
      f.x += f.vx + Math.sin(f.ph) * 0.3;
      if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
      if (f.x > w + 4) f.x = -4;
      if (f.x < -4) f.x = w + 4;
      xmasCtx.beginPath();
      xmasCtx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      xmasCtx.fillStyle = `rgba(224, 242, 254, ${f.a.toFixed(2)})`;
      xmasCtx.fill();
    }

    if (xmasSparks.length) {
      for (let i = xmasSparks.length - 1; i >= 0; i--) {
        const sp = xmasSparks[i];
        const p = (now - sp.t0) / sp.dur;
        if (p >= 1) { xmasSparks.splice(i, 1); continue; }
        const ease = 1 - Math.pow(1 - p, 3);
        const r1 = ease * sp.dist;
        const r2 = r1 + (1 - ease) * 7;
        xmasCtx.strokeStyle = sp.color;
        xmasCtx.globalAlpha = 1 - p;
        xmasCtx.lineWidth = 1.5;
        xmasCtx.lineCap = 'round';
        xmasCtx.beginPath();
        xmasCtx.moveTo(sp.cx + Math.cos(sp.ang) * r1, sp.cy + Math.sin(sp.ang) * r1);
        xmasCtx.lineTo(sp.cx + Math.cos(sp.ang) * r2, sp.cy + Math.sin(sp.ang) * r2);
        xmasCtx.stroke();
      }
      xmasCtx.globalAlpha = 1;
    }

    // 25fps cap for snow; faster tick only while click sparks are active
    xmasTimer = setTimeout(xmasTick, xmasSparks.length ? 16 : 40);
  }

  function syncXmasFx() {
    if (xmasMode !== 'cozy' || motionMode === 'reduced') {
      teardownXmasCanvas();
      return;
    }
    if (!isMotionActive()) {
      stopXmasLoop();
      return;
    }
    if (ensureXmasCanvas() && !xmasTimer) {
      xmasTimer = setTimeout(xmasTick, 40);
    }
  }

  window.addEventListener('resize', () => {
    if (!xmasCanvas) return;
    clearTimeout(xmasResizeTimer);
    xmasResizeTimer = setTimeout(sizeXmasCanvas, 150);
  }, { passive: true });

  // ---- 5. Init ----
  function init() {
    syncRootAttrs();
    initGlideContainers();

    document.addEventListener('click', (e) => {
      const optBtn = e.target && e.target.closest ? e.target.closest('[data-motion-opt]') : null;
      if (optBtn) { setMode(optBtn.getAttribute('data-motion-opt')); return; }
      const xmasBtn = e.target && e.target.closest ? e.target.closest('[data-xmas-opt]') : null;
      if (xmasBtn) { setXmasMode(xmasBtn.getAttribute('data-xmas-opt')); return; }
      if (xmasMode === 'cozy' && isMotionActive() && xmasCtx) {
        const t0 = performance.now();
        for (let i = 0; i < 6; i++) {
          xmasSparks.push({
            cx: e.clientX,
            cy: e.clientY,
            ang: (Math.PI * 2 * i) / 6 + Math.random() * 0.25,
            dist: 15 + Math.random() * 9,
            color: i % 2 === 0 ? '#bae6fd' : '#f5c96a',
            t0,
            dur: 380,
          });
        }
        if (!xmasTimer) xmasTimer = setTimeout(xmasTick, 16);
      }
    });

    ['online-count', 'lat-prog-pct'].forEach((id) => {
      observeTicker(document.getElementById(id));
    });
    const pingStrong = document.querySelector('#sess-ping-pill strong');
    if (pingStrong) observeTicker(pingStrong);
  }

  window.DLP_MOTION = {
    getMode: () => motionMode,
    setMode,
    getXmasMode: () => xmasMode,
    setXmasMode,
    isActive: isMotionActive,
    countUp: countUpElement,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
