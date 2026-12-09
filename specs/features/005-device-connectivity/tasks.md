# 005 Device setup & connectivity — Tasks

Status: Approved
Design: ./design.md (Approved)

- [ ] **T1 — Service link and pairing (firmware)**
  - Covers: R4.1–R4.4, R4.6
  - Depends on: 001/T1, 007/T2
  - Do: `net` task with WSS client + CA bundle; `hello`; show pairing code; store token in
    encrypted NVS; handle `screen.put/del`. Wi-Fi from a dev build flag for now.
  - Progress 2026-12-10: message parsing and building done (`firmware/lib/protocol`, tested
    in `test/test_screens` against the service's own samples). **Remaining:** Wi-Fi + WSS
    client, NVS token, hardware check.
  - Verify: on hardware against a local service: pairing end to end; screen arrives < 2 s
    after `screen.put` (timestamp log); revoked token → pairing code again.

- [ ] **T2 — Wi-Fi state machine and saved networks**
  - Covers: R2.1, R2.2, R3.1, R3.2, NFR1
  - Depends on: T1
  - Do: states per design diagram; up to 8 saved networks in NVS; strongest-first; AP+STA
    background retry; timers injected for testing.
  - Verify: `firmware/test/test_wifi_sm` (native): no network 2 min → Setup; network back
    + portal idle → Online. Hardware: router off 10 min → back online < 5 min after it returns.

- [ ] **T3 — Captive setup portal**
  - Covers: R1.1–R1.9, NFR3
  - Depends on: T2
  - Do: AP `radar-XXXX` with random 8-digit password; panel QR + text; DNS catch-all;
    OS probe URLs; portal page (scan list, hidden SSID); join test with result on page +
    panel; success page with service link; panel QR of link for 60 s.
  - Verify: manual checklist `firmware/test/manual/portal.md` on one iPhone and one
    Android phone (auto-open, wrong password, success, link opens service).

- [ ] **T4 — Forcing setup mode**
  - Covers: R3.3–R3.5
  - Depends on: T2
  - Do: boot-burst counter (3 boots < 30 s); BOOT (GPIO 0) hold 5 s with countdown;
    `override` with 10-min idle timeout; handle `cmd setup`.
  - Verify: `firmware/test/test_boot_burst` (native); hardware: unplug ×3, BOOT hold,
    remote command, each returns to normal after 10 min idle.

- [ ] **T5 — Config, saved-network sync and offline behaviour**
  - Covers: R2.3, R4.5, R5.1–R5.4, NFR2
  - Depends on: T1, 007/T5
  - Do: apply `config` (incl. Wi-Fi list merge); persist config + screens to LittleFS and
    load at boot; backoff 1 s → 5 min; never enter Setup when only the service is down;
    amber/red indicator dot.
  - Verify: `firmware/test/test_backoff` (native); hardware: stop the service → screens keep
    rotating with amber dot, no setup mode; reboot offline → last screens shown; Wi-Fi
    password added in service is used after a move.

- [ ] **T6 — Time**
  - Covers: R6.1, R6.2
  - Depends on: T5
  - Do: SNTP + `Date` header fallback; POSIX TZ from config.
  - Progress 2026-12-10: service half done — the device `config` carries `tz_posix`, derived
    from the zone's real transitions (`service/src/settings/tz.ts`) and checked against
    glibc for 8 zones incl. half-hour and southern ones (`test/settings/tz.test.ts`).
    **Remaining:** SNTP + `setenv("TZ")`/`tzset()` in firmware, hardware check.
  - Verify: `firmware/test/test_tz` (native: DST switch for Europe/Brussels); status
    screen shows correct local time.

- [ ] **T7 — Usability check**
  - Covers: NFR4
  - Depends on: T3, T4
  - Do: a non-technical person sets up Wi-Fi using only the panel's instructions.
  - Verify: done in < 5 minutes; notes recorded in `firmware/test/manual/usability.md`.

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1–R1.9 | T3 |
| R2.1, R2.2 | T2 |
| R2.3 | T5 |
| R3.1, R3.2 | T2 |
| R3.3–R3.5 | T4 |
| R4.1–R4.4, R4.6 | T1 |
| R4.5 | T5 |
| R5.1–R5.4 | T5 |
| R6.1, R6.2 | T6 |
| NFR1 | T2 |
| NFR2 | T5 |
| NFR3 | T3 |
| NFR4 | T7 |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
