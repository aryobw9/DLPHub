mod commands;
mod hwid;
mod lan_proxy;
mod lan_query;
mod lan_engine;
mod lan_relay;
mod lan_supervisor;
mod lan_vip;
mod latency;
mod mod_cache;
mod native_cursor;
pub mod storage;

/// Append a startup breadcrumb to `app.log` as a `[BOOT]` entry.
///
/// Resolves the data dir on every call so this can also run from the `setup`
/// hook and the run-event callback without borrowing state into `'static`
/// closures. A crash before the window exists leaves the last breadcrumb as
/// the only evidence of how far startup reached.
fn boot_log(step: &str) {
    dlp_core::logger::log(&dlp_core::settings::data_dir(), "BOOT", step);
    #[cfg(debug_assertions)]
    println!("[boot] {step}");
}

/// Windows message box for a fatal pre-window failure.
///
/// Release builds are `windows_subsystem = "windows"` with `panic = "abort"`,
/// so a failed `build()` normally means no window, no console output and a
/// process that vanishes. Surface the error and where the log lives instead.
#[cfg(windows)]
fn show_startup_error(error: &str, log_path: &std::path::Path) {
    let msg = format!(
        "DLPHub could not start.\n\n{error}\n\n\
A diagnostic log was written to:\n{}\n\n\
Please send that file to support so this crash can be investigated.\n\n\
If no log file exists there, check %TEMP%\\DLPHub\\logs or the logs folder next to the DLPHub executable.",
        log_path.display()
    );
    let wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let text = wide(&msg);
    let caption = wide("DLPHub — Startup Error");

    unsafe {
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(hwnd: isize, text: *const u16, caption: *const u16, kind: u32) -> i32;
        }
        // MB_ICONERROR | MB_SETFOREGROUND | MB_OK
        MessageBoxW(0, text.as_ptr(), caption.as_ptr(), 0x10 | 0x1_0000);
    }
}

#[cfg(not(windows))]
fn show_startup_error(error: &str, log_path: &std::path::Path) {
    eprintln!("DLPHub could not start: {error}\nLog: {}", log_path.display());
}

/// Global safe shutdown handler: stops server, terminates VPN tunnels, and wipes all custom mods
pub fn perform_safe_shutdown_cleanup() {
    static CLEANED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if CLEANED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }

    println!("[shutdown] Performing safe application shutdown...");

    // 1. Stop dedicated server and proxy if running
    let _ = crate::lan_supervisor::stop_dedicated_server();

    // 2. Stop VPN / relay / tunnels
    crate::lan_engine::stop_lan_engine();
    crate::lan_relay::stop_relay();

    // 3. Clean custom game mode mods and restore vanilla gameinfo
    crate::storage::clean_all_mods_and_restore_vanilla();

    println!("[shutdown] Safe shutdown cleanup completed.");
}

