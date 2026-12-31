// Shared high-craft streamer annotation renderer & studio palette
// Used by in-app live stage, popout hover window, and full-monitor Tauri overlay.
(function (global) {
  'use strict';

  const STUDIO_COLORS = [
    { hex: '#f43f5e', name: 'Crimson' },
    { hex: '#fb923c', name: 'Signal Orange' },
    { hex: '#fbbf24', name: 'Amber Gold' },
    { hex: '#34d399', name: 'Mint Emerald' },
    { hex: '#38bdf8', name: 'Sky Cyan' },
    { hex: '#a78bfa', name: 'Soft Violet' },
    { hex: '#f3f4f6', name: 'Chalk White' },
    { hex: '#0c0d10', name: 'Matte Ink' },
  ];

  const SHAPE_TOOLS = new Set(['arrow', 'rect', 'ellipse', 'line']);
  const SIZE_PRESETS = [2, 5, 10, 16];
  const FADE_PRESETS = [
    { ms: 500, label: '0.5s' },
    { ms: 1000, label: '1s' },
    { ms: 2000, label: '2s' },
  ];
  const STROKE_TTL_MS = 1000;

  const ICONS = {
    collapse: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
    expand: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    cursor: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3l14 7.5-6.2 1.8L10.5 19z"/></svg>',
    pen: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>',
    marker: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20c2.6-3.8 5.4-5.8 8.4-5.8s5.2-2.2 7.6-8.2"/></svg>',
    highlighter: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>',
    arrow: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19L19 5"/><path d="M11 5h8v8"/></svg>',
    rect: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/></svg>',
    ellipse: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>',
    line: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4.5 19.5L19.5 4.5"/></svg>',
    pin: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    fade: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke-dasharray="3.5 3"/><path d="M12 7.5v4.8l3 1.8"/></svg>',
    undo: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
    clear: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14"/></svg>',
    screen: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/></svg>',
  };

  function strokeWidth(tool, baseSize) {
    const b = Math.min(20, Math.max(2, Number(baseSize) || 4));
    if (tool === 'highlighter') return Math.max(14, b * 3.4);
    if (tool === 'marker') return Math.max(6, b * 1.9);
    return b;
  }

  function applyShiftConstraint(tool, startPt, curPt, shiftKey, aspect) {
    if (!shiftKey || !startPt || !curPt) return curPt;
    const dx = curPt[0] - startPt[0];
    const dy = (curPt[1] - startPt[1]) / (aspect || 1);
    if (tool === 'rect' || tool === 'ellipse') {
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      return [
        Math.min(1, Math.max(0, startPt[0] + Math.sign(dx || 1) * m)),
        Math.min(1, Math.max(0, startPt[1] + Math.sign(dy || 1) * m * (aspect || 1))),
      ];
    }
    if (tool === 'line' || tool === 'arrow') {
      const ang = Math.atan2(dy, dx);
      const snapped = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
      const dist = Math.hypot(dx, dy);
      return [
        Math.min(1, Math.max(0, startPt[0] + Math.cos(snapped) * dist)),
        Math.min(1, Math.max(0, startPt[1] + Math.sin(snapped) * dist * (aspect || 1))),
      ];
    }
    return curPt;
  }

  function traceSmoothPath(ctx, pts, tw, th) {
    ctx.beginPath();
    const x0 = pts[0][0] * tw;
    const y0 = pts[0][1] * th;
    ctx.moveTo(x0, y0);
    if (pts.length === 2) {
      ctx.lineTo(pts[1][0] * tw, pts[1][1] * th);
      return;
    }
    for (let i = 1; i < pts.length - 1; i++) {
      const cx = pts[i][0] * tw;
      const cy = pts[i][1] * th;
      const nx = pts[i + 1][0] * tw;
      const ny = pts[i + 1][1] * th;
      ctx.quadraticCurveTo(cx, cy, (cx + nx) * 0.5, (cy + ny) * 0.5);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0] * tw, last[1] * th);
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || '#f43f5e').replace('#', '');
    const n = parseInt(clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean, 16);
    if (!Number.isFinite(n)) return `rgba(244,63,94,${alpha})`;
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
  }

  // Trace one continuous quadratic Bezier sub-path from point index `a` to `b` (inclusive),
  // using exact shared midpoints so adjacent sub-paths meet seamlessly with zero kinks or gaps.
  function traceSubPath(ctx, pts, a, b, tw, th) {
    const lastIdx = pts.length - 1;
    const sx = a === 0 ? pts[0][0] * tw : (pts[a - 1][0] + pts[a][0]) * 0.5 * tw;
    const sy = a === 0 ? pts[0][1] * th : (pts[a - 1][1] + pts[a][1]) * 0.5 * th;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    for (let i = a; i < b; i++) {
      const cx = pts[i][0] * tw;
      const cy = pts[i][1] * th;
      const nx = pts[i + 1][0] * tw;
      const ny = pts[i + 1][1] * th;
      ctx.quadraticCurveTo(cx, cy, (cx + nx) * 0.5, (cy + ny) * 0.5);
    }
    const ex = b === lastIdx ? pts[lastIdx][0] * tw : (pts[b][0] + pts[b + 1][0]) * 0.5 * tw;
    const ey = b === lastIdx ? pts[lastIdx][1] * th : (pts[b][1] + pts[b + 1][1]) * 0.5 * th;
    if (b === lastIdx) {
      ctx.lineTo(ex, ey);
    } else {
      ctx.quadraticCurveTo(pts[b][0] * tw, pts[b][1] * th, ex, ey);
    }
    return { sx, sy, ex, ey };
  }

  function strokeExpireAt(s) {
    const pts = s?.points;
    const ttl = Math.min(30000, Math.max(250, Number(s?.fadeMs) || STROKE_TTL_MS));
    if (!pts || pts.length < 2) return (s?.ts || 0) + ttl;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const tStart = first.length >= 3 ? first[2] : (s.ts || 0);
    const tEnd = last.length >= 3 ? last[2] : (s.ts || tStart);
    if (SHAPE_TOOLS.has(s.tool || 'pen')) return tEnd + ttl;
    if (s.isActive) return tEnd + ttl;
    const sweep = Math.max(Math.max(0, tEnd - tStart), ttl * 0.85);
    return tStart + ttl + sweep;
  }

  function drawStroke(ctx, s, tw, th, dpr, now) {
    const pts = s?.points;
    if (!pts || pts.length < 2) return;
    const tool = s.tool || 'pen';
    const isFade = tool === 'pen' && s.fade !== false && !s.isPreview;
    const ttl = Math.min(30000, Math.max(250, Number(s.fadeMs) || STROKE_TTL_MS));
    const isHl = tool === 'highlighter';
    const baseAlpha = isHl ? 0.34 : 1;
    const lw = strokeWidth(tool, s.size) * dpr;
    const color = s.color || '#f43f5e';

    // Progressive Point-A -> Point-B tail wipe rendered as continuous smooth Bezier paths
    // (zero beaded segments, zero overlapping caps).
    const isFreehand = !SHAPE_TOOLS.has(tool);
    if (isFade && isFreehand && pts.length >= 2) {
      const lastIdx = pts.length - 1;
      const tStart = pts[0].length >= 3 ? pts[0][2] : (s.ts || now);
      const tEnd = pts[lastIdx].length >= 3 ? pts[lastIdx][2] : (s.ts || tStart);
      const sweep = Math.max(Math.max(0, tEnd - tStart), ttl * 0.85);
      const ramp = Math.max(120, ttl * 0.45);

      const alphaAt = (idx) => {
        const u = idx / lastIdx;
        const dieAt = s.isActive
          ? (pts[idx].length >= 3 ? pts[idx][2] : now) + ttl
          : tStart + ttl + u * sweep;
        const remaining = dieAt - now;
        if (remaining <= 0) return 0;
        if (remaining >= ramp) return 1;
        const f = remaining / ramp;
        return f * f * (3 - 2 * f);
      };

      // Find first visible point (k0) and first fully-solid point (k1)
      let k0 = -1;
      let k1 = -1;
      for (let i = 0; i <= lastIdx; i++) {
        const a = alphaAt(i);
        if (k0 === -1 && a > 0.01) k0 = i;
        if (k1 === -1 && a >= 0.995) { k1 = i; break; }
      }
      if (k0 === -1) return;

      ctx.save();
      ctx.lineWidth = lw;
      ctx.lineJoin = 'round';
      if (!isHl) {
        ctx.shadowColor = color === '#0c0d10' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.48)';
        ctx.shadowBlur = Math.max(2, 2.2 * dpr);
      }

      // 1. Solid continuous body (k1 .. lastIdx) in ONE single smooth stroke
      if (k1 !== -1 && k1 < lastIdx) {
        ctx.globalAlpha = baseAlpha;
        ctx.strokeStyle = color;
        ctx.lineCap = k1 === 0 ? 'round' : 'butt';
        traceSubPath(ctx, pts, k1, lastIdx, tw, th);
        ctx.stroke();
        // Round end-cap only at the live tip (lastIdx)
        if (k1 > 0) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(pts[lastIdx][0] * tw, pts[lastIdx][1] * th, lw * 0.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 2. Smooth fading tail (k0 .. fadeEnd) in up to 4 gradient-blended continuous chunks
      const fadeEnd = k1 === -1 ? lastIdx : k1;
      if (fadeEnd > k0) {
        const span = fadeEnd - k0;
        const chunks = Math.min(4, Math.max(1, Math.ceil(span / 8)));
        ctx.globalAlpha = 1;
        ctx.lineCap = 'butt';
        for (let c = 0; c < chunks; c++) {
          const a = k0 + Math.floor((c * span) / chunks);
          const b = c === chunks - 1 ? fadeEnd : k0 + Math.floor(((c + 1) * span) / chunks);
          if (b <= a) continue;
          const { sx, sy, ex, ey } = traceSubPath(ctx, pts, a, b, tw, th);
          const a0 = alphaAt(a) * baseAlpha;
          const a1 = alphaAt(b) * baseAlpha;
          if (Math.hypot(ex - sx, ey - sy) > 1) {
            const grad = ctx.createLinearGradient(sx, sy, ex, ey);
            grad.addColorStop(0, hexToRgba(color, a0));
            grad.addColorStop(1, hexToRgba(color, a1));
            ctx.strokeStyle = grad;
          } else {
            ctx.strokeStyle = hexToRgba(color, (a0 + a1) * 0.5);
          }
          ctx.stroke();
        }
      }
      ctx.restore();
      return;
    }

    const age = now - (s.ts || now);
    let alpha = baseAlpha;
    if (isFade) {
      if (age >= ttl) return;
      const life = 1 - Math.max(0, age) / ttl;
      alpha *= life * life * (3 - 2 * life);
    }
    if (alpha <= 0.01) return;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (!isHl) {
      ctx.shadowColor = color === '#0c0d10' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.48)';
      ctx.shadowBlur = Math.max(2, 2.2 * dpr);
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }

    const x1 = pts[0][0] * tw;
    const y1 = pts[0][1] * th;
    const x2 = pts[pts.length - 1][0] * tw;
    const y2 = pts[pts.length - 1][1] * th;

    if (tool === 'line') {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (tool === 'rect') {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.abs(x2 - x1);
      const rh = Math.abs(y2 - y1);
      const rad = Math.min(6 * dpr, rw * 0.2, rh * 0.2);
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(rx, ry, rw, rh, rad);
      else ctx.rect(rx, ry, rw, rh);
      ctx.stroke();
    } else if (tool === 'ellipse') {
      const cx = (x1 + x2) * 0.5;
      const cy = (y1 + y2) * 0.5;
      const rx = Math.max(1, Math.abs(x2 - x1) * 0.5);
      const ry = Math.max(1, Math.abs(y2 - y1) * 0.5);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (tool === 'arrow') {
      const dist = Math.hypot(x2 - x1, y2 - y1);
      if (dist > 2) {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const headLen = Math.min(dist * 0.45, Math.max(13 * dpr, lw * 3.4));
        const headWing = headLen * 0.54;
        const backDist = headLen * 0.72;
        const shaftX = x2 - Math.cos(ang) * backDist;
        const shaftY = y2 - Math.sin(ang) * backDist;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(shaftX, shaftY);
        ctx.stroke();

        // Crisp swept arrowhead (no shaft cap poking through tip)
        const perpX = -Math.sin(ang) * headWing;
        const perpY = Math.cos(ang) * headWing;
        const baseX = x2 - Math.cos(ang) * headLen;
        const baseY = y2 - Math.sin(ang) * headLen;
        const notchX = x2 - Math.cos(ang) * (headLen * 0.74);
        const notchY = y2 - Math.sin(ang) * (headLen * 0.74);
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(baseX + perpX, baseY + perpY);
        ctx.lineTo(notchX, notchY);
        ctx.lineTo(baseX - perpX, baseY - perpY);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      traceSmoothPath(ctx, pts, tw, th);
      ctx.stroke();
    }
    ctx.restore();
  }

  global.DLP_DRAW = {
    COLORS: STUDIO_COLORS,
    SHAPE_TOOLS,
    SIZE_PRESETS,
    FADE_PRESETS,
    STROKE_TTL_MS,
    ICONS,
    strokeWidth,
    strokeExpireAt,
    applyShiftConstraint,
    drawStroke,
  };
})(window);
