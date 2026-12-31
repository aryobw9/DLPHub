# DLPBooster Agent Guide & Architecture Router

Root router for AI agents working in this codebase. Read this first, then consult `.agents/`.

---

## 1. Navigation Protocol

1. **Always check `.agents/` before opening code:**
   - IPC commands/events: [`.agents/ipc-registry.md`](.agents/ipc-registry.md) (87 commands)
   - Rust backend, voice server & VPS coordinator: [`.agents/backend-map.md`](.agents/backend-map.md)
   - Active frontend UI (`ui/`): [`.agents/frontend-map.md`](.agents/frontend-map.md)
2. **Branch safety:** Check `git branch --show-current` before edits; never modify `main` unless asked.

---

## 2. Architecture Summary

- **Framework:** Tauri v2 (`decorations: false`, `devtools: false`, strict CSP, scoped `capabilities/default.json`).
- **Backend Core:** Rust 2021 (`dlpbooster_lib` + `dlp-core`), Tokio, Reqwest (Rustls), Win32 API, Wintun.
- **Frontend Layer (`ui/`):** Vanilla ES6+ JS, EN-only UI with `Vazirmatn[wght].woff2` + `dir="auto"` for Persian user text.
- **Self-Hosted Voice Server (`voice-server/`):** Zero-dep Node.js 24+ (`node:sqlite`), Ed25519 auth, RFC 6455 WS, bot engine, tests in `voice-server/tests/security.test.mjs`.
- **VPS Coordinator:** `server_vps.py` (`https://deadlockpersian.com`), env/`0600` secrets only (fail-closed).

```text
DLPBooster/
├── .agents/                  # Lookup tables (ipc-registry, backend-map, frontend-map)
├── scripts/                  # dlp_preflight.py, verify_css.cjs, pack-voice-web.mjs
├── server_vps.py             # Iran VPS coordinator & TS3 OTP server
├── admin_console/            # Local stdlib admin proxy (dlp_admin_web.py)
├── src-tauri/                # Rust Tauri app + dlp-core workspace crate
├── voice-server/             # Zero-dep Node.js 24+ voice/chat server + security tests
└── ui/                       # Active frontend (index.html, fluxer.css, studio-*.js, voice-engine.js, ed25519.js, worklets)
```

---

## 3. Fast Verification Commands (PowerShell 5.1)

```powershell
python scripts/dlp_preflight.py
node --test voice-server/tests/security.test.mjs
cargo check --manifest-path src-tauri/Cargo.toml --workspace
cargo test --manifest-path src-tauri/Cargo.toml --workspace
python -W error -m py_compile server_vps.py admin_console/dlp_admin_web.py
```

Rebuild voice web bundle after changing `ui/` shared files:
```powershell
node scripts/pack-voice-web.mjs
```

---

## 4. Index Maintenance Rule

Whenever you add, rename, or delete a file, `#[tauri::command]`, state struct, global static, or UI module, update `.agents/{ipc-registry,backend-map,frontend-map}.md` in the same task.
