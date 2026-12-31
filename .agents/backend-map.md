# Backend Architecture Map: Rust Core, Voice Server & VPS Coordinator

Authoritative structural map on branch `feat/dlp-voice-studio`.

---

## 1. Entry & Application Lifecycle (`src-tauri/`)

- **Executable Entry:** [`src-tauri/src/main.rs`](../src-tauri/src/main.rs) calls `dlpbooster_lib::run()`.
- **Core Library:** [`src-tauri/src/lib.rs`](../src-tauri/src/lib.rs) sets up panic hook, console ctrl handler, embedded DLL extraction, WebView2 runtime check, main window (with `on_new_window` for frameless stream popouts), full-monitor transparent draw overlay windows (`ss-draw-canvas`, `ss-draw-bar`), crash recovery (`clean_all_mods_and_restore_vanilla()`), safe shutdown cleanup, and registers all **87** IPC commands.
- **Security hardening:** `tauri.conf.json` has `devtools: false` and strict CSP (`'wasm-unsafe-eval'` for RNNoise WASM); `capabilities/default.json` scopes 5 permissions strictly to `windows: ["main"]`; `capabilities/draw-overlay.json` scopes minimal event permissions to `["ss-draw-bar", "ss-draw-canvas"]`; `build.rs` sets `asInvoker` manifest.

---

## 2. Static Globals & Concurrency

No `tauri::State` is used; shared state lives in domain-specific globals:

| Module | Globals | Notes |
| :--- | :--- | :--- |
| `src-tauri/src/lan_supervisor.rs` | `DEDICATED_PROCESS`, `RUNNING_STATUS`, `PROXY_HANDLE` | Dedicated server subprocess & local proxy handle. |
| `src-tauri/src/lan_engine.rs` | `ENGINE_HANDLE`, `CLIENT_RUNNING` | Wintun mesh adapter & tunnel state. |
| `src-tauri/src/lan_relay.rs` | `RELAY_RUNNING`, `RELAY_STATE` | UDP relay watch channel + Tokio `JoinHandle`s (`host_token` on `DLPH`, `room_token` on `DLPC`). |
| `src-tauri/src/lan_vip.rs` | `ACTIVE_API_INDEX`, `LAST_FALLBACK_TS` | Primary HTTPS (`deadlockpersian.com`) with 60s retry after HTTP fallback (`92.42.207.96:48080`). |
| `src-tauri/src/storage.rs` | `ACTIVE_SESSION_MODS`, `MANIFEST_CACHE` | Active mod state & Deadworks manifest cache. |
| `src-tauri/src/mod_cache.rs` | `CACHE_LOCK` | Serializes mod downloads/extractions. |
| `src-tauri/src/latency.rs` | `BLOCKED_CLUSTERS` | Valve SDR cluster firewall block cache (DNS profiles & OS tweaks removed). |
| `src-tauri/src/identity.rs` | `IDENTITY_CACHE` | Single Ed25519 identity (`%APPDATA%\DLPHub\identity.json`), DPAPI-sealed website token. |
| `src-tauri/src/ptt.rs` | `PTT_STOP`, `PTT_STARTED`, `PTT_VK`, `PTM_VK`, `WHISPER_VK`, `MUTE_VK`, `DEAFEN_VK` | Global Win32 hotkey polling thread (`dlp-ptt`). |
| `src-tauri/src/screen_capture.rs` | `CAPTURE_SESSION` | Persistent GDI DIBSection + cursor + dirty-row diff buffer. |
| `src-tauri/src/screen_audio.rs` | Loopback stop signal | WASAPI process loopback audio capture thread. |
| `src-tauri/src/lib.rs` | `POPOUT_SEQ`, `POPOUT_PINNED`, `POPOUT_LABEL` | Detached frameless stream popout window tracking. |
| `src-tauri/dlp-core/src/logger.rs` | `PANIC_HOOK_INSTALLED`, `LOGGING_PANIC`, `ACTIVE_LOG_PATH` | Rotating `logs/app.log` writer & panic hook. |

---

## 3. Core Engine Crate (`src-tauri/dlp-core/src/`)

`lib.rs`, `discovery.rs`, `detect.rs`, `backup.rs`, `install.rs`, `kvedit.rs`, `perf_overlay.rs`, `guard.rs`, `settings.rs`, `logger.rs`, `addons.rs`. (`payload.rs` was removed.)

---

## 4. Self-Hosted Voice Server (`voice-server/`)

