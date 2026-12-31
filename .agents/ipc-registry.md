# Tauri IPC Registry & Event Bus Reference

Authoritative reference for the **88** Tauri IPC commands registered in [`src-tauri/src/lib.rs`](../src-tauri/src/lib.rs) and real-time events on branch `feat/dlp-voice-studio`.

## Tauri IPC Commands (88 Commands)

### Game Discovery, Backup & Settings
| Command | Rust Handler | Frontend Caller(s) | Purpose |
| :--- | :--- | :--- | :--- |
| `find_game` | `commands::find_game` | `ui/studio-game.js` | Auto-detect Deadlock install directory via Steam libraries & registry. |
| `pick_game` | `commands::pick_game` | `ui/studio-game.js` | Validate and save a custom Deadlock install path. |
| `check_running` | `commands::check_running` | `ui/studio-game.js`, `ui/studio-voice.js` | Check whether `deadlock.exe` is running. |
| `do_backup_cmd` | `commands::do_backup_cmd` | `ui/studio-game.js` | Create timestamped zip backup of game configs. |
| `list_backups` | `commands::list_backups` | `ui/studio-game.js` | List stored config backup snapshots. |
| `delete_backup_cmd` | `commands::delete_backup_cmd` | `ui/studio-game.js` | Delete a backup snapshot by ID. |
| `do_restore` | `commands::do_restore` | `ui/studio-game.js` | Restore configs from a backup snapshot. |
| `revert_original_cmd` | `commands::revert_original_cmd` | `ui/studio-game.js` | Revert patches and restore baseline game files. |
| `get_settings` | `commands::get_settings` | `ui/studio-game.js` | Read `dlp_settings.json`. |
| `set_settings` | `commands::set_settings` | `ui/studio-game.js` | Patch and persist `dlp_settings.json`. |
| `reset_settings_cmd` | `commands::reset_settings_cmd` | `ui/studio-game.js` | Reset settings to factory defaults. |
| `get_diagnostics` | `commands::get_diagnostics` | `ui/studio-game.js` | Collect system, game-path, and log diagnostics. |
| `check_admin_status` | `commands::check_admin_status` | `ui/studio-game.js` | Check if process has Windows Admin elevation. |
| `restart_as_admin` | `commands::restart_as_admin` | `ui/studio-game.js` | Relaunch app with UAC elevation (`runas`). |
| `check_for_updates` | `commands::check_for_updates` | `ui/studio-game.js` | Query GitHub Releases for newer versions. |
| `open_download_url` | `commands::open_download_url` | `ui/studio-game.js`, `ui/studio-voice.js` | Open validated `https://` URL in default browser. |
| `open_logs_folder` | `commands::open_logs_folder` | `ui/studio-game.js` | Open active log directory in Explorer. |
| `log_client_error` | `commands::log_client_error` | `ui/studio-voice.js` | Append throttled frontend error to `logs/app.log`. |
| `get_app_version` | `commands::get_app_version` | `ui/studio-game.js` | Return app semver string. |

### Performance Overlay & Mod Cache
| Command | Rust Handler | Frontend Caller(s) | Purpose |
| :--- | :--- | :--- | :--- |
| `get_mod_cache_status_cmd` | `commands::get_mod_cache_status_cmd` | `ui/studio-game.js` | Return download/cache status for optimization VPKs. |
| `clear_mod_cache_cmd` | `commands::clear_mod_cache_cmd` | `ui/studio-game.js` | Clear cached optimization VPK downloads. |
| `apply_perf_optimization_cmd` | `commands::apply_perf_optimization_cmd` | `ui/studio-game.js` | Apply graphics preset & selected VPK/convar overlay (`hero_potato`, etc.). |
| `apply_fov_only_cmd` | `commands::apply_fov_only_cmd` | `ui/studio-game.js` | Update camera FOV / aspect ratio in game configs. |
| `apply_fps_only_cmd` | `commands::apply_fps_only_cmd` | `ui/studio-game.js` | Update `fps_max` in game configs. |

### Valve SDR Clusters (Latency Tab)
> DNS profile switching and OS network/registry tweaks were removed.

