"""Deterministic preflight gate for DLPBooster.

Checks:
  1. JS/MJS syntax (`node --check`) on active UI scripts, voice-server modules, and pack script.
  2. CSS brace/syntax balance (`node scripts/verify_css.cjs` on `ui/fluxer.css`).
  3. Valid JSON in `ui/catalog.json` and `ui/assets/ts3-icons.json`.
  4. `voice-server/web/index.html` contains `#ss-grid`, `ed25519.js`, `voice-engine.js`,
     `studio-voice.js`, and zero inline `on*=` HTML event handler attributes.

Output:
  - Clean: removes stale `scripts/drift_report.json`, prints `OK`, exits 0.
  - Issues: writes compact `scripts/drift_report.json`, prints summary, exits 1.
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPORT_PATH = ROOT / "scripts" / "drift_report.json"

ACTIVE_JS = [
    "ui/ed25519.js",
    "ui/ts3-catalog.js",
    "ui/divider-styles.js",
    "ui/banner-fx.js",
    "ui/voice-engine.js",
    "ui/draw-engine.js",
    "ui/draw-overlay.js",
    "ui/dsp-worklet.js",
    "ui/rnnoise-worklet.js",
    "ui/deepfilter-worklet.js",
    "ui/studio-voice.js",
    "ui/studio-game.js",
    "voice-server/lib/ts3-catalog.mjs",
    "voice-server/lib/sfu-shed.mjs",
    "voice-server/ws-frame.mjs",
    "voice-server/db.mjs",
    "voice-server/bot-engine.mjs",
    "voice-server/server.mjs",
    "scripts/pack-voice-web.mjs",
]

DIST_WEB_ALLOWLIST = [
    "fluxer.css",
    "ts3-catalog.js",
    "divider-styles.js",
    "banner-fx.js",
    "ed25519.js",
    "voice-engine.js",
    "draw-engine.js",
    "studio-voice.js",
    "dsp-worklet.js",
    "rnnoise-worklet.js",
    "vendor/rnnoise.wasm",
    "deepfilter-worklet.js",
    "vendor/deepfilter/df_bg.wasm",
    "vendor/deepfilter/DeepFilterNet3_onnx.tar.gz",
    "vendor/livekit-client.umd.min.js",
    "assets/logo.png",
    "assets/ts3-icons.json",
]

JSON_FILES = [
    "ui/catalog.json",
    "ui/assets/ts3-icons.json",
]

REQUIRED_WEB_MARKERS = [
    'id="ss-grid"',
    "ed25519.js",
    "voice-engine.js",
    "draw-engine.js",
    "studio-voice.js",
]

INLINE_HANDLER_RE = re.compile(r"<[a-zA-Z][^>]*\son[a-zA-Z]+\s*=", re.DOTALL)


def check_js_syntax() -> list[dict[str, str]]:
    errors: list[dict[str, str]] = []
    for rel in ACTIVE_JS:
        target = ROOT / rel
        if not target.exists():
            errors.append({"file": rel, "error": "missing"})
            continue
        res = subprocess.run(
            ["node", "--check", str(target)],
            capture_output=True,
            text=True,
        )
        if res.returncode != 0:
            msg = (res.stderr or res.stdout).strip().splitlines()
            errors.append({"file": rel, "error": " | ".join(msg[:6])})
    return errors


def check_css() -> list[dict[str, str]]:
    res = subprocess.run(
        ["node", str(ROOT / "scripts" / "verify_css.cjs")],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        msg = (res.stderr or res.stdout).strip()
        return [{"file": "ui/fluxer.css", "error": msg[:400]}]
    return []


def check_json_files() -> list[dict[str, str]]:
    errors: list[dict[str, str]] = []
    for rel in JSON_FILES:
        target = ROOT / rel
        if not target.exists():
            errors.append({"file": rel, "error": "missing"})
            continue
        try:
            json.loads(target.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append({"file": rel, "error": str(exc)})
    return errors


def check_web_index() -> list[dict[str, str]]:
    errors: list[dict[str, str]] = []
    for rel, check_markers in (
        ("ui/index.html", False),
        ("ui/draw-overlay.html", False),
        ("voice-server/web/index.html", True),
    ):
        target = ROOT / rel
        if not target.exists():
            errors.append({"file": rel, "error": "missing"})
            continue
        html = target.read_text(encoding="utf-8")
        if check_markers:
            for marker in REQUIRED_WEB_MARKERS:
                if marker not in html:
                    errors.append({"file": rel, "error": f"missing marker: {marker}"})
        inline_hits = INLINE_HANDLER_RE.findall(html)
        if inline_hits:
            errors.append({
                "file": rel,
                "error": f"found {len(inline_hits)} inline event handler attribute(s)",
            })
    return errors


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_dist_web_sync() -> list[dict[str, str]]:
    dist_dir = ROOT / "voice-server" / "dist-web"
    if not dist_dir.is_dir():
        return []
    ui_dir = ROOT / "ui"
    expected: list[str] = [rel for rel in DIST_WEB_ALLOWLIST if (ui_dir / rel).is_file()]
    fonts_dir = ui_dir / "fonts"
    if fonts_dir.is_dir():
        expected.extend(f"fonts/{p.name}" for p in sorted(fonts_dir.glob("*.woff2")))
    banners_dir = ui_dir / "assets" / "banners"
    if banners_dir.is_dir():
        expected.extend(f"assets/banners/{p.name}" for p in sorted(banners_dir.glob("*.webp")))

    drift: list[dict[str, str]] = []
    for rel in expected:
        src = ui_dir / rel
        dst = dist_dir / rel
        if not dst.is_file():
            drift.append({"file": f"voice-server/dist-web/{rel}", "error": "missing (run node scripts/pack-voice-web.mjs)"})
        elif _sha256(src) != _sha256(dst):
            drift.append({"file": f"voice-server/dist-web/{rel}", "error": "sha256 mismatch with ui/ (run node scripts/pack-voice-web.mjs)"})
    return drift


def main() -> int:
    js_errors = check_js_syntax()
    css_errors = check_css()
    json_errors = check_json_files()
    web_errors = check_web_index()
    sync_drift = check_dist_web_sync()

    if not js_errors and not css_errors and not json_errors and not web_errors and not sync_drift:
        if REPORT_PATH.exists():
            REPORT_PATH.unlink()
        print("OK")
        return 0

    report = {
        "js_errors": js_errors,
        "css_errors": css_errors,
        "json_errors": json_errors,
        "web_errors": web_errors,
        "sync_drift": sync_drift,
    }
    REPORT_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(
        f"PREFLIGHT_FAIL js={len(js_errors)} css={len(css_errors)} "
        f"json={len(json_errors)} web={len(web_errors)} sync={len(sync_drift)} "
        f"report={REPORT_PATH.relative_to(ROOT).as_posix()}"
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
