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
  - Bench sheet: `firmware/test/manual/network.md`
  - Glue 2026-12-10 (compiles, untested on hardware): WebSocket over the ESP-IDF transport with the CA bundle, Bearer token, every message of arch §6 (`src/net.cpp`); token in NVS.
  - Verify: on hardware against a local service: pairing end to end; screen arrives < 2 s
    after `screen.put` (timestamp log); revoked token → pairing code again.

- [ ] **T2 — Wi-Fi state machine and saved networks**
  - Covers: R2.1, R2.2, R3.1, R3.2, NFR1
  - Depends on: T1
  - Do: states per design diagram; up to 8 saved networks in NVS; strongest-first; AP+STA
    background retry; timers injected for testing.
  - Progress 2026-12-10: saved networks (8, unused longest dropped),
    strongest-first choice and the Connecting/Online/Setup machine with its timers in
    `firmware/lib/net/wifi.*` (`test/test_wifi_sm`). **Remaining:** the radio glue (scan,
    AP+STA, NVS), hardware check.
  - Bench sheet: `firmware/test/manual/network.md`
  - Glue 2026-12-10 (compiles, untested on hardware): scan, strongest-first join, AP+STA background retry when the page is idle (`src/net.cpp`).
  - Verify: `firmware/test/test_wifi_sm` (native): no network 2 min → Setup; network back
    + portal idle → Online. Hardware: router off 10 min → back online < 5 min after it returns.

- [ ] **T3 — Captive setup portal**
  - Covers: R1.1–R1.9, NFR3
  - Depends on: T2
  - Do: AP `radar-XXXX` with random 8-digit password; panel QR + text; DNS catch-all;
    OS probe URLs; portal page (scan list, hidden SSID); join test with result on page +
    panel; success page with service link; panel QR of link for 60 s.
  - Progress 2026-12-10: AP name, 8-digit password, Wi-Fi QR (escaping,
    version 3 at 2×, 3 px lit margin) and the service-link QR in `firmware/lib/setup`
    (`test/test_setup_screen`); the drawn QR was decoded with a QR reader (jsQR). Portal page
    `lib/setup/src/portal_page.h` with its `/scan`, `/join`, `/status` contract, tried on a
    phone-sized browser against a mock (wrong password, success). **Remaining:** web/DNS
    server glue, phone checklist.
  - Bench sheet: `firmware/test/manual/portal.md`
  - Glue 2026-12-10 (compiles, untested on hardware): AP, DNS catch-all, probe-URL redirects, `/scan` `/join` `/status`, wrong-password detection from the disconnect reason, page kept 60 s after success (`src/portal.cpp`).
  - Verify: manual checklist `firmware/test/manual/portal.md` on one iPhone and one
    Android phone (auto-open, wrong password, success, link opens service).

- [ ] **T4 — Forcing setup mode**
  - Covers: R3.3–R3.5
  - Depends on: T2
  - Do: boot-burst counter (3 boots < 30 s); BOOT (GPIO 0) hold 5 s with countdown;
    `override` with 10-min idle timeout; handle `cmd setup`.
  - Progress 2026-12-10: boot-burst counter and BOOT hold with countdown in
    `firmware/lib/net/triggers.*` (`test/test_boot_burst`); forced setup's 10-minute idle exit
    in `test/test_wifi_sm`. **Remaining:** NVS/GPIO glue, hardware check.
  - Bench sheet: `firmware/test/manual/network.md`
  - Glue 2026-12-10 (compiles, untested on hardware): boot-burst counter in NVS, BOOT on GPIO 0 sampled every 50 ms, `cmd setup_mode` (`src/health.cpp`, `src/net.cpp`).
  - Verify: `firmware/test/test_boot_burst` (native); hardware: unplug ×3, BOOT hold,
    remote command, each returns to normal after 10 min idle.

- [ ] **T5 — Config, saved-network sync and offline behaviour**
  - Covers: R2.3, R4.5, R5.1–R5.4, NFR2
  - Depends on: T1, 007/T5
  - Do: apply `config` (incl. Wi-Fi list merge); persist config + screens to LittleFS and
    load at boot; backoff 1 s → 5 min; never enter Setup when only the service is down;
    amber/red indicator dot.
  - Progress 2026-12-10: service-list merge (`wifi::merge`), backoff
    (`test/test_backoff`) and the offline dot (`display::offlineDot`, `test/test_scroll`).
    **Remaining:** LittleFS persistence and the network glue.
  - Bench sheet: `firmware/test/manual/network.md`
  - Glue 2026-12-10 (compiles, untested on hardware): config applied and stored, Wi-Fi list merged, offline dot amber/red from a DNS check, backoff (`src/net.cpp`).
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
  - Bench sheet: `firmware/test/manual/network.md`
  - Glue 2026-12-10 (compiles, untested on hardware): SNTP with the config's `tz_posix`, the service's `server_time` as fallback.
  - Verify: DST switch for Europe/Brussels checked against glibc in
    `service/test/settings/tz.test.ts` (the firmware only hands the rule to its C library);
    status screen shows correct local time.

- [ ] **T7 — Usability check**
  - Covers: NFR4
  - Depends on: T3, T4
  - Do: a non-technical person sets up Wi-Fi using only the panel's instructions.
  - Bench sheet: `firmware/test/manual/usability.md`
  - Verify: done in < 5 minutes; notes recorded in `firmware/test/manual/usability.md`.

- [ ] **T8 — Serial log**
  - Covers: R7.1–R7.4
  - Depends on: T1
  - Do: `lib/diag` turns two snapshots of the device state into log lines; the health task
    snapshots `app` every 100 ms and prints the changes; events (config, screens, commands,
    update failures, join attempts) log directly.
  - Test: `firmware/test/test_diag` (native) — one line per change, nothing when unchanged,
    no password unless the bench flag is set.
  - Verify: on the board, the serial monitor shows setup, joining, pairing and online.

- [ ] **T9 — Show the Wi-Fi password while typing** *(owner request from the bench, 2026-12-10; built with the Dusk restyle)*
  - Covers: NFR4 (typos in a hidden field are the likeliest setup failure)
  - Do: a "Show password" checkbox or eye button next to the password field in
    `firmware/lib/setup/src/portal_page.h`, toggling `type="password"` ↔ `text`. Off by default.
  - Verify: on the bench phone, the password can be revealed, then hidden again, before joining.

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
| NFR4 | T7, T9 |
| R7.1–R7.4 | T8 |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-10 — Device logic written and tested natively ahead of the board (see Progress notes).
- 2026-12-10 — Bench sheets added (`firmware/test/manual/`); setup, join-result, link-QR and countdown screens drawn and golden-tested (`test/test_device_screens`). T6's native test is the service's glibc check.
- 2026-12-10 — Hardware glue written (see Glue notes). A device with no saved network now starts setup at once (R1.1) instead of after 2 minutes; setup ends only on an actual rejoin (review fix).
- 2026-12-10 — T8 (serial log, R7) added.
- 2026-12-10 — T9 (show the Wi-Fi password in the portal) noted for later.