| Command | Rust Handler | Frontend Caller(s) | Purpose |
| :--- | :--- | :--- | :--- |
| `get_valve_clusters` | `commands::get_valve_clusters` | `ui/studio-game.js` | List Valve SDR relay clusters. |
| `ping_valve_clusters` | `commands::ping_valve_clusters` | `ui/studio-game.js` | Measure live ping & jitter per cluster. |
| `deep_benchmark_clusters_cmd` | `commands::deep_benchmark_clusters_cmd` | `ui/studio-game.js` | Run multi-sample cluster latency benchmark. |
| `toggle_cluster_block` | `commands::toggle_cluster_block` | `ui/studio-game.js` | Block/unblock a cluster via Windows Firewall. |
| `apply_top5_clusters` | `commands::apply_top5_clusters` | `ui/studio-game.js` | Keep only the 5 lowest-latency clusters unblocked. |
| `unblock_all_clusters` | `commands::unblock_all_clusters` | `ui/studio-game.js` | Remove all DLPHub cluster firewall rules. |
| `apply_cluster_preset_cmd` | `commands::apply_cluster_preset_cmd` | `ui/studio-game.js` | Apply regional cluster blocking preset. |

### TeamSpeak / Website Account & OTP (DPAPI-Sealed Token in Rust)
> `website_token` is never returned to JS. Rust resolves it internally via `resolve_account_token(Option<String>)`. Active UI links via `#prof-sec-account` (`#in-dlp-otp` / `#btn-dlp-otp-link` + `#prof-vip-card`).

| Command | Rust Handler | Frontend Caller(s) | Purpose |
| :--- | :--- | :--- | :--- |
| `request_ts_otp_cmd` | `commands::request_ts_otp_cmd` | `ui/studio-game.js` | Request 6-digit TeamSpeak OTP login code. |
| `check_ts_otp_cmd` | `commands::check_ts_otp_cmd` | `ui/studio-game.js` | Poll OTP verification status; seals token via DPAPI on success. |
| `poke_ts_otp_cmd` | `commands::poke_ts_otp_cmd` | `ui/studio-game.js` | Send OTP directly via TeamSpeak poke/PM. |
| `verify_ts_otp_cmd` | `commands::verify_ts_otp_cmd` | `ui/studio-game.js` | Verify poke OTP and seal website session token in Rust. |
| `sign_out_website_cmd` | `commands::sign_out_website_cmd` | `ui/studio-game.js` | Clear sealed website/TeamSpeak account session. |