Zero-dependency Node.js 24+ (`node:http`, `node:crypto`, `node:sqlite`) server listening on `0.0.0.0:48100`:
- `voice-server/server.mjs`: Ed25519 challenge-response auth (`DLP-VOICE-AUTH-V1\n{uid}\n{nonce}`), single-use nonce, HMAC `X-Upload-Token` uploads with per-server `max_upload_mb` quota enforcement (`X-Server-Id`), allowlisted `WEB_ASSETS_DIR` (`../ui` or `dist-web`, incl. `vendor/livekit-client.umd.min.js`), multi-server Discord-style dual `viewingServerId`/`voiceServerId` state (`server:*`, `global_role:assign`) with strict Global Owner/Admin vs. Server Owner/Admin boundaries, zero-dep HS256 LiveKit JWT (`mintLiveKitToken`, `sfu:refresh_token`) with Full-SFU normal mode + load-shedding P2P fallback (`<=4` peers when active SFU users hit `DLP_SFU_SHED_THRESHOLD`, `3+` screen share always SFU, `sfu_capable` backward-compat guard), DM/ACL-scoped chat broadcasts, privilege checks, `sandbox` CSP on `/uploads/`, graceful `SIGINT`/`SIGTERM` shutdown.
- `voice-server/db.mjs`: SQLite WAL (`busy_timeout=5000`, `synchronous=NORMAL`), multi-server tables (`servers`, `server_members`, `server_bans`) & scoped columns (`server_id`, `roles.scope`, `roles.icon_url`), Global vs. Server roles (`global_owner`, `global_admin`, global badges, server-scoped groups), `scryptSync`+`timingSafeEqual` for passwords/recovery codes, `public_key` column, escaped `LIKE` search with DM/perm scoping, safe backup path checks.
- `voice-server/ws-frame.mjs`: RFC 6455 parser/writer (Origin/Version-13 checks, masked/RSV/control/fragment rules, strict UTF-8, 16 KB pre-auth / 64 KB post-auth cap, 2 MB slow-client eviction).
- `voice-server/bot-engine.mjs`: Native bot engine (`./lib/ts3-catalog.mjs`, `X-Bot-Secret`, granular `hasPerm`, bounded maps).
- `voice-server/lib/sfu-shed.mjs`: Pure zero-dep Linux `/proc/{stat,meminfo,net/dev}` telemetry sampler + hysteresis controller + gradual smallest-room-first SFU→P2P load-shedding selector.
- `voice-server/lib/ts3-catalog.mjs`: Shared TS3 catalog without hardcoded owner UIDs.
- `voice-server/web/index.html` & `voice-server/dist-web/`: Generated by `node scripts/pack-voice-web.mjs`.
- `voice-server/tests/security.test.mjs`: `node:test` suite verifying Ed25519, DM search scoping, WS RFC 6455 enforcement, upload auth, malformed Host/URL handling, and forged/replayed auth rejection.

---

## 5. VPS Coordinator & Constructor Panel

- **`server_vps.py`** (proxied at `https://deadlockpersian.com`):
  - Secrets loaded strictly from env / `0600` files (fail-closed): `DLP_CONSTRUCTOR_PASS`/`.constructor_auth`, `DLP_DOCS_AUTH_SECRET`/`.docs_auth_secret`, `DLP_BRIDGE_API_KEY`/`.bridge_api_key`, `SINUSBOT_PASS`/`.sinusbot_pass`, `DLP_SYNC_TOKEN`/`.sync_token`, `TS_APIKEY`/`.ts_apikey`, `TS_BOT_SECRET`/`.ts_bot_secret`, `DLP_STEALTH_ACCESS_KEY`.
  - FastAPI `lifespan`, strict `DLP_ALLOWED_ORIGINS` CORS, `httponly`+`samesite=strict`+env `secure` cookies, `PRAGMA foreign_keys = ON` + WAL on `vip_licenses.db`, `/v1/{subpath}` restricted to `GET` allowlist, separate `host_token` for UDP relay `DLPH`, idle client pruning + ID recycling + per-room PPS cap, thread-safe `call_soon_threadsafe` `close_relay()`, rollback on UDP bind failure, `proxy_headers=True, forwarded_allow_ips="127.0.0.1"`.
  - **Constructor Panel APIs:** Core + Legacy `SERVICES_CATALOG` (`dlp-voice-server`, `livekit`, `coturn`, `dlp-lan-server`, `deadlock-bridge`, `deadlock-sync`, `dlp-banner`, `caddy`, `named`, plus legacy TS3 services), unified `dlp_voice.db` + live Voice/SFU health endpoints (`/api/constructor/voice/*`), Constructor-only Statistics & passive telemetry analytics (`/api/constructor/stats/{overview,servers,quality,users,export}` reading `user_sessions`, `voice_sessions`, `server_health_snapshots`), VIP subscriptions/devices endpoints (`/api/admin/subscriptions/list`, `/api/admin/devices/unbind`), unified storage/secrets-hygiene overview & online SQLite WAL backups (`/api/constructor/storage/overview`, `/api/constructor/storage/backup`), and allowlisted `/assets/*` serving (`.css`, `.js`, `.woff2`, images).
- **`admin_console/`**:
  - `index.html`, `assets/panel.css`, `assets/panel.js`, `assets/fonts/{PlusJakartaSans-Variable,JetBrainsMono-Variable,Vazirmatn[wght]}.woff2`: Fluxer Pure Matte Studio (`DESIGN.md`) EN-only Constructor Panel (zero CDNs, zero `backdrop-filter`, zero inline handlers, 9 views including Constructor-only **Statistics** with inline SVG charts & CSV/JSON export).
  - `dlp_admin_web.py`: Local stdlib proxy requiring `ACTIVE_LOCAL_SESSIONS` auth on all `/api/local/*` & `/api/vps/*` routes, matching `/assets/*` MIME allowlist, zero hardcoded secrets, never returns `admin_secret`.
- **`scripts/test_constructor_api.py`**: `unittest` suite verifying static asset containment/MIME, protected service guards, `dlp_voice.db` admin endpoints, VIP subscriptions/devices, storage overview (no secret leakage), and online SQLite backups.
