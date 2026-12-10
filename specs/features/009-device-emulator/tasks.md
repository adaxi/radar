# 009 Device emulator — Tasks

Status: Approved
Design: ./design.md (Approved)

- [x] **T1 — Shared rotation module and scenarios**
  - Covers: R2.2, NFR1
  - Depends on: 007/T4
  - Do: `src/shared/rotation.ts` (pure, injected clock); scenario format and files in
    `testdata/rotation/` covering arch §5 cases.
  - Verify: `test/shared/rotation.test.ts` runs every scenario file.

- [x] **T2 — Browser build and token subprotocol**
  - Covers: R1.1, NFR2
  - Depends on: T1
  - Do: `tsconfig.web.json` → `dist/web/`; serve with content-hash URLs; gateway accepts
    `token.<t>` subprotocol and answers `radar.v1`; Dockerfile and CI build web assets.
  - Verify: `test/gateway/pairing.int.test.ts` case for subprotocol auth; built modules load
    in Playwright without console errors.

- [x] **T3 — Emulator page: connect, store, draw, rotate**
  - Covers: R1.1–R1.5, R2.1–R2.5
  - Depends on: T2
  - Do: `/emulator` (admin), protocol client with localStorage id/token, screen store,
    `DecompressionStream` decoding, canvas renderer with LED mask, transitions, scroll,
    brightness/night, device-drawn pairing/status/offline screens.
  - Verify: Playwright `test/emulator/emulator.int.test.ts`: pairing code → claim → hello
    pixels on canvas; reload keeps device; forget → new code; two contexts = two devices.

- [x] **T4 — Inspector, controls and status reports**
  - Covers: R3.1–R3.3
  - Depends on: T3
  - Do: inspector list; Next / Pause / Disconnect / Speed / Forget; `status` every 60 s.
  - Verify: Playwright: Next changes current screen id; Disconnect → device offline on the
    dashboard and offline dot drawn; status `fw` starts with `emulator-` in the device page.

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1–R1.5 | T3 (T2 for auth) |
| R2.1, R2.3–R2.5 | T3 |
| R2.2 | T1, T3 |
| R3.1–R3.3 | T4 |
| R4.1 | T3 |
| NFR1 | T1 |
| NFR2 | T2 |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — T1–T4 done: 9 rotation scenarios in `testdata/rotation/`; `test/emulator/emulator.int.test.ts` (Playwright) and a subprotocol test in `test/gateway/pairing.int.test.ts`. Checked by hand: pairing, hello screen, offline dot, automatic reconnect after a service restart.
- 2026-12-10 — Status screen: reason line moved to y=34 so it no longer overlaps the big line; matches the firmware.
- 2026-12-10 — Emulator shows setup mode (on `setup_mode` or a held "Hold BOOT" button), the BOOT countdown and update progress, with the firmware's layouts. The setup QR is a marked placeholder: adding a QR encoder package needs the owner's go-ahead.
- 2026-12-10 — Setup QR is real now (owner approved the `uqr` package, MIT, no dependencies): same payload, ECC M and layout as the firmware; served as `/static/uqr.mjs` through an import map. Checked with a QR reader.
