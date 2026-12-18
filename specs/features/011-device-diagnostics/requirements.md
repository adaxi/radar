# 011 Device diagnostics — Requirements

Status: Approved
Owner: adaxi
Last updated: 2026-12-18

## Summary
Two tools for an admin diagnosing a device from a distance: changing the panel's signal
timing without building new firmware, and watching the device's log live in the browser.
Both came from the bench on 2026-12-18, when the panel degraded after a few minutes warm
and every timing change meant a new firmware build.

## Assumptions & dependencies
- Panel timing today is fixed in the firmware (001 design: 8 MHz clock). The device gets
  settings through its configuration (007 R4); timing becomes part of it.
- The device already writes a serial log (005 R7) and can send log entries to the service
  (007 R5.2). Live streaming reuses that channel.
- Admin and user roles come from 010 (R3).

## Requirements

### R1 — Panel timing settings
**User story:** As an admin, I want to change how the device drives its panel, so that I
can fix flicker, ghosting or corruption without building and flashing new firmware.

**Acceptance criteria**
1. The service SHALL offer, per device and to admins only, the panel timing settings: clock speed (8, 10, 16 or 20 MHz; default 8), blanking time around each row switch (1–8 clock cycles; default the driver's own for the chosen speed), and clock phase (normal or inverted; default normal).
2. IF the viewer isn't an admin, THEN the service SHALL neither show the panel timing settings nor accept changes to them, also for the device's owner and members.
3. WHEN an admin saves panel timing settings, the device SHALL apply them within 30 s while connected, without a firmware update; the panel MAY go dark for up to 2 s while it switches.
4. The device SHALL keep the last applied panel timing settings across restarts and use them from power-on.
5. IF the device crashes (panic or watchdog reset, not a power cut) 3 times within 5 minutes after a panel timing change, THEN it SHALL go back to the previous settings and report that it did (as 008 R3.1).
6. Panel timing changes SHALL be recorded in the device's history like other configuration changes (007 R4.6), and SHALL be restorable from it.

### R2 — Live log
**User story:** As an admin, I want to watch a device's log as it happens, so that I can
see what it is doing while I test it, without a USB cable.

**Acceptance criteria**
1. The device page SHALL offer admins a "Live log" button that opens a page showing the device's log lines as the device writes them.
2. WHILE at least one live log page is open for a device, the device SHALL send each log line it writes to the service, which SHALL pass it to every open page within 2 s.
3. WHEN no live log page has been open for a device for 30 s, the device SHALL stop sending live log lines.
4. The service SHALL NOT store live log lines; closing the page discards them. Lines the device already sends for storage (007 R5.2) are unchanged.
5. Each line SHALL show the device's time, its level (error, warning, info, debug) and the message; the page SHALL keep the latest 1 000 lines and offer Pause, Resume and Clear.
6. IF the device is offline or disconnects, THEN the page SHALL say so and continue when it reconnects, without reloading.
7. IF the device writes more than 50 lines per second, THEN it SHALL drop the excess and the page SHALL show how many lines were dropped.
8. IF the viewer isn't an admin, THEN the service SHALL neither show the Live log button nor serve the page or its stream (404, as for other admin pages, 010 R6).

## Non-functional requirements
- **NFR1 (display first):** Sending live log lines SHALL NOT make the panel stutter or slow screen updates (001 NFR); the device sends them at the lowest priority.
- **NFR2 (privacy):** Live log lines SHALL never contain Wi-Fi passwords, the device token or sign-in data (005 R7.3).
- **NFR3 (safety):** No panel timing setting SHALL be able to make the device unreachable: the connection to the service doesn't depend on the panel (R1.5 covers a crashing setting).

## Out of scope
- Storing or searching the live log (007 R5.2 keeps the stored log).
- Live log for owners and members; changing panel timing for them.
- Other driver options (colour depth, refresh rate, brightness curve).

## Open questions
- [x] Who can change panel timing? → Admins only (owner, 2026-12-18).
- [x] Who can watch the live log? → Admins only (owner, 2026-12-18).

## Changelog
- 2026-12-18 — Draft created.
- 2026-12-18 — R1.7 (older firmware) dropped before approval: no device runs older firmware in production. Live log confirmed admins only.
- 2026-12-18 — Approved.
- 2026-12-18 — Design note, wording unchanged: R1.5's "restarts" are read as crashes (panic or watchdog), as in 008 R3.1, so unplugging never reverts panel timing (design "Spec notes").
- 2026-12-18 — R1.5 reworded: only crashes count toward the revert, not power cuts (owner).
