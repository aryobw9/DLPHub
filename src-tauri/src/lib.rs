mod commands;
mod hwid;
mod identity;
mod lan_engine;
mod lan_proxy;
mod lan_query;
mod lan_relay;
mod lan_supervisor;
mod lan_vip;
mod latency;
mod mod_cache;
mod ptt;
mod screen_audio;
mod screen_capture;
pub mod storage;
mod webview_check;

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::Manager;

/// Shared pooled HTTP client (no system proxy so domestic Iranian routes work cleanly).
pub(crate) fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .no_proxy()
            .user_agent("DLPHub")
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

fn boot_log(step: &str) {
    dlp_core::logger::log(&dlp_core::settings::data_dir(), "BOOT", step);
    #[cfg(debug_assertions)]
    println!("[boot] {step}");
}

#[cfg(windows)]
fn show_startup_error(error: &str, log_path: &std::path::Path) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND,
    };
    let msg = format!(
        "DLPHub could not start.\n\n{error}\n\n\
A diagnostic log was written to:\n{}\n\n\
Please send that file to support so this crash can be investigated.",
        log_path.display()
    );
    let wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let text = wide(&msg);
    let caption = wide("DLPHub — Startup Error");
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_ICONERROR | MB_SETFOREGROUND | MB_OK,
        );
    }
}

#[cfg(not(windows))]
fn show_startup_error(error: &str, log_path: &std::path::Path) {
    eprintln!("DLPHub could not start: {error}\nLog: {}", log_path.display());
}

/// Global idempotent shutdown cleanup: stops server, tunnels, hotkeys, capture, and restores vanilla gameinfo.
pub fn perform_safe_shutdown_cleanup() {
    static CLEANED: AtomicBool = AtomicBool::new(false);
    if CLEANED.swap(true, Ordering::SeqCst) {
        return;
    }

    let _ = crate::lan_supervisor::stop_dedicated_server();
    crate::ptt::stop_ptt_listener();
    crate::screen_audio::stop_screen_audio();
    crate::screen_capture::reset_capture_session();
    crate::lan_engine::stop_lan_engine();
    crate::lan_relay::stop_relay();
    crate::storage::clean_all_mods_and_restore_vanilla(true);
}

#[cfg(windows)]
fn register_console_ctrl_handler() {
    unsafe extern "system" fn handler(_ctrl_type: u32) -> i32 {
        let _ = std::panic::catch_unwind(crate::perform_safe_shutdown_cleanup);
        0
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn SetConsoleCtrlHandler(
            handler_routine: Option<unsafe extern "system" fn(u32) -> i32>,
            add: i32,
        ) -> i32;
    }
    unsafe {
        let _ = SetConsoleCtrlHandler(Some(handler), 1);
    }
}

static POPOUT_SEQ: AtomicU64 = AtomicU64::new(0);
static POPOUT_PINNED: AtomicBool = AtomicBool::new(true);
static POPOUT_LABEL: Mutex<Option<String>> = Mutex::new(None);

fn active_popout_window(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    let lbl = POPOUT_LABEL.lock().ok()?.clone()?;
    app.get_webview_window(&lbl)
}

