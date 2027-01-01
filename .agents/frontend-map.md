# Frontend Architecture Map: Fluxer Pure Matte Studio (`ui/`)

Authoritative structural map of DLPBooster's **active** frontend on branch `feat/dlp-voice-studio`.

> [!NOTE]
> UI is **EN-only** (`ui/i18n/` deleted). `Vazirmatn[wght].woff2` is retained with `dir="auto"` on user-generated text containers (`.chat-txt`, `.hc-bio`, `.bn-markdown`, `.ch-name`) for Persian messages/bios/names.

---

## Active Loaded Files (`ui/index.html`)

| File | Role |
| :--- | :--- |
| [`ui/index.html`](../ui/index.html) | Fluxer Pure Matte Studio DOM shell: sidebar, `.chat-hdr-row` + `.chat-action-rail` + `.chat-search-inline`, Graphics/Latency/LAN panes, real `#sess-env-checks` & `#sess-ping-pill`, `#prof-sec-account` (Account Name, Password, `deadlockpersian.ir` OTP link, `#prof-vip-card` VIP status/redeem), `#btn-adv-logs`, 10-tab Admin Console, `#screen-stage`, zero inline `on*=` handlers. |
| [`ui/fluxer.css`](../ui/fluxer.css) | Pure Matte CSS (`0` `backdrop-filter`, `--ink-3: #8b92a3`, `:focus-visible` ring, GPU `@keyframes fxAurora`/`taRainbow`, `prefers-reduced-motion`, toast variants). |
| [`ui/fonts/`](../ui/fonts/) | 15 self-hosted SIL OFL `.woff2` fonts (`PlusJakartaSans-Variable`, `JetBrainsMono-Variable`, `Vazirmatn[wght]`, `Orbitron-700`, plus Statlocker display pack: `Anton`, `Cinzel`, `Oxanium`, `Teko`, `Audiowide`, `AlmendraDisplay`, `GrenzeGotisch`, `MetalMania`, `Creepster`, `Megrim`, `Silkscreen`). |
| [`ui/ed25519.js`](../ui/ed25519.js) | Zero-dep RFC 8032 Ed25519 + SHA-512 helper (`window.DLP_ED25519`) for web client challenge-response auth. |
| [`ui/ts3-catalog.js`](../ui/ts3-catalog.js) | 78 TS3 server groups, `ROLE_EMOJIS`, channels, bots, banner FX, text styles. |
| [`ui/divider-styles.js`](../ui/divider-styles.js) | 90 zero-stretch SVG + CSS vector divider designs (`B01–B30` Art-Deco, `C01–C30` Broadcast Index/Rail, `F01–F30` Steel); exposes `window.DLP_DIVIDERS` (`list`, `get`, `stripLegacy`, `renderInner`). |
| [`ui/banner-fx.js`](../ui/banner-fx.js) | 8 custom Nano Banana WebP banner artworks (`ui/assets/banners/*.webp`) + 30 curated banner presets + 50 procedural Canvas 2D VFX animations (30 FPS cap, `ResizeObserver` sizing, `IntersectionObserver` auto-pause, 2-pass glow strokes, explicit `scan()`); exposes `window.DLP_BANNER_FX`. |
| [`ui/deepfilter-worklet.js`](../ui/deepfilter-worklet.js) | 48 kHz DeepFilterNet3 WASM `'workadventure-deepfilternet'` `AudioWorkletProcessor` (Heavy NS preset, auto CPU-overload fallback to RNNoise). |
| [`ui/rnnoise-worklet.js`](../ui/rnnoise-worklet.js) | 48 kHz RNNoise `AudioWorkletProcessor` with 480-sample dry-ring delay alignment, `reductionDb` meter, `destroy` cleanup. |
| [`ui/dsp-worklet.js`](../ui/dsp-worklet.js) | Pure-JS 4-band `'dlp-spectral-ns'` `AudioWorkletProcessor` with steady-noise recovery, variable quantum resize, bypass crossfade. |
| [`ui/loopback-worklet.js`](../ui/loopback-worklet.js) | AudioWorklet processor for native WASAPI loopback stereo audio playback/injection. |
| [`ui/vad-gate-worklet.js`](../ui/vad-gate-worklet.js) | AudioWorklet processor for low-latency voice activity detection (VAD) gating. |
| [`ui/voice-engine.js`](../ui/voice-engine.js) | WebRTC Opus + DSP + WebGL 720p@24fps screen share, LiveKit SFU transport (`vendor/livekit-client.umd.min.js`, DTX/RED voice, simulcast screen share, make-before-break `mesh <-> sfu` switch) + P2P mesh fallback, Perfect Negotiation, `pendingIce` queues, `ice:refresh`/`restartIce()`, `DlpLoopbackSrc` stereo audio, `audioCtx.setSinkId`, capped soundboard audio elements. |
| [`ui/draw-engine.js`](../ui/draw-engine.js) | Shared high-craft annotation renderer & Pure Matte Studio Ink palette (`window.DLP_DRAW`): quadratic Bezier freehand smoothing, crisp swept-wing arrows, rounded rectangles, ellipses, Shift constraints, continuous highlighter strokes. |
| [`ui/ui-motion.js`](../ui/ui-motion.js) | Zero-dep GPU-composited motion engine (`window.DLP_MOTION`): `translate3d`/`scale` gliding tab bars & sliding pills, Number Ticker/CountUp for metrics, single CSS entrance animations, Settings `UI Motion` (`Full`/`Reduced`) & `Holiday Theme` (`Off`/`Whisper`/`Cozy`) toggles (`ui/assets/winter/*.webp`, sparse snowfall + ClickSpark), and game-safe blur pause. |
| [`ui/draw-overlay.html`](../ui/draw-overlay.html) | Desktop-only transparent full-monitor streamer overlay shell (`?mode=canvas` & `?mode=bar`, zero inline scripts/handlers). |
| [`ui/draw-overlay.js`](../ui/draw-overlay.js) | Desktop-only Tauri streamer overlay controller: left-edge collapsible Pure Matte rail (unified Shapes flyout, curated 8-color Ink flyout, live Size Picker slider/preview) + full-monitor click-through/drawing surface. |
| [`ui/studio-voice.js`](../ui/studio-voice.js) | Dual-mode (`IS_WEB`) UI controller: Ed25519 auth (`sign_voice_challenge_cmd` on desktop, `localStorage` keypair on web), `X-Upload-Token` uploads, strict `styleAttrs()`/`safeBannerBgStyle()`/`resolveMediaUrl()`, safe `renderMarkdown()`, exponential WS backoff, Settings rollback, `toast(msg, kind)`, `showQuickDialog` export, throttled `log_client_error`. |
| [`ui/studio-game.js`](../ui/studio-game.js) | Graphics (`#pane-graphic` + lazy `ui/catalog.json`), Latency (`#pane-latency`, Valve SDR clusters only), LAN (`#pane-lan`, host Kick/Ban/Unban + live `query_lan_server` ping), `#prof-vip-card` VIP status/redeem & `sign_out_website_cmd` (never reads DPAPI token in JS), `showConfirm`/`showPrompt` via `DLP_STUDIO.showQuickDialog`, `#btn-adv-logs`. |
| [`ui/catalog.json`](../ui/catalog.json) | Slimmed Deadlock optimization catalog (`2026.12.29-1`, 8 presets, 501 active convars, ~307 KB). |

## Packaging & Verification
- Run `node scripts/pack-voice-web.mjs` after editing shared UI assets to regenerate `voice-server/web/index.html` and `voice-server/dist-web/`.
- Run `python scripts/dlp_preflight.py` to check syntax, CSS brace balance, JSON validity, and web index hygiene.
