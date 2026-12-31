# DLPHub v0.1.9

Voice Studio & security hardening release:
- Added self-hosted Voice Studio with Ed25519 challenge-response auth, LiveKit SFU + automatic P2P mesh load-shedding fallback, DeepFilterNet3 WASM / RNNoise / spectral DSP noise suppression, and 720p@24fps screen share with WASAPI loopback audio.
- Fixed Windows drive-prefix path traversal in backup deletion/restore.
- Eliminated PowerShell command injection in firewall rule application and admin relaunch.
- Validated mod/addon manifest paths and room codes before filesystem or URL operations.
- Added RX token and IPv4 checks to the Wintun LAN engine and fixed reversed-marker panic on `gameinfo.gi` restore.
- Hardened `open_download_url` with an HTTPS host allowlist and closed avatar/banner link edge cases.
- Removed hardcoded admin/community nicknames from frontend UI, fixed DOM XSS, hardened desktop/web parity, and added automated voice-server security tests to CI.

---

# DLPHub v0.1.8

## What's Changed
- Bug fixes

---

# DLPHub v0.1.7

## What's Changed
- Migration to the new Server

---

# DLPHub v0.1.6

## What's Changed
- **New Graphics Configuration Workflow:** Re-architected graphic and performance configuration presets with streamlined customization and real-time tier detection.
- **User Authentication & Profile System:** Integrated user login, Steam / Deadlock profile sync, MMR stats display, and custom user session states.
- **Full Mod & Preset Compatibility Update:** Updated and aligned all performance presets and internal VPK mods (including Level 2 mods, Potato graphics, and Hero Potato) to ensure full compatibility with the latest Deadlock game patch.
- **Resilient Resumable Mod Downloads:** Added HTTP Range resumption and automatic 5-attempt retry loop to prevent downloads from dropping on slow or unstable connections.
- **Process Detection & Error Screen Polish:** Removed Deadlock Mod Manager from process lock checks to eliminate false-positive "Deadlock is running" errors, and corrected modal titles for network and download failures.
- **UI & Localization Refinements:** Cleaned up Persian localization terms (simplified Hero Potato label to "هیرو ذغالی"), adjusted preset card heights to eliminate text overlapping, and polished UI stability.

---

## تغییرات نسخه ۰.۱.۶
- **شیوه جدید و پیشرفته تنظیم گرافیک:** بازطراحی کامل ساختار انتخاب و اعمال تنظیمات گرافیکی با رابط کاربری روان‌تر و هماهنگی دقیق‌تر با موتور بازی.
- **سیستم ورود و پروفایل کاربری:** اضافه شدن بخش حساب کاربری، همگام‌سازی اطلاعات و استتس‌های ددلاک، وضعیت رنک/MMR و شخصی‌سازی پروفایل.
- **بروزرسانی جامع تمامی مادها و پریست‌های گرافیکی:** هماهنگ‌سازی و آپدیت کامل تمام پکیج‌های VPK، پریست‌های بهینه‌سازی و حالت‌های ذغالی (Potato Mode و هیرو ذغالی) متناسب با آخرین آپدیت بازی ددلاک.
- **دانلود پایدار و ادامه‌دار (Resumable):** رفع مشکل قطعی دانلود در اینترنت‌های با سرعت پایین با قابلیت ادامه دانلود (Range) و سیستم تلاش مجدد خودکار.
- **اصلاح تشخیص اجرای بازی و عناوین خطا:** حذف برنامه Deadlock Mod Manager از لیست بررسی بستن بازی برای جلوگیری از ارورهای اشتباه و تفکیک دقیق پیام‌ها و عناوین پنجره‌های خطا.
- **بهبودهای ظاهری و ترجمه:** اصلاح و ساده‌سازی عبارات در نسخه فارسی (تغییر عنوان به «هیرو ذغالی»)، افزایش ارتفاع کارت‌های گرافیک برای جلوگیری از تداخل متن‌ها، رفع باگ‌های جزئی ظاهری و بهبود پایداری برنامه.
