# 003 Weather — Tasks

Status: Approved
Design: ./design.md (Approved)

- [x] **T1 — Open-Meteo provider and refresh**
  - Covers: R2.1, R2.2, NFR2
  - Depends on: 007/T4
  - Do: `providers/openMeteo`; cache key rounded to 0.01°; refresh interval from settings;
    `expires_at = fetched + 1 h`; settings schema.
  - Verify: `test/providers/openMeteo.test.ts` (URL, rounding, shared call for nearby
    devices); provider down 1 h → screen expires.

- [x] **T2 — Weather screen rendering**
  - Covers: R1.1, NFR1
  - Depends on: T1
  - Do: big temperature, unit conversion, colour thresholds, optional label.
  - Verify: golden images (−3 °C blue, 18 °C white, 31 °C orange, °F); temperature is
    the tallest element (asserted from layout boxes).

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1 | T2 |
| R2.1, R2.2 | T1 |
| NFR1 | T2 |
| NFR2 | T1 |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — Done in M3; checked live in the emulator with real data.
