# Display bench check (001/T2, T4, T6; 011/T8)

Firmware commit: ______  Date: ______

## Screens from the service (001/T2, R2.3)

- [ ] Pair the board with the local service (see network.md §1), enable every screen type.
- [ ] Each screen on the panel matches the service's preview on the device page pixel for
      pixel (photo of the panel next to the preview at 4× zoom).
- [ ] A screen deleted in the service disappears from the rotation within one turn.
- [ ] Planes overhead: when the service shows a plane, it appears on the panel within 2 s.

| Screen | Matches preview | Notes |
|--------|-----------------|-------|
| Planes overhead | | |
| Followed flight | | |
| Weather | | |
| Crypto | | |

## Device-drawn screens (001 R1.3, R2.4; 005; 008)

Approved images: `firmware/test/golden/*.rgb565`. Compare by eye:

- [ ] Boot · Connecting · Status (time + reason) · Pairing code · Test pattern (**Test pattern** button)
- [ ] Colours: orange is orange (not yellow/red), grey is neutral.

## Transitions and scrolling (001/T4, R4.1, R4.2)

- [ ] Film a screen change at 60 fps: the slide takes ≤ 30 frames (≤ 500 ms). Found: ___ frames
- [ ] Long text scrolls smoothly, no tearing; the screen doesn't change mid-loop.
- [ ] `cut` transition (config) switches in one frame.

## Watchdog (001/T6, NFR3)

Needs the bench test build (`pio run -e lolin_s3_test -t upload`): typing `hang` in the
serial monitor blocks the display task.

- [ ] Send `hang` → the device restarts within 30 s. Found: ___ s
- [ ] Next `status` in the service shows reset reason `task_wdt`.
- [ ] Heap and PSRAM numbers appear in `status`.

## Panel timing and live log (011/T8)

Firmware 0.3.0 or later; signed in as an admin. Open **Live log** on the device page
before you start: every timing change is logged there ("panel timing: … (dark N ms)").

- [ ] Settings → **Panel timing** is there for the admin, absent when signed in as the
      owner or a member (R1.2).
- [ ] Clock 10 MHz, Save: within 30 s the panel blinks dark (≤ 2 s) and the live log says
      `panel timing: 10 MHz, blanking 4 (auto), clock normal (dark __ ms)` (R1.3). Leave it
      10 minutes warm: test pattern clean? ___
- [ ] Same with 16 MHz and 20 MHz; blanking 1, 4, 8; clock phase inverted. Note which look
      clean once warm:

| Clock | Blanking | Phase | Clean cold | Clean after 10 min | Notes |
|-------|----------|-------|------------|--------------------|-------|
| 8 | auto (4) | normal | | | |
| 10 | auto (4) | normal | | | |
| 16 | auto (8) | normal | | | |
| 20 | auto (8) | normal | | | |

- [ ] Unplug and plug back in: the panel comes up with the last timing (boot screen and
      first log line `panel timing: …`) (R1.4).
- [ ] Free internal memory (live log `memory now`) is the same after a few timing changes
      as before them (no leak when the driver is re-created).
- [ ] Revert (R1.5), bench test build: set a new timing, then `crashcfg` on the serial
      monitor and trigger 3 crashes within 5 minutes (updates.md §3). The 4th boot uses the
      previous timing and the stored device log shows "config reverted after repeated
      crashes; panel timing back to …".
- [ ] Live log: lines appear within 2 s; Pause/Resume/Clear work; unplugging shows the
      offline notice and lines resume after it reconnects, without reloading (R2.2, R2.5, R2.6).
- [ ] Close the live log page: 30 s later the device stops sending (no `log` frames in the
      service's debug log) (R2.3).
- [ ] With the live log open, scrolling text and slides stay smooth (film 60 fps as above) (NFR1).
- [ ] The live log never shows a Wi-Fi password, the setup password (also with the bench
      build) or the device token (NFR2).

## Findings

_(fill in)_
