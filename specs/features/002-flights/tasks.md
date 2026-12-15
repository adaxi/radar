# 002 Flight info — Tasks

Status: Approved
Design: ./design.md (Approved)

- [x] **T0 — Verify flight data sources and logo source**
  - Covers: NFR2 (design prerequisite, arch §10)
  - Do: check current endpoints, rate limits and terms of airplanes.live, adsb.lol,
    adsbdb; record sample responses as fixtures; pick an airline logo collection with a
    licence that allows this use (or decide on uploads only).
  - Verify: `service/test/fixtures/flights/` committed; findings + licence in
    `specs/sources.md`; design updated if anything changed.
  - Done 2026-12-09: sources verified, fixtures recorded, design switched to adsb.fi;
    owner chose the `Jxck-S/airline-logos` set (sources.md).

- [x] **T1 — Provider clients with cache, rate limit and fallback**
  - Covers: R1.2, R5.1, NFR2, NFR3
  - Depends on: T0, 007/T4
  - Do: `providers/adsb` (adsb.fi primary, adsb.lol fallback at 3-min interval) behind one interface;
    global token bucket; backoff 20 s → 5 min after 3 failures; `Retry-After`; shared
    query for overlapping watch areas.
  - Verify: `test/providers/adsb.test.ts` against a fake server (rate limit respected,
    fallback used during backoff, overlapping areas → one request).

- [x] **T2 — Polling, filtering, freshness**
  - Covers: R1.1, R1.3–R1.5, R3.1
  - Depends on: T1
  - Do: per-device watch circle, ground/altitude filters, haversine sort, `expires_at`,
    immediate `screen.del` when an aircraft leaves; settings schema.
  - Verify: `test/screens/flights/filter.test.ts` with fixtures (ground dropped, altitude
    band, nearest first, leave → delete).

- [x] **T3 — Route and airline enrichment**
  - Covers: R2.1–R2.4, R4.1, R4.2
  - Depends on: T1
  - Do: adsbdb callsign lookup cached to local midnight; flight-number mapping; ICAO type
    → display-name table; degrade gracefully when lookups fail.
  - Verify: `test/screens/flights/enrich.test.ts` (cache hit, `BEL2093` → `SN2093`, route
    down → screen still built).

- [x] **T4 — Flight screen rendering**
  - Covers: R2.5–R2.7, R3.2, NFR1
  - Depends on: T2, T3
  - Do: layout per design; units; omit unknown fields; priority dropping; scroll fallback
    for the first three fields; re-render each poll.
  - Verify: golden images `test/screens/flights/__golden__/` (full, no route, long airline
    name, imperial units); push latency test with fake-device (≤ 12 s from fixture change).

- [x] **T5 — Airline logos**
  - Covers: R6.1–R6.5
  - Depends on: T4, 008/T6
  - Do: logo lookup order (uploaded → fetched from Jxck-S/airline-logos → text); fit to 24×24 with `sharp`;
    RGB565 quantise; negative cache 1 h.
  - Verify: `test/screens/flights/logo.test.ts` (aspect kept, fallback text, failing URL
    retried only after 1 h); golden image with logo.

- [x] **T6 — City and airline names (layout A)**
  - Covers: R2.7–R2.11
  - Depends on: T4, 001/T4 (scrolling on the panel)
  - Do: read `municipality` for origin and destination in `providers/adsbdb.ts`; layout A in
    `screens/flights.ts`; names wider than their line become a scrolling layer; accents
    folded before drawing.
  - Verify: `test/screens/flights.test.ts`: goldens for short names, long names (scrolling
    layers, base line empty) and accented names; at most 4 layers; route without cities
    shows codes only. Emulator check; on the panel, the scroll of a long name.

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1, R1.3–R1.5 | T2 |
| R1.2 | T1 |
| R2.1–R2.4 | T3 |
| R2.5–R2.7 | T4 (R2.7 also T6) |
| R2.8–R2.11 | T6 |
| R3.1 | T2 |
| R3.2 | T4 |
| R4.1, R4.2 | T3 |
| R5.1 | T1 |
| R6.1–R6.5 | T5 |
| NFR1 | T4 |
| NFR2 | T0, T1 |
| NFR3 | T1 |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — Done in M3; checked live in the emulator with real data.
- 2026-12-15 — T6 added for layout A (R2.8–R2.11).
- 2026-12-15 — T6 done: `test/screens/flights.test.ts` (4 new tests, goldens updated, `flight-long-names` added); scroll checked in the emulator. Still to see on the panel: a long name scrolling (with 001/T4).
