# 001 Display & screen rotation — Tasks

Status: Approved
Design: ./design.md (Approved)

- [ ] **T0 — Confirm the board**
  - Covers: (design prerequisite, arch §11)
  - Do: identify the exact Wemos S3 module (flash size, PSRAM type/size); confirm the pin
    map avoids strapping and PSRAM pins; update the pin table and partition layout in
    design if needed.
  - Bench sheet: `firmware/test/manual/../../BOARD.md`
  - Verify: `esptool.py flash_id` + `chip_id` output recorded in `firmware/BOARD.md`.

- [ ] **T1 — Firmware skeleton and panel driver**
  - Covers: R1.1–R1.3
  - Depends on: T0
  - Do: PlatformIO project, partition table (two app slots + LittleFS), HUB75 DMA config
    (128×64, 1/32, E line, double buffer), boot screen with version.
  - Progress 2026-12-09: project, partition table, panel init and boot screen written;
    builds for `lolin_s3`; native test passes. **Remaining:** hardware checks in
    `firmware/BOARD.md`.
  - Bench sheet: `firmware/test/manual/../../BOARD.md`
  - Glue 2026-12-10 (compiles, untested on hardware): `src/panel.cpp` drives the panel; boot screen via `devscreens`.
  - Verify: hardware: boot screen < 3 s after power-on (stopwatch/video); full-colour test
    pattern correct on every row (no ghosting, E line working); no flicker on phone camera.

- [ ] **T2 — Screen store and drawing**
  - Covers: R2.3 (store side)
  - Depends on: T1, 005/T1
  - Do: screen store in PSRAM (slab allocator), zlib inflate via ROM `tinfl`, RGB565 layer
    compositing, LittleFS mirror.
  - Progress 2026-12-10: logic done without the board — `firmware/lib/screens` (store, ROM/zlib
    inflate, compositor with scroll and stale marker), checked in `test/test_screens` against
    `testdata/protocol/` written by the service. **Remaining:** drawing to the panel, PSRAM
    slab allocator, LittleFS mirror, hardware check.
  - Bench sheet: `firmware/test/manual/display.md`
  - Glue 2026-12-10 (compiles, untested on hardware): screens and playlist saved to LittleFS and restored at boot (`src/storage.cpp`, `src/net.cpp`).
  - Verify: `firmware/test/test_screens` (native: put/replace/delete/expiry);
    hardware: service test screen pixel-identical to the service preview.

- [ ] **T3 — Rotation state machine**
  - Covers: R2.1–R2.4, R3.1–R3.5
  - Depends on: T2
  - Do: arch §5 rules; playlist order; durations; flight-priority flag; stale overlay;
    on-device status screen.
  - Progress 2026-12-10: `firmware/lib/rotation` passes all 10 scenarios natively
    (`test/test_rotation`). **Remaining:** wiring it to the display task, status screen,
    flight-priority flag from config.
  - Must pass every scenario in `testdata/rotation/` — the same files the browser emulator
    passes (009 NFR1). Read them with ArduinoJson in the native test.
  - Glue 2026-12-10 (compiles, untested on hardware): the display task runs `rotation::tick` on Unix time (`src/panel.cpp`).
  - Verify: `firmware/test/test_rotation` (native, fake clock): normal cycle order;
    priority enter < 1 frame; priority exit resumes; followed screens in priority cycle;
    event preempts once; expired skipped; empty → status screen; flag off.

- [ ] **T4 — Transitions and scrolling**
  - Covers: R4.1, R4.2
  - Depends on: T3
  - Do: vertical slide (300 ms) and cut; scroll layers with sub-pixel accumulator;
    duration extended to finish a scroll loop.
  - Progress 2026-12-10: slide frames and the scroll-loop rule done in
    `firmware/lib/display` (`test/test_scroll`); the store stretches a scrolling screen's turn,
    and the emulator does the same (`extendForScroll` in `service/src/shared/rotation.ts`).
    **Remaining:** drawing on the panel, hardware video check.
  - Bench sheet: `firmware/test/manual/display.md`
  - Glue 2026-12-10 (compiles, untested on hardware): slide applied every frame in the display task.
  - Verify: `firmware/test/test_scroll` (native: positions over time, duration
    extension); hardware video check of transition length ≤ 500 ms.

- [ ] **T5 — Brightness, night schedule, power cap**
  - Covers: R5.1–R5.3, NFR1
  - Depends on: T3, 005/T6
  - Do: brightness mapping with gamma; night window incl. crossing midnight; panel off;
    per-screen `max_brightness` from service (service side: current estimate in render).
  - Progress 2026-12-10: service half done — every screen carries `max_brightness` from
    `service/src/render/power.ts` (tested in `test/render/power.test.ts`). The constants
    (8 A full white, 0.4 A idle) are guesses to replace with measurements from this task's
    hardware check. **Remaining:** firmware brightness/night logic and the measurement.
  - Progress 2026-12-10: firmware logic done too — night window across midnight,
    gamma mapping, night off, the service's cap (`firmware/lib/display`, `test/test_night`).
    **Remaining:** driving the panel and the current measurement.
  - Bench sheet: `firmware/test/manual/power.md`
  - Glue 2026-12-10 (compiles, untested on hardware): night window, gamma level and per-screen cap applied each frame.
  - Verify: `firmware/test/test_night` (native); `service/test/render/current.test.ts`;
    hardware: all-white screen at max brightness draws ≤ `max_current_a` (USB meter / clamp).

- [ ] **T6 — Watchdog and memory hygiene**
  - Covers: NFR3, NFR2 (part)
  - Depends on: T3
  - Do: task watchdog 30 s on display/rotation/net; heap + PSRAM stats in `status`.
  - Bench sheet: `firmware/test/manual/display.md`
  - Glue 2026-12-10 (compiles, untested on hardware): 30 s task watchdog on display, net and health; status reports the heap low-water mark; `hang` in the bench build (`lolin_s3_test`).
  - Verify: hardware: test-only command that blocks a task → device restarts and reports
    reset reason `task_wdt`.

- [ ] **T7 — 30-day soak**
  - Covers: NFR2
  - Depends on: M3 complete (plan.md)
  - Do: run the bench device with all screens enabled for 30 days.
  - Bench sheet: `firmware/test/manual/soak.md`
  - Verify: no unplanned resets in `status`; heap low-water mark stable.

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1–R1.3 | T1 |
| R2.1–R2.4 | T3 (T2 for store) |
| R3.1–R3.5 | T3 |
| R4.1, R4.2 | T4 |
| R5.1–R5.3 | T5 |
| NFR1 | T5 |
| NFR2 | T6, T7 |
| NFR3 | T6 |
| NFR4 | 007/T4 (service renderer) |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-10 — Device logic written and tested natively ahead of the board (see Progress notes).
- 2026-12-10 — Bench sheets for the hardware checks (`firmware/test/manual/`); device-drawn screens with golden images (`test/test_device_screens`).
- 2026-12-10 — Hardware glue written in `firmware/src/` (display, net, health, updater, storage, portal); compiles for both builds; waits for the board.
