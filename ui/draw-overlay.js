// Full-monitor transparent streamer drawing overlay (Tauri desktop)
// Supports ?mode=canvas (full-screen click-through/drawing surface) and ?mode=bar (left-edge Pure Matte toolbar).
(function () {
  'use strict';

  const DRAW = window.DLP_DRAW;
  const TAURI = window.__TAURI__;
  const invoke = TAURI?.core?.invoke;
  const listen = TAURI?.event?.listen;
  const root = document.getElementById('overlay-root');
  if (!DRAW || !root) return;

  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode') === 'bar' ? 'bar' : 'canvas';
  const SHAPES = [
    { id: 'arrow', label: 'Arrow', key: 'A' },
    { id: 'rect', label: 'Rectangle', key: 'R' },
    { id: 'ellipse', label: 'Circle / Oval', key: 'O' },
    { id: 'line', label: 'Line', key: 'L' },
  ];

  function applyTheme(raw) {
    const clean = String(raw || '').trim();
    if (clean && /^[a-z0-9_-]{1,32}$/i.test(clean)) {
      document.documentElement.dataset.theme = clean;
    } else {
      delete document.documentElement.dataset.theme;
    }
  }
  applyTheme(params.get('theme'));

  function syncOverlay(opts) {
    if (typeof invoke !== 'function') return;
    invoke('set_draw_overlay_state_cmd', {
      drawing: opts.drawing === undefined ? null : opts.drawing,
      barWidth: opts.barWidth ?? null,
      barHeight: opts.barHeight ?? null,
      payload: opts.payload ? JSON.stringify(opts.payload) : null,
    }).catch(() => {});
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // MODE 1: FULL-MONITOR TRANSPARENT CANVAS
  // ═══════════════════════════════════════════════════════════════════════════
  if (mode === 'canvas') {
    const canvas = document.createElement('canvas');
    canvas.className = 'ss-overlay-canvas';
    root.appendChild(canvas);
    const ctx = canvas.getContext('2d');

    const st = {
      tool: 'cursor',
      drawing: false,
      color: DRAW.COLORS[0].hex,
      size: 4,
      fade: true,
      fadeMs: DRAW.STROKE_TTL_MS,
      strokes: [],
      preview: null,
      raf: 0,
    };

    function resizeCanvas() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(window.innerWidth * dpr));
      const h = Math.max(1, Math.round(window.innerHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      renderFrame();
    }
    window.addEventListener('resize', resizeCanvas);

    function ensureLoop() {
      if (st.raf) return;
      st.raf = requestAnimationFrame(renderFrame);
    }

    function renderFrame() {
      st.raf = 0;
      if (!ctx) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const now = Date.now();
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      let keepRunning = false;
      const alive = [];
      for (const s of st.strokes) {
        if ((s.tool || 'pen') === 'pen' && s.fade !== false) {
          const expireAt = typeof DRAW.strokeExpireAt === 'function'
            ? DRAW.strokeExpireAt(s)
            : (s.ts || now) + Math.min(30000, Math.max(250, Number(s.fadeMs) || DRAW.STROKE_TTL_MS));
          if (now >= expireAt) continue;
          keepRunning = true;
        }
        alive.push(s);
        DRAW.drawStroke(ctx, s, canvas.width, canvas.height, dpr, now);
      }
      st.strokes = alive;
      if (st.preview) {
        DRAW.drawStroke(ctx, st.preview, canvas.width, canvas.height, dpr, now);
        keepRunning = true;
      }
      if (keepRunning) {
        ensureLoop();
      } else if (!st.drawing && st.strokes.length === 0) {
        // Hide overlay once all live fading strokes are gone and cursor mode is active.
        syncOverlay({ payload: { type: 'canvas_idle' } });
      }
    }

    function normPt(ev) {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      return [
        Math.min(1, Math.max(0, ev.clientX / w)),
        Math.min(1, Math.max(0, ev.clientY / h)),
      ];
    }

    let activeStroke = null;
    let startPt = null;

    canvas.addEventListener('pointerdown', (ev) => {
      if (!st.drawing || st.tool === 'cursor' || ev.button !== 0) return;
      ev.preventDefault();
      canvas.setPointerCapture?.(ev.pointerId);
      const pt = normPt(ev);
      if (DRAW.SHAPE_TOOLS.has(st.tool)) {
        startPt = pt;
        st.preview = {
          tool: st.tool,
          color: st.color,
          size: st.size,
          fade: false,
          isPreview: true,
          ts: Date.now(),
          points: [pt, pt],
        };
      } else {
        const t = Date.now();
        activeStroke = {
          tool: st.tool,
          color: st.color,
          size: st.size,
          fade: st.tool === 'pen' && st.fade,
          fadeMs: st.fadeMs,
          isActive: true,
          ts: t,
          points: [[pt[0], pt[1], t]],
        };
        st.strokes.push(activeStroke);
      }
      ensureLoop();
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!st.drawing) return;
      if (startPt && st.preview) {
        const pt = normPt(ev);
        const aspect = window.innerWidth / Math.max(1, window.innerHeight);
        const endPt = DRAW.applyShiftConstraint(st.tool, startPt, pt, ev.shiftKey, aspect);
        st.preview.points = [startPt, endPt];
        ensureLoop();
      } else if (activeStroke) {
        const samples = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : null;
        const list = samples && samples.length ? samples : [ev];
        const t = Date.now();
        let added = false;
        for (const sEv of list) {
          const pt = normPt(sEv);
          const prev = activeStroke.points[activeStroke.points.length - 1];
          if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.0012) {
            activeStroke.points.push([pt[0], pt[1], t]);
            added = true;
          }
        }
        if (added) {
          activeStroke.ts = t;
          ensureLoop();
        }
      }
    });

    function finishStroke(ev) {
      if (startPt && st.preview) {
        const pt = normPt(ev);
        const aspect = window.innerWidth / Math.max(1, window.innerHeight);
        const endPt = DRAW.applyShiftConstraint(st.tool, startPt, pt, ev.shiftKey, aspect);
        if (Math.hypot(endPt[0] - startPt[0], endPt[1] - startPt[1]) > 0.004) {
          const id = `ov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          const stroke = {
            id,
            tool: st.tool,
            color: st.color,
            size: st.size,
            fade: false,
            fadeMs: st.fadeMs,
            ts: Date.now(),
            points: [startPt, endPt],
          };
          st.strokes.push(stroke);
          syncOverlay({
            payload: {
              type: 'overlay_stroke',
              id,
              tool: stroke.tool,
              color: stroke.color,
              size: stroke.size,
              fade: stroke.fade,
              points: stroke.points,
            },
          });
        }
        startPt = null;
        st.preview = null;
        ensureLoop();
      } else if (activeStroke) {
        const t = Date.now();
        if (activeStroke.points.length < 2) {
          const p = activeStroke.points[0];
          if (p) activeStroke.points.push([Math.min(1, p[0] + 0.001), p[1], t]);
        }
        activeStroke.ts = t;
        activeStroke.isActive = false;
        const pts = activeStroke.points;
        const step = Math.max(1, Math.ceil(pts.length / 60));
        const sampled = [];
        for (let i = 0; i < pts.length; i += step) sampled.push([pts[i][0], pts[i][1]]);
        const last = pts[pts.length - 1];
        if (last && (sampled.length === 0 || sampled[sampled.length - 1][0] !== last[0] || sampled[sampled.length - 1][1] !== last[1])) {
          sampled.push([last[0], last[1]]);
        }
        const id = activeStroke.id || `ov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        activeStroke.id = id;
        syncOverlay({
          payload: {
            type: 'overlay_stroke',
            id,
            tool: activeStroke.tool,
            color: activeStroke.color,
            size: activeStroke.size,
            fade: activeStroke.fade,
            points: sampled.slice(0, 64),
          },
        });
        activeStroke = null;
        ensureLoop();
      }
    }
    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);

    canvas.addEventListener('contextmenu', (ev) => {
      if (!st.drawing) return;
      ev.preventDefault();
      st.drawing = false;
      st.tool = 'cursor';
      document.body.classList.remove('is-drawing');
      syncOverlay({
        drawing: false,
        payload: { type: 'exit_draw' },
      });
    });

    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && st.drawing) {
        st.drawing = false;
        st.tool = 'cursor';
        document.body.classList.remove('is-drawing');
        syncOverlay({
          drawing: false,
          payload: { type: 'exit_draw' },
        });
      }
    });

    if (typeof listen === 'function') {
      listen('draw-overlay-sync', (event) => {
        let msg = null;
        try {
          msg = typeof event.payload === 'string' ? JSON.parse(event.payload) : event.payload;
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'theme') {
          applyTheme(msg.theme);
          return;
        }
        if (msg.type === 'state') {
          if (typeof msg.tool === 'string') st.tool = msg.tool;
          if (typeof msg.drawing === 'boolean') st.drawing = msg.drawing;
          if (typeof msg.color === 'string') st.color = msg.color;
          if (Number.isFinite(Number(msg.size))) st.size = Math.min(20, Math.max(2, Number(msg.size)));
          if (typeof msg.fade === 'boolean') st.fade = msg.fade;
          if (Number.isFinite(Number(msg.fadeMs))) st.fadeMs = Math.min(30000, Math.max(250, Number(msg.fadeMs)));
          document.body.classList.toggle('is-drawing', st.drawing && st.tool !== 'cursor');
        } else if (msg.type === 'undo') {
          const popped = st.strokes.pop();
          if (popped?.id) syncOverlay({ payload: { type: 'overlay_undo', id: popped.id } });
          ensureLoop();
        } else if (msg.type === 'clear') {
          st.strokes = [];
          st.preview = null;
          syncOverlay({ payload: { type: 'overlay_clear' } });
          ensureLoop();
        }
      });
      syncOverlay({ payload: { type: 'canvas_ready' } });
    }

    resizeCanvas();
    return;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // MODE 2: LEFT-EDGE STREAMER TOOLBAR (Pure Matte Studio)
  // ═══════════════════════════════════════════════════════════════════════════
  const bar = document.createElement('div');
  bar.className = 'ss-screen-toolbox';
  root.appendChild(bar);

  const st = {
    open: false,
    flyout: null,
    tool: 'cursor',
    lastShape: 'arrow',
    color: DRAW.COLORS[0].hex,
    size: 4,
    fade: true,
    fadeMs: DRAW.STROKE_TTL_MS,
  };

  let lastBarW = 0;
  let lastBarH = 0;
  function pushBarState(extraPayload, forceResize = false) {
    const drawing = st.tool !== 'cursor';
    const w = !st.open ? 56 : st.flyout ? 290 : 68;
    const h = !st.open ? 56 : 512;
    const needResize = forceResize || w !== lastBarW || h !== lastBarH;
    if (needResize) { lastBarW = w; lastBarH = h; }
    syncOverlay({
      drawing,
      barWidth: needResize ? w : null,
      barHeight: needResize ? h : null,
      payload: extraPayload || {
        type: 'state',
        tool: st.tool,
        drawing,
        color: st.color,
        size: st.size,
        fade: st.fade,
        fadeMs: st.fadeMs,
      },
    });
  }

  function buildFlyoutHtml() {
    if (st.flyout === 'shapes') {
      return `<div class="ss-flyout" data-ss-flyout="shapes">
        <div class="ss-flyout-title">Shapes</div>
        ${SHAPES.map((sh) => `<button type="button" class="ss-shape-item${st.tool === sh.id ? ' active' : ''}" data-ss-shape="${sh.id}">
          <span class="ss-shape-item-left">${DRAW.ICONS[sh.id] || ''}<span>${sh.label}</span></span>
          <span class="ss-kbd">${sh.key}</span>
        </button>`).join('')}
      </div>`;
    }
    if (st.flyout === 'colors') {
      return `<div class="ss-flyout" data-ss-flyout="colors">
        <div class="ss-flyout-title">Ink Color</div>
        <div class="ss-palette-grid">
          ${DRAW.COLORS.map((c) => `<button type="button" class="ss-palette-dot${st.color === c.hex ? ' active' : ''}" data-ss-color="${c.hex}" title="${c.name}" aria-label="${c.name}" style="background:${c.hex};"></button>`).join('')}
        </div>
      </div>`;
    }
    if (st.flyout === 'size') {
      return `<div class="ss-flyout ss-size-panel" data-ss-flyout="size">
        <div class="ss-flyout-title">Stroke Size</div>
        <div class="ss-size-preview-row">
          <div class="ss-size-preview-stage">
            <span id="os-size-dot" style="width:${st.size}px;height:${st.size}px;border-radius:50%;background:${st.color};display:block;"></span>
          </div>
          <span class="mono-xs tabular" id="os-size-val">${st.size}px</span>
        </div>
        <input type="range" class="ss-size-slider" min="2" max="20" step="1" value="${st.size}" data-ss-size-slider aria-label="Stroke width in pixels">
        <div class="ss-size-presets">
          ${DRAW.SIZE_PRESETS.map((p) => {
            const dp = Math.min(14, Math.max(4, Math.round(p * 0.72 + 2)));
            return `<button type="button" class="ss-size-preset${st.size === p ? ' active' : ''}" data-ss-size-val="${p}" title="${p}px" aria-label="${p} pixels"><span style="width:${dp}px;height:${dp}px;"></span></button>`;
          }).join('')}
        </div>
      </div>`;
    }
    if (st.flyout === 'fade') {
      const presets = DRAW.FADE_PRESETS || [
        { ms: 500, label: '0.5s' },
        { ms: 1000, label: '1s' },
        { ms: 2000, label: '2s' },
      ];
      return `<div class="ss-flyout ss-size-panel" data-ss-flyout="fade">
        <div class="ss-flyout-title">Auto-Fade (Pen)</div>
        <button type="button" class="ss-shape-item${st.fade ? ' active' : ''}" data-ss-fade-toggle="1">
          <span>Fade trail slowly</span>
          <span class="ss-kbd">${st.fade ? 'ON' : 'OFF'}</span>
        </button>
        <div class="ss-size-presets">
          ${presets.map((p) => `<button type="button" class="ss-size-preset${st.fade && st.fadeMs === p.ms ? ' active' : ''}" data-ss-fade-ms="${p.ms}" title="Fade after ${p.label}">${p.label}</button>`).join('')}
        </div>
      </div>`;
    }
    return '';
  }

  function renderBar() {
    if (!st.open) {
      bar.innerHTML = `<button type="button" class="ss-tb-toggle${st.tool !== 'cursor' ? ' is-active' : ''}" data-ss-toggle="1" title="Open screen drawing tools (Alt+T)" aria-label="Open screen drawing tools">${DRAW.ICONS.expand}<span class="ss-tb-key">T</span></button>`;
    } else {
      const shapeActive = DRAW.SHAPE_TOOLS.has(st.tool);
      const shapeIcon = DRAW.ICONS[shapeActive ? st.tool : st.lastShape] || DRAW.ICONS.arrow;
      const dotPx = Math.min(15, Math.max(4, Math.round(st.size * 0.72 + 2)));
      bar.innerHTML = `
        <div class="ss-tb-rail" role="toolbar" aria-label="Streamer screen drawing tools">
          <button type="button" class="ss-tb-tool" data-ss-toggle="1" title="Collapse toolbar (Alt+T)" aria-label="Collapse toolbar">${DRAW.ICONS.collapse}<span class="ss-tb-key">T</span></button>
          <div class="ss-tb-hsep"></div>
          <button type="button" class="ss-tb-tool${st.tool === 'cursor' ? ' active' : ''}" data-ss-tool="cursor" title="Cursor / Click-through (Alt+1)" aria-label="Cursor">${DRAW.ICONS.cursor}<span class="ss-tb-key">1</span></button>
          <button type="button" class="ss-tb-tool${st.tool === 'pen' ? ' active' : ''}" data-ss-tool="pen" title="Pen (Alt+2)" aria-label="Pen">${DRAW.ICONS.pen}<span class="ss-tb-key">2</span></button>
          <button type="button" class="ss-tb-tool${st.tool === 'marker' ? ' active' : ''}" data-ss-tool="marker" title="Marker (Alt+3)" aria-label="Marker">${DRAW.ICONS.marker}<span class="ss-tb-key">3</span></button>
          <button type="button" class="ss-tb-tool${st.tool === 'highlighter' ? ' active' : ''}" data-ss-tool="highlighter" title="Highlighter (Alt+4)" aria-label="Highlighter">${DRAW.ICONS.highlighter}<span class="ss-tb-key">4</span></button>
          <button type="button" class="ss-tb-tool has-sub${shapeActive || st.flyout === 'shapes' ? ' active' : ''}" data-ss-open-flyout="shapes" title="Shapes: Arrow, Rectangle, Circle, Line (Alt+5)" aria-label="Choose shape" aria-expanded="${st.flyout === 'shapes' ? 'true' : 'false'}">${shapeIcon}<span class="ss-tb-key">5</span></button>
          <div class="ss-tb-hsep"></div>
          <button type="button" class="ss-tb-swatch-btn${st.flyout === 'colors' ? ' active' : ''}" data-ss-open-flyout="colors" title="Ink Color" aria-label="Pick ink color" aria-expanded="${st.flyout === 'colors' ? 'true' : 'false'}"><span class="ss-tb-swatch-core" style="background:${st.color};"></span></button>
          <button type="button" class="ss-tb-size-btn${st.flyout === 'size' ? ' active' : ''}" data-ss-open-flyout="size" title="Stroke Size (${st.size}px)" aria-label="Pick stroke size" aria-expanded="${st.flyout === 'size' ? 'true' : 'false'}"><span class="ss-tb-size-dot" style="width:${dotPx}px;height:${dotPx}px;"></span></button>
          <div class="ss-tb-hsep"></div>
          <button type="button" class="ss-tb-tool" data-ss-undo="1" title="Undo (Alt+U)" aria-label="Undo">${DRAW.ICONS.undo}<span class="ss-tb-key">U</span></button>
          <button type="button" class="ss-tb-tool" data-ss-clear="1" title="Clear screen ink (Alt+X)" aria-label="Clear screen ink">${DRAW.ICONS.clear}<span class="ss-tb-key">X</span></button>
          <div class="ss-tb-hsep"></div>
          <button type="button" class="ss-tb-tool has-sub${st.fade || st.flyout === 'fade' ? ' active' : ''}" data-ss-open-flyout="fade" title="Auto-fade pen timer (${st.fade ? `${st.fadeMs / 1000}s` : 'Off'}) (Alt+F)" aria-label="Auto-fade options" aria-expanded="${st.flyout === 'fade' ? 'true' : 'false'}">${DRAW.ICONS.fade}<span class="ss-tb-key">F</span></button>
        </div>
        ${buildFlyoutHtml()}
      `;
    }

    bar.querySelector('[data-ss-toggle]')?.addEventListener('click', () => {
      st.open = !st.open;
      if (!st.open) st.flyout = null;
      renderBar();
      pushBarState();
    });
    bar.querySelectorAll('[data-ss-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.tool = btn.dataset.ssTool || 'cursor';
        st.flyout = null;
        renderBar();
        pushBarState();
      });
    });
    bar.querySelectorAll('[data-ss-open-flyout]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const k = btn.dataset.ssOpenFlyout;
        st.flyout = st.flyout === k ? null : k;
        renderBar();
        pushBarState();
      });
    });
    bar.querySelectorAll('[data-ss-shape]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.ssShape;
        if (!sid) return;
        st.lastShape = sid;
        st.tool = sid;
        st.flyout = null;
        renderBar();
        pushBarState();
      });
    });
    bar.querySelectorAll('[data-ss-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.color = btn.dataset.ssColor || DRAW.COLORS[0].hex;
        st.flyout = null;
        renderBar();
        pushBarState();
      });
    });
    bar.querySelector('[data-ss-size-slider]')?.addEventListener('input', (ev) => {
      st.size = Math.min(20, Math.max(2, Number(ev.target.value) || 4));
      const dot = document.getElementById('os-size-dot');
      const val = document.getElementById('os-size-val');
      if (dot) { dot.style.width = `${st.size}px`; dot.style.height = `${st.size}px`; }
      if (val) val.textContent = `${st.size}px`;
      bar.querySelectorAll('[data-ss-size-val]').forEach((p) => p.classList.toggle('active', Number(p.dataset.ssSizeVal) === st.size));
      const railDot = bar.querySelector('.ss-tb-size-dot');
      if (railDot) {
        const dp = Math.min(15, Math.max(4, Math.round(st.size * 0.72 + 2)));
        railDot.style.width = `${dp}px`;
        railDot.style.height = `${dp}px`;
      }
      pushBarState();
    });
    bar.querySelectorAll('[data-ss-size-val]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.size = Math.min(20, Math.max(2, Number(btn.dataset.ssSizeVal) || 4));
        st.flyout = null;
        renderBar();
        pushBarState();
      });
    });
    bar.querySelector('[data-ss-fade-toggle]')?.addEventListener('click', () => {
      st.fade = !st.fade;
      renderBar();
      pushBarState();
    });
    bar.querySelectorAll('[data-ss-fade-ms]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.fadeMs = Math.min(30000, Math.max(250, Number(btn.dataset.ssFadeMs) || DRAW.STROKE_TTL_MS));
        st.fade = true;
        st.flyout = null;
        renderBar();
        pushBarState();
      });
    });
    bar.querySelector('[data-ss-undo]')?.addEventListener('click', () => {
      pushBarState({ type: 'undo' });
    });
    bar.querySelector('[data-ss-clear]')?.addEventListener('click', () => {
      pushBarState({ type: 'clear' });
    });
  }

  document.addEventListener('pointerdown', (ev) => {
    if (st.flyout && !ev.target.closest?.('.ss-tb-rail, .ss-flyout')) {
      st.flyout = null;
      renderBar();
      pushBarState();
    }
  });

  function handleHotkeyAction(action) {
    if (action === 'toggle') {
      st.open = !st.open;
      if (!st.open) st.flyout = null;
      renderBar();
      pushBarState();
    } else if (action === 'cursor' || action === 'pen' || action === 'marker' || action === 'highlighter') {
      st.tool = action;
      st.flyout = null;
      renderBar();
      pushBarState();
    } else if (action === 'shapes') {
      st.open = true;
      st.flyout = st.flyout === 'shapes' ? null : 'shapes';
      renderBar();
      pushBarState();
    } else if (action === 'undo') {
      pushBarState({ type: 'undo' });
    } else if (action === 'clear') {
      pushBarState({ type: 'clear' });
    } else if (action === 'fade') {
      st.fade = !st.fade;
      renderBar();
      pushBarState();
    }
  }

  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      pushBarState({ type: 'undo' });
      return;
    }
    if (ev.key === 'Escape') {
      st.tool = 'cursor';
      st.flyout = null;
      renderBar();
      pushBarState();
      return;
    }
    if (ev.ctrlKey || ev.metaKey) return;
    const k = ev.key.toLowerCase();
    const map = { '1': 'cursor', '2': 'pen', '3': 'marker', '4': 'highlighter', v: 'cursor', p: 'pen', m: 'marker', h: 'highlighter', a: 'arrow', r: 'rect', o: 'ellipse', l: 'line' };
    if (k === 't') {
      handleHotkeyAction('toggle');
    } else if (k === '5' || k === 's') {
      handleHotkeyAction('shapes');
    } else if (map[k]) {
      st.tool = map[k];
      if (DRAW.SHAPE_TOOLS.has(st.tool)) st.lastShape = st.tool;
      st.flyout = null;
      renderBar();
      pushBarState();
    } else if (k === '[') {
      st.size = Math.max(2, st.size - 2);
      renderBar();
      pushBarState();
    } else if (k === ']') {
      st.size = Math.min(20, st.size + 2);
      renderBar();
      pushBarState();
    } else if (k === 'f') {
      handleHotkeyAction('fade');
    } else if (k === 'u') {
      handleHotkeyAction('undo');
    } else if (k === 'x' || k === 'c') {
      handleHotkeyAction('clear');
    }
  });

  if (typeof listen === 'function') {
    listen('draw-overlay-hotkey', (event) => {
      const action = typeof event.payload === 'string' ? event.payload : '';
      if (action) handleHotkeyAction(action);
    });
    listen('draw-overlay-sync', (event) => {
      let msg = null;
      try {
        msg = typeof event.payload === 'string' ? JSON.parse(event.payload) : event.payload;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'theme') {
        applyTheme(msg.theme);
      } else if (msg.type === 'canvas_ready') {
        pushBarState();
      } else if (msg.type === 'exit_draw') {
        st.tool = 'cursor';
        st.flyout = null;
        renderBar();
        pushBarState();
      }
    });
  }

  renderBar();
  pushBarState(null, true);
})();
