# Display bench check (001/T2, T4, T6)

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

## Findings

_(fill in)_