pub(crate) fn set_ss_popout_topmost(app: &tauri::AppHandle, pinned: bool) -> Result<(), String> {
    POPOUT_PINNED.store(pinned, Ordering::SeqCst);
    if let Some(win) = active_popout_window(app) {
        win.set_always_on_top(pinned).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub(crate) fn start_ss_popout_drag(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = active_popout_window(app) {
        win.start_dragging().map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub(crate) fn close_ss_popout(app: &tauri::AppHandle) {
    let lbl = POPOUT_LABEL.lock().ok().and_then(|mut g| g.take());
    if let Some(l) = lbl {
        if let Some(win) = app.get_webview_window(&l) {
            let _ = win.close();
        }
    }
}

const DRAW_CANVAS_LABEL: &str = "ss-draw-canvas";
const DRAW_BAR_LABEL: &str = "ss-draw-bar";
static OVERLAY_THEME: Mutex<String> = Mutex::new(String::new());
#[cfg(windows)]
static DRAW_HOTKEY_THREAD_ID: AtomicU32 = AtomicU32::new(0);

#[cfg(windows)]
fn start_draw_hotkeys(app: tauri::AppHandle) {
    use tauri::Emitter;
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_NOREPEAT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY};

    if DRAW_HOTKEY_THREAD_ID.load(Ordering::Acquire) != 0 {
        return;
    }

    // (id, vk_code, action) — Alt+1..5, Alt+T/U/X/F avoid ShadowPlay (Alt+Z) & lang switch (Alt+Shift).
    const HOTKEYS: &[(i32, u32, &str)] = &[
        (1, b'T' as u32, "toggle"),
        (2, b'1' as u32, "cursor"),
        (3, b'2' as u32, "pen"),
        (4, b'3' as u32, "marker"),
        (5, b'4' as u32, "highlighter"),
        (6, b'5' as u32, "shapes"),
        (7, b'U' as u32, "undo"),
        (8, b'X' as u32, "clear"),
        (9, b'F' as u32, "fade"),
    ];

    std::thread::spawn(move || {
        unsafe {
            let tid = GetCurrentThreadId();
            if DRAW_HOTKEY_THREAD_ID
                .compare_exchange(0, tid, Ordering::AcqRel, Ordering::Acquire)
                .is_err()
            {
                return;
            }
            for &(id, vk, _) in HOTKEYS {
                let _ = RegisterHotKey(std::ptr::null_mut(), id, MOD_ALT | MOD_NOREPEAT, vk);
            }
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                if msg.message == WM_HOTKEY {
                    let id = msg.wParam as i32;
                    if let Some(&(_, _, action)) = HOTKEYS.iter().find(|h| h.0 == id) {
                        let _ = app.emit_to(DRAW_BAR_LABEL, "draw-overlay-hotkey", action);
                    }
                }
            }
            for &(id, _, _) in HOTKEYS {
                let _ = UnregisterHotKey(std::ptr::null_mut(), id);
            }
            DRAW_HOTKEY_THREAD_ID.store(0, Ordering::Release);
        }
    });
}

#[cfg(windows)]
fn stop_draw_hotkeys() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};
    let tid = DRAW_HOTKEY_THREAD_ID.load(Ordering::Acquire);
    if tid != 0 {
        unsafe {
            let _ = PostThreadMessageW(tid, WM_QUIT, 0, 0);
        }
    }
}

#[cfg(not(windows))]
fn start_draw_hotkeys(_app: tauri::AppHandle) {}

#[cfg(not(windows))]
fn stop_draw_hotkeys() {}

pub(crate) fn sanitize_overlay_theme(theme: Option<&str>) -> String {
    let raw = theme.unwrap_or("").trim();
    if !raw.is_empty()
        && raw.len() <= 32
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        raw.to_string()
    } else {
        String::new()
    }
}

fn overlay_monitor_logical_rect(app: &tauri::AppHandle) -> (f64, f64, f64, f64) {
    let mon = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(m) = mon {
        let scale = m.scale_factor().max(0.5);
        let pos = m.position();
        let size = m.size();
        return (
            pos.x as f64 / scale,
            pos.y as f64 / scale,
            (size.width as f64 / scale).max(640.0),
            (size.height as f64 / scale).max(480.0),
        );
    }
    (0.0, 0.0, 1920.0, 1080.0)
}