#[cfg(windows)]
fn register_console_ctrl_handler() {
    unsafe extern "system" fn handler(_ctrl_type: u32) -> i32 {
        crate::perform_safe_shutdown_cleanup();
        0 // FALSE: continue to default exit handler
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
mod webview_check;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Diagnostics come first: a release build has no console and aborts on
    // panic, so anything failing before this point would vanish without trace.
    let data_dir = dlp_core::settings::data_dir();
    dlp_core::logger::install_panic_hook(data_dir.clone());
    boot_log(&format!("run() start — DLPHub v{}", env!("CARGO_PKG_VERSION")));
    boot_log(&format!(
        "logging to {}",
        dlp_core::logger::active_log_path(&data_dir).display()
    ));

    // First-run guidance: if the WebView2 Evergreen Runtime is missing the
    // window would fail silently — show the guided download dialog instead.
    #[cfg(windows)]
    {
        register_console_ctrl_handler();
        boot_log("console control handler installed");

        webview_check::ensure_embedded_dlls();
        boot_log("embedded helper DLLs ensured (WebView2Loader.dll, wintun.dll)");

        match webview_check::runtime_version() {
            Some(version) => boot_log(&format!("WebView2 runtime detected: {version}")),
            None => {
                boot_log("WebView2 runtime NOT detected — showing download guidance");
                webview_check::guide_download_and_exit();
                boot_log("WebView2 guidance dismissed — continuing without a verified runtime");
            }
        }

        // Optimize WebView2 RAM footprint without disabling any feature:
        // - Cap V8 JS heap to 64MB & optimize for size instead of pre-allocating 1.4GB+
        // - Limit renderer process count to 1
        // - Disable unneeded background services (translation, feed suggestions, domain reliability)
        if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
            std::env::set_var(
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--js-flags=\"--max-old-space-size=64 --optimize-for-size\" \
                 --renderer-process-limit=1 \
                 --disable-background-networking \
                 --disable-component-update \
                 --disable-domain-reliability \
                 --disable-features=TranslateUI,InterestFeedContentSuggestions,CalculateNativeWinOcclusion \
                 --disable-hang-monitor",
            );
            boot_log("WebView2 browser arguments applied");
        } else {
            boot_log("existing WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS preserved");
        }
    }

    boot_log("building tauri application");

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                perform_safe_shutdown_cleanup();
            }
        })
        // Flame cursors on the native resize border (WM_SETCURSOR subclass).
        .setup(|app| {
            use tauri::Manager;
            boot_log("setup hook entered");
            if let Some(win) = app.get_webview_window("main") {
                native_cursor::install(&win);
                boot_log("native resize cursors installed");
            } else {
                boot_log("main webview window missing at setup — cursors skipped");
            }
            let data_dir = dlp_core::settings::data_dir();
            dlp_core::backup::purge_legacy_addon_backups(&data_dir);
            boot_log("legacy addon backups purged");

            // Startup Auto-Recovery: if a previous run crashed or was force-closed
            // while custom mods were deployed, cleanly restore vanilla gameinfo & files.
            crate::storage::clean_all_mods_and_restore_vanilla();
            boot_log("startup crash-recovery cleanup finished");
            boot_log("setup hook completed");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::find_game,
            commands::pick_game,
            commands::detect_tier_cmd,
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
            commands::launch_game,
            commands::running_from_pkg,
            commands::check_admin_status,
            commands::check_firewall_status,
            commands::enable_firewall_cmd,
            commands::restart_as_admin,
            commands::get_valve_clusters,
            commands::ping_valve_clusters,
            commands::deep_benchmark_clusters_cmd,
            commands::toggle_cluster_block,
            commands::apply_top5_clusters,
            commands::unblock_all_clusters,
            commands::apply_cluster_preset_cmd,
            commands::get_dns_profiles,
            commands::ping_dns_profiles,
            commands::deep_benchmark_dns_cmd,
            commands::apply_dns_profile,
            commands::reset_dns_dhcp,
            commands::flush_dns_cmd,
            commands::apply_latency_tweaks_cmd,
            commands::revert_latency_tweaks_cmd,
            commands::check_for_updates,
            commands::open_download_url,
            commands::open_logs_folder,
            commands::log_client_error,
            commands::get_app_version,
            commands::get_lan_local_ips,
            commands::start_lan_server,
            commands::stop_lan_server,
            commands::get_lan_server_status,
            commands::list_lan_matches,
            commands::get_lan_match_metadata,
            commands::send_lan_server_command,
            commands::get_lan_lobby_status,
            commands::query_lan_server,
            commands::create_vip_room_cmd,
            commands::join_vip_room_cmd,
            commands::get_vip_room_status_cmd,
            commands::leave_vip_room_cmd,
            commands::kick_vip_peer_cmd,
            commands::ban_vip_peer_cmd,
            commands::unban_vip_peer_cmd,
            commands::list_vip_rooms_cmd,
            commands::prepare_modded_client_cmd,
            commands::setup_host_server_env_cmd,
            commands::close_deadlock_game_cmd,
            commands::is_deadlock_running_cmd,
            commands::restore_vanilla_client_cmd,
            commands::auto_join_deadlock_cmd,
            commands::check_deadworks_env_cmd,
            commands::check_vip_binaries_cmd,
            commands::redeem_vip_key_cmd,
            commands::check_vip_status_cmd,
            commands::list_vip_devices_cmd,
            commands::unbind_vip_device_cmd,
            commands::get_machine_hwid_cmd,
            commands::get_mod_cache_status_cmd,
            commands::clear_mod_cache_cmd,
            commands::apply_perf_optimization_cmd,
            commands::revert_perf_optimization_cmd,
            commands::detect_perf_optimization_cmd,
            commands::apply_fov_only_cmd,
            commands::apply_fps_only_cmd,
        ])
        ;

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
        match event {
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
                boot_log("application exiting — safe shutdown cleanup");
                perform_safe_shutdown_cleanup();
            }
            _ => {}
        }
    });
    boot_log("run() returned — process exiting");
}
