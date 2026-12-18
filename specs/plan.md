# radar — Build plan

Status: Approved
Last updated: 2026-12-18

The order in which feature tasks are built. Task ids are `<feature>/T<n>`, e.g. `007/T3`
= task T3 in `features/007-radar-service/tasks.md`. Each milestone ends with something
that runs end to end.

## M0 — Verify & scaffold
Check the assumptions the design rests on, and set up the repository.

| Task | What |
|------|------|
| 001/T0 | Confirm the exact board (flash, PSRAM, pins) |
| 002/T0, 004/T0, 006/T0 | Verify data sources, limits, terms; pick airline logo source |
| 007/T1 | Service skeleton: TypeScript, Fastify, Docker, MySQL, migrations, `/healthz` |
| 001/T1 | Firmware skeleton: PlatformIO project, partition table, boot screen on the panel |

**Done when:** `docker compose up` gives a healthy service; the panel shows the boot screen.

## M1 — Walking skeleton
A paired device shows a screen built by the service.

| Task | What |
|------|------|
| 007/T2 | Protocol types + device gateway + pairing |
| 007/T3 | Sign-in, device list, add device by pairing code |
| 007/T4 | Render library + screen store + push (test screen) |
| 005/T1 | Firmware: WebSocket client, `hello`, pairing, token in NVS (dev Wi-Fi via build flag) |
| 001/T2 | Firmware: screen store, layer decoding, draw a received screen |

**Done when:** a fresh device shows a pairing code; entering it in the service makes the
panel show a "Hello" screen rendered by the service.

**Status 2026-12-09:** service side done (007/T2–T4) and proven with the fake device.
005/T1 and 001/T2 wait for the board. From M2, 007/T5, 007/T11, 008/T1 and 009 are done too. From M4, 007/T7–T10 are done.

## M2 — Never lose the device
Everything needed before the device can leave the owner's hands.

| Task | What |
|------|------|
| 005/T2–T6 | Wi-Fi state machine, captive portal, forcing setup mode, offline behaviour, time |
| 008/T1–T4 | Firmware signing, OTA with rollback, safe mode |
| 001/T3–T6 | Rotation, transitions, brightness/night, watchdog |
| 007/T5 | Config documents + generated forms |
| 007/T11 | Time zone dropdown, map location picker |
| 009/T1–T4 | Device emulator in the browser (no board needed) |

**Done when:** an OTA that never reaches the service rolls back on its own; the device
survives router off/on and moving to a new network with only a phone.

## M3 — Screens
| Task | What |
|------|------|
| 003/T1–T2 | Weather (simplest, proves the screen-type pipeline) |
| 004/T1–T3 | Crypto |
| 002/T1–T5 | Nearby flights |
| 006/T1–T5 | Followed flights |
| 008/T5–T6 | Screen-type gating, asset admin |

**Done when:** all screens rotate on the bench device with live data.

## M4 — Remote management polish
| Task | What |
|------|------|
| 007/T7–T10 | Config history/revert, status + logs, preview, commands |

## M5 — Soak & handover
| Task | What |
|------|------|
| 001/T7 | 30-day soak on the bench device |
| 005/T7 | Usability check: a non-technical person sets up Wi-Fi from the panel |
| — | Pair at home, hand over, share the device with the recipient's email address (010 R9) |

## M6 — Accounts
Personal accounts with sign-in by email (010). Can run before or after M5.

| Task | What |
|------|------|
| 010/T1–T5 | Migration 0011, email addresses, limiter, Scaleway TEM mailer, monthly budget, Turnstile |
| 010/T6 | Sign-in by emailed link, accounts and sessions |
| 010/T7–T10 | Device ownership, sharing, account removal, admin pages |
| 010/T11–T12 | Phone check, deployment docs, deploy to radar.adaxisoft.be |

**Done when:** on radar.adaxisoft.be the owner signs in by email and finds the board in
their account, and a second account can be given a shared device.

## M7 — Device diagnostics
Panel timing from the settings and a live log in the browser, for admins (011). Can run
after M6.

| Task | What |
|------|------|
| 011/T1–T4 | Admin-only panel timing settings; live log protocol, page and stream; emulator streams its log |
| 011/T5–T7 | Firmware: panel driver from the config with crash revert, live log, 0.3.0 |
| 011/T8 | Bench check on the real panel |

**Done when:** on the bench an admin changes the panel clock from the settings and watches
the device's log live in the browser, without a USB cable.

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-12 — M6 (accounts, 010) added.
- 2026-12-12 — M5 handover: share the device by email (010 R9) instead of giving a device secret.
- 2026-12-12 — Removed the shared-secret model from the text; only accounts (010) are described.
- 2026-12-18 — M7 (device diagnostics, 011) added.
