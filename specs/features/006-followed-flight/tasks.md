# 006 Followed flight — Tasks

Status: Approved
Design: ./design.md (Approved)

- [x] **T0 — Verify followed-flight sources**
  - Covers: NFR1 (design prerequisite)
  - Do: confirm adsb.fi callsign endpoint and adsbdb airline (IATA → ICAO) lookup;
    decide on the optional schedule provider (open question in design) and, if yes, check
    its free quota.
  - Verify: fixtures in `service/test/fixtures/followed/` incl. one recorded full flight
    timeline; decision recorded in design.
  - Progress 2026-12-09: endpoints confirmed, fixtures recorded (specs/sources.md).
    **Remaining:** owner decision on the schedule provider. The full-flight timeline
    recording moves to T2.

- [x] **T1 — Entering and validating a followed flight**
  - Covers: R1.1–R1.5
  - Depends on: T0, 007/T5
  - Do: settings list (max 3), IATA → ICAO callsign mapping with built-in fallback table,
    "not found yet" warning, `followed_flights` rows.
  - Verify: `test/screens/followed/entry.int.test.ts` (4th flight rejected, unknown flight
    saved with warning, survives restart).

- [x] **T2 — State machine and polling**
  - Covers: R2.2, R4.1–R4.4, R5.1, R5.2, NFR2
  - Depends on: T1
  - Do: states per design; active window (lead time or 00:00); landed heuristics;
    expiry deletes row; polling 30 s airborne / 5 min otherwise, per-callsign only.
  - Verify: `test/screens/followed/state.test.ts` replaying the recorded timeline plus
    synthetic cases (ocean gap, never seen, diversion) with a fake clock.

- [x] **T3 — Followed flight screen**
  - Covers: R2.1, R2.3–R2.6, R5.3
  - Depends on: T2
  - Do: layout with ★ marker and magenta accent; progress bar from great-circle distance;
    times only when available; `stale_style` and 5-min expiry.
  - Verify: golden images per state (waiting, airborne, landed, stale, with/without times).

- [x] **T4 — Rotation integration**
  - Covers: R3.1–R3.3
  - Depends on: T3, 002/T2
  - Do: `with_priority = true`; `flights` type skips the followed callsign.
  - Verify: `test/screens/followed/rotation.int.test.ts` (followed aircraft in watch area
    → only the followed screen pushed); firmware rotation tests (001/T3) cover the cycle.

- [x] **T5 — Takeoff and landing events**
  - Covers: R6.1–R6.4
  - Depends on: T2, T3, 001/T3
  - Do: emit one `event` screen per transition with banner; duration from settings;
    device drops events during night-off.
  - Verify: replay test asserts exactly one takeoff and one landing event;
    `firmware/test/test_rotation` case for event during night-off.

- [x] **T6 — Optional schedule times (AeroDataBox)**
  - Covers: R2.4, R4.1, NFR1
  - Depends on: T2, T3
  - Do: `RADAR_AERODATABOX_KEY`; schedule client with bucketed cache and 6 h back-off;
    active window from departure − `lead_h`; times, delay and cancelled on the screen;
    route from the schedule when adsbdb has none.
  - Verify: `test/followed/schedule.test.ts` (parsing, leg choice, call budget, back-off,
    no key → no calls), golden images with times, delayed and cancelled.

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1–R1.5 | T1 |
| R2.1, R2.3–R2.6 | T3 (R2.4 times: T6) |
| R2.2 | T2 |
| R3.1–R3.3 | T4 |
| R4.1–R4.4 | T2 (R4.1 lead time: T6) |
| R5.1, R5.2 | T2 |
| R5.3 | T3 |
| R6.1–R6.4 | T5 |
| NFR1 | T0 |
| NFR2 | T2 |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — T0–T5 done without a schedule provider (no owner decision; times omitted, ETA from distance and speed). Tests: `test/followed/*`. The recorded real-flight timeline is replaced by a scripted one.
- 2026-12-10 — T6 added: owner chose the optional AeroDataBox key. Done.
- 2026-12-10 — T6: real answer recorded (`aerodatabox-SN2093-recorded.json`); it showed SN2093 flies as BEL2AH, so tracking now uses the schedule's callsign.