fn ensure_draw_canvas_window(app: &tauri::AppHandle) -> Result<tauri::WebviewWindow, String> {
    if let Some(canvas) = app.get_webview_window(DRAW_CANVAS_LABEL) {
        return Ok(canvas);
    }
    let clean_theme = OVERLAY_THEME
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default();
    let q_theme = if clean_theme.is_empty() {
        String::new()
    } else {
        format!("&theme={clean_theme}")
    };
    let (mx, my, mw, mh) = overlay_monitor_logical_rect(app);
    let url = format!("draw-overlay.html?mode=canvas{q_theme}");
    let win = tauri::WebviewWindowBuilder::new(
        app,
        DRAW_CANVAS_LABEL,
        tauri::WebviewUrl::App(url.into()),
    )
    .title("DLPHub Screen Canvas")
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .resizable(false)
    .focused(false)
    .position(mx, my)
    .inner_size(mw, (mh - 1.0).max(480.0))
    .build()
    .map_err(|e| format!("Failed to create draw canvas overlay: {e}"))?;
    configure_overlay_window_flags(&win, false);
    Ok(win)
}

pub(crate) fn open_draw_overlay(
    app: &tauri::AppHandle,
    theme: Option<String>,
) -> Result<(), String> {
    use tauri::Emitter;
    let clean_theme = sanitize_overlay_theme(theme.as_deref());
    if let Ok(mut g) = OVERLAY_THEME.lock() {
        *g = clean_theme.clone();
    }
    let (mx, my, _mw, mh) = overlay_monitor_logical_rect(app);
    let q_theme = if clean_theme.is_empty() {
        String::new()
    } else {
        format!("&theme={clean_theme}")
    };

    // Never spawn a full-monitor canvas until the streamer actively picks a drawing tool.
    // On Windows WebView2, a transparent full-screen HWND can swallow OS mouse clicks before
    // click-through settles, locking the user's cursor.
    if let Some(canvas) = app.get_webview_window(DRAW_CANVAS_LABEL) {
        let _ = canvas.set_ignore_cursor_events(true);
        let _ = canvas.hide();
    }

    if let Some(bar) = app.get_webview_window(DRAW_BAR_LABEL) {
        let _ = bar.show();
        let _ = bar.set_always_on_top(true);
    } else {
        let url = format!("draw-overlay.html?mode=bar{q_theme}");
        let init_w = 56.0;
        let init_h = 56.0;
        let bar_y = my + ((mh - init_h) * 0.5).max(0.0);
        let bar = tauri::WebviewWindowBuilder::new(
            app,
            DRAW_BAR_LABEL,
            tauri::WebviewUrl::App(url.into()),
        )
        .title("DLPHub Draw Toolbar")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .resizable(false)
        .focused(false)
        .position(mx, bar_y)
        .inner_size(init_w, init_h)
        .build()
        .map_err(|e| format!("Failed to create draw toolbar overlay: {e}"))?;
        configure_overlay_window_flags(&bar, true);
    }

    if !clean_theme.is_empty() {
        let msg = serde_json::json!({ "type": "theme", "theme": clean_theme }).to_string();
        let _ = app.emit_to(DRAW_BAR_LABEL, "draw-overlay-sync", msg);
    }
    start_draw_hotkeys(app.clone());
    Ok(())
}

