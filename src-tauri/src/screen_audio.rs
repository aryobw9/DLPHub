//! Native Windows WASAPI Application Loopback audio capture (Win10 20348+ / Win11).
//! - Window share: INCLUDE target window's process tree (only that app/game is captured).
//! - Screen share: EXCLUDE DLPHub's own process tree (captures system audio except voice chat).

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::ipc::{Channel, InvokeResponseBody};

static AUDIO_STOP: AtomicBool = AtomicBool::new(false);
static AUDIO_GEN: AtomicU64 = AtomicU64::new(0);
static AUDIO_THREAD: Mutex<Option<std::thread::JoinHandle<()>>> = Mutex::new(None);
// Serializes start/stop transitions without holding the lock inside the capture thread.
static AUDIO_LIFECYCLE: Mutex<()> = Mutex::new(());

fn stop_screen_audio_inner() {
    AUDIO_STOP.store(true, Ordering::SeqCst);
    AUDIO_GEN.fetch_add(1, Ordering::SeqCst);
    let handle = AUDIO_THREAD.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(h) = handle {
        let _ = h.join();
    }
}

pub fn stop_screen_audio() {
    let _lifecycle = AUDIO_LIFECYCLE.lock().unwrap_or_else(|e| e.into_inner());
    stop_screen_audio_inner();
}

