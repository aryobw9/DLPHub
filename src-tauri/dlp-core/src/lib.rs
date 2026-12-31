// DLP core logic: discovery, detect, kvedit, addons, guard,
// settings, backup, install orchestrator. No Tauri dependency — everything
// unit-testable without linking the GUI stack.
pub mod addons;
pub mod backup;
pub mod detect;
pub mod discovery;
pub mod guard;
pub mod install;
pub mod kvedit;
pub mod logger;
pub mod perf_overlay;
pub mod settings;