pub(crate) fn set_draw_overlay_state(
    app: &tauri::AppHandle,
    drawing: Option<bool>,
    bar_width: Option<f64>,
    bar_height: Option<f64>,
    payload: Option<String>,
) -> Result<(), String> {
    use tauri::Emitter;
    if let Some(is_drawing) = drawing {
        if is_drawing {
            let canvas = ensure_draw_canvas_window(app)?;
            apply_canvas_click_through(&canvas, false);
            show_canvas_no_activate(&canvas);
            if let Some(bar) = app.get_webview_window(DRAW_BAR_LABEL) {
                let _ = bar.set_always_on_top(true);
            }
        } else if let Some(canvas) = app.get_webview_window(DRAW_CANVAS_LABEL) {
            // Keep fading strokes visible while letting 100% of mouse & keyboard input pass straight through.
            apply_canvas_click_through(&canvas, true);
        }
    }
    if let (Some(w), Some(h)) = (bar_width, bar_height) {
        if w.is_finite() && h.is_finite() {
            let cw = w.clamp(36.0, 360.0);
            let ch = h.clamp(48.0, 640.0);
            if let Some(bar) = app.get_webview_window(DRAW_BAR_LABEL) {
                let (mx, my, _mw, mh) = overlay_monitor_logical_rect(app);
                let by = my + ((mh - ch) * 0.5).max(0.0);
                let _ = bar.set_size(tauri::LogicalSize::new(cw, ch));
                let _ = bar.set_position(tauri::LogicalPosition::new(mx, by));
            }
        }
    }
    if let Some(msg) = payload {
        if msg.len() <= 16384 {
            let mut relay_main = false;
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&msg) {
                match val.get("type").and_then(|v| v.as_str()) {
                    Some("theme") => {
                        if let Some(t) = val.get("theme").and_then(|v| v.as_str()) {
                            if let Ok(mut g) = OVERLAY_THEME.lock() {
                                *g = sanitize_overlay_theme(Some(t));
                            }
                        }
                    }
                    Some("canvas_idle") => {
                        if let Some(canvas) = app.get_webview_window(DRAW_CANVAS_LABEL) {
                            apply_canvas_click_through(&canvas, true);
                            let _ = canvas.hide();
                        }
                    }
                    Some("overlay_stroke") | Some("overlay_undo") | Some("overlay_clear") => {
                        relay_main = true;
                    }
                    _ => {}
                }
            }
            if relay_main {
                let _ = app.emit_to("main", "draw-overlay-broadcast", msg);
            } else {
                let _ = app.emit_to(DRAW_CANVAS_LABEL, "draw-overlay-sync", msg.clone());
                let _ = app.emit_to(DRAW_BAR_LABEL, "draw-overlay-sync", msg);
            }
        }
    }
    Ok(())
}

fn configure_overlay_window_flags(win: &tauri::WebviewWindow, exclude_from_capture: bool) {
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowDisplayAffinity, SetWindowLongPtrW, SetWindowPos,
            GWL_EXSTYLE, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
            WDA_EXCLUDEFROMCAPTURE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        };
        unsafe {
            let ex = GetWindowLongPtrW(hwnd.0 as _, GWL_EXSTYLE);
            let next = ex | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) as isize;
            SetWindowLongPtrW(hwnd.0 as _, GWL_EXSTYLE, next);
            SetWindowPos(
                hwnd.0 as _,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
            if exclude_from_capture {
                let _ = SetWindowDisplayAffinity(hwnd.0 as _, WDA_EXCLUDEFROMCAPTURE);
            }
        }
    }
}

fn show_canvas_no_activate(canvas: &tauri::WebviewWindow) {
    #[cfg(windows)]
    if let Ok(hwnd) = canvas.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
        unsafe {
            ShowWindow(hwnd.0 as _, SW_SHOWNOACTIVATE);
        }
        return;
    }
    let _ = canvas.show();
}

fn apply_canvas_click_through(canvas: &tauri::WebviewWindow, ignore: bool) {
    let _ = canvas.set_ignore_cursor_events(ignore);
    #[cfg(windows)]
    if let Ok(hwnd) = canvas.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
            SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_NOACTIVATE,
            WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
        };
        unsafe {
            let ex = GetWindowLongPtrW(hwnd.0 as _, GWL_EXSTYLE);
            let base = ex | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) as isize;
            let next = if ignore {
                base | WS_EX_TRANSPARENT as isize
            } else {
                base & !(WS_EX_TRANSPARENT as isize)
            };
            SetWindowLongPtrW(hwnd.0 as _, GWL_EXSTYLE, next);
            SetWindowPos(
                hwnd.0 as _,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }
}

