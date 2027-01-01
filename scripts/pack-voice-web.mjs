// Deterministically generates voice-server/web/index.html from ui/index.html
// and copies allowlisted ui/ assets to voice-server/dist-web/ for standalone deploys.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const UI_DIR = path.join(ROOT, 'ui');
const WEB_OUT_HTML = path.join(ROOT, 'voice-server', 'web', 'index.html');
const DIST_WEB_DIR = path.join(ROOT, 'voice-server', 'dist-web');

const ALLOWLIST_FILES = [
  'fluxer.css',
  'ts3-catalog.js',
  'divider-styles.js',
  'banner-fx.js',
  'ed25519.js',
  'voice-engine.js',
  'draw-engine.js',
  'ui-motion.js',
  'studio-voice.js',
  'dsp-worklet.js',
  'loopback-worklet.js',
  'vad-gate-worklet.js',
  'rnnoise-worklet.js',
  'vendor/rnnoise.wasm',
  'deepfilter-worklet.js',
  'vendor/deepfilter/df_bg.wasm',
  'vendor/deepfilter/DeepFilterNet3_onnx.tar.gz',
  'vendor/livekit-client.umd.min.js',
  'assets/logo.png',
  'assets/ts3-icons.json',
];

function stripDesktopOnlyBlocks(html) {
  let out = html;
  // Remove desktop-only <section>, <aside>, <div>, <button> elements cleanly by tag balance.
  out = out.replace(/<script\s+src="studio-game\.js"[^>]*><\/script>\s*/gi, '');
  const desktopIds = ['pane-graphic', 'pane-latency', 'pane-lan', 'perf-drawer', 'srv-mgmt-modal', 'div-picker-modal', 'set-nav-gfx-wrap', 'set-nav-gfx-lbl', 'set-pane-advanced', 'revert-modal', 'game-path-modal', 'save-preset-modal', 'match-dpi-modal', 'ss-kind-tabs', 'ss-src-grid', 'bulk-bar', 'ch-modal'];
  for (const id of desktopIds) {
    const startRe = new RegExp(`<(section|aside|div)\\b[^>]*\\bid="${id}"[^>]*>`, 'i');
    const match = startRe.exec(out);
    if (!match) continue;
    const tag = match[1].toLowerCase();
    const openRe = new RegExp(`<${tag}\\b`, 'gi');
    const closeRe = new RegExp(`</${tag}>`, 'gi');
    let depth = 1;
    let pos = match.index + match[0].length;
    while (depth > 0 && pos < out.length) {
      openRe.lastIndex = pos;
      closeRe.lastIndex = pos;
      const nextOpen = openRe.exec(out);
      const nextClose = closeRe.exec(out);
      if (!nextClose) break;
      if (nextOpen && nextOpen.index < nextClose.index) {
        depth++;
        pos = nextOpen.index + nextOpen[0].length;
      } else {
        depth--;
        pos = nextClose.index + nextClose[0].length;
      }
    }
    if (depth === 0) {
      out = out.slice(0, match.index) + out.slice(pos);
    }
  }
  // Remove single-line desktop-only buttons/controls (tabs, window buttons, pin button)
  out = out.replace(/<button\b[^>]*data-desktop-only="1"[^>]*>[\s\S]*?<\/button>/gi, '');
  out = out.replace(/<div class="win-ctls" data-desktop-only="1">[\s\S]*?<\/div>/gi, '');
  out = out.replace(/<html lang="en">/, '<html lang="en" data-client-mode="web">');
  return out;
}

const uiHtml = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
const webHtml = stripDesktopOnlyBlocks(uiHtml);

// Fail fast if critical elements or inline handlers are broken
for (const marker of ['id="ss-grid"', 'src="ed25519.js"', 'src="voice-engine.js"', 'src="draw-engine.js"', 'src="ui-motion.js"', 'src="studio-voice.js"']) {
  if (!webHtml.includes(marker)) {
    throw new Error(`Generated web HTML missing required marker: ${marker}`);
  }
}
if (/\bon(click|error|load|change|submit)\s*=/i.test(webHtml)) {
  throw new Error('Generated web HTML contains forbidden inline event handler');
}

fs.mkdirSync(path.dirname(WEB_OUT_HTML), { recursive: true });
fs.writeFileSync(WEB_OUT_HTML, webHtml, 'utf8');

fs.rmSync(DIST_WEB_DIR, { recursive: true, force: true });
for (const rel of ALLOWLIST_FILES) {
  const src = path.join(UI_DIR, rel);
  const dst = path.join(DIST_WEB_DIR, rel);
  if (!fs.existsSync(src)) continue;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
const fontsSrc = path.join(UI_DIR, 'fonts');
if (fs.existsSync(fontsSrc)) {
  const fontsDst = path.join(DIST_WEB_DIR, 'fonts');
  fs.mkdirSync(fontsDst, { recursive: true });
  for (const name of fs.readdirSync(fontsSrc)) {
    if (name.endsWith('.woff2')) {
      fs.copyFileSync(path.join(fontsSrc, name), path.join(fontsDst, name));
    }
  }
}
const bannersSrc = path.join(UI_DIR, 'assets', 'banners');
if (fs.existsSync(bannersSrc)) {
  const bannersDst = path.join(DIST_WEB_DIR, 'assets', 'banners');
  fs.mkdirSync(bannersDst, { recursive: true });
  for (const name of fs.readdirSync(bannersSrc)) {
    if (name.endsWith('.webp')) {
      fs.copyFileSync(path.join(bannersSrc, name), path.join(bannersDst, name));
    }
  }
}
const winterSrc = path.join(UI_DIR, 'assets', 'winter');
if (fs.existsSync(winterSrc)) {
  const winterDst = path.join(DIST_WEB_DIR, 'assets', 'winter');
  fs.mkdirSync(winterDst, { recursive: true });
  for (const name of fs.readdirSync(winterSrc)) {
    if (name.endsWith('.webp')) {
      fs.copyFileSync(path.join(winterSrc, name), path.join(winterDst, name));
    }
  }
}

console.log(`Packed voice web client -> ${path.relative(ROOT, WEB_OUT_HTML)} and ${path.relative(ROOT, DIST_WEB_DIR)}/`);