#[cfg(windows)]
mod win {
    use super::{AUDIO_GEN, AUDIO_STOP, AUDIO_THREAD};
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::{mpsc, Arc, Condvar, Mutex};
    use std::time::{Duration, Instant};
    use tauri::ipc::{Channel, InvokeResponseBody};
    use windows_sys::core::GUID;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, HWND};
    use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowThreadProcessId, IsWindow};

    const COINIT_MULTITHREADED: u32 = 0x0;
    const S_OK: i32 = 0;
    const S_FALSE: i32 = 1;
    const VT_BLOB: u16 = 65;

    const AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK: i32 = 1;
    const PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE: i32 = 0;
    const PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE: i32 = 1;

    const AUDCLNT_SHAREMODE_SHARED: i32 = 0;
    const AUDCLNT_STREAMFLAGS_LOOPBACK: u32 = 0x0002_0000;
    const AUDCLNT_STREAMFLAGS_EVENTCALLBACK: u32 = 0x0004_0000;
    const AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM: u32 = 0x8000_0000;
    const AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY: u32 = 0x0800_0000;
    const AUDCLNT_BUFFERFLAGS_SILENT: u32 = 0x2;
    const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;

    const SAMPLE_RATE: u32 = 48_000;
    const CHANNELS: u16 = 2;

    const IID_IUNKNOWN: GUID = GUID {
        data1: 0x00000000,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    const IID_IAGILE_OBJECT: GUID = GUID {
        data1: 0x94EA2B94,
        data2: 0xE9CC,
        data3: 0x49E0,
        data4: [0xC0, 0xFF, 0xEE, 0x64, 0xCA, 0x8F, 0x5B, 0x90],
    };
    const IID_ACTIVATE_HANDLER: GUID = GUID {
        data1: 0x41D949AB,
        data2: 0x9862,
        data3: 0x444A,
        data4: [0x80, 0xF6, 0xC2, 0x61, 0x33, 0x4D, 0xA5, 0xEB],
    };
    const IID_IAUDIO_CLIENT: GUID = GUID {
        data1: 0x1CB9AD4C,
        data2: 0xDBFA,
        data3: 0x4C32,
        data4: [0xB1, 0x78, 0xC2, 0xF5, 0x68, 0xA7, 0x03, 0xB2],
    };
    const IID_IAUDIO_CAPTURE_CLIENT: GUID = GUID {
        data1: 0xC8ADBD64,
        data2: 0xE71E,
        data3: 0x48A0,
        data4: [0xA4, 0xDE, 0x18, 0x5C, 0x39, 0x5C, 0xD3, 0x17],
    };

    #[repr(C)]
    struct AudioClientProcessLoopbackParams {
        target_process_id: u32,
        process_loopback_mode: i32,
    }

    #[repr(C)]
    struct AudioClientActivationParams {
        activation_type: i32,
        process_loopback_params: AudioClientProcessLoopbackParams,
    }

    #[cfg(target_pointer_width = "64")]
    #[repr(C)]
    struct PropVariantBlob {
        vt: u16,
        reserved1: u16,
        reserved2: u16,
        reserved3: u16,
        cb_size: u32,
        _pad: u32,
        p_blob_data: *mut u8,
    }

    #[cfg(not(target_pointer_width = "64"))]
    #[repr(C)]
    struct PropVariantBlob {
        vt: u16,
        reserved1: u16,
        reserved2: u16,
        reserved3: u16,
        cb_size: u32,
        p_blob_data: *mut u8,
    }

    #[repr(C, packed)]
    struct WaveFormatEx {
        w_format_tag: u16,
        n_channels: u16,
        n_samples_per_sec: u32,
        n_avg_bytes_per_sec: u32,
        n_block_align: u16,
        w_bits_per_sample: u16,
        cb_size: u16,
    }

    struct HandleGuard(HANDLE);
    unsafe impl Send for HandleGuard {}
    impl Drop for HandleGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
        fn CoUninitialize();
    }

    #[link(name = "mmdevapi")]
    extern "system" {
        fn ActivateAudioInterfaceAsync(
            device_interface_path: *const u16,
            riid: *const GUID,
            activation_params: *const PropVariantBlob,
            completion_handler: *mut c_void,
            activation_operation: *mut *mut c_void,
        ) -> i32;
    }

    fn guid_eq(a: &GUID, b: &GUID) -> bool {
        a.data1 == b.data1 && a.data2 == b.data2 && a.data3 == b.data3 && a.data4 == b.data4
    }

    unsafe fn vtable_fn(obj: *mut c_void, index: usize) -> *const c_void {
        let vtbl = *(obj as *const *const *const c_void);
        *vtbl.add(index)
    }

    unsafe fn com_release(obj: *mut c_void) {
        if !obj.is_null() {
            let f: unsafe extern "system" fn(*mut c_void) -> u32 =
                std::mem::transmute(vtable_fn(obj, 2));
            f(obj);
        }
    }

    struct ComPtr(*mut c_void);
    unsafe impl Send for ComPtr {}
    impl Drop for ComPtr {
        fn drop(&mut self) {
            unsafe { com_release(self.0) };
        }
    }

    #[repr(C)]
    struct HandlerVtbl {
        query_interface:
            unsafe extern "system" fn(*mut CompletionHandler, *const GUID, *mut *mut c_void) -> i32,
        add_ref: unsafe extern "system" fn(*mut CompletionHandler) -> u32,
        release: unsafe extern "system" fn(*mut CompletionHandler) -> u32,
        activate_completed: unsafe extern "system" fn(*mut CompletionHandler, *mut c_void) -> i32,
    }

    #[repr(C)]
    struct CompletionHandler {
        vtbl: *const HandlerVtbl,
        ref_count: AtomicU32,
        signal: Arc<(Mutex<Option<ComPtr>>, Condvar)>,
    }

    unsafe impl Send for CompletionHandler {}
    unsafe impl Sync for CompletionHandler {}

    unsafe extern "system" fn handler_qi(
        this: *mut CompletionHandler,
        riid: *const GUID,
        ppv: *mut *mut c_void,
    ) -> i32 {
        std::panic::catch_unwind(|| {
            if riid.is_null() || ppv.is_null() {
                return -2147024809; // E_INVALIDARG
            }
            let iid = &*riid;
            if guid_eq(iid, &IID_IUNKNOWN)
                || guid_eq(iid, &IID_IAGILE_OBJECT)
                || guid_eq(iid, &IID_ACTIVATE_HANDLER)
            {
                *ppv = this as *mut c_void;
                handler_add_ref(this);
                S_OK
            } else {
                *ppv = std::ptr::null_mut();
                -2147467262 // E_NOINTERFACE
            }
        })
        .unwrap_or(-2147467259)
    }

    unsafe extern "system" fn handler_add_ref(this: *mut CompletionHandler) -> u32 {
        std::panic::catch_unwind(|| (*this).ref_count.fetch_add(1, Ordering::SeqCst) + 1)
            .unwrap_or(1)
    }

    unsafe extern "system" fn handler_release(this: *mut CompletionHandler) -> u32 {
        std::panic::catch_unwind(|| {
            let prev = (*this).ref_count.fetch_sub(1, Ordering::SeqCst);
            if prev == 1 {
                drop(Box::from_raw(this));
                0
            } else if prev == 0 {
                (*this).ref_count.store(0, Ordering::SeqCst);
                0
            } else {
                prev - 1
            }
        })
        .unwrap_or(0)
    }

    unsafe extern "system" fn handler_completed(
        this: *mut CompletionHandler,
        op: *mut c_void,
    ) -> i32 {
        std::panic::catch_unwind(|| {
            if !op.is_null() {
                let add_ref: unsafe extern "system" fn(*mut c_void) -> u32 =
                    std::mem::transmute(vtable_fn(op, 1));
                add_ref(op);
            }
            let owned = (!op.is_null()).then_some(ComPtr(op));
            let (lock, cv) = &*(*this).signal;
            if let Ok(mut guard) = lock.lock() {
                // Dropping any overwritten ComPtr releases cleanly; late completions release on signal drop.
                *guard = owned;
                cv.notify_all();
            }
            // If mutex is poisoned, `owned` drops here and releases `op`.
            S_OK
        })
        .unwrap_or(-2147467259)
    }

    static HANDLER_VTBL: HandlerVtbl = HandlerVtbl {
        query_interface: handler_qi,
        add_ref: handler_add_ref,
        release: handler_release,
        activate_completed: handler_completed,
    };

    fn resolve_target(source_id: &str) -> Result<(u32, i32), String> {
        if source_id.starts_with("screen:") {
            return Ok((
                std::process::id(),
                PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE,
            ));
        }
        if let Some(hwnd_str) = source_id.strip_prefix("window:") {
            let raw: isize = hwnd_str
                .parse()
                .map_err(|_| "Invalid window handle".to_string())?;
            let hwnd = raw as HWND;
            let mut pid: u32 = 0;
            unsafe {
                if IsWindow(hwnd) == 0 {
                    return Err("Window is no longer open".into());
                }
                GetWindowThreadProcessId(hwnd, &mut pid);
            }
            if pid == 0 {
                return Err("Could not determine target window PID".into());
            }
            if pid == std::process::id() {
                return Ok((pid, PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE));
            }
            return Ok((pid, PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE));
        }
        Err("Unknown capture source id".into())
    }

    unsafe fn run_capture_loop(
        target_pid: u32,
        loopback_mode: i32,
        my_gen: u64,
        channel: Channel<InvokeResponseBody>,
        ready_tx: mpsc::SyncSender<Result<(), String>>,
    ) {
        let co_hr = CoInitializeEx(std::ptr::null_mut(), COINIT_MULTITHREADED);
        let did_init = co_hr == S_OK || co_hr == S_FALSE;
        struct CoGuard(bool);
        impl Drop for CoGuard {
            fn drop(&mut self) {
                if self.0 {
                    unsafe { CoUninitialize() };
                }
            }
        }
        let _co_guard = CoGuard(did_init);

        let setup_res = (|| -> Result<(ComPtr, ComPtr, Option<HandleGuard>), String> {
            let params = AudioClientActivationParams {
                activation_type: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
                process_loopback_params: AudioClientProcessLoopbackParams {
                    target_process_id: target_pid,
                    process_loopback_mode: loopback_mode,
                },
            };
            let prop = PropVariantBlob {
                vt: VT_BLOB,
                reserved1: 0,
                reserved2: 0,
                reserved3: 0,
                cb_size: std::mem::size_of::<AudioClientActivationParams>() as u32,
                #[cfg(target_pointer_width = "64")]
                _pad: 0,
                p_blob_data: &params as *const _ as *mut u8,
            };

            let signal = Arc::new((Mutex::new(None::<ComPtr>), Condvar::new()));
            let handler_ptr = Box::into_raw(Box::new(CompletionHandler {
                vtbl: &HANDLER_VTBL,
                ref_count: AtomicU32::new(1),
                signal: signal.clone(),
            }));

            let device_path: Vec<u16> = "VAD\\Process_Loopback"
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();

            let mut op_ptr: *mut c_void = std::ptr::null_mut();
            let hr = ActivateAudioInterfaceAsync(
                device_path.as_ptr(),
                &IID_IAUDIO_CLIENT,
                &prop,
                handler_ptr as *mut c_void,
                &mut op_ptr,
            );
            let _op_guard = ComPtr(op_ptr);
            handler_release(handler_ptr);
            if hr < 0 {
                return Err(format!(
                    "ActivateAudioInterfaceAsync failed (0x{:08X}). Requires Windows 10 20348+ / Windows 11.",
                    hr as u32
                ));
            }

            let completed_op = {
                let (lock, cv) = &*signal;
                let guard = lock
                    .lock()
                    .map_err(|_| "Audio activation lock poisoned".to_string())?;
                let (mut guard, _) = cv
                    .wait_timeout_while(guard, Duration::from_secs(4), |v| v.is_none())
                    .map_err(|_| "Audio activation wait failed".to_string())?;
                guard.take()
            };
            let Some(completed_op) = completed_op else {
                return Err("Timed out waiting for WASAPI loopback activation".into());
            };

            let get_result: unsafe extern "system" fn(
                *mut c_void,
                *mut i32,
                *mut *mut c_void,
            ) -> i32 = std::mem::transmute(vtable_fn(completed_op.0, 3));
            let mut activate_hr: i32 = 0;
            let mut raw_unknown: *mut c_void = std::ptr::null_mut();
            let res_hr = get_result(completed_op.0, &mut activate_hr, &mut raw_unknown);
            let unknown_guard = ComPtr(raw_unknown);

            if res_hr < 0 || activate_hr < 0 || unknown_guard.0.is_null() {
                return Err(format!(
                    "WASAPI process loopback unavailable (0x{:08X}). Requires Windows 10 20348+ / Windows 11.",
                    (if res_hr < 0 { res_hr } else { activate_hr }) as u32
                ));
            }

            // Properly QueryInterface for IAudioClient per COM identity rules.
            let qi: unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32 =
                std::mem::transmute(vtable_fn(unknown_guard.0, 0));
            let mut audio_client: *mut c_void = std::ptr::null_mut();
            let qi_hr = qi(unknown_guard.0, &IID_IAUDIO_CLIENT, &mut audio_client);
            let client_guard = ComPtr(audio_client);
            if qi_hr < 0 || client_guard.0.is_null() {
                return Err(format!(
                    "QueryInterface(IAudioClient) failed (0x{:08X})",
                    qi_hr as u32
                ));
            }

            let wfx = WaveFormatEx {
                w_format_tag: WAVE_FORMAT_IEEE_FLOAT,
                n_channels: CHANNELS,
                n_samples_per_sec: SAMPLE_RATE,
                n_avg_bytes_per_sec: SAMPLE_RATE * (CHANNELS as u32) * 4,
                n_block_align: CHANNELS * 4,
                w_bits_per_sample: 32,
                cb_size: 0,
            };

            let initialize: unsafe extern "system" fn(
                *mut c_void,
                i32,
                u32,
                i64,
                i64,
                *const WaveFormatEx,
                *const GUID,
            ) -> i32 = std::mem::transmute(vtable_fn(client_guard.0, 3));

            let base_flags = AUDCLNT_STREAMFLAGS_LOOPBACK
                | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
            let mut event_guard: Option<HandleGuard> = None;

            let evt = CreateEventW(std::ptr::null(), 0, 0, std::ptr::null());
            let ev_init_hr = if !evt.is_null() {
                initialize(
                    client_guard.0,
                    AUDCLNT_SHAREMODE_SHARED,
                    base_flags | AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
                    500_000,
                    0,
                    &wfx,
                    std::ptr::null(),
                )
            } else {
                -1
            };
            if ev_init_hr >= 0 {
                let guard = HandleGuard(evt);
                let set_event_handle: unsafe extern "system" fn(*mut c_void, HANDLE) -> i32 =
                    std::mem::transmute(vtable_fn(client_guard.0, 13));
                let set_hr = set_event_handle(client_guard.0, guard.0);
                if set_hr < 0 {
                    return Err(format!(
                        "IAudioClient::SetEventHandle failed (0x{:08X})",
                        set_hr as u32
                    ));
                }
                event_guard = Some(guard);
            } else {
                if !evt.is_null() {
                    CloseHandle(evt);
                }
                let init_hr = initialize(
                    client_guard.0,
                    AUDCLNT_SHAREMODE_SHARED,
                    base_flags,
                    500_000,
                    0,
                    &wfx,
                    std::ptr::null(),
                );
                if init_hr < 0 {
                    return Err(format!(
                        "IAudioClient::Initialize failed (0x{:08X})",
                        init_hr as u32
                    ));
                }
            }

            let get_service: unsafe extern "system" fn(
                *mut c_void,
                *const GUID,
                *mut *mut c_void,
            ) -> i32 = std::mem::transmute(vtable_fn(client_guard.0, 14));
            let mut capture_client: *mut c_void = std::ptr::null_mut();
            let svc_hr = get_service(client_guard.0, &IID_IAUDIO_CAPTURE_CLIENT, &mut capture_client);
            let cap_guard = ComPtr(capture_client);
            if svc_hr < 0 || cap_guard.0.is_null() {
                return Err(format!(
                    "GetService(IAudioCaptureClient) failed (0x{:08X})",
                    svc_hr as u32
                ));
            }

            if AUDIO_STOP.load(Ordering::Relaxed) || AUDIO_GEN.load(Ordering::Relaxed) != my_gen {
                return Err("Audio capture start cancelled".into());
            }

            let start_fn: unsafe extern "system" fn(*mut c_void) -> i32 =
                std::mem::transmute(vtable_fn(client_guard.0, 10));
            let start_hr = start_fn(client_guard.0);
            if start_hr < 0 {
                return Err(format!(
                    "IAudioClient::Start failed (0x{:08X})",
                    start_hr as u32
                ));
            }

            Ok((client_guard, cap_guard, event_guard))
        })();

        let (client_guard, cap_guard, event_guard) = match setup_res {
            Ok(triple) => {
                let _ = ready_tx.send(Ok(()));
                triple
            }
            Err(err) => {
                let _ = ready_tx.send(Err(err));
                return;
            }
        };

        let stop_fn: unsafe extern "system" fn(*mut c_void) -> i32 =
            std::mem::transmute(vtable_fn(client_guard.0, 11));
        let get_buf: unsafe extern "system" fn(
            *mut c_void,
            *mut *mut u8,
            *mut u32,
            *mut u32,
            *mut u64,
            *mut u64,
        ) -> i32 = std::mem::transmute(vtable_fn(cap_guard.0, 3));
        let rel_buf: unsafe extern "system" fn(*mut c_void, u32) -> i32 =
            std::mem::transmute(vtable_fn(cap_guard.0, 4));
        let next_pkt: unsafe extern "system" fn(*mut c_void, *mut u32) -> i32 =
            std::mem::transmute(vtable_fn(cap_guard.0, 5));

        let bytes_per_frame = (CHANNELS as usize) * 4;
        let mut last_silence_ping = Instant::now();
        while !AUDIO_STOP.load(Ordering::Relaxed) && AUDIO_GEN.load(Ordering::Relaxed) == my_gen {
            let mut pkt_frames: u32 = 0;
            let mut sent_any = false;
            loop {
                let hr_pkt = next_pkt(cap_guard.0, &mut pkt_frames);
                if hr_pkt < 0 {
                    // Device invalidated / endpoint removed — exit cleanly instead of zombie-spinning.
                    let _ = stop_fn(client_guard.0);
                    return;
                }
                if pkt_frames == 0 {
                    break;
                }
                let mut data_ptr: *mut u8 = std::ptr::null_mut();
                let mut frames_read: u32 = 0;
                let mut buf_flags: u32 = 0;
                let hr_buf = get_buf(
                    cap_guard.0,
                    &mut data_ptr,
                    &mut frames_read,
                    &mut buf_flags,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                );
                if hr_buf < 0 {
                    let _ = stop_fn(client_guard.0);
                    return;
                }
                if frames_read > 0 {
                    let is_silent =
                        (buf_flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || data_ptr.is_null();
                    if is_silent {
                        if last_silence_ping.elapsed() >= Duration::from_secs(1) {
                            last_silence_ping = Instant::now();
                            if channel.send(InvokeResponseBody::Raw(vec![0u8])).is_err() {
                                let _ = rel_buf(cap_guard.0, frames_read);
                                let _ = stop_fn(client_guard.0);
                                return;
                            }
                        }
                    } else if let Some(byte_len) =
                        (frames_read as usize).checked_mul(bytes_per_frame)
                    {
                        if byte_len <= 1024 * 1024 {
                            let chunk = std::slice::from_raw_parts(data_ptr, byte_len).to_vec();
                            if channel.send(InvokeResponseBody::Raw(chunk)).is_err() {
                                let _ = rel_buf(cap_guard.0, frames_read);
                                let _ = stop_fn(client_guard.0);
                                return;
                            }
                            sent_any = true;
                        }
                    }
                }
                let _ = rel_buf(cap_guard.0, frames_read);
            }
            if let Some(ref evt) = event_guard {
                WaitForSingleObject(evt.0, 40);
            } else {
                std::thread::sleep(Duration::from_millis(if sent_any { 4 } else { 10 }));
            }
        }

        let _ = stop_fn(client_guard.0);
    }

    pub fn start(source_id: String, channel: Channel<InvokeResponseBody>) -> Result<(), String> {
        let (target_pid, loopback_mode) = resolve_target(&source_id)?;
        let _lifecycle = super::AUDIO_LIFECYCLE.lock().unwrap_or_else(|e| e.into_inner());
        super::stop_screen_audio_inner();

        let my_gen = AUDIO_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        AUDIO_STOP.store(false, Ordering::SeqCst);

        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), String>>(1);
        let handle = std::thread::Builder::new()
            .name("dlp-screen-audio".into())
            .spawn(move || unsafe {
                run_capture_loop(target_pid, loopback_mode, my_gen, channel, ready_tx);
            })
            .map_err(|e| format!("Failed to spawn audio capture thread: {e}"))?;

        match ready_rx.recv_timeout(Duration::from_secs(6)) {
            Ok(Ok(())) => {
                *AUDIO_THREAD.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
                Ok(())
            }
            Ok(Err(err)) => {
                AUDIO_STOP.store(true, Ordering::SeqCst);
                let _ = handle.join();
                Err(err)
            }
            Err(_) => {
                AUDIO_STOP.store(true, Ordering::SeqCst);
                *AUDIO_THREAD.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
                Err("Timed out initializing WASAPI loopback".into())
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::WaveFormatEx;

        #[test]
        fn wave_format_ex_size_is_18() {
            assert_eq!(std::mem::size_of::<WaveFormatEx>(), 18);
        }
    }
}

pub fn start_screen_audio(
    source_id: String,
    channel: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        win::start(source_id, channel)
    }
    #[cfg(not(windows))]
    {
        let _ = (source_id, channel);
        Err("Native screen audio capture is only supported on Windows".into())
    }
}