pub(crate) fn close_draw_overlay(app: &tauri::AppHandle) {
    stop_draw_hotkeys();
    for lbl in [DRAW_BAR_LABEL, DRAW_CANVAS_LABEL] {
        if let Some(win) = app.get_webview_window(lbl) {
            let _ = win.close();
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let data_dir = dlp_core::settings::data_dir();
    dlp_core::logger::install_panic_hook(data_dir.clone());
    boot_log(&format!("run() start — DLPHub v{}", env!("CARGO_PKG_VERSION")));
    boot_log(&format!(
        "logging to {}",
        dlp_core::logger::active_log_path(&data_dir).display()
    ));

    #[cfg(windows)]
    {
        register_console_ctrl_handler();
        webview_check::ensure_embedded_dlls();
        match webview_check::runtime_version() {
            Some(version) => boot_log(&format!("WebView2 runtime detected: {version}")),
            None => {
                boot_log("WebView2 runtime NOT detected — showing download guidance");
                webview_check::guide_download_and_exit();
            }
        }
        // Always overwrite inherited browser args to prevent debug/security flag injection.
        std::env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            "--disable-background-networking \
             --disable-component-update \
             --disable-domain-reliability \
             --disable-features=TranslateUI,InterestFeedContentSuggestions",
        );
    }

    let builder = tauri::Builder::default()
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { .. } => {
                if window.label() == "main" {
                    close_ss_popout(window.app_handle());
                    close_draw_overlay(window.app_handle());
                    perform_safe_shutdown_cleanup();
                } else if let Ok(mut guard) = POPOUT_LABEL.lock() {
                    if guard.as_deref() == Some(window.label()) {
                        *guard = None;
                    }
                }
            }
            tauri::WindowEvent::Destroyed => {
                if let Ok(mut guard) = POPOUT_LABEL.lock() {
                    if guard.as_deref() == Some(window.label()) {
                        *guard = None;
                    }
                }
            }
            _ => {}
        })
        .setup(|app| {
            boot_log("setup hook entered");
            if let Some(main_cfg) = app.config().app.windows.first().cloned() {
                let app_for_new = app.handle().clone();
                tauri::WebviewWindowBuilder::from_config(app.handle(), &main_cfg)?
                    .on_navigation(|url| {
                        matches!(url.scheme(), "tauri" | "asset" | "about")
                            || (url.scheme() == "http" && matches!(url.host_str(), Some("tauri.localhost" | "localhost" | "127.0.0.1")))
                            || (url.scheme() == "https" && url.host_str() == Some("tauri.localhost"))
                    })
                    .on_new_window(move |url, features| {
                        // Only allow blank popout windows (screen share); route verified https to external browser.
                        if url.as_str() == "about:blank" {
                            close_ss_popout(&app_for_new);
                            let lbl = format!("ss-popout-{}", POPOUT_SEQ.fetch_add(1, Ordering::Relaxed));
                            let pinned = POPOUT_PINNED.load(Ordering::SeqCst);
                            let builder = tauri::WebviewWindowBuilder::new(
                                &app_for_new,
                                &lbl,
                                tauri::WebviewUrl::External(url),
                            )
                            .window_features(features)
                            .title("DLPHub Stream")
                            .decorations(false)
                            .skip_taskbar(true)
                            .always_on_top(pinned)
                            .resizable(true)
                            .shadow(true)
                            .min_inner_size(320.0, 200.0);
                            return match builder.build() {
                                Ok(window) => {
                                    if let Ok(mut guard) = POPOUT_LABEL.lock() {
                                        *guard = Some(lbl);
                                    }
                                    tauri::webview::NewWindowResponse::Create { window }
                                }
                                Err(err) => {
                                    eprintln!("[popout] failed to create stream popout: {err}");
                                    tauri::webview::NewWindowResponse::Deny
                                }
                            };
                        }
                        if let Ok(parsed) = commands::validate_external_url(url.as_str()) {
                            let _ = open::that(parsed.as_str());
                        }
                        tauri::webview::NewWindowResponse::Deny
                    })
                    .build()?;
            }
            let data_dir = dlp_core::settings::data_dir();
            dlp_core::backup::purge_legacy_addon_backups(&data_dir);
            crate::storage::clean_all_mods_and_restore_vanilla(false);
            boot_log("setup hook completed");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::find_game,
            commands::pick_game,
            commands::check_running,
            commands::do_backup_cmd,
            commands::list_backups,
            commands::delete_backup_cmd,
            commands::do_restore,
            commands::revert_original_cmd,
            commands::get_settings,
            commands::set_settings,
            commands::reset_settings_cmd,
            commands::get_diagnostics,
            commands::check_admin_status,
            commands::restart_as_admin,
            commands::get_valve_clusters,
            commands::ping_valve_clusters,
            commands::deep_benchmark_clusters_cmd,
            commands::toggle_cluster_block,
            commands::apply_top5_clusters,
            commands::unblock_all_clusters,
            commands::apply_cluster_preset_cmd,
            commands::check_for_updates,
            commands::open_download_url,
            commands::open_logs_folder,
            commands::log_client_error,
            commands::get_app_version,
            commands::request_ts_otp_cmd,
            commands::check_ts_otp_cmd,
            commands::poke_ts_otp_cmd,
            commands::verify_ts_otp_cmd,
            commands::sign_out_website_cmd,
            commands::get_lan_local_ips,
            commands::start_lan_server,
            commands::stop_lan_server,
            commands::get_lan_server_status,
            commands::send_lan_server_command,
            commands::query_lan_server,
            commands::create_vip_room_cmd,
            commands::join_vip_room_cmd,
            commands::get_vip_room_status_cmd,
            commands::leave_vip_room_cmd,
            commands::kick_vip_peer_cmd,
            commands::ban_vip_peer_cmd,
            commands::unban_vip_peer_cmd,
            commands::list_vip_devices_cmd,
            commands::unbind_vip_device_cmd,
            commands::list_vip_rooms_cmd,
            commands::prepare_modded_client_cmd,
            commands::setup_host_server_env_cmd,
            commands::close_deadlock_game_cmd,
            commands::is_deadlock_running_cmd,
            commands::restore_vanilla_client_cmd,
            commands::auto_join_deadlock_cmd,
            commands::check_deadworks_env_cmd,
            commands::list_lan_match_history_cmd,
            commands::check_vip_binaries_cmd,
            commands::redeem_vip_key_cmd,
            commands::check_vip_status_cmd,
            commands::get_mod_cache_status_cmd,
            commands::clear_mod_cache_cmd,
            commands::apply_perf_optimization_cmd,
            commands::apply_fov_only_cmd,
            commands::apply_fps_only_cmd,
            commands::get_voice_identity_cmd,
            commands::detect_ts3_identity_cmd,
            commands::adopt_ts3_uid_cmd,
            commands::sign_voice_challenge_cmd,
            commands::sign_voice_login_cmd,
            commands::bind_voice_uid_cmd,
            commands::rotate_voice_identity_cmd,
            commands::export_voice_identity_cmd,
            commands::import_voice_identity_cmd,
            commands::update_identity_links_cmd,
            commands::sync_steam_rank_cmd,
            commands::set_voice_hotkeys_cmd,
            commands::list_capture_sources_cmd,
            commands::capture_frame_cmd,
            commands::reset_capture_session_cmd,
            commands::start_screen_audio_cmd,
            commands::stop_screen_audio_cmd,
            commands::set_main_pin_cmd,
            commands::set_ss_popout_topmost_cmd,
            commands::start_ss_popout_drag_cmd,
            commands::close_ss_popout_cmd,
            commands::open_draw_overlay_cmd,
            commands::set_draw_overlay_state_cmd,
            commands::close_draw_overlay_cmd,
            commands::pick_file_cmd,
        ]);

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => {
            boot_log("tauri application built — entering event loop");
            app
        }
        Err(err) => {
            let message = format!("{err}");
            dlp_core::logger::log(
                &data_dir,
                "ERROR",
                &format!("tauri builder failed before the window existed: {message}"),
            );
            show_startup_error(&message, &dlp_core::logger::active_log_path(&data_dir));
            std::process::exit(1);
        }
    };

    app.run(|_app_handle, event| {
        if matches!(
            event,
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
        ) {
            boot_log("application exiting — safe shutdown cleanup");
            perform_safe_shutdown_cleanup();
        }
    });
}
