---
name: dlp-preflight
description: Single-phase low-token drift & syntax triage for DLPBooster active UI and voice-server mirrors.
---

# DLP Preflight & Sync Triage

Use this skill whenever `scripts/dlp_preflight.py` exits non-zero or before shipping UI edits.

## Procedure (Strict Low-Token Loop)

1. Run the deterministic gate script:
   ```powershell
   python scripts/dlp_preflight.py
   ```
2. If stdout is `OK`, **stop immediately**. Do not read any UI files.
3. If stdout reports `DRIFT_FOUND`, read **only** `scripts/drift_report.json`.
4. Fix **only** the files listed in `drift_report.json`:
   - For `js_errors`: read only the surrounding lines of the reported file/line, fix the syntax error.
   - For `sync_drift`: confirm which side is authoritative (`ui/` is default for desktop changes; ask the user if `voice-server/` is newer) and sync byte-for-byte.
5. Re-run `python scripts/dlp_preflight.py` until it prints `OK` and removes `scripts/drift_report.json`.
6. Stop. Do not scan or refactor unrelated files.

## Model Routing
- Use a fast/medium model for syntax & mirror sync fixes.
- Escalate to high reasoning only for WebRTC, DSP (`dsp-worklet.js`), or state-logic regressions.
