# 009 Device emulator — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-09

## Overview
A page at `/emulator` in the radar service runs a device in the browser: a WebSocket
client speaking the device protocol (arch §6), a screen store, the rotation state machine
(arch §5) and a `<canvas>` that draws the panel. The rotation logic is written **once in
TypeScript** and checked against **shared test scenarios** that the firmware's C++
rotation must also pass — that is how NFR1 (same behaviour) is enforced.

```mermaid
flowchart LR
  subgraph Browser["/emulator page"]
    WS["protocol client"] --> Store["screen store"]
    Store --> Rot["rotation (shared TS)"]
    Rot --> Panel["canvas 128×64 ×6"]
    Insp["inspector + controls"]
  end
  WS -- "WSS, subprotocol radar.v1" --> GW["device gateway (007)"]
  Scen[("testdata/rotation/*.json")] -. same scenarios .- Rot
  Scen -. same scenarios .- FW["firmware rotation (001/T3)"]
```

## Browser code
- **Covers:** NFR2
- Written in TypeScript under `service/src/shared/` (rotation, layer decoding — no Node
  imports) and `service/src/emulator/` (page logic). Compiled by a second `tsc` project
  (`tsconfig.web.json`, `lib: DOM`, ES modules) into `dist/web/`, served at
  `/static/web/…` with content-hash URLs (007 design). No bundler: browsers load the ES
  modules directly.
- Layer bitmaps are inflated with the browser's built-in `DecompressionStream("deflate")`.

## Connecting as a device
- **Covers:** R1.1–R1.5, R3.3
- Browsers can't set an `Authorization` header on a WebSocket, so the token travels as a
  subprotocol: `new WebSocket(url, ["radar.v1", "token.<token>"])`. The gateway accepts
  either form and answers with `radar.v1` (arch §6 updated). Firmware keeps using the header.
- Hardware id: `e0` + 10 random hex digits, kept in `localStorage` with the token, so a
  reload reconnects as the same device (R1.3). Different browser profiles = different
  devices (R1.5). "Forget pairing" clears both (R1.4).
- `hello {fw: "emulator-<service version>", caps: ["scroll", "slide", "emulator"]}`;
  `status` every 60 s with `screen`, uptime and `reset_reason: "emulator"` (R3.3).

## Panel rendering
- **Covers:** R2.1, R2.3, R2.4, R2.5
- Canvas 768×384 (×6). Each frame: composite layers (with scroll offsets) into a 128×64
  `ImageData`, apply brightness as a multiplier, draw it scaled with smoothing off, then
  overlay a precomputed mask that leaves a round dot per pixel (LED look, R2.1).
- Vertical slide transition 300 ms, same easing as the firmware (R2.3).
- Night schedule and brightness from the received `config` (R2.4). On a monitor, very low
  levels are raised to 25 % so the virtual panel stays readable; "display off" is black.
- Device-drawn screens (pairing code, status, offline dot) are drawn with the same 5×7
  font, shipped to the browser as a tiny JSON glyph table generated from
  `assets/fonts/glcd-5x7.bdf` (R2.5).

## Rotation (shared)
- **Covers:** R2.2, NFR1
- `src/shared/rotation.ts`: a pure state machine `step(state, now, store, config) →
  {state, show}` implementing arch §5 (priority, `with_priority`, events once, expiry,
  `stale_style`, empty → status screen, `flight_priority` off).
- Scenarios in `testdata/rotation/*.json`: initial store + timeline of events (screen
  put/del, time advances) + expected screen at each point. Vitest runs them against the
  TS module; the firmware's native tests (001/T3) run the same files against C++.

## Inspector and controls
- **Covers:** R3.1, R3.2
- Panel on the left (top on phones), a definition list on the right: connection state,
  device id, current screen + seconds left, playlist (current highlighted), config version.
- Buttons: Next (browses every screen — planes first, then the playlist — holding the
  chosen one for a turn, even while planes overhead would keep weather and crypto waiting),
  Pause/Resume, Disconnect/Reconnect, Speed ×1/×10 (the rotation clock is
  injected, so speed-up is a clock multiplier), Forget pairing.

## Access
- **Covers:** R4.1
- `/emulator` behind `requireAdmin` (007). A link on the dashboard: "Open emulator", opening
  in a new tab so the dashboard stays available beside the running device.

## Error handling
| Situation | Behaviour |
|-----------|-----------|
| Socket drops | Offline dot, reconnect with backoff 1 s → 30 s (shorter cap than firmware, it's a dev tool) |
| `auth.invalid` | Clear token, show pairing code |
| Layer fails to inflate | Skip that screen, log in the inspector |

## Testing strategy
- **Unit (Vitest):** rotation against every scenario file; layer decoding round-trip.
- **Playwright:** open `/emulator` → pairing code drawn on the canvas (read from the
  inspector) → claim it → hello screen visible (sample canvas pixels) → reload → same
  device reconnects → Forget pairing → new code.

## Alternatives considered
| Option | Why not |
|--------|---------|
| Server-side emulator streaming images | Wouldn't exercise the device protocol or rotation |
| Compile the firmware to WebAssembly | Ties emulator to firmware build tooling; heavy for now |
| Token in the URL query | Ends up in logs and history; subprotocol header is not logged |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — The emulator also answers remote commands (007 R6): status_now, test_pattern, show_screen, reboot; setup_mode is refused as "not emulated". It reports status right after connecting.
- 2026-12-09 — Built: 25 % brightness floor on screen; browser modules served from `/static/web/` with `no-cache` + ETag; test hook `window.__radarEmu`.
- 2026-12-10 — Owner request: the emulator opens in a new tab.
- 2026-12-10 — Owner request: the emulator page has no site header and no link back to the devices.
- 2026-12-10 — The emulator performs a pretend firmware update (008): downloads the image from its own origin with the device token, checks the SHA-256, reports progress, reconnects as `emulator-<version>`. It installs at once (no update window) and leaves the signature check to the real firmware.
- 2026-12-18 — The emulator answers `log.live` (011): its log lines (now also screens, playlist and connection) stream to the live log page, 50 a second at most; it ignores `config.panel`.
