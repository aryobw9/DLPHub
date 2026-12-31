//! Native Windows screen & window source picker + low-latency persistent GDI capture.
//! Uses CreateDIBSection (zero GetDIBits copy), cursor compositing, and dirty-row diffing.
//! Acquires/releases `GetDC(NULL)` strictly per call on the executing thread to avoid cross-thread leaks.
//!
//! Frame packet format (little-endian u32 header):
//! - Unchanged: `[0]` (4 bytes)
//! - Full BGRA: `[1, full_w, full_h, 0, full_h, ...bgra]`
//! - Dirty band: `[2, full_w, full_h, y_start, y_height, ...bgra_rows]`
//!
//! shortcut: GDI BitBlt/PrintWindow cannot capture exclusive-fullscreen DXGI/DRM protected content; upgrade to WGC if needed.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct CaptureSource {
    pub id: String,
    pub kind: String, // "screen" | "window"
    pub title: String,
    pub width: u32,
    pub height: u32,
    pub thumbnail: String,
}

#[cfg(windows)]
mod win {
    use super::CaptureSource;
    use std::ffi::c_void;
    use std::sync::{Mutex, OnceLock};
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateDIBSection, CreateSolidBrush,
        DeleteDC, DeleteObject, EnumDisplayMonitors, FillRect, GdiFlush, GetDC, GetDIBits,
        GetMonitorInfoW, ReleaseDC, SelectObject, SetBrushOrgEx, SetStretchBltMode, StretchBlt,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, HMONITOR,
        MONITORINFO, SRCCOPY,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DrawIconEx, EnumWindows, GetCursorInfo, GetIconInfo, GetSystemMetrics, GetWindowLongW,
        GetWindowRect, GetWindowTextLengthW, GetWindowTextW, IsIconic, IsWindow, IsWindowVisible,
        CURSORINFO, CURSOR_SHOWING, DI_NORMAL, GWL_EXSTYLE, ICONINFO, SM_CXCURSOR, SM_CYCURSOR,
        WS_EX_TOOLWINDOW,
    };

    #[link(name = "user32")]
    extern "system" {
        fn PrintWindow(hwnd: HWND, hdc_blt: HDC, n_flags: u32) -> BOOL;
    }

    const PW_RENDERFULLCONTENT: u32 = 2;
    const CAPTUREBLT: u32 = 0x4000_0000;
    const SCREEN_ROP: u32 = SRCCOPY | CAPTUREBLT;
    const COLORONCOLOR: i32 = 3;
    const HALFTONE: i32 = 4;
    const THUMB_W: i32 = 256;
    const THUMB_H: i32 = 144;
    const MAX_CAPTURE_W: i32 = 7680;
    const MAX_CAPTURE_H: i32 = 4320;
    const BG_COLORREF: u32 = 0x000B_0807; // BGR for #07080b

    struct ScreenDcGuard(HDC);
    impl ScreenDcGuard {
        unsafe fn acquire() -> Result<Self, String> {
            let dc = GetDC(std::ptr::null_mut());
            if dc.is_null() {
                Err("GetDC(NULL) failed".into())
            } else {
                Ok(Self(dc))
            }
        }
        fn as_raw(&self) -> HDC {
            self.0
        }
    }
    impl Drop for ScreenDcGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { ReleaseDC(std::ptr::null_mut(), self.0) };
            }
        }
    }

    struct MonEntry {
        index: usize,
        rect: RECT,
        is_primary: bool,
    }

    unsafe extern "system" fn enum_mon_cb(
        hmon: HMONITOR,
        _hdc: HDC,
        _lprect: *mut RECT,
        data: LPARAM,
    ) -> BOOL {
        std::panic::catch_unwind(|| {
            let list = &mut *(data as *mut Vec<MonEntry>);
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                rcMonitor: RECT { left: 0, top: 0, right: 0, bottom: 0 },
                rcWork: RECT { left: 0, top: 0, right: 0, bottom: 0 },
                dwFlags: 0,
            };
            if GetMonitorInfoW(hmon, &mut info) != 0 {
                let idx = list.len();
                list.push(MonEntry {
                    index: idx,
                    rect: info.rcMonitor,
                    is_primary: (info.dwFlags & 1) != 0,
                });
            }
            1
        })
        .unwrap_or(0)
    }

    fn list_monitors() -> Vec<MonEntry> {
        let mut list = Vec::<MonEntry>::new();
        unsafe {
            EnumDisplayMonitors(
                std::ptr::null_mut(),
                std::ptr::null(),
                Some(enum_mon_cb),
                &mut list as *mut _ as LPARAM,
            );
        }
        list
    }

    struct WinEntry {
        hwnd: isize,
        title: String,
        rect: RECT,
    }

    unsafe extern "system" fn enum_win_cb(hwnd: HWND, data: LPARAM) -> BOOL {
        std::panic::catch_unwind(|| {
            if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
                return 1;
            }
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            if (ex & WS_EX_TOOLWINDOW) != 0 {
                return 1;
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return 1;
            }
            let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return 1;
            }
            let (Some(w), Some(h)) = (
                rect.right.checked_sub(rect.left),
                rect.bottom.checked_sub(rect.top),
            ) else {
                return 1;
            };
            if w < 160 || h < 100 || w > MAX_CAPTURE_W || h > MAX_CAPTURE_H {
                return 1;
            }
            let capped_len = (len as usize).min(512);
            let mut buf = vec![0u16; capped_len + 1];
            let got = GetWindowTextW(hwnd, buf.as_mut_ptr(), (capped_len + 1) as i32);
            if got <= 0 {
                return 1;
            }
            let title = String::from_utf16_lossy(&buf[..got as usize])
                .trim()
                .to_string();
            if title.is_empty()
                || title == "Program Manager"
                || title == "Windows Input Experience"
                || title == "Settings"
            {
                return 1;
            }
            let list = &mut *(data as *mut Vec<WinEntry>);
            list.push(WinEntry {
                hwnd: hwnd as isize,
                title,
                rect,
            });
            1
        })
        .unwrap_or(0)
    }

    fn list_windows() -> Vec<WinEntry> {
        let mut list = Vec::<WinEntry>::new();
        unsafe {
            EnumWindows(Some(enum_win_cb), &mut list as *mut _ as LPARAM);
        }
        list
    }

    fn fit_rect(src_w: i32, src_h: i32, dst_w: i32, dst_h: i32) -> (i32, i32, i32, i32) {
        if src_w <= 0 || src_h <= 0 {
            return (0, 0, dst_w, dst_h);
        }
        let scale = (dst_w as f64 / src_w as f64).min(dst_h as f64 / src_h as f64);
        let fw = ((src_w as f64 * scale).round() as i32).max(1).min(dst_w);
        let fh = ((src_h as f64 * scale).round() as i32).max(1).min(dst_h);
        let fx = (dst_w - fw) / 2;
        let fy = (dst_h - fh) / 2;
        (fx, fy, fw, fh)
    }

    unsafe fn draw_cursor(
        dst_dc: HDC,
        src_x: i32,
        src_y: i32,
        src_w: i32,
        src_h: i32,
        dx: i32,
        dy: i32,
        dw: i32,
        dh: i32,
    ) {
        if src_w <= 0 || src_h <= 0 || dw <= 0 || dh <= 0 {
            return;
        }
        let mut ci: CURSORINFO = std::mem::zeroed();
        ci.cbSize = std::mem::size_of::<CURSORINFO>() as u32;
        if GetCursorInfo(&mut ci) == 0
            || (ci.flags & CURSOR_SHOWING) == 0
            || ci.hCursor.is_null()
        {
            return;
        }
        let rel_x = ci.ptScreenPos.x - src_x;
        let rel_y = ci.ptScreenPos.y - src_y;
        if rel_x < -64 || rel_y < -64 || rel_x >= src_w + 64 || rel_y >= src_h + 64 {
            return;
        }
        let mut ii: ICONINFO = std::mem::zeroed();
        let (hx, hy) = if GetIconInfo(ci.hCursor, &mut ii) != 0 {
            if !ii.hbmMask.is_null() {
                DeleteObject(ii.hbmMask);
            }
            if !ii.hbmColor.is_null() {
                DeleteObject(ii.hbmColor);
            }
            (ii.xHotspot as i32, ii.yHotspot as i32)
        } else {
            (0, 0)
        };

        let scale_x = dw as f64 / src_w as f64;
        let scale_y = dh as f64 / src_h as f64;
        let draw_x = dx + ((rel_x - hx) as f64 * scale_x).round() as i32;
        let draw_y = dy + ((rel_y - hy) as f64 * scale_y).round() as i32;
        let base_w = GetSystemMetrics(SM_CXCURSOR).max(16);
        let base_h = GetSystemMetrics(SM_CYCURSOR).max(16);
        let cw = ((base_w as f64 * scale_x).round() as i32).max(10);
        let ch = ((base_h as f64 * scale_y).round() as i32).max(10);

        let _ = DrawIconEx(
            dst_dc,
            draw_x,
            draw_y,
            ci.hCursor,
            cw,
            ch,
            0,
            std::ptr::null_mut(),
            DI_NORMAL,
        );
    }

    fn make_top_down_bmi(w: i32, h: i32) -> BITMAPINFO {
        BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: unsafe { std::mem::zeroed() },
        }
    }

    /// Sample strictly inside the fitted content rect `(dx..dx+dw, dy..dy+dh)` so
    /// non-black letterbox bars never hide a black PrintWindow frame.
    fn is_rect_black(bgra: &[u8], full_w: i32, dx: i32, dy: i32, dw: i32, dh: i32) -> bool {
        if dw <= 0 || dh <= 0 || full_w <= 0 {
            return false;
        }
        let step_x = (dw / 16).max(1);
        let step_y = (dh / 16).max(1);
        let mut y = dy;
        while y < dy + dh {
            let mut x = dx;
            while x < dx + dw {
                let off = ((y as usize) * (full_w as usize) + (x as usize)) * 4;
                if off + 3 <= bgra.len()
                    && (bgra[off] != 0 || bgra[off + 1] != 0 || bgra[off + 2] != 0)
                {
                    return false;
                }
                x += step_x;
            }
            y += step_y;
        }
        true
    }

    /// Persistent GDI capture session — reuses memory DCs, DIBSection, window bitmap, and diff buffer.
    /// Does NOT cache `GetDC(NULL)`; acquires/releases screen DC per frame on the executing thread.
    struct CaptureSession {
        source_id: String,
        dst_w: i32,
        dst_h: i32,
        dst_dc: HDC,
        dst_bmp: HBITMAP,
        old_dst: HGDIOBJ,
        dib_ptr: *mut u8,
        win_dc: HDC,
        win_bmp: HBITMAP,
        old_win: HGDIOBJ,
        win_w: i32,
        win_h: i32,
        bg_brush: HGDIOBJ,
        prev_bgra: Vec<u8>,
        has_prev: bool,
        last_fit: (i32, i32, i32, i32),
        screen_fallback_frames: u32,
        mon_cache: Vec<MonEntry>,
        mon_refresh_countdown: u32,
    }

    unsafe impl Send for CaptureSession {}

    impl CaptureSession {
        fn new(source_id: String, dst_w: i32, dst_h: i32) -> Result<Self, String> {
            unsafe {
                let screen_dc = ScreenDcGuard::acquire()?;
                let dst_dc = CreateCompatibleDC(screen_dc.as_raw());
                if dst_dc.is_null() {
                    return Err("CreateCompatibleDC failed".into());
                }
                let bmi = make_top_down_bmi(dst_w, dst_h);
                let mut dib_bits: *mut c_void = std::ptr::null_mut();
                let dst_bmp = CreateDIBSection(
                    screen_dc.as_raw(),
                    &bmi,
                    DIB_RGB_COLORS,
                    &mut dib_bits,
                    std::ptr::null_mut(),
                    0,
                );
                if dst_bmp.is_null() || dib_bits.is_null() {
                    if !dst_bmp.is_null() {
                        DeleteObject(dst_bmp);
                    }
                    DeleteDC(dst_dc);
                    return Err("CreateDIBSection failed".into());
                }
                let bg_brush = CreateSolidBrush(BG_COLORREF);
                if bg_brush.is_null() {
                    DeleteObject(dst_bmp);
                    DeleteDC(dst_dc);
                    return Err("CreateSolidBrush failed".into());
                }
                let old_dst = SelectObject(dst_dc, dst_bmp);
                SetStretchBltMode(dst_dc, COLORONCOLOR);

                Ok(Self {
                    source_id,
                    dst_w,
                    dst_h,
                    dst_dc,
                    dst_bmp,
                    old_dst,
                    dib_ptr: dib_bits as *mut u8,
                    win_dc: std::ptr::null_mut(),
                    win_bmp: std::ptr::null_mut(),
                    old_win: std::ptr::null_mut(),
                    win_w: 0,
                    win_h: 0,
                    bg_brush,
                    prev_bgra: vec![0u8; (dst_w as usize) * (dst_h as usize) * 4],
                    has_prev: false,
                    last_fit: (0, 0, 0, 0),
                    screen_fallback_frames: 0,
                    mon_cache: Vec::new(),
                    mon_refresh_countdown: 0,
                })
            }
        }

        unsafe fn ensure_win_buf(&mut self, screen_dc: HDC, sw: i32, sh: i32) -> bool {
            let sw = sw.clamp(1, MAX_CAPTURE_W);
            let sh = sh.clamp(1, MAX_CAPTURE_H);
            if !self.win_dc.is_null()
                && !self.win_bmp.is_null()
                && self.win_w == sw
                && self.win_h == sh
            {
                return true;
            }
            if !self.win_dc.is_null() && !self.old_win.is_null() {
                SelectObject(self.win_dc, self.old_win);
                self.old_win = std::ptr::null_mut();
            }
            if !self.win_bmp.is_null() {
                DeleteObject(self.win_bmp);
                self.win_bmp = std::ptr::null_mut();
            }
            if self.win_dc.is_null() {
                self.win_dc = CreateCompatibleDC(screen_dc);
                if self.win_dc.is_null() {
                    return false;
                }
            }
            self.win_bmp = CreateCompatibleBitmap(screen_dc, sw, sh);
            if self.win_bmp.is_null() {
                return false;
            }
            self.old_win = SelectObject(self.win_dc, self.win_bmp);
            self.win_w = sw;
            self.win_h = sh;
            true
        }

        fn capture_packet(&mut self, force_full: bool) -> Result<Vec<u8>, String> {
            let (src_x, src_y, src_w, src_h, window_hwnd) =
                if let Some(idx_str) = self.source_id.strip_prefix("screen:") {
                    let idx: usize = idx_str
                        .parse()
                        .map_err(|_| "Invalid screen index".to_string())?;
                    if self.mon_cache.is_empty() || self.mon_refresh_countdown == 0 {
                        self.mon_cache = list_monitors();
                        self.mon_refresh_countdown = 120;
                    } else {
                        self.mon_refresh_countdown -= 1;
                    }
                    let mon = self
                        .mon_cache
                        .get(idx)
                        .ok_or_else(|| "Monitor not found".to_string())?;
                    let w = mon
                        .rect
                        .right
                        .checked_sub(mon.rect.left)
                        .ok_or_else(|| "Invalid monitor width".to_string())?;
                    let h = mon
                        .rect
                        .bottom
                        .checked_sub(mon.rect.top)
                        .ok_or_else(|| "Invalid monitor height".to_string())?;
                    (mon.rect.left, mon.rect.top, w, h, None)
                } else if let Some(hwnd_str) = self.source_id.strip_prefix("window:") {
                    let raw: isize = hwnd_str
                        .parse()
                        .map_err(|_| "Invalid window handle".to_string())?;
                    let hwnd = raw as HWND;
                    unsafe {
                        if IsWindow(hwnd) == 0 || IsIconic(hwnd) != 0 {
                            return Err("Window closed or minimized".into());
                        }
                        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
                        if GetWindowRect(hwnd, &mut rect) == 0 {
                            return Err("Failed to read window bounds".into());
                        }
                        let w = rect
                            .right
                            .checked_sub(rect.left)
                            .ok_or_else(|| "Invalid window width".to_string())?;
                        let h = rect
                            .bottom
                            .checked_sub(rect.top)
                            .ok_or_else(|| "Invalid window height".to_string())?;
                        (rect.left, rect.top, w, h, Some(hwnd))
                    }
                } else {
                    return Err("Unknown capture source id".into());
                };

            if src_w <= 0 || src_h <= 0 || src_w > MAX_CAPTURE_W || src_h > MAX_CAPTURE_H {
                return Err("Invalid source dimensions".into());
            }

            let dst_w = self.dst_w;
            let dst_h = self.dst_h;
            let row_bytes = (dst_w as usize) * 4;
            let total_bytes = row_bytes * (dst_h as usize);
            let fit = fit_rect(src_w, src_h, dst_w, dst_h);
            let (dx, dy, dw, dh) = fit;

            unsafe {
                let screen_dc = ScreenDcGuard::acquire()?;

                if fit != self.last_fit || !self.has_prev {
                    let full_rect = RECT { left: 0, top: 0, right: dst_w, bottom: dst_h };
                    FillRect(self.dst_dc, &full_rect, self.bg_brush);
                    self.last_fit = fit;
                } else if dx > 0 || dy > 0 {
                    // Clear letterbox bars every frame so cursors drawn in margins never leave trails.
                    if dx > 0 {
                        FillRect(self.dst_dc, &RECT { left: 0, top: 0, right: dx, bottom: dst_h }, self.bg_brush);
                        FillRect(self.dst_dc, &RECT { left: dx + dw, top: 0, right: dst_w, bottom: dst_h }, self.bg_brush);
                    }
                    if dy > 0 {
                        FillRect(self.dst_dc, &RECT { left: 0, top: 0, right: dst_w, bottom: dy }, self.bg_brush);
                        FillRect(self.dst_dc, &RECT { left: 0, top: dy + dh, right: dst_w, bottom: dst_h }, self.bg_brush);
                    }
                }

                let mut captured = false;
                if let Some(hwnd) = window_hwnd {
                    if self.screen_fallback_frames == 0 {
                        if self.ensure_win_buf(screen_dc.as_raw(), src_w, src_h)
                            && PrintWindow(hwnd, self.win_dc, PW_RENDERFULLCONTENT) != 0
                        {
                            StretchBlt(
                                self.dst_dc,
                                dx,
                                dy,
                                dw,
                                dh,
                                self.win_dc,
                                0,
                                0,
                                src_w,
                                src_h,
                                SRCCOPY,
                            );
                            GdiFlush();
                            let curr_check = std::slice::from_raw_parts(self.dib_ptr, total_bytes);
                            if is_rect_black(curr_check, dst_w, dx, dy, dw, dh) {
                                self.screen_fallback_frames = 45;
                            } else {
                                captured = true;
                            }
                        } else {
                            self.screen_fallback_frames = 30;
                        }
                    } else {
                        self.screen_fallback_frames -= 1;
                    }
                    if !captured {
                        StretchBlt(
                            self.dst_dc,
                            dx,
                            dy,
                            dw,
                            dh,
                            screen_dc.as_raw(),
                            src_x,
                            src_y,
                            src_w,
                            src_h,
                            SCREEN_ROP,
                        );
                    }
                } else if src_w == dst_w && src_h == dst_h && dx == 0 && dy == 0 {
                    BitBlt(
                        self.dst_dc,
                        0,
                        0,
                        dst_w,
                        dst_h,
                        screen_dc.as_raw(),
                        src_x,
                        src_y,
                        SCREEN_ROP,
                    );
                } else {
                    StretchBlt(
                        self.dst_dc,
                        dx,
                        dy,
                        dw,
                        dh,
                        screen_dc.as_raw(),
                        src_x,
                        src_y,
                        src_w,
                        src_h,
                        SCREEN_ROP,
                    );
                }

                draw_cursor(self.dst_dc, src_x, src_y, src_w, src_h, dx, dy, dw, dh);
                GdiFlush();

                let curr = std::slice::from_raw_parts(self.dib_ptr, total_bytes);
                if force_full || !self.has_prev {
                    self.prev_bgra.copy_from_slice(curr);
                    self.has_prev = true;
                    let mut packet = Vec::with_capacity(20 + total_bytes);
                    packet.extend_from_slice(&1u32.to_le_bytes());
                    packet.extend_from_slice(&(dst_w as u32).to_le_bytes());
                    packet.extend_from_slice(&(dst_h as u32).to_le_bytes());
                    packet.extend_from_slice(&0u32.to_le_bytes());
                    packet.extend_from_slice(&(dst_h as u32).to_le_bytes());
                    packet.extend_from_slice(curr);
                    return Ok(packet);
                }

                let h_usize = dst_h as usize;
                let mut first_dirty: Option<usize> = None;
                for y in 0..h_usize {
                    let off = y * row_bytes;
                    if curr[off..off + row_bytes] != self.prev_bgra[off..off + row_bytes] {
                        first_dirty = Some(y);
                        break;
                    }
                }
                let Some(y0) = first_dirty else {
                    return Ok(0u32.to_le_bytes().to_vec());
                };
                let mut y1 = y0;
                for y in (y0..h_usize).rev() {
                    let off = y * row_bytes;
                    if curr[off..off + row_bytes] != self.prev_bgra[off..off + row_bytes] {
                        y1 = y;
                        break;
                    }
                }

                let dirty_h = (y1 - y0) + 1;
                let byte_start = y0 * row_bytes;
                let byte_len = dirty_h * row_bytes;
                self.prev_bgra[byte_start..byte_start + byte_len]
                    .copy_from_slice(&curr[byte_start..byte_start + byte_len]);

                let flag: u32 = if y0 == 0 && dirty_h == h_usize { 1 } else { 2 };
                let mut packet = Vec::with_capacity(20 + byte_len);
                packet.extend_from_slice(&flag.to_le_bytes());
                packet.extend_from_slice(&(dst_w as u32).to_le_bytes());
                packet.extend_from_slice(&(dst_h as u32).to_le_bytes());
                packet.extend_from_slice(&(y0 as u32).to_le_bytes());
                packet.extend_from_slice(&(dirty_h as u32).to_le_bytes());
                packet.extend_from_slice(&curr[byte_start..byte_start + byte_len]);
                Ok(packet)
            }
        }
    }

    impl Drop for CaptureSession {
        fn drop(&mut self) {
            unsafe {
                if !self.win_dc.is_null() {
                    if !self.old_win.is_null() {
                        SelectObject(self.win_dc, self.old_win);
                    }
                    if !self.win_bmp.is_null() {
                        DeleteObject(self.win_bmp);
                    }
                    DeleteDC(self.win_dc);
                }
                if !self.bg_brush.is_null() {
                    DeleteObject(self.bg_brush);
                }
                if !self.dst_dc.is_null() {
                    if !self.old_dst.is_null() {
                        SelectObject(self.dst_dc, self.old_dst);
                    }
                    if !self.dst_bmp.is_null() {
                        DeleteObject(self.dst_bmp);
                    }
                    DeleteDC(self.dst_dc);
                }
            }
        }
    }

    fn session_slot() -> &'static Mutex<Option<CaptureSession>> {
        static SLOT: OnceLock<Mutex<Option<CaptureSession>>> = OnceLock::new();
        SLOT.get_or_init(|| Mutex::new(None))
    }

    pub fn reset_session() {
        if let Ok(mut guard) = session_slot().lock() {
            *guard = None;
        }
    }

    fn capture_thumbnail(
        src_x: i32,
        src_y: i32,
        src_w: i32,
        src_h: i32,
        window_hwnd: Option<HWND>,
    ) -> Result<Vec<u8>, String> {
        if src_w <= 0 || src_h <= 0 || src_w > MAX_CAPTURE_W || src_h > MAX_CAPTURE_H {
            return Err("Invalid thumbnail dimensions".into());
        }
        unsafe {
            let screen_dc = ScreenDcGuard::acquire()?;
            let dst_dc = CreateCompatibleDC(screen_dc.as_raw());
            let dst_bmp = CreateCompatibleBitmap(screen_dc.as_raw(), THUMB_W, THUMB_H);
            if dst_dc.is_null() || dst_bmp.is_null() {
                if !dst_bmp.is_null() {
                    DeleteObject(dst_bmp);
                }
                if !dst_dc.is_null() {
                    DeleteDC(dst_dc);
                }
                return Err("Thumbnail bitmap allocation failed".into());
            }
            let old_dst = SelectObject(dst_dc, dst_bmp);
            let brush = CreateSolidBrush(BG_COLORREF);
            if !brush.is_null() {
                let full_rect = RECT { left: 0, top: 0, right: THUMB_W, bottom: THUMB_H };
                FillRect(dst_dc, &full_rect, brush);
                DeleteObject(brush);
            }

            let (dx, dy, dw, dh) = fit_rect(src_w, src_h, THUMB_W, THUMB_H);
            SetStretchBltMode(dst_dc, HALFTONE);
            SetBrushOrgEx(dst_dc, 0, 0, std::ptr::null_mut());

            let mut captured = false;
            if let Some(hwnd) = window_hwnd {
                let win_dc = CreateCompatibleDC(screen_dc.as_raw());
                let win_bmp = CreateCompatibleBitmap(screen_dc.as_raw(), src_w, src_h);
                if !win_dc.is_null() && !win_bmp.is_null() {
                    let old_win = SelectObject(win_dc, win_bmp);
                    if PrintWindow(hwnd, win_dc, PW_RENDERFULLCONTENT) != 0 {
                        StretchBlt(
                            dst_dc,
                            dx,
                            dy,
                            dw,
                            dh,
                            win_dc,
                            0,
                            0,
                            src_w,
                            src_h,
                            SRCCOPY,
                        );
                        captured = true;
                    }
                    SelectObject(win_dc, old_win);
                }
                if !win_bmp.is_null() {
                    DeleteObject(win_bmp);
                }
                if !win_dc.is_null() {
                    DeleteDC(win_dc);
                }
            }
            if !captured {
                StretchBlt(
                    dst_dc,
                    dx,
                    dy,
                    dw,
                    dh,
                    screen_dc.as_raw(),
                    src_x,
                    src_y,
                    src_w,
                    src_h,
                    SRCCOPY,
                );
            }

            let mut bmi = make_top_down_bmi(THUMB_W, THUMB_H);
            let mut pixels = vec![0u8; (THUMB_W as usize) * (THUMB_H as usize) * 4];
            let mut lines = GetDIBits(
                dst_dc,
                dst_bmp,
                0,
                THUMB_H as u32,
                pixels.as_mut_ptr() as *mut c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            );
            if window_hwnd.is_some()
                && lines != 0
                && is_rect_black(&pixels, THUMB_W, dx, dy, dw, dh)
            {
                StretchBlt(
                    dst_dc,
                    dx,
                    dy,
                    dw,
                    dh,
                    screen_dc.as_raw(),
                    src_x,
                    src_y,
                    src_w,
                    src_h,
                    SRCCOPY,
                );
                lines = GetDIBits(
                    dst_dc,
                    dst_bmp,
                    0,
                    THUMB_H as u32,
                    pixels.as_mut_ptr() as *mut c_void,
                    &mut bmi,
                    DIB_RGB_COLORS,
                );
            }

            SelectObject(dst_dc, old_dst);
            DeleteObject(dst_bmp);
            DeleteDC(dst_dc);
            if lines == 0 {
                return Err("GetDIBits failed".into());
            }
            Ok(pixels)
        }
    }

    fn bgra_to_bmp_data_uri(bgra: &[u8], w: usize, h: usize) -> String {
        let row_stride = (w * 3 + 3) & !3;
        let pixel_size = row_stride * h;
        let file_size = 54 + pixel_size;
        let mut bmp = Vec::with_capacity(file_size);

        bmp.extend_from_slice(b"BM");
        bmp.extend_from_slice(&(file_size as u32).to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&54u32.to_le_bytes());

        bmp.extend_from_slice(&40u32.to_le_bytes());
        bmp.extend_from_slice(&(w as i32).to_le_bytes());
        bmp.extend_from_slice(&(h as i32).to_le_bytes());
        bmp.extend_from_slice(&1u16.to_le_bytes());
        bmp.extend_from_slice(&24u16.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&(pixel_size as u32).to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());

        let pad = row_stride - w * 3;
        for y in (0..h).rev() {
            let start = y * w * 4;
            let Some(row) = bgra.get(start..start + w * 4) else {
                break;
            };
            for px in row.chunks_exact(4) {
                bmp.push(px[0]);
                bmp.push(px[1]);
                bmp.push(px[2]);
            }
            for _ in 0..pad {
                bmp.push(0);
            }
        }
        format!("data:image/bmp;base64,{}", crate::identity::b64_encode(&bmp))
    }

    pub fn list_sources() -> Result<Vec<CaptureSource>, String> {
        let mut out = Vec::new();
        for mon in list_monitors() {
            let w = (mon.rect.right.saturating_sub(mon.rect.left)).max(1);
            let h = (mon.rect.bottom.saturating_sub(mon.rect.top)).max(1);
            let thumb = capture_thumbnail(mon.rect.left, mon.rect.top, w, h, None)
                .map(|p| bgra_to_bmp_data_uri(&p, THUMB_W as usize, THUMB_H as usize))
                .unwrap_or_default();
            let label = if mon.is_primary {
                format!("Screen {} (Primary)", mon.index + 1)
            } else {
                format!("Screen {}", mon.index + 1)
            };
            out.push(CaptureSource {
                id: format!("screen:{}", mon.index),
                kind: "screen".into(),
                title: label,
                width: w as u32,
                height: h as u32,
                thumbnail: thumb,
            });
        }

        for win_entry in list_windows() {
            let w = (win_entry.rect.right.saturating_sub(win_entry.rect.left)).max(1);
            let h = (win_entry.rect.bottom.saturating_sub(win_entry.rect.top)).max(1);
            let thumb = capture_thumbnail(
                win_entry.rect.left,
                win_entry.rect.top,
                w,
                h,
                Some(win_entry.hwnd as HWND),
            )
            .map(|p| bgra_to_bmp_data_uri(&p, THUMB_W as usize, THUMB_H as usize))
            .unwrap_or_default();
            out.push(CaptureSource {
                id: format!("window:{}", win_entry.hwnd),
                kind: "window".into(),
                title: win_entry.title,
                width: w as u32,
                height: h as u32,
                thumbnail: thumb,
            });
        }
        Ok(out)
    }

    pub fn capture_frame_packet(
        source_id: &str,
        target_w: u32,
        target_h: u32,
        force_full: bool,
    ) -> Result<Vec<u8>, String> {
        let dst_w = target_w.clamp(320, 1920) as i32;
        let dst_h = target_h.clamp(180, 1080) as i32;
        let mut guard = session_slot()
            .lock()
            .map_err(|_| "Capture session lock poisoned".to_string())?;
        let needs_new = match guard.as_ref() {
            Some(s) => s.source_id != source_id || s.dst_w != dst_w || s.dst_h != dst_h,
            None => true,
        };
        if needs_new {
            *guard = Some(CaptureSession::new(source_id.to_string(), dst_w, dst_h)?);
        }
        let session = guard
            .as_mut()
            .ok_or_else(|| "Capture session unavailable".to_string())?;
        session.capture_packet(force_full)
    }
}

pub fn list_capture_sources() -> Result<Vec<CaptureSource>, String> {
    #[cfg(windows)]
    {
        win::list_sources()
    }
    #[cfg(not(windows))]
    {
        Err("Native screen capture is only supported on Windows".into())
    }
}

pub fn capture_frame_packet(
    source_id: &str,
    width: u32,
    height: u32,
    force_full: bool,
) -> Result<Vec<u8>, String> {
    #[cfg(windows)]
    {
        win::capture_frame_packet(source_id, width, height, force_full)
    }
    #[cfg(not(windows))]
    {
        let _ = (source_id, width, height, force_full);
        Err("Native screen capture is only supported on Windows".into())
    }
}

pub fn reset_capture_session() {
    #[cfg(windows)]
    win::reset_session();
}
