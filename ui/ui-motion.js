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
  const REDUCED_MQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function resolveInitialMode() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'full' || saved === 'reduced') return saved;
    } catch (_) {}
    return REDUCED_MQ && REDUCED_MQ.matches ? 'reduced' : 'full';
  }

  let motionMode = resolveInitialMode();
  let windowPaused = false;

  function syncRootAttrs() {
    const root = document.documentElement;
    if (root.dataset.motion !== motionMode) root.dataset.motion = motionMode;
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
    if (!windowPaused && motionMode === 'full') {
      window.DLP_BANNER_FX?.ensureLoop?.();
    }
  }

  function isMotionActive() {
    return motionMode === 'full' && !windowPaused && !document.hidden;
  }

  function setMode(next) {
    motionMode = next === 'reduced' ? 'reduced' : 'full';
    try { localStorage.setItem(STORAGE_KEY, motionMode); } catch (_) {}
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

  // ---- 2. Lightweight Cached-Rect Pointer Sheen (Small Cards Only, GPU translate3d) ----
  const SPOTLIGHT_SEL = '.lvl-card, .cluster-card, .theme-card';
  let activeSpotEl = null;
  let activeSpotRect = null;
  let spotGlowEl = null;
  let ptrRaf = 0;
  let lastPtrX = 0;
  let lastPtrY = 0;

  function ensureSpotGlow(card) {
    if (!spotGlowEl) {
      spotGlowEl = document.createElement('span');
      spotGlowEl.className = 'motion-spot-glow';
      spotGlowEl.setAttribute('aria-hidden', 'true');
    }
    if (spotGlowEl.parentNode !== card) card.appendChild(spotGlowEl);
    return spotGlowEl;
  }

  function clearSpot() {
    if (activeSpotEl) {
      activeSpotEl.classList.remove('is-spot-hover');
      activeSpotEl = null;
      activeSpotRect = null;
    }
    if (spotGlowEl && spotGlowEl.parentNode) {
      spotGlowEl.parentNode.removeChild(spotGlowEl);
    }
  }

  function applySpotlight() {
    ptrRaf = 0;
    if (!activeSpotEl || !activeSpotRect || !isMotionActive()) return;
    const x = lastPtrX - activeSpotRect.left;
    const y = lastPtrY - activeSpotRect.top;
    const glow = ensureSpotGlow(activeSpotEl);
    glow.style.transform = `translate3d(${(x - 110).toFixed(1)}px, ${(y - 110).toFixed(1)}px, 0)`;
  }

  document.addEventListener('pointermove', (e) => {
    if (!isMotionActive() || e.pointerType === 'touch') return;
    const card = e.target && e.target.closest ? e.target.closest(SPOTLIGHT_SEL) : null;
    if (card !== activeSpotEl) {
      clearSpot();
      if (card) {
        activeSpotEl = card;
        activeSpotRect = card.getBoundingClientRect();
        card.classList.add('is-spot-hover');
        ensureSpotGlow(card);
      }
    }
    if (!activeSpotEl) return;
    lastPtrX = e.clientX;
    lastPtrY = e.clientY;
    if (!ptrRaf) ptrRaf = requestAnimationFrame(applySpotlight);
  }, { passive: true });

  window.addEventListener('scroll', () => {
    if (activeSpotEl) activeSpotRect = activeSpotEl.getBoundingClientRect();
  }, { passive: true, capture: true });

  document.addEventListener('pointerleave', clearSpot, true);

  // ---- 3. Number Ticker / CountUp (Metrics Only — Never Sliders) ----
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

  // ---- 4. Init ----
  function init() {
    syncRootAttrs();
    initGlideContainers();

    document.addEventListener('click', (e) => {
      const optBtn = e.target && e.target.closest ? e.target.closest('[data-motion-opt]') : null;
      if (optBtn) setMode(optBtn.getAttribute('data-motion-opt'));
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
    isActive: isMotionActive,
    countUp: countUpElement,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
