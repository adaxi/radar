# 008 Remote updates & new screens — Tasks

Status: Approved
Design: ./design.md (Approved)

- [x] **T1 — Signing tool and firmware upload**
  - Covers: R1.1, NFR1
  - Depends on: 007/T3
  - Do: `tools/sign-firmware` (keygen + sign SHA-256 with Ed25519); upload page (admin
    only) that verifies against `RADAR_FW_PUBKEY`; `firmware_releases` + `/data/firmware`.
  - Verify: `tools/test/sign.test.ts`; `test/firmware/upload.int.test.ts` (bad signature
    rejected, good one listed).
  - Done 2026-12-09: `service/tools/sign-firmware.ts` (keygen refuses to overwrite a key);
    `test/firmware/sign.test.ts`, `test/firmware/upload.int.test.ts`. Uploads are disabled
    with a message when `RADAR_FW_PUBKEY` isn't set; images over 3 MB are refused.

- [ ] **T2 — OTA flow**
  - Covers: R1.2–R1.6, NFR2, NFR3
  - Depends on: T1, 005/T1
  - Do: service: per-device target version (any user), `cmd ota`, authenticated download,
    progress/result display. Firmware: `ota` task, update window, urgent flag, streaming
    write, SHA-256 + Ed25519 verify, report progress.
  - Progress 2026-12-10: service half done — target version per device (any user), `ota`
    command (re-sent on reconnect while pending), token-only download, progress, installed /
    failed / rolled-back states on the device page, update window in settings; the
    emulator performs a pretend install. Tests: `test/firmware/rollout.int.test.ts`,
    emulator test. Firmware logic 2026-12-10: `cmd ota` parsing, size + SHA-256 + Ed25519
    check (Monocypher, vendored) against `testdata/firmware/` written by
    `service/tools/export-firmware-fixtures.ts` with the release signing code, update window
    (`firmware/lib/ota`, `test/test_ota`). **Remaining:** download/hash/flash glue, hardware.
  - Bench sheet: `firmware/test/manual/updates.md`
  - Glue 2026-12-10 (compiles, untested on hardware): `src/updater.cpp`: waits for the window unless urgent, downloads with the token (esp_http_client, CA bundle), SHA-256 while writing the inactive slot, `ota::verify`, switch and reboot; progress every 10 %.
  - Verify: `test/firmware/rollout.int.test.ts` with fake-device; hardware: install now
    < 15 min; corrupted image rejected; power pulled mid-download → old firmware runs.

- [ ] **T3 — Rollback guarantee**
  - Covers: R2.1–R2.4
  - Depends on: T2
  - Do: enable app rollback; mark valid after first service reply; 10-min deadline;
    report `rolled_back_from`; CI runs 005 native tests on every firmware build.
  - Progress 2026-12-10: decision logic in `firmware/lib/ota`
    (`ota::checkImage`, `test/test_ota`). **Remaining:** esp_ota_* glue, hardware checks.
  - Bench sheet: `firmware/test/manual/updates.md`
  - Glue 2026-12-10 (compiles, untested on hardware): pending image marked valid after `hello.ok`, rolled back after 10 min; `rolled_back_from` sent once.
  - Verify: hardware: (a) build with wrong service URL → rolls back within 10 min;
    (b) build that panics at boot → rolls back; service shows red notice.

- [ ] **T4 — Safe mode for bad configuration**
  - Covers: R3.1–R3.3
  - Depends on: T3, 005/T5
  - Do: crash counter; `config.pending` / `config.good`; revert after 3 crashes; safe mode
    after 6.
  - Progress 2026-12-10: crash counter → revert after 3, safe mode after 6, reset after
    5 min (`ota::onBoot`, `test/test_ota`). **Remaining:** NVS/RTC glue, safe-mode screen.
  - Bench sheet: `firmware/test/manual/updates.md`
  - Glue 2026-12-10 (compiles, untested on hardware): crash counter at boot, revert/safe mode reported in the device log; bench build serial commands `crashcfg` and `crashall`.
  - Verify: `firmware/test/test_ota` (native); hardware: config that triggers a
    deliberate crash (test-only flag) → reverts; still crashing → safe mode, OTA still works.

- [x] **T5 — Screen-type gating and capabilities**
  - Covers: R4.1–R4.4
  - Depends on: 007/T4, 007/T5
  - Do: `minFirmware` + `caps` check in settings; disabled toggle with reason; build
    errors logged and screen omitted.
  - Verify: `test/screens/gating.int.test.ts` (old firmware can't enable; failing type
    doesn't affect others); adding a dummy type shows its settings with no other changes.

- [x] **T6 — Asset store and admin**
  - Covers: R5.1–R5.3
  - Depends on: 007/T4
  - Do: `assets` table + files; admin page to upload/replace by key; weekly refresh of
    auto-fetched assets, uploaded ones never overwritten.
  - Verify: `test/assets/assets.int.test.ts` (upload replaces, refresh skips uploaded,
    next build uses new logo).

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1 | T1 |
| R1.2–R1.6 | T2 |
| R2.1–R2.4 | T3 |
| R3.1–R3.3 | T4 |
| R4.1–R4.4 | T5 |
| R5.1–R5.3 | T6 |
| NFR1 | T1, T2 |
| NFR2, NFR3 | T2 |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — T1 done.
- 2026-12-09 — Done in M3; checked live in the emulator with real data.
- 2026-12-10 — Device logic written and tested natively ahead of the board (see Progress notes).
- 2026-12-10 — Bench sheet `firmware/test/manual/updates.md`; update-progress and safe-mode screens golden-tested.
- 2026-12-10 — Hardware glue written (see Glue notes). Safe mode stores a new config and restarts to try it instead of applying it in place, so a config the service re-sends can't crash safe mode too.