### LAN Dedicated Server & VIP Mesh/Relay
| Command | Rust Handler | Frontend Caller(s) | Purpose |
| :--- | :--- | :--- | :--- |
| `get_lan_local_ips` | `commands::get_lan_local_ips` | `ui/studio-game.js` | List local IPv4 adapters for LAN hosting. |
| `start_lan_server` | `commands::start_lan_server` | `ui/studio-game.js` | Start Deadlock/Deadworks dedicated server subprocess. |
| `stop_lan_server` | `commands::stop_lan_server` | `ui/studio-game.js` | Stop dedicated server & local proxy cleanly. |
| `get_lan_server_status` | `commands::get_lan_server_status` | `ui/studio-game.js` | Read dedicated server runtime status. |
| `send_lan_server_command` | `commands::send_lan_server_command` | `ui/studio-game.js` | Send VConsole2 command to dedicated server. |
| `query_lan_server` | `commands::query_lan_server` | `ui/studio-game.js` | Valve A2S_INFO query for live server info & ping pill. |
| `create_vip_room_cmd` | `commands::create_vip_room_cmd` | `ui/studio-game.js` | Create VIP room (separate `host_token` for UDP relay `DLPH`). |
| `join_vip_room_cmd` | `commands::join_vip_room_cmd` | `ui/studio-game.js` | Join VIP room and start relay or Wintun tunnel. |
| `get_vip_room_status_cmd` | `commands::get_vip_room_status_cmd` | `ui/studio-game.js` | Poll VIP room peer roster and status. |
| `leave_vip_room_cmd` | `commands::leave_vip_room_cmd` | `ui/studio-game.js` | Leave VIP room and shut down tunnel/relay. |
| `kick_vip_peer_cmd` | `commands::kick_vip_peer_cmd` | `ui/studio-game.js` | Host kicks peer from active VIP room. |
| `ban_vip_peer_cmd` | `commands::ban_vip_peer_cmd` | `ui/studio-game.js` | Host bans peer nickname/UID from active VIP room. |
| `unban_vip_peer_cmd` | `commands::unban_vip_peer_cmd` | `ui/studio-game.js` | Host unbans peer nickname from active VIP room. |
| `list_vip_devices_cmd` | `commands::list_vip_devices_cmd` | `ui/studio-game.js` | List bound HWID seats and cap for signed-in account. |
| `unbind_vip_device_cmd` | `commands::unbind_vip_device_cmd` | `ui/studio-game.js` | Free a bound device seat (30-day cooldown). |
| `list_vip_rooms_cmd` | `commands::list_vip_rooms_cmd` | `ui/studio-game.js` | List public VIP rooms from VPS coordinator. |
| `prepare_modded_client_cmd` | `commands::prepare_modded_client_cmd` | `ui/studio-game.js` | Deploy custom mode client addons. |
| `setup_host_server_env_cmd` | `commands::setup_host_server_env_cmd` | `ui/studio-game.js` | Prepare Deadworks dedicated server environment. |
| `close_deadlock_game_cmd` | `commands::close_deadlock_game_cmd` | `ui/studio-game.js` | Terminate running `deadlock.exe` processes. |
| `is_deadlock_running_cmd` | `commands::is_deadlock_running_cmd` | `ui/studio-game.js` | Boolean running check for `deadlock.exe`. |
| `restore_vanilla_client_cmd` | `commands::restore_vanilla_client_cmd` | `ui/studio-game.js` | Restore vanilla `gameinfo.gi` and remove deployed mods. |
| `auto_join_deadlock_cmd` | `commands::auto_join_deadlock_cmd` | `ui/studio-game.js` | Launch/connect Deadlock to room server. |
| `check_deadworks_env_cmd` | `commands::check_deadworks_env_cmd` | `ui/studio-game.js` | Verify Deadworks, .NET, and DLPStatMod readiness. |
| `list_lan_match_history_cmd` | `commands::list_lan_match_history_cmd` | `ui/studio-game.js` | Load locally recorded DLPStatMod & LAN match history JSON files. |
| `check_vip_binaries_cmd` | `commands::check_vip_binaries_cmd` | `ui/studio-game.js` | Check Wintun driver availability. |
| `redeem_vip_key_cmd` | `commands::redeem_vip_key_cmd` | `ui/studio-game.js` | Redeem VIP license key onto signed-in TeamSpeak account. |
| `check_vip_status_cmd` | `commands::check_vip_status_cmd` | `ui/studio-game.js` | Check account VIP status, expiry, and device seats. |

