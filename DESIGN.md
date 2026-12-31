# DESIGN.md — DLPBooster (Fluxer Pure Matte Studio)

> Single-source-of-truth design specification for **DLPBooster** (`ui/fluxer.css` / `ui/index.html`).
> Used by humans, coding agents, and Google Stitch (`Settings -> Design System -> Import DESIGN.md`).

---

## 1. Visual Direction & Principles

- **Theme:** Draft 2 Fluxer Pure Matte Studio — flat, dark, high-legibility desktop studio UI.
- **Matte surfaces, zero blur:** `0` `backdrop-filter`, no glassmorphism, no neon glows, no legacy floating chrome.
- **Monochrome-first hierarchy:** White/light-gray primary accent (`#f3f4f6`) on layered charcoal-slate surfaces (`#0c0d10` → `#121318` → `#14161b` → `#171920` → `#21242c`). Color is reserved strictly for semantic state (live/green, warning/amber, danger/red, info/blue).
- **Native OS cursors:** No custom cursor followers.
- **Zero white focus outlines on inputs:** Text inputs/selects/textareas suppress browser outlines; container boxes highlight with `--ink-3` via `:focus-within`. Buttons use subtle `outline: 1.5px solid rgba(255,255,255,0.28)` on `:focus-visible`.
- **Performance:** Only GPU-composited transitions (`transform`, `opacity`, `background`, `border-color`). Avoid layout-thrashing animations.
- **Bilingual text support:** EN-only UI chrome; Persian/RTL user-generated text renders cleanly via self-hosted `Vazirmatn` with `dir="auto"`.

---

## 2. Design Tokens (Machine-Readable)

```yaml
tokens:
  color:
    bg:
      canvas-deep: "#0c0d10"     # --bg-0 (strips, recessed bars, inputs)
      sidebar: "#121318"         # --bg-1 (persistent left sidebar, headers)
      main: "#14161b"            # --bg-main (app root / content canvas)
      elevated: "#171920"        # --bg-2 (cards, panels, hover surfaces)
      hover: "#1c1e26"           # --bg-hover
      surface-hi: "#21242c"      # --bg-3 (avatars, chips, elevated controls)
      active: "#20232b"          # --active-bg
    border:
      default: "#23262f"         # --line
      highlight: "#333744"       # --line-hi
      active: "#363a47"          # --active-bd
    text:
      primary: "#f5f6f8"         # --ink
      secondary: "#a5a9b5"       # --ink-2
      muted: "#8b92a3"           # --ink-3
    accent:
      primary: "#f3f4f6"         # --accent
      on-primary: "#0c0d10"      # --accent-ink
      soft: "rgba(255,255,255,0.09)" # --accent-soft
    semantic:
      green: "#23a55a"           # --green
      green-hi: "#4ade80"        # --green-hi
      red: "#e0484a"             # --red
      red-hi: "#f87171"          # --red-hi
      amber: "#e6a92e"           # --amber
      amber-hi: "#fcd34d"        # --amber-hi
      blue: "#5865f2"            # --blue
      blue-hi: "#8fa8ff"         # --blue-hi
      info-text: "#7ec2ff"       # .text-blue
    scrollbar:
      thumb: "rgba(255,255,255,0.12)"

  typography:
    font-sans: '"Plus Jakarta Sans", "Vazirmatn", "Segoe UI Variable Text", system-ui, -apple-system, sans-serif'
    font-mono: '"JetBrains Mono", "Cascadia Code", ui-monospace, monospace'
    font-display: '"Orbitron", sans-serif' # Banner cards / engraved accents only
    base-size: "13px"
    line-height: 1.44
    scale:
      muted-xs: { size: "11px", weight: 400 }
      strong-xs: { size: "11.5px", weight: 600 }
      muted-sm: { size: "12px", weight: 400 }
      strong-sm: { size: "12.5px", weight: 600 }
      body: { size: "13px", weight: 400 }
      strong-md: { size: "13.5px", weight: 700 }
      mono-xs: { size: "11px", family: "mono" }
      mono-sm: { size: "12px", family: "mono" }
      mono-lg: { size: "14px", weight: 700, letter-spacing: "0.04em", family: "mono" }
      uppercase-label: { transform: "uppercase", letter-spacing: "0.055em", weight: 700 }
    numeric: "tabular-nums" # .tabular for pings, FPS, timers, counters

  radius:
    base: "9px"   # --rad
    sm: "6px"     # --rad-sm
    row: "5px"    # compact inner list rows
    pill: "99px"  # scrollbars / dots / avatars

  layout:
    sidebar-width: "306px"
    server-bar-height: "52px"
    scrollbar-width: "6px"
    grid-gaps:
      xs: "4px"
      sm: "8px"
      md: "12px"
      lan-session: "14px"
```

