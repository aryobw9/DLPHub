// Global Windows voice hotkey listener.
// Emits "voice-hotkey" { action: "<name>", pressed: bool } on key edge transitions
// so voice hotkeys work even while Deadlock is focused in fullscreen.

use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Condvar, Mutex};
#[cfg(windows)]
use tauri::Emitter;

#[derive(Debug, Clone, Default, serde::Deserialize)]
pub struct VoiceHotkeysConfig {
    pub ptt: Option<i32>,
    pub push_to_mute: Option<i32>,
    pub whisper: Option<i32>,
    pub toggle_mute: Option<i32>,
    pub toggle_deafen: Option<i32>,
}

static PTT_VK: AtomicI32 = AtomicI32::new(0);
static PTM_VK: AtomicI32 = AtomicI32::new(0);
static WHISPER_VK: AtomicI32 = AtomicI32::new(0);
static MUTE_VK: AtomicI32 = AtomicI32::new(0);
static DEAFEN_VK: AtomicI32 = AtomicI32::new(0);

struct StopSignal {
    flag: AtomicBool,
    lock: Mutex<bool>,
    cv: Condvar,
}

impl StopSignal {
    fn new() -> Self {
        Self {
            flag: AtomicBool::new(false),
            lock: Mutex::new(false),
            cv: Condvar::new(),
        }
    }

    #[cfg(windows)]
    fn is_stopped(&self) -> bool {
        self.flag.load(Ordering::SeqCst)
    }

    fn trigger(&self) {
        self.flag.store(true, Ordering::SeqCst);
        if let Ok(mut stopped) = self.lock.lock() {
            *stopped = true;
            self.cv.notify_all();
        }
    }

    #[cfg(windows)]
    fn wake(&self) {
        if let Ok(_guard) = self.lock.lock() {
            self.cv.notify_all();
        }
    }

    #[cfg(windows)]
    fn wait_idle(&self, timeout: std::time::Duration) {
        if let Ok(guard) = self.lock.lock() {
            let _ = self.cv.wait_timeout_while(guard, timeout, |stopped| !*stopped);
        } else {
            std::thread::sleep(timeout);
        }
    }
}

struct PttWorker {
    stop: Arc<StopSignal>,
    handle: std::thread::JoinHandle<()>,
}

static PTT_WORKER: Mutex<Option<PttWorker>> = Mutex::new(None);

pub fn stop_ptt_listener() {
    PTT_VK.store(0, Ordering::SeqCst);
    PTM_VK.store(0, Ordering::SeqCst);
    WHISPER_VK.store(0, Ordering::SeqCst);
    MUTE_VK.store(0, Ordering::SeqCst);
    DEAFEN_VK.store(0, Ordering::SeqCst);

    let worker = PTT_WORKER.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(w) = worker {
        w.stop.trigger();
        let _ = w.handle.join();
    }
}

#[cfg(windows)]
fn clamp_vk(vk: Option<i32>) -> i32 {
    vk.unwrap_or(0).clamp(0, 255)
}

#[cfg(windows)]
fn emit_action(app: &tauri::AppHandle, action: &str, pressed: bool) {
    let _ = app.emit(
        "voice-hotkey",
        serde_json::json!({ "action": action, "pressed": pressed }),
    );
}

#[cfg(windows)]
struct TrackedKey {
    action: &'static str,
    vk_atomic: &'static AtomicI32,
    is_hold: bool,
    last_vk: i32,
    last_pressed: bool,
}

#[cfg(windows)]
impl TrackedKey {
    fn release_if_pressed(&mut self, app: &tauri::AppHandle) {
        if self.is_hold && self.last_pressed {
            emit_action(app, self.action, false);
        }
        self.last_pressed = false;
    }