### Voice Identity, Hotkeys, Screen Share & Popout
| Command | Rust Handler | Frontend Caller(s) | Purpose |
| :--- | :--- | :--- | :--- |
| `get_voice_identity_cmd` | `commands::get_voice_identity_cmd` | `ui/studio-voice.js` | Load/init Ed25519 voice identity (`identity.json`). |
| `detect_ts3_identity_cmd` | `commands::detect_ts3_identity_cmd` | `ui/studio-voice.js` | Read-only offline TS3 public UID extractor (`settings.db`). |
| `adopt_ts3_uid_cmd` | `commands::adopt_ts3_uid_cmd` | `ui/studio-voice.js` | Switch active UID to detected TS3 public UID. |
| `sign_voice_challenge_cmd` | `commands::sign_voice_challenge_cmd` | `ui/studio-voice.js` | Ed25519 sign `DLP-VOICE-AUTH-V1\n{uid}\n{nonce}`. |
| `sign_voice_login_cmd` | `commands::sign_voice_login_cmd` | `ui/studio-voice.js` | Ed25519 sign `DLP-VOICE-AUTH-V1\nLOGIN\n{nonce}` for password login. |
| `bind_voice_uid_cmd` | `commands::bind_voice_uid_cmd` | `ui/studio-voice.js` | Persist logged-in account UID while keeping local Ed25519 keypair. |
| `rotate_voice_identity_cmd` | `commands::rotate_voice_identity_cmd` | `ui/studio-voice.js` | Generate a new Ed25519 voice identity UID. |
| `export_voice_identity_cmd` | `commands::export_voice_identity_cmd` | `ui/studio-voice.js` | Export `DLPID-V2` (passphrase-encrypted) / `DLPID-V1` identity backup payload. |
| `import_voice_identity_cmd` | `commands::import_voice_identity_cmd` | `ui/studio-voice.js` | Validate and import `DLPID-V2` / `DLPID-V1` identity backup. |
| `update_identity_links_cmd` | `commands::update_identity_links_cmd` | `ui/studio-voice.js` | Save nickname, SteamID64, and website link metadata. |
| `sync_steam_rank_cmd` | `commands::sync_steam_rank_cmd` | `ui/studio-voice.js` | Query Deadlock rank API and map tier to TS3 Rank SGID `56..66`. |
| `set_voice_hotkeys_cmd` | `commands::set_voice_hotkeys_cmd` | `ui/studio-voice.js` | Configure 5 global Win32 voice hotkeys. |
| `list_capture_sources_cmd` | `commands::list_capture_sources_cmd` | `ui/studio-voice.js` | Enumerate monitors & windows with thumbnails. |
| `capture_frame_cmd` | `commands::capture_frame_cmd` | `ui/studio-voice.js` | Persistent GDI DIBSection + dirty-row BGRA diff capture. |
| `reset_capture_session_cmd` | `commands::reset_capture_session_cmd` | `ui/studio-voice.js` | Release cached GDI capture session resources. |
| `start_screen_audio_cmd` | `commands::start_screen_audio_cmd` | `ui/studio-voice.js` | Start WASAPI process loopback audio stream via Tauri Channel. |
| `stop_screen_audio_cmd` | `commands::stop_screen_audio_cmd` | `ui/studio-voice.js` | Stop WASAPI loopback audio capture thread. |
| `set_main_pin_cmd` | `commands::set_main_pin_cmd` | `ui/studio-voice.js` | Toggle always-on-top for main window. |
| `set_ss_popout_topmost_cmd` | `commands::set_ss_popout_topmost_cmd` | `ui/studio-voice.js` | Toggle always-on-top for stream popout window. |
| `start_ss_popout_drag_cmd` | `commands::start_ss_popout_drag_cmd` | `ui/studio-voice.js` | Native drag on frameless stream popout window. |
| `close_ss_popout_cmd` | `commands::close_ss_popout_cmd` | `ui/studio-voice.js` | Close active detached stream popout window. |
| `open_draw_overlay_cmd` | `commands::open_draw_overlay_cmd` | `ui/studio-voice.js` | Open transparent full-monitor draw canvas (`ss-draw-canvas`) and left-edge toolbar (`ss-draw-bar`). |
| `set_draw_overlay_state_cmd` | `commands::set_draw_overlay_state_cmd` | `ui/studio-voice.js`, `ui/draw-overlay.js` | Toggle canvas click-through, resize left-edge toolbar, and emit `draw-overlay-sync` events. |
| `close_draw_overlay_cmd` | `commands::close_draw_overlay_cmd` | `ui/studio-voice.js` | Close both full-monitor streamer draw overlay windows. |
| `pick_file_cmd` | `commands::pick_file_cmd` | `ui/studio-voice.js` | Native Win32 `GetOpenFileNameW` file picker (bypasses WebView2 `<input type="file">` bug in frameless windows). |

---

## Event Bus Table

| Event Name | Emitter | Payload | Listener | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `mod-download-progress` | `src-tauri/src/mod_cache.rs` | `ModDownloadProgressEvent` | `ui/studio-game.js` | Mod download/extract progress. |
| `server-loader-progress` | `src-tauri/src/storage.rs` | `ServerLoaderProgressEvent` | `ui/studio-game.js` | Deadworks server loader download/extract progress. |
| `voice-hotkey` | `src-tauri/src/ptt.rs` | `{ action, pressed }` | `ui/studio-voice.js` | Global Win32 hotkey events (`ptt`, `push_to_mute`, `whisper`, `toggle_mute`, `toggle_deafen`). |
| `draw-overlay-sync` | `src-tauri/src/lib.rs` | JSON string (`state`/`undo`/`clear`/`theme`/`exit_draw`) | `ui/draw-overlay.js` | Sync tool, ink, size, theme, and undo/clear state between full-monitor overlay windows. |
