/* DeadlockPersian — 8 Custom Artworks + 30 Curated Banner Backgrounds + 50 Canvas 2D Procedural VFX Animations */
(() => {
  'use strict';

  const ART_PRESETS = [
    { id: 'preset:art-citadel-dusk', label: 'Citadel Dusk', cat: 'art', img: 'assets/banners/citadel-dusk.webp' },
    { id: 'preset:art-astral-rift', label: 'Astral Rift Art', cat: 'art', img: 'assets/banners/astral-rift.webp' },
    { id: 'preset:art-obsidian-forge', label: 'Obsidian Forge Art', cat: 'art', img: 'assets/banners/obsidian-forge.webp' },
    { id: 'preset:art-emerald-sanctum', label: 'Emerald Sanctum Art', cat: 'art', img: 'assets/banners/emerald-sanctum.webp' },
    { id: 'preset:art-crimson-eclipse', label: 'Crimson Eclipse Art', cat: 'art', img: 'assets/banners/crimson-eclipse.webp' },
    { id: 'preset:art-cyber-alley', label: 'Rain Alley Art', cat: 'art', img: 'assets/banners/cyber-alley.webp' },
    { id: 'preset:art-arctic-spire', label: 'Arctic Spire Art', cat: 'art', img: 'assets/banners/arctic-spire.webp' },
    { id: 'preset:art-gilded-vault', label: 'Gilded Vault Art', cat: 'art', img: 'assets/banners/gilded-vault.webp' },
  ];

  const PRESETS = [
    ...ART_PRESETS,
    // Atmospheric Multi-Layer Scenes (18)
    { id: 'preset:deadlock-brass', label: 'Deadlock Brass', cat: 'scenes', css: 'radial-gradient(110% 95% at 80% 15%, rgba(214,180,112,0.34), transparent 58%), radial-gradient(80% 90% at 15% 100%, rgba(168,118,52,0.22), transparent 60%), linear-gradient(135deg, #1b1814 0%, #111217 55%, #0c0d11 100%)' },
    { id: 'preset:obsidian-forge', label: 'Obsidian Forge', cat: 'scenes', css: 'radial-gradient(95% 85% at 50% 105%, rgba(234,88,12,0.44), transparent 62%), radial-gradient(60% 70% at 85% 20%, rgba(251,146,60,0.18), transparent 55%), linear-gradient(160deg, #1b1210 0%, #131114 55%, #0b0b0e 100%)' },
    { id: 'preset:crimson-citadel', label: 'Crimson Citadel', cat: 'scenes', css: 'radial-gradient(85% 95% at 75% 22%, rgba(220,38,38,0.42), transparent 58%), radial-gradient(70% 80% at 20% 90%, rgba(127,29,29,0.35), transparent 60%), linear-gradient(135deg, #210e13 0%, #140f15 55%, #0b0c10 100%)' },
    { id: 'preset:emerald-sanctum', label: 'Emerald Sanctum', cat: 'scenes', css: 'radial-gradient(95% 95% at 72% 20%, rgba(16,185,129,0.36), transparent 58%), radial-gradient(80% 85% at 18% 95%, rgba(6,95,70,0.38), transparent 62%), linear-gradient(140deg, #0b1f1a 0%, #0e1617 55%, #0a0e10 100%)' },
    { id: 'preset:abyssal-tide', label: 'Abyssal Tide', cat: 'scenes', css: 'radial-gradient(100% 90% at 82% 18%, rgba(14,165,233,0.38), transparent 58%), radial-gradient(80% 90% at 15% 100%, rgba(30,58,138,0.45), transparent 65%), linear-gradient(145deg, #0b192c 0%, #0d1424 55%, #090d16 100%)' },
    { id: 'preset:astral-rift', label: 'Astral Rift', cat: 'scenes', css: 'radial-gradient(85% 90% at 78% 18%, rgba(139,92,246,0.42), transparent 56%), radial-gradient(80% 85% at 22% 95%, rgba(56,189,248,0.28), transparent 60%), linear-gradient(135deg, #1b1332 0%, #121222 55%, #0c0d14 100%)' },
    { id: 'preset:solar-eclipse', label: 'Solar Eclipse', cat: 'scenes', css: 'radial-gradient(circle at 72% 50%, #090a0e 0 18%, rgba(251,191,36,0.58) 21%, rgba(217,119,6,0.22) 34%, transparent 60%), linear-gradient(135deg, #1a1510 0%, #0e0f14 100%)' },
    { id: 'preset:cyber-grid', label: 'Cyber Horizon', cat: 'scenes', css: 'linear-gradient(180deg, transparent 58%, rgba(56,189,248,0.16) 100%), repeating-linear-gradient(90deg, rgba(56,189,248,0.08) 0 1px, transparent 1px 18px), repeating-linear-gradient(0deg, rgba(56,189,248,0.08) 0 1px, transparent 1px 14px), linear-gradient(160deg, #0d1828 0%, #0b0e17 100%)' },
    { id: 'preset:carbon-steel', label: 'Carbon Steel', cat: 'scenes', css: 'repeating-linear-gradient(45deg, rgba(255,255,255,0.03) 0 2px, transparent 2px 6px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.025) 0 2px, transparent 2px 6px), linear-gradient(135deg, #252935 0%, #14171f 60%, #0d0f14 100%)' },
    { id: 'preset:velvet-rose', label: 'Velvet Rose', cat: 'scenes', css: 'radial-gradient(90% 90% at 75% 22%, rgba(244,63,94,0.38), transparent 56%), radial-gradient(80% 90% at 15% 100%, rgba(136,19,55,0.38), transparent 62%), linear-gradient(135deg, #26101b 0%, #151018 60%, #0e0c12 100%)' },
    { id: 'preset:arctic-glacier', label: 'Arctic Glacier', cat: 'scenes', css: 'radial-gradient(100% 95% at 76% 12%, rgba(186,230,253,0.32), transparent 56%), radial-gradient(80% 80% at 18% 92%, rgba(56,189,248,0.26), transparent 60%), linear-gradient(145deg, #132230 0%, #101720 60%, #0b0f15 100%)' },
    { id: 'preset:toxic-reactor', label: 'Reactor Core', cat: 'scenes', css: 'radial-gradient(85% 95% at 78% 45%, rgba(132,204,22,0.34), transparent 56%), radial-gradient(75% 85% at 22% 90%, rgba(21,128,61,0.3), transparent 60%), linear-gradient(135deg, #131f12 0%, #101513 60%, #0b0e0d 100%)' },
    { id: 'preset:sunset-noir', label: 'Sunset Noir', cat: 'scenes', css: 'radial-gradient(90% 80% at 75% 85%, rgba(249,115,22,0.36), transparent 58%), radial-gradient(90% 85% at 25% 20%, rgba(190,24,93,0.34), transparent 60%), linear-gradient(135deg, #26121e 0%, #19131c 55%, #0f0d14 100%)' },
    { id: 'preset:imperial-gold', label: 'Imperial Gold', cat: 'scenes', css: 'repeating-linear-gradient(135deg, rgba(214,193,148,0.06) 0 1px, transparent 1px 16px), radial-gradient(90% 90% at 85% 20%, rgba(234,179,8,0.32), transparent 58%), linear-gradient(135deg, #241d11 0%, #151310 60%, #0d0d10 100%)' },
    { id: 'preset:plasma-cobalt', label: 'Plasma Cobalt', cat: 'scenes', css: 'radial-gradient(95% 90% at 74% 25%, rgba(59,130,246,0.44), transparent 58%), radial-gradient(70% 80% at 15% 100%, rgba(99,102,241,0.28), transparent 60%), linear-gradient(135deg, #101c38 0%, #0f1322 60%, #0b0d14 100%)' },
    { id: 'preset:blood-velvet', label: 'Blood Velvet', cat: 'scenes', css: 'radial-gradient(100% 100% at 50% 0%, rgba(153,27,27,0.48), transparent 68%), linear-gradient(180deg, #260d11 0%, #140b0e 60%, #0b090c 100%)' },
    { id: 'preset:blueprint-hud', label: 'Blueprint HUD', cat: 'scenes', css: 'repeating-linear-gradient(90deg, rgba(148,163,184,0.07) 0 1px, transparent 1px 14px), repeating-linear-gradient(0deg, rgba(148,163,184,0.07) 0 1px, transparent 1px 14px), linear-gradient(145deg, #11223a 0%, #0d1626 60%, #0a101b 100%)' },
    { id: 'preset:ash-monolith', label: 'Ash Monolith', cat: 'scenes', css: 'linear-gradient(118deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.02) 38%, transparent 38.5%), linear-gradient(135deg, #292d38 0%, #181b23 55%, #101218 100%)' },

    // Clean Matte Gradients (12)
    { id: 'preset:matte-graphite', label: 'Matte Graphite', cat: 'matte', css: 'linear-gradient(135deg, #242834, #14161c)' },
    { id: 'preset:midnight-steel', label: 'Midnight Steel', cat: 'matte', css: 'linear-gradient(135deg, #1e3a5f, #0f172a)' },
    { id: 'preset:dusk-violet', label: 'Dusk Violet', cat: 'matte', css: 'linear-gradient(135deg, #3b1d4a, #111827)' },
    { id: 'preset:forest-slate', label: 'Forest Slate', cat: 'matte', css: 'linear-gradient(135deg, #143a2d, #0f1714)' },
    { id: 'preset:ember-iron', label: 'Ember Iron', cat: 'matte', css: 'linear-gradient(135deg, #4a2511, #161311)' },
    { id: 'preset:ocean-abyss', label: 'Ocean Abyss', cat: 'matte', css: 'linear-gradient(135deg, #0f364a, #0b131d)' },
    { id: 'preset:crimson-dark', label: 'Crimson Dark', cat: 'matte', css: 'linear-gradient(135deg, #4c141c, #150e11)' },
    { id: 'preset:antique-bronze', label: 'Antique Bronze', cat: 'matte', css: 'linear-gradient(135deg, #43351d, #161410)' },
    { id: 'preset:teal-shadow', label: 'Teal Shadow', cat: 'matte', css: 'linear-gradient(135deg, #134446, #0d1618)' },
    { id: 'preset:plum-obsidian', label: 'Plum Obsidian', cat: 'matte', css: 'linear-gradient(135deg, #431838, #140f17)' },
    { id: 'preset:cobalt-matte', label: 'Cobalt Matte', cat: 'matte', css: 'linear-gradient(135deg, #1d2d5c, #0f1320)' },
    { id: 'preset:pure-pitch', label: 'Pure Pitch', cat: 'matte', css: 'linear-gradient(135deg, #171920, #0c0d10)' },
  ];

  const PRESET_MAP = new Map(PRESETS.map((p) => [p.id, p]));

  const EFFECTS = [
    { id: 'none', label: 'None', cat: 'all' },
    // Weather & Nature (10)
    { id: 'rain', label: 'Heavy Rain', cat: 'weather' },
    { id: 'thunder', label: 'Thunderstorm', cat: 'weather' },
    { id: 'snow', label: 'Blizzard Snow', cat: 'weather' },
    { id: 'sakura', label: 'Sakura Drift', cat: 'weather' },
    { id: 'autumn', label: 'Autumn Leaves', cat: 'weather' },
    { id: 'fireflies', label: 'Firefly Glade', cat: 'weather' },
    { id: 'mist', label: 'Rolling Mist', cat: 'weather' },
    { id: 'sandstorm', label: 'Sandstorm', cat: 'weather' },
    { id: 'acidrain', label: 'Acid Downpour', cat: 'weather' },
    { id: 'frost', label: 'Ice Crystals', cat: 'weather' },
    // Cosmic & Light (10)
    { id: 'starfield', label: 'Deep Starfield', cat: 'cosmic' },
    { id: 'meteors', label: 'Meteor Shower', cat: 'cosmic' },
    { id: 'aurora', label: 'Northern Aurora', cat: 'cosmic' },
    { id: 'nebula', label: 'Cosmic Nebula', cat: 'cosmic' },
    { id: 'eclipse', label: 'Solar Corona', cat: 'cosmic' },
    { id: 'sunbeams', label: 'Godrays', cat: 'cosmic' },
    { id: 'prism', label: 'Prism Beams', cat: 'cosmic' },
    { id: 'warp', label: 'Hyperspace Warp', cat: 'cosmic' },
    { id: 'constellation', label: 'Constellation', cat: 'cosmic' },
    { id: 'moonbeam', label: 'Lunar Shimmer', cat: 'cosmic' },
    // Fire & Energy (10)
    { id: 'embers', label: 'Rising Embers', cat: 'energy' },
    { id: 'inferno', label: 'Inferno Blaze', cat: 'energy' },
    { id: 'plasma', label: 'Plasma Arc', cat: 'energy' },
    { id: 'shockwave', label: 'Shockwave', cat: 'energy' },
    { id: 'lasergrid', label: 'Laser Sweep', cat: 'energy' },
    { id: 'voidrift', label: 'Void Vortex', cat: 'energy' },
    { id: 'soulfire', label: 'Occult Soulfire', cat: 'energy' },
    { id: 'supernova', label: 'Nova Flare', cat: 'energy' },
    { id: 'volcanic', label: 'Magma Veins', cat: 'energy' },
    { id: 'ionstorm', label: 'Ion Surge', cat: 'energy' },
    // Cyber & HUD (10)
    { id: 'matrix', label: 'Matrix Rain', cat: 'cyber' },
    { id: 'glitch', label: 'Signal Glitch', cat: 'cyber' },
    { id: 'scanlines', label: 'CRT Sweep', cat: 'cyber' },
    { id: 'radar', label: 'Tactical Radar', cat: 'cyber' },
    { id: 'synthwave', label: 'Synth Horizon', cat: 'cyber' },
    { id: 'equalizer', label: 'Audio Spectrum', cat: 'cyber' },
    { id: 'hexpulse', label: 'Hex Lattice', cat: 'cyber' },
    { id: 'datastream', label: 'Data Stream', cat: 'cyber' },
    { id: 'blueprint', label: 'CAD Reticle', cat: 'cyber' },
    { id: 'hologram', label: 'Holofoil Sheen', cat: 'cyber' },
    // Occult & Geometric (10)
    { id: 'runes', label: 'Occult Sigil', cat: 'occult' },
    { id: 'diamonds', label: 'Brass Diamonds', cat: 'occult' },
    { id: 'chevrons', label: 'Tactical Wave', cat: 'occult' },
    { id: 'golddust', label: 'Gilded Dust', cat: 'occult' },
    { id: 'confetti', label: 'Victory Ribbons', cat: 'occult' },
    { id: 'bubbles', label: 'Hydro Shards', cat: 'occult' },
    { id: 'smoke', label: 'Noir Smoke', cat: 'occult' },
    { id: 'ripples', label: 'Echo Ripples', cat: 'occult' },
    { id: 'spotlight', label: 'Spotlights', cat: 'occult' },
    { id: 'shards', label: 'Obsidian Shards', cat: 'occult' },
  ];

  const EFFECT_SET = new Set(EFFECTS.map((e) => e.id));
  const MATRIX_CHARS = '01アイウエオカキクケコサシスセソﾀﾁﾂﾃﾄ79XZ';

  // Deterministic pseudo-random helper [0, 1)
  function hrand(i, salt) {
    const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  function buildFxHtml(fxId, opts = {}) {
    const id = String(fxId || 'none');
    if (!id || id === 'none' || !EFFECT_SET.has(id)) return '';
    return `<canvas class="fx-canvas" data-fx="${id}" data-fx-compact="${opts.compact ? '1' : '0'}"></canvas>`;
  }

  // ---------- High-Craft Procedural Canvas 2D VFX Renderer ----------
  function drawGlowDot(ctx, x, y, r, inner, outer) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, inner);
    g.addColorStop(0.45, outer);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  function drawJaggedBolt(ctx, x1, y1, x2, y2, disp, seed) {
    const pts = [[x1, y1]];
    const segs = 7;
    for (let i = 1; i < segs; i++) {
      const f = i / segs;
      const ox = (hrand(i, seed) - 0.5) * disp;
      const oy = (hrand(i, seed + 17) - 0.5) * disp * 0.35;
      pts.push([x1 + (x2 - x1) * f + ox, y1 + (y2 - y1) * f + oy]);
    }
    pts.push([x2, y2]);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
    return pts;
  }

  function renderEffect(ctx, id, w, h, t, compact) {
    ctx.clearRect(0, 0, w, h);
    const scale = compact ? 0.62 : 1;
    const cnt = (full) => Math.max(4, Math.round(full * (compact ? 0.58 : 1)));

    switch (id) {
      case 'rain':
      case 'acidrain':
      case 'thunder': {
        const isAcid = id === 'acidrain';
        const isTh = id === 'thunder';
        const N = cnt(isTh ? 42 : 48);
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = 0; i < N; i++) {
          const depth = 0.35 + hrand(i, 1) * 0.65;
          const speed = (180 + depth * 220) * (isTh ? 1.25 : 1);
          const x0 = hrand(i, 2) * (w + 60) - 20;
          const y = ((hrand(i, 3) * (h + 40) + t * speed) % (h + 40)) - 20;
          const x = x0 - (y * 0.22);
          const len = (9 + depth * 15) * scale;
          const g = ctx.createLinearGradient(x, y - len, x - len * 0.22, y);
          g.addColorStop(0, 'rgba(0,0,0,0)');
          g.addColorStop(1, isAcid ? `rgba(163,230,53,${0.25 + depth * 0.6})` : `rgba(186,230,253,${0.2 + depth * 0.65})`);
          ctx.strokeStyle = g;
          ctx.lineWidth = 0.7 + depth * 0.9;
          ctx.beginPath();
          ctx.moveTo(x + len * 0.22, y - len);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
        // Bottom splash mist
        const mg = ctx.createLinearGradient(0, h * 0.68, 0, h);
        mg.addColorStop(0, 'rgba(0,0,0,0)');
        mg.addColorStop(1, isAcid ? 'rgba(132,204,22,0.22)' : 'rgba(148,197,255,0.14)');
        ctx.fillStyle = mg;
        ctx.fillRect(0, h * 0.68, w, h * 0.32);

        if (isTh) {
          const cyc = t % 3.8;
          const flash = (cyc > 3.15 && cyc < 3.24) ? 0.95 : (cyc > 3.28 && cyc < 3.38) ? 0.55 : 0;
          if (flash > 0) {
            ctx.fillStyle = `rgba(219,234,254,${flash * 0.26})`;
            ctx.fillRect(0, 0, w, h);
            ctx.globalCompositeOperation = 'lighter';
            ctx.shadowBlur = 0;
            const seed = Math.floor(t / 3.8) + 1;
            const bx = w * (0.28 + hrand(seed, 9) * 0.48);
            ctx.strokeStyle = `rgba(125,211,252,${flash * 0.35})`;
            ctx.lineWidth = 4.6;
            const pts = drawJaggedBolt(ctx, bx, 0, bx + (hrand(seed, 4) - 0.5) * 44, h * 0.92, 22, seed);
            ctx.strokeStyle = `rgba(240,249,255,${flash})`;
            ctx.lineWidth = 1.6;
            drawJaggedBolt(ctx, bx, 0, bx + (hrand(seed, 4) - 0.5) * 44, h * 0.92, 22, seed);
            // Secondary branch
            ctx.lineWidth = 1.0;
            ctx.strokeStyle = `rgba(186,230,253,${flash * 0.7})`;
            drawJaggedBolt(ctx, pts[3][0], pts[3][1], pts[3][0] + 28, h * 0.85, 14, seed + 5);
          }
        }
        ctx.restore();
        break;
      }

      case 'snow':
      case 'frost': {
        const isFrost = id === 'frost';
        const N = cnt(isFrost ? 18 : 42);
        ctx.save();
        for (let i = 0; i < N; i++) {
          const depth = 0.3 + hrand(i, 11) * 0.7;
          const spd = (18 + depth * 32) * (isFrost ? 0.45 : 1);
          const y = ((hrand(i, 12) * (h + 24) + t * spd) % (h + 24)) - 12;
          const x = (hrand(i, 13) * w + Math.sin(t * (1.1 + depth) + i) * 14 + w) % w;
          const r = (isFrost ? (4 + depth * 5) : (1.2 + depth * 2.4)) * scale;
          ctx.save();
          ctx.translate(x, y);
          if (isFrost) {
            ctx.rotate(t * (0.35 + depth * 0.5) * (i % 2 ? 1 : -1));
            ctx.strokeStyle = `rgba(186,230,253,${0.32 + depth * 0.55})`;
            ctx.lineWidth = 1;
            for (let k = 0; k < 3; k++) {
              ctx.rotate(Math.PI / 3);
              ctx.beginPath();
              ctx.moveTo(-r, 0); ctx.lineTo(r, 0);
              ctx.moveTo(r * 0.55, -r * 0.25); ctx.lineTo(r * 0.78, 0); ctx.lineTo(r * 0.55, r * 0.25);
              ctx.stroke();
            }
          } else {
            drawGlowDot(ctx, 0, 0, r * 2.1, `rgba(255,255,255,${0.35 + depth * 0.6})`, 'rgba(203,225,255,0.2)');
          }
          ctx.restore();
        }
        ctx.restore();
        break;
      }

      case 'sakura':
      case 'autumn':
      case 'confetti': {
        const N = cnt(28);
        const pal = id === 'sakura'
          ? ['#fbcfe8', '#f9a8d4', '#f472b6', '#fce7f3']
          : id === 'autumn'
            ? ['#ea580c', '#f59e0b', '#dc2626', '#fbbf24', '#b45309']
            : ['#f87171', '#fbbf24', '#4ade80', '#38bdf8', '#a78bfa', '#fb7185'];
        ctx.save();
        for (let i = 0; i < N; i++) {
          const depth = 0.4 + hrand(i, 21) * 0.6;
          const y = ((hrand(i, 22) * (h + 24) + t * (22 + depth * 28)) % (h + 24)) - 12;
          const x = (hrand(i, 23) * w + t * (12 + depth * 14) + Math.sin(t * 2.1 + i) * 14) % (w + 16) - 8;
          const rot = t * (1.4 + depth * 1.6) + i * 1.7;
          const tilt = Math.cos(t * 2.8 + i) * 0.75 + 0.25;
          const sz = (4.5 + depth * 4) * scale;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(rot);
          ctx.scale(1, Math.max(0.28, Math.abs(tilt)));
          ctx.fillStyle = pal[i % pal.length];
          ctx.globalAlpha = 0.45 + depth * 0.5;
          ctx.beginPath();
          if (id === 'confetti') {
            ctx.fillRect(-sz * 0.6, -sz * 0.3, sz * 1.2, sz * 0.6);
          } else {
            ctx.moveTo(0, -sz * 0.6);
            ctx.quadraticCurveTo(sz * 0.7, 0, 0, sz * 0.65);
            ctx.quadraticCurveTo(-sz * 0.55, 0, 0, -sz * 0.6);
            ctx.fill();
          }
          ctx.restore();
        }
        ctx.restore();
        break;
      }

      case 'fireflies':
      case 'golddust':
      case 'moonbeam': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        if (id === 'moonbeam') {
          const sx = ((t * 36) % (w + 140)) - 70;
          const mg = ctx.createLinearGradient(sx - 40, 0, sx + 40, h);
          mg.addColorStop(0, 'rgba(0,0,0,0)');
          mg.addColorStop(0.5, 'rgba(226,232,240,0.16)');
          mg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = mg;
          ctx.fillRect(0, 0, w, h);
        }
        const N = cnt(id === 'golddust' ? 36 : 24);
        for (let i = 0; i < N; i++) {
          const px = hrand(i, 31) * w + Math.sin(t * (0.6 + hrand(i, 32)) + i * 2) * 18;
          const py = hrand(i, 33) * h + Math.cos(t * (0.5 + hrand(i, 34)) + i * 1.5) * 10;
          const pulse = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * (1.8 + hrand(i, 35) * 2) + i * 3));
          const r = (id === 'fireflies' ? 6.5 : 4.2) * (0.6 + hrand(i, 36) * 0.8) * scale;
          const cIn = id === 'moonbeam' ? `rgba(241,245,249,${pulse})` : id === 'golddust' ? `rgba(254,243,199,${pulse})` : `rgba(254,249,195,${pulse})`;
          const cOut = id === 'moonbeam' ? `rgba(148,163,184,${pulse * 0.4})` : id === 'golddust' ? `rgba(214,175,98,${pulse * 0.45})` : `rgba(250,204,21,${pulse * 0.55})`;
          drawGlowDot(ctx, px, py, r, cIn, cOut);
        }
        ctx.restore();
        break;
      }

      case 'mist':
      case 'smoke': {
        const isSmoke = id === 'smoke';
        ctx.save();
        for (let i = 0; i < 6; i++) {
          const dir = i % 2 === 0 ? 1 : -1;
          const x = ((hrand(i, 41) * (w + 160) + t * dir * (14 + i * 3)) % (w + 160) + (w + 160)) % (w + 160) - 80;
          const y = isSmoke ? h * (0.78 - ((t * 0.08 + hrand(i, 42)) % 0.75)) : h * (0.45 + hrand(i, 42) * 0.45);
          const rx = (58 + hrand(i, 43) * 60) * scale;
          const g = ctx.createRadialGradient(x, y, 2, x, y, rx);
          g.addColorStop(0, isSmoke ? 'rgba(148,163,184,0.16)' : 'rgba(203,213,225,0.2)');
          g.addColorStop(0.55, isSmoke ? 'rgba(30,34,44,0.28)' : 'rgba(148,163,184,0.08)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        }
        ctx.restore();
        break;
      }

      case 'sandstorm':
      case 'ionstorm':
      case 'datastream': {
        const isIon = id === 'ionstorm', isData = id === 'datastream';
        const N = cnt(28);
        ctx.save();
        ctx.globalCompositeOperation = isData || isIon ? 'lighter' : 'source-over';
        for (let i = 0; i < N; i++) {
          const spd = (isIon ? 340 : isData ? 220 : 260) * (0.65 + hrand(i, 51) * 0.8);
          const len = (24 + hrand(i, 52) * 48) * scale;
          const x = ((hrand(i, 53) * (w + len * 2) + t * spd) % (w + len * 2)) - len;
          const y = hrand(i, 54) * h;
          const g = ctx.createLinearGradient(x - len, y, x, y);
          g.addColorStop(0, 'rgba(0,0,0,0)');
          if (isIon) { g.addColorStop(0.75, 'rgba(56,189,248,0.85)'); g.addColorStop(1, '#ffffff'); }
          else if (isData) { g.addColorStop(0.7, 'rgba(45,212,191,0.75)'); g.addColorStop(1, '#e0f2fe'); }
          else { g.addColorStop(0.5, 'rgba(217,168,108,0.52)'); g.addColorStop(1, 'rgba(217,168,108,0)'); }
          ctx.strokeStyle = g;
          ctx.lineWidth = isData ? 1.8 : 1.3;
          ctx.beginPath();
          ctx.moveTo(x - len, y);
          ctx.lineTo(x, y + (id === 'sandstorm' ? Math.sin(t * 3 + i) * 3 : 0));
          ctx.stroke();
        }
        ctx.restore();
        break;
      }

      case 'starfield':
      case 'meteors': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const stars = cnt(id === 'starfield' ? 52 : 24);
        for (let i = 0; i < stars; i++) {
          const sx = hrand(i, 61) * w;
          const sy = hrand(i, 62) * h;
          const tw = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * (1.5 + hrand(i, 63) * 3) + i));
          const r = (hrand(i, 64) > 0.82 ? 2.4 : 1.3) * scale;
          drawGlowDot(ctx, sx, sy, r * 2.2, `rgba(255,255,255,${tw})`, `rgba(186,230,253,${tw * 0.4})`);
        }
        const mCnt = id === 'meteors' ? cnt(6) : 2;
        for (let m = 0; m < mCnt; m++) {
          const period = id === 'meteors' ? (1.4 + hrand(m, 65) * 1.2) : 3.6;
          const phase = ((t + hrand(m, 66) * period) % period) / period;
          if (phase < 0.45) {
            const prog = phase / 0.45;
            const sx = w * (0.35 + hrand(m, 67) * 0.75) - prog * w * 0.75;
            const sy = -10 + hrand(m, 68) * h * 0.35 + prog * h * 1.15;
            const len = (36 + hrand(m, 69) * 32) * scale;
            const g = ctx.createLinearGradient(sx, sy, sx + len * 0.85, sy - len * 0.52);
            g.addColorStop(0, `rgba(255,255,255,${1 - prog * 0.7})`);
            g.addColorStop(0.35, `rgba(125,211,252,${0.65 * (1 - prog * 0.7)})`);
            g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.strokeStyle = g;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx + len * 0.85, sy - len * 0.52);
            ctx.stroke();
          }
        }
        ctx.restore();
        break;
      }

      case 'aurora': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const ribbons = [
          { y0: 0.45, amp: 14, col: 'rgba(16,185,129,0.34)', spd: 0.9, ph: 0 },
          { y0: 0.55, amp: 18, col: 'rgba(56,189,248,0.28)', spd: 0.7, ph: 2.1 },
          { y0: 0.38, amp: 12, col: 'rgba(168,85,247,0.24)', spd: 1.15, ph: 4.2 },
        ];
        for (const rb of ribbons) {
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let x = 0; x <= w; x += 10) {
            const y = h * rb.y0 + Math.sin(x * 0.022 + t * rb.spd + rb.ph) * rb.amp * scale
              + Math.cos(x * 0.045 - t * rb.spd * 0.7) * 6 * scale;
            ctx.lineTo(x, y);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          const g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, 'rgba(0,0,0,0)');
          g.addColorStop(0.45, rb.col);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.fill();
        }
        ctx.restore();
        break;
      }

      case 'nebula': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const clouds = [
          { cx: 0.35, cy: 0.48, rx: 0.42, c1: 'rgba(139,92,246,0.34)', c2: 'rgba(56,189,248,0.14)', spd: 0.45 },
          { cx: 0.68, cy: 0.52, rx: 0.38, c1: 'rgba(244,63,94,0.26)', c2: 'rgba(168,85,247,0.12)', spd: -0.35 },
          { cx: 0.52, cy: 0.35, rx: 0.32, c1: 'rgba(56,189,248,0.28)', c2: 'rgba(0,0,0,0)', spd: 0.6 },
        ];
        for (let i = 0; i < clouds.length; i++) {
          const cl = clouds[i];
          const x = w * cl.cx + Math.cos(t * cl.spd + i) * w * 0.12;
          const y = h * cl.cy + Math.sin(t * cl.spd * 1.2 + i) * h * 0.14;
          const r = w * cl.rx;
          const g = ctx.createRadialGradient(x, y, 2, x, y, r);
          g.addColorStop(0, cl.c1);
          g.addColorStop(0.55, cl.c2);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        }
        ctx.restore();
        break;
      }

      case 'eclipse': {
        ctx.save();
        const cx = w * 0.72, cy = h * 0.5;
        const r = Math.min(w, h) * 0.34;
        ctx.globalCompositeOperation = 'lighter';
        for (let k = 0; k < 24; k++) {
          const ang = (k / 24) * Math.PI * 2 + t * 0.4;
          const flare = 1.25 + 0.32 * Math.sin(t * 2.5 + k * 2.3);
          const x2 = cx + Math.cos(ang) * r * flare * 1.55;
          const y2 = cy + Math.sin(ang) * r * flare * 1.55;
          const g = ctx.createLinearGradient(cx, cy, x2, y2);
          g.addColorStop(0.45, 'rgba(251,191,36,0.75)');
          g.addColorStop(0.75, 'rgba(234,88,12,0.32)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.strokeStyle = g;
          ctx.lineWidth = 3 * scale;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r * 0.9, cy + Math.sin(ang) * r * 0.9);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
        drawGlowDot(ctx, cx, cy, r * 1.85, 'rgba(251,191,36,0.55)', 'rgba(234,88,12,0.22)');
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#090a0e';
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        break;
      }

      case 'sunbeams':
      case 'prism':
      case 'spotlight': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const isPrism = id === 'prism', isSpot = id === 'spotlight';
        const N = isSpot ? 2 : 5;
        for (let i = 0; i < N; i++) {
          const swing = isSpot ? Math.sin(t * (1.1 + i * 0.35) + i * 2) * 0.45 : Math.sin(t * 0.65 + i * 1.3) * 0.12;
          const bx = isSpot ? (i === 0 ? w * 0.22 : w * 0.78) : (w * (0.12 + i * 0.2));
          const by = isSpot ? h + 8 : -10;
          ctx.save();
          ctx.translate(bx, by);
          ctx.rotate(isSpot ? swing : (0.34 + swing));
          const bw = (isSpot ? 42 : 28) * scale;
          const bh = h * 1.75;
          const g = ctx.createLinearGradient(0, 0, 0, isSpot ? -bh : bh);
          const alpha = 0.22 + 0.14 * Math.sin(t * 1.4 + i);
          if (isPrism) {
            const cols = ['rgba(56,189,248,', 'rgba(168,85,247,', 'rgba(244,114,182,', 'rgba(251,191,36,', 'rgba(52,211,153,'];
            g.addColorStop(0, `${cols[i % cols.length]}${alpha})`);
          } else {
            g.addColorStop(0, isSpot ? `rgba(248,250,252,${alpha * 1.1})` : `rgba(253,230,138,${alpha})`);
          }
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(-bw * 0.3, 0);
          ctx.lineTo(bw * 0.3, 0);
          ctx.lineTo(bw * 1.2, isSpot ? -bh : bh);
          ctx.lineTo(-bw * 1.2, isSpot ? -bh : bh);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
        break;
      }

      case 'warp': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const cx = w * 0.5, cy = h * 0.5;
        const N = cnt(44);
        for (let i = 0; i < N; i++) {
          const ang = hrand(i, 71) * Math.PI * 2;
          const prog = (hrand(i, 72) + t * (0.55 + hrand(i, 73) * 0.65)) % 1;
          const r1 = prog * prog * Math.max(w, h) * 0.62;
          const r2 = Math.min(Math.max(w, h) * 0.72, r1 + 6 + prog * 28);
          ctx.strokeStyle = `rgba(224,242,254,${prog * 0.85})`;
          ctx.lineWidth = 0.7 + prog * 1.2;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
          ctx.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2);
          ctx.stroke();
        }
        ctx.restore();
        break;
      }

      case 'constellation': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const N = cnt(14);
        const pts = [];
        for (let i = 0; i < N; i++) {
          pts.push([
            hrand(i, 81) * w + Math.sin(t * 0.7 + i * 2.1) * 10,
            hrand(i, 82) * h + Math.cos(t * 0.6 + i * 1.7) * 8,
          ]);
        }
        const maxD = (compact ? 58 : 88);
        for (let i = 0; i < N; i++) {
          for (let j = i + 1; j < N; j++) {
            const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
            if (d < maxD) {
              ctx.strokeStyle = `rgba(186,230,253,${(1 - d / maxD) * 0.45})`;
              ctx.lineWidth = 0.9;
              ctx.beginPath();
              ctx.moveTo(pts[i][0], pts[i][1]);
              ctx.lineTo(pts[j][0], pts[j][1]);
              ctx.stroke();
            }
          }
        }
        for (let i = 0; i < N; i++) {
          drawGlowDot(ctx, pts[i][0], pts[i][1], 4.5 * scale, '#f0f9ff', 'rgba(56,189,248,0.45)');
        }
        ctx.restore();
        break;
      }

      case 'embers':
      case 'inferno':
      case 'soulfire': {
        const isInf = id === 'inferno', isSoul = id === 'soulfire';
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        if (isInf || isSoul) {
          const pulse = 0.35 + 0.14 * Math.sin(t * 3.5);
          const hg = ctx.createLinearGradient(0, h, 0, h * 0.25);
          hg.addColorStop(0, isSoul ? `rgba(16,185,129,${pulse})` : `rgba(234,88,12,${pulse * 1.3})`);
          hg.addColorStop(0.5, isSoul ? 'rgba(45,212,191,0.12)' : 'rgba(239,68,68,0.16)');
          hg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = hg;
          ctx.fillRect(0, 0, w, h);
        }
        const N = cnt(isInf ? 40 : 32);
        for (let i = 0; i < N; i++) {
          const depth = 0.35 + hrand(i, 91) * 0.65;
          const prog = (hrand(i, 92) + t * (0.28 + depth * 0.38)) % 1;
          const y = h + 6 - prog * (h + 18);
          const x = hrand(i, 93) * w + Math.sin(prog * 7 + i * 2) * (10 * depth);
          const fade = Math.sin(prog * Math.PI);
          const r = (2.8 + depth * 3.8) * scale;
          const cIn = isSoul ? `rgba(167,243,208,${fade})` : `rgba(254,240,138,${fade})`;
          const cOut = isSoul ? `rgba(16,185,129,${fade * 0.65})` : `rgba(249,115,22,${fade * 0.7})`;
          drawGlowDot(ctx, x, y, r, cIn, cOut);
        }
        ctx.restore();
        break;
      }

      case 'plasma': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const step = Math.floor(t * 14);
        ctx.strokeStyle = 'rgba(56,189,248,0.28)';
        ctx.lineWidth = 4.6;
        drawJaggedBolt(ctx, 0, h * 0.52, w, h * 0.48, 22 * scale, step);
        ctx.strokeStyle = 'rgba(224,242,254,0.92)';
        ctx.lineWidth = 1.5;
        drawJaggedBolt(ctx, 0, h * 0.52, w, h * 0.48, 22 * scale, step);
        ctx.strokeStyle = 'rgba(167,139,250,0.25)';
        ctx.lineWidth = 3.4;
        drawJaggedBolt(ctx, 0, h * 0.45, w, h * 0.56, 28 * scale, step + 31);
        ctx.strokeStyle = 'rgba(196,181,253,0.68)';
        ctx.lineWidth = 1.1;
        drawJaggedBolt(ctx, 0, h * 0.45, w, h * 0.56, 28 * scale, step + 31);
        ctx.restore();
        break;
      }

      case 'shockwave':
      case 'ripples': {
        const isRip = id === 'ripples';
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const origins = isRip ? [[0.28, 0.55], [0.68, 0.42], [0.5, 0.5]] : [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5]];
        for (let i = 0; i < 3; i++) {
          const prog = (t * 0.48 + i * 0.33) % 1;
          const sz = (10 + prog * Math.max(w, h) * 0.72);
          const alpha = (1 - prog) * 0.85;
          ctx.save();
          ctx.translate(w * origins[i][0], h * origins[i][1]);
          ctx.rotate(Math.PI / 4);
          ctx.strokeStyle = isRip ? `rgba(226,232,240,${alpha})` : (i % 2 ? `rgba(168,85,247,${alpha})` : `rgba(56,189,248,${alpha})`);
          ctx.lineWidth = 1.6 * (1 - prog * 0.5);
          ctx.strokeRect(-sz / 2, -sz / 2, sz, sz);
          ctx.restore();
        }
        ctx.restore();
        break;
      }

      case 'lasergrid': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const beams = [
          { y: (0.15 + 0.7 * (0.5 + 0.5 * Math.sin(t * 1.7))) * h, col: '#ef4444', ang: 0.04 },
          { y: (0.15 + 0.7 * (0.5 + 0.5 * Math.cos(t * 1.35))) * h, col: '#38bdf8', ang: -0.06 },
          { y: (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(t * 2.1 + 1.4))) * h, col: '#f43f5e', ang: 0.09 },
        ];
        for (const bm of beams) {
          ctx.save();
          ctx.translate(w / 2, bm.y);
          ctx.rotate(bm.ang);
          ctx.globalAlpha = 0.28;
          ctx.strokeStyle = bm.col;
          ctx.lineWidth = 4.8;
          ctx.beginPath(); ctx.moveTo(-w * 0.6, 0); ctx.lineTo(w * 0.6, 0); ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = bm.col;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(-w * 0.6, 0); ctx.lineTo(w * 0.6, 0); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,0.85)';
          ctx.lineWidth = 0.6;
          ctx.beginPath(); ctx.moveTo(-w * 0.6, 0); ctx.lineTo(w * 0.6, 0); ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
        break;
      }

      case 'voidrift': {
        ctx.save();
        const cx = w * 0.5, cy = h * 0.5;
        ctx.globalCompositeOperation = 'lighter';
        for (let arm = 0; arm < 5; arm++) {
          ctx.beginPath();
          for (let s = 0; s < 26; s++) {
            const f = s / 25;
            const ang = arm * ((Math.PI * 2) / 5) + f * 3.8 - t * 1.8;
            const r = f * Math.min(w, h) * 0.68;
            const x = cx + Math.cos(ang) * r * 1.35;
            const y = cy + Math.sin(ang) * r * 0.85;
            if (s === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = arm % 2 ? 'rgba(139,92,246,0.5)' : 'rgba(56,189,248,0.38)';
          ctx.lineWidth = 2.2 * scale;
          ctx.stroke();
        }
        drawGlowDot(ctx, cx, cy, 24 * scale, 'rgba(167,139,250,0.6)', 'rgba(109,40,217,0.2)');
        ctx.globalCompositeOperation = 'source-over';
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * 0.7);
        ctx.fillStyle = '#07080c';
        ctx.strokeStyle = 'rgba(196,181,253,0.75)';
        ctx.lineWidth = 1.2;
        const core = 14 * scale;
        ctx.fillRect(-core / 2, -core / 2, core, core);
        ctx.strokeRect(-core / 2, -core / 2, core, core);
        ctx.restore();
        ctx.restore();
        break;
      }

      case 'supernova': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const cx = w * 0.5, cy = h * 0.5;
        const pulse = 0.78 + 0.28 * Math.sin(t * 2.8);
        drawGlowDot(ctx, cx, cy, 38 * scale * pulse, 'rgba(255,255,255,0.9)', 'rgba(245,158,11,0.38)');
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * 0.45);
        for (let k = 0; k < 4; k++) {
          ctx.rotate(Math.PI / 4);
          const len = (k % 2 === 0 ? 52 : 30) * scale * pulse;
          const g = ctx.createLinearGradient(-len, 0, len, 0);
          g.addColorStop(0, 'rgba(0,0,0,0)');
          g.addColorStop(0.5, 'rgba(254,240,138,0.9)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.fillRect(-len, -1.2, len * 2, 2.4);
        }
        ctx.restore();
        ctx.restore();
        break;
      }

      case 'volcanic': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const glow = 0.5 + 0.5 * Math.sin(t * 2.2);
        ctx.strokeStyle = `rgba(249,115,22,${0.18 + glow * 0.2})`;
        ctx.lineWidth = 5.0;
        drawJaggedBolt(ctx, 0, h * 0.72, w, h * 0.42, 24 * scale, 7);
        ctx.strokeStyle = `rgba(251,146,60,${0.48 + glow * 0.5})`;
        ctx.lineWidth = 1.7;
        const pts = drawJaggedBolt(ctx, 0, h * 0.72, w, h * 0.42, 24 * scale, 7);
        ctx.strokeStyle = `rgba(239,68,68,${0.38 + glow * 0.45})`;
        ctx.lineWidth = 1.2;
        drawJaggedBolt(ctx, pts[2][0], pts[2][1], pts[2][0] + 30, 0, 14, 19);
        drawJaggedBolt(ctx, pts[4][0], pts[4][1], pts[4][0] + 24, h, 14, 29);
        ctx.restore();
        break;
      }

      case 'matrix': {
        ctx.save();
        const cols = Math.max(8, Math.floor(w / (compact ? 11 : 12)));
        ctx.font = `700 ${compact ? 9 : 10}px "JetBrains Mono", monospace`;
        for (let c = 0; c < cols; c++) {
          const spd = 28 + hrand(c, 101) * 44;
          const headY = ((hrand(c, 102) * (h + 60) + t * spd) % (h + 60)) - 10;
          const trail = compact ? 5 : 7;
          for (let k = 0; k < trail; k++) {
            const cy = headY - k * 9;
            if (cy < -10 || cy > h + 10) continue;
            const ch = MATRIX_CHARS[(Math.floor(t * 7 + c * 3 + k) + c) % MATRIX_CHARS.length];
            ctx.fillStyle = k === 0 ? '#dcfce7' : `rgba(34,197,94,${Math.max(0.08, 0.85 - k * 0.13)})`;
            ctx.fillText(ch, c * (w / cols) + 2, cy);
          }
        }
        ctx.restore();
        break;
      }

      case 'glitch': {
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.025)';
        for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
        const tick = Math.floor(t * 9);
        if (hrand(tick, 111) > 0.48) {
          for (let b = 0; b < 4; b++) {
            const by = hrand(tick + b, 112) * h;
            const bh = 2 + hrand(tick + b, 113) * 6;
            const bx = (hrand(tick + b, 114) - 0.5) * 30;
            ctx.fillStyle = b % 2 ? 'rgba(56,189,248,0.42)' : 'rgba(244,63,94,0.42)';
            ctx.fillRect(bx, by, w * (0.3 + hrand(tick + b, 115) * 0.7), bh);
          }
        }
        ctx.restore();
        break;
      }

      case 'scanlines': {
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
        const sy = ((t * 42) % (h + 30)) - 15;
        const g = ctx.createLinearGradient(0, sy - 14, 0, sy + 14);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(0.5, 'rgba(226,232,240,0.22)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, sy - 14, w, 28);
        ctx.restore();
        break;
      }

      case 'radar': {
        ctx.save();
        ctx.strokeStyle = 'rgba(35,165,90,0.16)';
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 18) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
        for (let y = 0; y < h; y += 18) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
        const cx = w * 0.5, cy = h * 0.5, rad = Math.max(w, h) * 0.65;
        const ang = (t * 1.9) % (Math.PI * 2);
        ctx.globalCompositeOperation = 'lighter';
        for (let s = 0; s < 14; s++) {
          const a0 = ang - s * 0.06;
          ctx.strokeStyle = `rgba(74,222,128,${(1 - s / 14) * 0.42})`;
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a0) * rad, cy + Math.sin(a0) * rad); ctx.stroke();
        }
        // Radar blips
        const blips = [[w * 0.72, h * 0.34], [w * 0.3, h * 0.64], [w * 0.62, h * 0.7]];
        for (const [bx, by] of blips) {
          const ba = (Math.atan2(by - cy, bx - cx) + Math.PI * 2) % (Math.PI * 2);
          const diff = (ang - ba + Math.PI * 2) % (Math.PI * 2);
          const a = Math.max(0.15, 1 - diff / 2.2);
          drawGlowDot(ctx, bx, by, 5 * scale, `rgba(187,247,208,${a})`, `rgba(34,197,94,${a * 0.6})`);
        }
        ctx.restore();
        break;
      }

      case 'synthwave': {
        ctx.save();
        const hy = h * 0.44;
        // Retro sliced sun
        const sr = Math.min(w, h) * 0.26;
        const sg = ctx.createLinearGradient(0, hy - sr * 1.3, 0, hy);
        sg.addColorStop(0, '#fde047'); sg.addColorStop(0.55, '#fb7185'); sg.addColorStop(1, '#c026d3');
        ctx.fillStyle = sg;
        ctx.fillRect(w * 0.5 - sr, hy - sr * 1.1, sr * 2, sr * 1.1);
        ctx.fillStyle = 'rgba(12,13,18,0.65)';
        for (let k = 0; k < 4; k++) ctx.fillRect(w * 0.5 - sr, hy - 4 - k * 6, sr * 2, 2);
        // Perspective scrolling grid floor
        ctx.strokeStyle = 'rgba(56,189,248,0.48)';
        ctx.lineWidth = 1;
        for (let i = -7; i <= 7; i++) {
          ctx.beginPath();
          ctx.moveTo(w * 0.5 + i * 10, hy);
          ctx.lineTo(w * 0.5 + i * 44, h);
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(244,63,94,0.5)';
        const rows = 7;
        for (let r = 0; r < rows; r++) {
          const f = ((r / rows) + (t * 0.45)) % 1;
          const y = hy + f * f * (h - hy);
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        }
        ctx.restore();
        break;
      }

      case 'equalizer': {
        ctx.save();
        const bars = compact ? 14 : 24;
        const gap = 2;
        const bw = (w - 16 - gap * (bars - 1)) / bars;
        for (let i = 0; i < bars; i++) {
          const lv = 0.22 + 0.72 * (0.5 + 0.5 * Math.sin(t * (3.2 + hrand(i, 121) * 4.5) + i * 0.7));
          const bh = lv * h * 0.76;
          const x = 8 + i * (bw + gap);
          const g = ctx.createLinearGradient(0, h, 0, h - bh);
          g.addColorStop(0, 'rgba(56,189,248,0.65)');
          g.addColorStop(0.7, 'rgba(167,139,250,0.75)');
          g.addColorStop(1, '#f8fafc');
          ctx.fillStyle = g;
          ctx.fillRect(x, h - bh, bw, bh);
        }
        ctx.restore();
        break;
      }

      case 'hexpulse': {
        ctx.save();
        const r = compact ? 10 : 13;
        const dx = r * 1.5, dy = r * Math.sqrt(3);
        const sweepX = ((t * 75) % (w + 120)) - 60;
        for (let col = -1; col < w / dx + 2; col++) {
          for (let row = -1; row < h / dy + 2; row++) {
            const cx = col * dx;
            const cy = row * dy + (col % 2 ? dy / 2 : 0);
            const dist = Math.abs(cx - sweepX);
            const lit = Math.max(0, 1 - dist / 46);
            ctx.strokeStyle = `rgba(125,211,252,${0.12 + lit * 0.62})`;
            ctx.lineWidth = lit > 0.3 ? 1.2 : 0.75;
            ctx.beginPath();
            for (let k = 0; k < 6; k++) {
              const a = (k * Math.PI) / 3;
              const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
              if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.stroke();
          }
        }
        ctx.restore();
        break;
      }

      case 'blueprint': {
        ctx.save();
        const cx = w * (0.5 + 0.28 * Math.sin(t * 0.85));
        const cy = h * (0.5 + 0.22 * Math.cos(t * 1.1));
        ctx.strokeStyle = 'rgba(148,163,184,0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, cy); ctx.lineTo(w, cy);
        ctx.moveTo(cx, 0); ctx.lineTo(cx, h);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(226,232,240,0.85)';
        ctx.strokeRect(cx - 8, cy - 8, 16, 16);
        ctx.strokeRect(cx - 2, cy - 2, 4, 4);
        ctx.restore();
        break;
      }

      case 'hologram': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const sx = ((t * 95) % (w + 200)) - 100;
        const g = ctx.createLinearGradient(sx - 55, 0, sx + 55, h);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(0.32, 'rgba(56,189,248,0.22)');
        g.addColorStop(0.5, 'rgba(255,255,255,0.32)');
        g.addColorStop(0.68, 'rgba(192,132,252,0.22)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
        break;
      }

      case 'runes': {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const cx = w * 0.74, cy = h * 0.5;
        const r = Math.min(w, h) * 0.42;
        ctx.translate(cx, cy);
        ctx.strokeStyle = 'rgba(214,193,148,0.68)';
        ctx.lineWidth = 1.1;
        // Outer rotating octagram
        ctx.save();
        ctx.rotate(t * 0.35);
        ctx.strokeRect(-r, -r, r * 2, r * 2);
        ctx.rotate(Math.PI / 4);
        ctx.strokeRect(-r, -r, r * 2, r * 2);
        ctx.restore();
        // Counter-rotating inner star
        ctx.save();
        ctx.rotate(-t * 0.55);
        const r2 = r * 0.62;
        ctx.strokeStyle = 'rgba(251,191,36,0.75)';
        ctx.beginPath();
        ctx.moveTo(0, -r2 * 1.25); ctx.lineTo(r2 * 1.25, 0); ctx.lineTo(0, r2 * 1.25); ctx.lineTo(-r2 * 1.25, 0); ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = 'rgba(214,193,148,0.35)';
        ctx.fillRect(-4, -4, 8, 8);
        ctx.restore();
        ctx.restore();
        break;
      }

      case 'diamonds':
      case 'bubbles':
      case 'shards': {
        const N = cnt(22);
        ctx.save();
        for (let i = 0; i < N; i++) {
          const depth = 0.35 + hrand(i, 131) * 0.65;
          const prog = (hrand(i, 132) + t * (0.2 + depth * 0.28)) % 1;
          const y = h + 10 - prog * (h + 24);
          const x = hrand(i, 133) * w + Math.sin(prog * 5 + i) * 8;
          const sz = (4 + depth * 6) * scale;
          const fade = Math.sin(prog * Math.PI) * (0.4 + depth * 0.55);
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(id === 'bubbles' ? 0 : (t * (0.8 + depth) + i));
          ctx.globalAlpha = fade;
          if (id === 'diamonds') {
            ctx.fillStyle = 'rgba(214,193,148,0.78)';
            ctx.strokeStyle = 'rgba(255,255,255,0.45)';
            ctx.lineWidth = 0.8;
            ctx.fillRect(-sz / 2, -sz / 2, sz, sz);
            ctx.strokeRect(-sz / 2, -sz / 2, sz, sz);
          } else if (id === 'bubbles') {
            ctx.strokeStyle = 'rgba(186,230,253,0.8)';
            ctx.fillStyle = 'rgba(186,230,253,0.12)';
            ctx.lineWidth = 1;
            ctx.fillRect(-sz / 2, -sz / 2, sz, sz);
            ctx.strokeRect(-sz / 2, -sz / 2, sz, sz);
          } else {
            ctx.fillStyle = 'rgba(203,213,225,0.72)';
            ctx.beginPath();
            ctx.moveTo(0, -sz * 0.7); ctx.lineTo(sz * 0.65, sz * 0.6); ctx.lineTo(-sz * 0.55, sz * 0.35);
            ctx.closePath(); ctx.fill();
          }
          ctx.restore();
        }
        ctx.restore();
        break;
      }

      case 'chevrons': {
        ctx.save();
        const step = compact ? 14 : 18;
        const off = (t * 28) % step;
        ctx.strokeStyle = 'rgba(214,193,148,0.28)';
        ctx.lineWidth = 1.6;
        for (let x = -h; x < w + h; x += step) {
          ctx.beginPath();
          ctx.moveTo(x + off, 0);
          ctx.lineTo(x + off + h * 0.5, h * 0.5);
          ctx.lineTo(x + off, h);
          ctx.stroke();
        }
        ctx.restore();
        break;
      }

      default:
        break;
    }
  }

  // ---------- Managed Canvas Lifecycle (30 FPS Cap + ResizeObserver + Explicit Scan) ----------
  const activeCanvases = new Set();
  const visibleCanvases = new Set();
  const canvasSizes = new WeakMap();
  let rafId = 0;
  let lastDrawAt = 0;

  const isPaused = () =>
    document.hidden ||
    document.documentElement?.dataset.motionPaused === '1' ||
    document.body?.classList.contains('app-unfocused');

  const isReduced = () =>
    document.documentElement?.dataset.motion === 'reduced' ||
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const io = (typeof IntersectionObserver !== 'undefined')
    ? new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visibleCanvases.add(e.target);
        else visibleCanvases.delete(e.target);
      }
      ensureLoop();
    }, { threshold: 0.01 })
    : null;

  const ro = (typeof ResizeObserver !== 'undefined')
    ? new ResizeObserver((entries) => {
      for (const e of entries) {
        const cr = e.contentRect;
        canvasSizes.set(e.target, { w: cr.width, h: cr.height });
      }
    })
    : null;

  function registerCanvas(el) {
    if (!el || activeCanvases.has(el)) return;
    activeCanvases.add(el);
    if (ro) {
      ro.observe(el);
      if (el.clientWidth > 1 && el.clientHeight > 1) {
        canvasSizes.set(el, { w: el.clientWidth, h: el.clientHeight });
      }
    }
    if (io) io.observe(el);
    else visibleCanvases.add(el);
    ensureLoop();
  }

  function scanRoot(root) {
    if (!root || !root.querySelectorAll) return;
    if (root.matches?.('canvas.fx-canvas')) registerCanvas(root);
    root.querySelectorAll('canvas.fx-canvas').forEach(registerCanvas);
  }

  function tick(now) {
    rafId = 0;
    const paused = isPaused();
    const reduced = isReduced();
    if (!paused && !reduced && now - lastDrawAt < 33) {
      if (visibleCanvases.size > 0) rafId = requestAnimationFrame(tick);
      return;
    }
    lastDrawAt = now;
    const t = reduced ? 1.25 : now * 0.001;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    for (const cv of [...activeCanvases]) {
      if (!cv.isConnected) {
        activeCanvases.delete(cv);
        visibleCanvases.delete(cv);
        if (io) io.unobserve(cv);
        if (ro) ro.unobserve(cv);
        continue;
      }
      if (paused || !visibleCanvases.has(cv)) continue;
      let sz = canvasSizes.get(cv);
      if (!sz || sz.w < 2 || sz.h < 2) {
        const w = cv.clientWidth;
        const h = cv.clientHeight;
        if (w < 2 || h < 2) continue;
        sz = { w, h };
        canvasSizes.set(cv, sz);
      }
      const cw = Math.round(sz.w * dpr);
      const ch = Math.round(sz.h * dpr);
      if (cv.width !== cw || cv.height !== ch) {
        cv.width = cw;
        cv.height = ch;
      }
      const ctx = cv.getContext('2d');
      if (!ctx) continue;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderEffect(ctx, cv.dataset.fx, sz.w, sz.h, t, cv.dataset.fxCompact === '1');
    }

    if (visibleCanvases.size > 0 && !paused && !reduced) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function ensureLoop() {
    if (!rafId && visibleCanvases.size > 0 && !isPaused()) {
      rafId = requestAnimationFrame(tick);
    }
  }

  if (typeof document !== 'undefined') {
    const start = () => {
      if (document.body) scanRoot(document.body);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(ensureLoop, 0); });
      window.addEventListener('focus', () => setTimeout(ensureLoop, 0));
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  }

  window.DLP_BANNER_FX = {
    presets: PRESETS,
    effects: EFFECTS,
    getPreset: (id) => PRESET_MAP.get(String(id || '')) || null,
    hasEffect: (id) => EFFECT_SET.has(String(id || '')),
    buildFxHtml,
    scan: scanRoot,
    ensureLoop,
  };
})();