    fn poll(&mut self, app: &tauri::AppHandle, get_state: impl Fn(i32) -> u16) {
        let vk_now = self.vk_atomic.load(Ordering::SeqCst);
        if vk_now != self.last_vk {
            self.release_if_pressed(app);
            self.last_vk = vk_now;
        }
        if vk_now <= 0 {
            return;
        }
        let raw = get_state(vk_now);
        let down = (raw & 0x8000) != 0;
        if self.is_hold {
            if down != self.last_pressed {
                self.last_pressed = down;
                emit_action(app, self.action, down);
            }
        } else {
            // Rely on current-state bit only; LSB (0x0001) can be stale after binding or idle sleep.
            if down && !self.last_pressed {
                emit_action(app, self.action, true);
            }
            self.last_pressed = down;
        }
    }
}

#[cfg(windows)]
fn ensure_listener_started(app: tauri::AppHandle) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

    let mut guard = PTT_WORKER.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(ref w) = *guard {
        if !w.stop.is_stopped() && !w.handle.is_finished() {
            w.stop.wake();
            return;
        }
    }
    if let Some(old) = guard.take() {
        drop(guard);
        old.stop.trigger();
        let _ = old.handle.join();
        guard = PTT_WORKER.lock().unwrap_or_else(|e| e.into_inner());
    }

    let stop = Arc::new(StopSignal::new());
    let stop_thread = stop.clone();

    let spawned = std::thread::Builder::new()
        .name("dlp-ptt".to_string())
        .spawn(move || {
            let mut keys = [
                TrackedKey {
                    action: "ptt",
                    vk_atomic: &PTT_VK,
                    is_hold: true,
                    last_vk: 0,
                    last_pressed: false,
                },
                TrackedKey {
                    action: "push_to_mute",
                    vk_atomic: &PTM_VK,
                    is_hold: true,
                    last_vk: 0,
                    last_pressed: false,
                },
                TrackedKey {
                    action: "whisper",
                    vk_atomic: &WHISPER_VK,
                    is_hold: true,
                    last_vk: 0,
                    last_pressed: false,
                },
                TrackedKey {
                    action: "toggle_mute",
                    vk_atomic: &MUTE_VK,
                    is_hold: false,
                    last_vk: 0,
                    last_pressed: false,
                },
                TrackedKey {
                    action: "toggle_deafen",
                    vk_atomic: &DEAFEN_VK,
                    is_hold: false,
                    last_vk: 0,
                    last_pressed: false,
                },
            ];

            loop {
                if stop_thread.is_stopped() {
                    for key in &mut keys {
                        key.release_if_pressed(&app);
                    }
                    break;
                }

                let any_active = keys.iter().any(|k| k.vk_atomic.load(Ordering::SeqCst) > 0);
                if !any_active {
                    for key in &mut keys {
                        key.release_if_pressed(&app);
                        key.last_vk = 0;
                    }
                    stop_thread.wait_idle(std::time::Duration::from_millis(200));
                    continue;
                }

                for key in &mut keys {
                    key.poll(&app, |vk| unsafe { GetAsyncKeyState(vk) } as u16);
                }

                std::thread::sleep(std::time::Duration::from_millis(8));
            }
        });

    if let Ok(handle) = spawned {
        *guard = Some(PttWorker { stop, handle });
    }
}

#[cfg(windows)]
pub fn set_voice_hotkeys(app: tauri::AppHandle, cfg: VoiceHotkeysConfig) {
    let ptt = clamp_vk(cfg.ptt);
    let ptm = clamp_vk(cfg.push_to_mute);
    let whisper = clamp_vk(cfg.whisper);
    let mute = clamp_vk(cfg.toggle_mute);
    let deafen = clamp_vk(cfg.toggle_deafen);

    PTT_VK.store(ptt, Ordering::SeqCst);
    PTM_VK.store(ptm, Ordering::SeqCst);
    WHISPER_VK.store(whisper, Ordering::SeqCst);
    MUTE_VK.store(mute, Ordering::SeqCst);
    DEAFEN_VK.store(deafen, Ordering::SeqCst);

    if ptt == 0 && ptm == 0 && whisper == 0 && mute == 0 && deafen == 0 {
        stop_ptt_listener();
        return;
    }

    ensure_listener_started(app);
}

#[cfg(not(windows))]
pub fn set_voice_hotkeys(_app: tauri::AppHandle, _cfg: VoiceHotkeysConfig) {}