---

## 3. Existing Fonts (15 Self-Hosted `.woff2` Files in `ui/fonts/`, Packed into `voice-server/dist-web/fonts/`)

| File | Family | Weights | Purpose |
| :--- | :--- | :--- | :--- |
| `PlusJakartaSans-Variable.woff2` | Plus Jakarta Sans | 200–800 | Primary Latin UI |
| `Vazirmatn[wght].woff2` | Vazirmatn | 100–900 | Persian / RTL user text (`dir="auto"`) |
| `JetBrainsMono-Variable.woff2` | JetBrains Mono | 100–800 | Telemetry, UIDs, code, pings |
| `Orbitron-700.woff2` | Orbitron | 700 | Channel banner FX & display accent |
| `Anton-400.woff2`, `Cinzel-700.woff2`, `Oxanium-700.woff2`, `Teko-700.woff2`, `Audiowide-400.woff2`, `AlmendraDisplay-400.woff2`, `GrenzeGotisch-700.woff2`, `MetalMania-400.woff2`, `Creepster-400.woff2`, `Megrim-400.woff2`, `Silkscreen-400.woff2` | Statlocker Display Pack (11 SIL OFL faces) | 400 / 700 | Opt-in profile/nickname text style picker (`.tf-*`) |

---

## 4. Layout & Utility Conventions (`ui/fluxer.css`)

Reuse existing utility classes instead of inventing duplicates:
- **Layout:** `.row-between`, `.row-gap-sm`, `.row-gap-md`, `.row-end`, `.stack-xs`, `.stack-sm`, `.stack-md`, `.divide-y`
- **Grids:** `.grid-2`, `.grid-2-adv`, `.grid-3`, `.grid-4`, `.grid-lan-session`, `.grid-clusters`, `.grid-dns`, `.cache-grid`
- **Text:** `.text-hi`, `.text-green`, `.text-amber`, `.text-danger`, `.text-blue`, `.strong-xs/sm/md`, `.muted-xs/sm`, `.uppercase`, `.mono-xs/sm/lg`, `.field-label`, `.tabular`, `.truncate`
- **Containers:** `.ch-mgmt-cat`, `.ch-mgmt-row`, `.uid-box`, `.chat-info-bar`, `.voice-strip`, `.srv-bar`

---

## 5. Rules for UI Prototyping & Agent Edits

1. **Active files only:** Edit `ui/index.html`, `ui/fluxer.css`, `ui/studio-voice.js`, `ui/studio-game.js`. Never edit or re-enable legacy `ui/style.css`, `ui/app.js`, `ui/voice-app.js`, or `ui/studio.css`.
2. **Widget-only scoping:** Never rewrite an entire page or modal in one pass. Prototype **1 widget** at a time (e.g., `#voice-bar`, `.ch-mgmt-row`, `#pane-latency` cluster cards, `#pane-graphic` preset cards).
3. **3-variant loop:** Create 3 distinct variants behind a temporary toggle/picker using real Deadlock/voice copy (no lorem ipsum). Promote the winner and delete all prototype scaffolding.
4. **Preserve live bindings:** Keep existing DOM IDs, `window.DLP_STUDIO` bridge methods, and surgical patch hooks (`patchPresenceInTree`, `appendSingleMessage`).
5. **Respect `IS_WEB` parity:** After editing shared UI assets (`ui/fonts/`, `ui/ed25519.js`, `ui/voice-engine.js`, `ui/dsp-worklet.js`, `ui/rnnoise-worklet.js`, `ui/ts3-catalog.js`, `ui/studio-voice.js`, `ui/fluxer.css`), run `node scripts/pack-voice-web.mjs` and `python scripts/dlp_preflight.py`.
6. **Zero Tailwind / zero external CDNs:** Plain CSS variables in `ui/fluxer.css`, self-hosted fonts only.
