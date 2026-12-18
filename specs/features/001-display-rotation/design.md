# 001 Display & screen rotation — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-09

## Overview
The device drives the panel with `ESP32-HUB75-MatrixPanel-DMA` (arch D5), keeps a store
of screens received from the service, and runs the rotation state machine (arch §5).
All pixels come pre-rendered from the service; the device composites layers, scrolls,
transitions and applies brightness.

## Panel driver
- **Covers:** R1, NFR4
- Config: 128×64, 1/32 scan → `mxconfig.mx_height = 64`, address lines A–E, double
  buffering on, colour depth 8 bits/channel reduced to 6 if refresh drops below 120 Hz.
- Framebuffer in internal RAM via the DMA driver; screen bitmaps and decompression
  buffers in PSRAM.
- I2S/LCD clock at 8 MHz, the driver's lowest (arch §11). 10 MHz corrupted the far half of
  the panel once warm (bench, 2026-12-18). Since 011 this is the default of the admin-only
  panel timing settings (clock, blanking, clock phase), applied by `firmware/src/panel.cpp`
  without a firmware update (011 design).
- Refresh ≥ 120 Hz → no visible flicker, also on phone cameras at normal brightness (R1.2).
- Boot screen (built into firmware): "radar" logo + firmware version, drawn before Wi-Fi
  starts → < 1 s after power-on (R1.3).

**Pin map (draft — confirm against the exact board, arch §11):** avoid strapping pins
0, 3, 45, 46 and octal-PSRAM pins 35–37. Candidate set:

| HUB75 | GPIO | HUB75 | GPIO |
|-------|------|-------|------|
| R1 | 4 | R2 | 7 |
| G1 | 5 | G2 | 15 |
| B1 | 6 | B2 | 16 |
| A | 18 | B | 8 |
| C | 9 | D | 10 |
| E | 11 | CLK | 12 |
| LAT | 13 | OE | 14 |

GPIO 0 is kept free for the BOOT button (005 R3.5).

## Screen store
- **Covers:** R2.3, R2.4
- Map `id → screen` (arch §4) in PSRAM, mirrored to LittleFS (005 R5.1).
- A screen is **eligible** if `now < expires_at`; if expired and `stale_style` is set it
  stays eligible with a stale overlay (a dim diagonal stripe in the corner, 006 R5.3).
- Expired screens without `stale_style` are deleted locally.

## Rotation
- **Covers:** R2, R3
- Implements arch §5. Inputs: screen store, `playlist` (order of normal screens),
  config (durations default 10 s, `flight_priority` flag).
- `flight_priority = false` → `priority` screens are treated as `normal` and placed at
  the front of the playlist (R3.4).
- New `priority` screen arrives → the current screen is cut short and the plane is shown
  immediately (R3.1 — within one display frame of receipt, well under 1 s). Several new
  planes at once are shown one after the other.
- Afterwards the cut-short screen is shown again (R3.3), and the cycle carries on:
  planes, then `with_priority` (followed flights), then the other screens (R3.2).
- Rules and cases are pinned down in `testdata/rotation/`; firmware and emulator must pass them.
- `event` screens preempt everything (incl. priority) once; see 006 design (R3.5).
- No eligible screen → **status screen** rendered on-device: time (from NTP), Wi-Fi /
  service state (R2.4).
- **Device-drawn screens** (`firmware/lib/devscreens`, golden images in
  `firmware/test/golden/`): boot, connecting, status, pairing code, test pattern — same
  layout as the emulator — plus setup (QR, name, password), join result, settings-link QR,
  BOOT countdown, update progress and safe mode. They use the service's 5×7 font, exported
  by `service/tools/export-font.ts`.

## Transitions and scrolling
- **Covers:** R4
- Default transition: **vertical slide**, 300 ms, ease-out (R4.1). Alternative `cut`
  selectable in config. The display task renders into the back buffer and flips.
- Scrolling layers move at `px_per_s` (sub-pixel accumulator, integer draw). When a
  scroll completes a full loop the screen's duration is extended to finish it, so text
  is never cut off mid-word (R4.2).

## Brightness and night
- **Covers:** R5, NFR1
- Config: `brightness` 0–100, `night {start, end, brightness, off}`; evaluated each
  minute against local time (005 time zone).
- Mapping: percent → driver brightness 0–255 with a gamma curve so low values remain
  visible.
- **Power cap (NFR1):** `max_current_a` in config (set to the supply's rating). The
  service knows every bitmap, so it computes each screen's worst-case current
  (sum of channel duty × ~20 mA per lit LED at full brightness, measured coefficient)
  and sends `max_brightness` per screen; the device uses `min(configured, max_brightness)`.
- `off` → panel blanked via OE, display task idles (R5.3).

## Reliability
- **Covers:** NFR2, NFR3
- Task watchdog (30 s) on `display`, `rotation`, `net` (NFR3).
- Heap/PSRAM fragmentation guard: screen bitmaps use a fixed-size slab allocator
  (16 KB slots) so long uptimes don't fragment memory (NFR2).

## Testing strategy
- **Unit (native):** rotation state machine with a fake clock: priority enter/exit,
  event preemption, expiry, stale overlay, empty → status screen, flag off.
- **On hardware:** flicker check with phone camera, slide transition timing, scroll of a
  long text, night window crossing midnight, power draw with an all-white screen at the cap.
- **Soak:** 30-day run on the owner's bench device before handover, tracking heap in status.

## Alternatives considered
| Option | Why not |
|--------|---------|
| SmartMatrix library | Less active ESP32-S3 support |
| Rotation decided by the service | Would stall when the service is unreachable (005 R5) |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — Rotation follows the R3.2 change: planes join the cycle.
- 2026-12-10 — Scroll-loop stretching is applied when a screen is stored, in the firmware and the emulator alike.
- 2026-12-10 — Device-drawn screens listed; status reason moved to y=34 (it overlapped the big line), in the emulator too.
- 2026-12-18 — Panel clock 10 → 8 MHz: after a few minutes warm, the half of the panel furthest from the input showed corrupted bands (test pattern) while the near half stayed clean.
- 2026-12-18 — Panel clock, blanking and clock phase come from the configuration (011); 8 MHz stays the default.
