# 011 Device diagnostics — Tasks

Status: Approved
Design: ./design.md (Approved)

Approved by the owner with the requirements and design on 2026-12-18. T1–T3 are the
service, T4 the emulator, T5–T7 the firmware; T8 is the bench check on the real panel.

- [x] **T1 — Panel timing in the configuration, admins only**
  - Covers: R1.1, R1.2, R1.6, NFR3
  - Do: `PanelSettings` in `settings/schema.ts` (admin-only meta), `panel` in
    `deviceConfig()`; `withoutAdminOnly` / `keepAdminOnly` and number selects in
    `settings/form.ts`; settings page, save, conflict, history and restore in
    `web/routes.ts` use them for non-admins.
  - Verify: `test/settings/form.test.ts` (R1.1, R1.2 cases);
    `test/settings/panel.int.test.ts` (admin form and save → `config.panel`; owner and
    member see no panel section, a forged `panel.*` save and a restore keep the values;
    history shows the change and restores it — R1.1, R1.2, R1.3 service side, R1.6).

- [x] **T2 — Live log protocol and hub**
  - Covers: R2.2, R2.3, R2.4, R2.6
  - Depends on: —
  - Do: `log.live` and `Log.live/dropped` in `protocol/messages.ts`; `status/livelog.ts`
    `LiveLog`; `DeviceHealth` skips live entries; arch §6 table.
  - Verify: `test/status/livelog.test.ts` (first viewer asks, renews every 10 s, stops
    renewing after the last, asks again on reconnect, state events, lines forwarded —
    R2.2, R2.3, R2.6); `test/protocol.test.ts` (live log message parses — R2.2).

- [x] **T3 — Live log page and stream**
  - Covers: R2.1, R2.2, R2.4, R2.5, R2.6, R2.7, R2.8, NFR2
  - Depends on: T2
  - Do: `GET /d/:id/log/live` and `/stream` (SSE, admin-only, 404 otherwise), Live log
    button on the device page, `web-client/livelog.ts` (1 000 lines, Pause/Resume/Clear,
    status line, dropped total), CSS.
  - Verify: `test/status/livelog.int.test.ts` (FakeDevice lines reach the stream within
    2 s and aren't stored; offline/online states; owner, member and signed-out get 404 or
    sign-in and no button — R2.1, R2.2, R2.4, R2.6, R2.8).

- [x] **T4 — Emulator streams its log**
  - Covers: R2.2, R2.3, R2.5, R2.6, R2.7 (without hardware)
  - Depends on: T3
  - Do: `shared/livelog.ts` `Stream`; `emulator/client.ts` handles `log.live`, mirrors its
    log lines, more of them; ignores `panel`.
  - Verify: `test/shared/livelog.test.ts` (R2.3, R2.7); `test/emulator/emulator.int.test.ts`
    "streams its log to the live log page" (lines appear, Pause/Resume/Clear, offline
    notice and resumption without reload — R2.1, R2.5, R2.6).

- [x] **T5 — Firmware: panel timing from the configuration**
  - Covers: R1.3, R1.4, R1.5, NFR3
  - Do: `devconfig::Panel` (parse, auto blanking, describe); `panel::begin(Panel)` and
    re-init in the display task (defaults in safe mode); `main.cpp` order storage →
    atBoot → panel; boot note names the panel values on a revert.
  - Verify: `firmware/test/test_devconfig` (panel parse, defaults, clamping, auto blanking,
    describe — R1.1, R1.3, R1.5); `pio run -e lolin_s3` builds.

- [x] **T6 — Firmware: live log**
  - Covers: R2.2, R2.3, R2.7, NFR1, NFR2
  - Do: `lib/livelog` `Stream`; `protocol` `log.live` + `liveLog()`; levels and mirror in
    `slog.cpp` (state lines without the setup password); send in `net.cpp` after the
    outbox, ≤ 1 batch / 200 ms; some lines to warn/error.
  - Verify: `firmware/test/test_livelog` (R2.2, R2.3, R2.7, protocol JSON);
    `pio test -e native`; `pio run -e lolin_s3` builds.

- [x] **T7 — Firmware 0.3.0, specs and manual checks**
  - Covers: R1.3–R1.5, R2 (bench), NFR1
  - Do: `FW_VERSION` 0.3.0; `firmware/test/manual/display.md` section for 011; product
    feature table, plan milestone.
  - Verify: review; `pio run -e lolin_s3`.

- [ ] **T8 — Bench check on the real panel** (owner)
  - Covers: R1.3, R1.4, R1.5, R2.2, R2.7, NFR1
  - Do: `firmware/test/manual/display.md` "Panel timing and live log (011)".
  - Verify: the manual checklist, results noted in `BOARD.md`.

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1 | T1, T5 |
| R1.2 | T1 |
| R1.3 | T1, T5, T8 |
| R1.4 | T5, T8 |
| R1.5 | T5, T8 |
| R1.6 | T1 |
| R2.1 | T3, T4 |
| R2.2 | T2, T3, T4, T6, T8 |
| R2.3 | T2, T4, T6 |
| R2.4 | T2, T3 |
| R2.5 | T3, T4 |
| R2.6 | T2, T3, T4 |
| R2.7 | T3, T4, T6, T8 |
| R2.8 | T3 |
| NFR1 | T6, T8 |
| NFR2 | T3, T6 |
| NFR3 | T1, T5 |

## Changelog
- 2026-12-18 — Created; approved by the owner with the requirements and design (go-ahead of 2026-12-18).
- 2026-12-18 — T1–T7 done: service suite 361 tests, firmware native 88 tests, `lolin_s3` and `lolin_s3_test` build. T8 (bench) is the owner's.
