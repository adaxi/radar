# 009 Device emulator — Requirements

Status: Approved
Last updated: 2026-12-09

## Summary
A virtual radar panel that runs in a web browser. It connects to the radar service the
same way the real device does, so screens, rotation, settings and pairing can be tested
and shown without hardware — and before the board arrives.

## Assumptions & dependencies
- Uses the same device protocol as the firmware (arch §6) and the same rotation rules
  (arch §5, 001).
- Served by the radar service (007); no separate install.

## Requirements

### R1 — Run a virtual device from the browser
**User story:** As the owner, I want to open a virtual panel in my browser, so that I can
see what a device would show without having one.

**Acceptance criteria**
1. The service SHALL offer an emulator page that, when opened, acts as a device: it connects to the device endpoint, introduces itself, and shows a pairing code on its virtual panel.
2. The emulator SHALL be paired, configured, revoked and listed exactly like a real device (007 R3, R4).
3. Each browser profile SHALL get its own stable emulated hardware id, so reopening the page reconnects as the same device.
4. The emulator SHALL offer "Forget pairing", after which it behaves like a new, unpaired device.
5. Several emulators SHALL be able to run at the same time (e.g. in different browser profiles), each as its own device.

### R2 — Show what the panel would show
**User story:** As the owner, I want the virtual panel to look and behave like the real
one, so that I can judge screens before they reach the wall.

**Acceptance criteria**
1. The emulator SHALL draw the 128×64 panel enlarged, with visible pixel dots so it resembles the LED panel.
2. The emulator SHALL show received screens using the same rotation rules as the device: playlist order, durations, priority screens, event screens, expiry and stale marker (001 R2, R3).
3. The emulator SHALL show transitions and scroll long text like the device (001 R4).
4. The emulator SHALL apply brightness and the night schedule from the configuration (001 R5).
5. The emulator SHALL show the device-drawn screens too: pairing code, status screen when nothing is eligible, and the offline indicator (005 R4.4, R5.4, 001 R2.4).

### R3 — Inspect and control
**User story:** As the owner, I want to see what the emulator received and poke at it, so
that I can debug screens and behaviour.

**Acceptance criteria**
1. Beside the panel, the emulator SHALL show: connection state, device id, current screen id and time left, the playlist, and the last received configuration version.
2. The emulator SHALL offer controls: next screen, pause rotation, disconnect / reconnect (to simulate going offline), and a speed-up for time-based behaviour (e.g. ×10).
3. The emulator SHALL report status to the service like a device (007 R5), with a firmware version that marks it as an emulator.

### R4 — Access
**Acceptance criteria**
1. The emulator page SHALL be available to admins only (010 R3), although any account may link a device (007 R3.4).

## Non-functional requirements
- **NFR1 (fidelity):** For the same screens, configuration and time, the emulator and the firmware SHALL show the same screen; differences are bugs in one of them.
- **NFR2 (portability):** The emulator SHALL work in current desktop and mobile browsers without plugins.

## Out of scope
- Emulating Wi-Fi setup mode and the captive portal (005 R1) — that's hardware-only.
- Emulating firmware updates (008); the emulator can show the version it reports.

## Changelog
- 2026-12-09 — Drafted from owner request ("an emulated device to test views from my browser").
- 2026-12-09 — Approved.
- 2026-12-12 — R4.1 reworded for accounts (010): still admin-only, by the owner's choice; linking is no longer admin-only.
