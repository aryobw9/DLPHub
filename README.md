# DLPHub (DLPBooster)

**Desktop companion suite for Valve's Deadlock** — built with **Rust + Tauri v2**, a pure matte UI (`ui/`), and a zero-dependency Node.js 24+ voice/chat server (`voice-server/`).

## Features

- **Graphics & Performance Presets:** 8 optimization presets backed by Deadlock ConVars (`ui/catalog.json`), optional optimization VPKs (including Hero Potato), FOV/aspect ratio, and FPS cap controls.
- **Latency (Valve SDR Clusters):** Live ping/jitter measurement across Valve SDR relay clusters, top-5 auto-selection, regional presets, and Windows Firewall cluster blocking/unblocking.
- **Virtual LAN & Dedicated Server:** Website OTP account linking (DPAPI-sealed session token in Rust), VIP key redemption, host Kick/Ban/Unban peer controls, Deadworks dedicated server hosting, and driverless UDP relay / Wintun mesh networking via `https://deadlockpersian.com`.
- **Voice Studio & Screen Share:** Ed25519 single-UID identity, WebRTC Opus voice with DeepFilterNet3 WASM, RNNoise WASM & spectral DSP noise suppression, LiveKit SFU with automatic load-shedding P2P mesh fallback, 5 global Win32 voice hotkeys, low-latency 720p@24fps screen share with WASAPI loopback audio and frameless popout window, and self-hosted chat/admin console.
- **Backup, Restore & Revert:** Automatic baseline snapshots, manual backup management, Deadlock process guard, and clean vanilla revert on exit.

## Security & Privacy

- Strict Tauri v2 CSP (`devtools: false`, `'wasm-unsafe-eval'` for RNNoise WASM) and window-scoped `capabilities/default.json`.
- Ed25519 challenge-response authentication (`DLP-VOICE-AUTH-V1`) on both desktop and web voice clients.
- `server_vps.py` and `admin_console/dlp_admin_web.py` read secrets strictly from environment variables / `0600` files (fail-closed).
- EN-only UI chrome with self-hosted `Vazirmatn` + `dir="auto"` for Persian user-generated text.

## Development & Verification

```powershell
# Preflight (JS/MJS syntax, CSS brace balance, JSON validity, web index hygiene)
python scripts/dlp_preflight.py

# Voice server security tests (Node.js >= 24)
node --test voice-server/tests/security.test.mjs

# Rebuild voice web bundle
node scripts/pack-voice-web.mjs

# Rust check & unit tests
cargo check --manifest-path src-tauri/Cargo.toml --workspace
cargo test --manifest-path src-tauri/Cargo.toml --workspace

# Python server syntax & warning check
python -W error -m py_compile server_vps.py admin_console/dlp_admin_web.py
```

See [`AGENTS.md`](AGENTS.md) and `.agents/` for architecture and IPC maps.

## License

GNU General Public License v3.0 (GPLv3). Developed by [aryobw9](https://github.com/aryobw9) for [DeadlockPersian](https://deadlockpersian.com).
