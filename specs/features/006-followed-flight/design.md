# 006 Followed flight — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-18

## Overview
Screen type `followed` in the service. Each followed flight is a row in
`followed_flights` (arch §7) with a small state machine driven by ADS-B sightings
of its callsign. The screen is a `normal` screen with `with_priority = true`; takeoff and
landing produce one-off `event` screens.

## Entering a flight
- **Covers:** R1
- Form: flight number (`SN2093`) + date, max 3 active per device (R1.3, R1.1, R1.2).
- Flight number → ICAO callsign: airline IATA `SN` → ICAO `BEL` via adsbdb airline lookup
  (cached; small built-in table for common airlines as fallback) → `BEL2093`. When the
  IATA code maps to several ICAO codes (`SN` → `BEL`, `DAT`), try each with
  `/v0/callsign/` and keep the first that has a route.
- Validation (R1.4): try adsbdb `/v0/callsign/BEL2093` for a known route. Not found →
  warning "Not found yet — we'll keep looking", still saved.
- Stored in MySQL → survives everything (R1.5).

## State machine

```mermaid
stateDiagram-v2
  [*] --> Waiting: saved
  Waiting --> Active: now ≥ departure − 3 h (or 00:00 on date)
  Active --> Airborne: callsign (or hex found by route, R7) seen, not on ground → TAKEOFF event
  Airborne --> Landed: on ground / low near destination / lost near destination 10 min → LANDED event
  Landed --> Expired: landed + 1 h
  Active --> Expired: date + 1 day, never seen
  Expired --> [*]: row and screen removed
```

- **Covers:** R4, R2.2, R6
- Departure time comes from the optional schedule provider (see "Schedule times"): the
  window opens `lead_h` (default 3 h) before the scheduled — or revised — departure;
  without a key or an answer it opens at 00:00 local on the date (R4.1).
- **Landed** heuristics, any of: ADS-B reports `ground`; altitude < 300 m within 15 km of
  the destination airport; contact lost < 1 500 m altitude within 30 km of destination
  for 10 minutes (R6.2).
- **Expiry** deletes the row → disappears from settings and rotation (R4.2–R4.4).

## Schedule times (optional)
- **Covers:** R2.4, R4.1, NFR1
- Owner decision 2026-12-10: AeroDataBox via RapidAPI, free "Basic" plan, enabled only when
  `RADAR_AERODATABOX_KEY` is set. Without it everything works as before.
- `GET https://aerodatabox.p.rapidapi.com/flights/number/{flight_no}/{date}` with
  `X-RapidAPI-Key` / `X-RapidAPI-Host`. 200 = array of legs, 204 = not found. The leg whose
  departure local date is the entered date is used (multi-leg flight numbers).
- Used fields: `departure`/`arrival` `scheduledTime`, `revisedTime`, `predictedTime`,
  `runwayTime` (`utc`), airport `iata`/`icao`/`location`, `status` (`Canceled`, `Delayed`…).
  When adsbdb has no route, the airports from the schedule fill in the route.
- `callSign` is the callsign the flight really uses (recorded 2026-12-10: SN2093 flew as
  `BEL2AH`, not `BEL2093`). When present, ADS-B is polled by it instead of the derived one.
- **Quota:** 400 units/month, this endpoint costs 2 → ~200 calls. Calls per followed flight
  are bounded by time buckets in the shared cache (one call per flight per bucket, all
  devices together): every 12 h until 24 h before departure, every 6 h until 4 h before
  it, then every hour until landing; none after. A flight entered 3 days ahead costs ~20 calls → about 10 followed flights a month. A 429 or
  401 pauses lookups for 6 h.
- **Display:** before departure "Departs 14:35" and "Arrives 17:10", with the delay in
  minutes when the revised time is ≥ 15 min later; "Cancelled" in red. Airborne: ETA from
  the revised/predicted arrival, else from distance and speed (as before).
- Terms: free plan is non-commercial and asks for attribution → the followed-flight
  settings credit "Flight times by AeroDataBox".

## Polling
- **Covers:** R5, NFR1, NFR2
- Airborne: adsb.fi `/api/v2/callsign/{cs}` (or `/api/v2/hex/{hex}` once found by route,
  R7.3) every 30 s (≤ 60 s, R5.1). Per-callsign / per-hex lookups plus the bounded area
  search of R7, never worldwide downloads (NFR2).
- Active, not airborne: every 5 min (R5.2) — catches takeoff within 5 min.
- Screen `expires_at = last_seen + 5 min`, `stale_style` set → stays visible with a stale
  marker after that (R5.3, 001 store rules).

## Flights that use another callsign
- **Covers:** R7.1–R7.5, NFR2, R3.3
- Real case (2026-12-18): easyJet U27618 NCE → LIS was polled as `EZY7618` (adsbdb's only
  ICAO code for `U2`, and adsbdb knows that route); adsb.fi had no such callsign and
  AeroDataBox gave no `callSign`. The plane flew as `EJU94WL` (hex `440db0`, easyJet Europe),
  found by an area query; adsbdb `/v0/callsign/EJU94WL` → NCE → LIS. Its airline (`EJU`)
  differs from the derived one (`EZY`), so matching is on the **route**, not the airline;
  nearby easyJet aircraft had other routes (NCE → PMI, MAD → LIS, MXP → LIS, GVA → OPO…),
  so **both** ends must match.
- **When (R7.1, R7.5):** the flight is `active` (not yet seen), the callsign poll just
  answered "no aircraft" (a failed poll doesn't count), origin and destination are known
  (adsbdb route, else the schedule's airports), and now is inside the airborne window:
  from the expected (else scheduled) departure to the expected (else scheduled) arrival.
  Without an arrival time the window ends after taxi + distance at 800 km/h + 1 h. Without
  a departure time (no schedule key or answer) there is no window → no search.
- **Where:** a point on the great circle origin → destination. Distance still to fly is
  counted back from the arrival time at 800 km/h; without an arrival time, distance flown
  is counted from the departure + 15 min taxi. Clamped to the route. Counting back from the
  arrival rather than taking the elapsed fraction of the scheduled block time is a
  deliberate choice: on 2026-12-18 the departure stayed "scheduled 20:10Z" while the plane
  really left around 22:05Z and the arrival was revised to 23:50Z; the elapsed-fraction
  estimate lands ~640 km from the plane (outside the 463 km search radius), counting back
  from the arrival ~200 km.
- **Search (R7.1, R7.2, NFR2):** one area query of 250 NM (463 km) around that point
  through the ADS-B client (`near()`: same 1.1 s spacing on adsb.fi and adsb.lol fallback as
  the flights screen). Candidates: airborne, with a callsign and a track within 30° of the
  bearing from the aircraft to the destination, and within 150 km of the origin–destination
  great circle (airways stray from it: U27618 flew 80 km off the Nice–Lisbon line); closest
  to that line first, then to the estimated point; at most 15 route lookups (adsbdb, cached per day like 002 R4). The first whose origin **and**
  destination equal the followed flight's wins — ICAO codes compared, IATA when an ICAO code
  is missing. Its sighting from the area answer feeds the state machine at once →
  `airborne` + TAKEOFF event as usual (R7.3, R6.1).
- **Rate (R7.4, NFR2):** the search answer (found or not) is in the shared provider cache
  per flight (`flight_no:date`) for 5 min → one area query per 5 minutes per followed flight
  whichever devices follow it; a failing search counts as "not found" for those 5 minutes.
  Active polling is every 5 min anyway (R5.2).
- **After a match (R7.3):** the hex is stored in the flight's state (`followed_state.state`
  JSON, field `hex`) so a restart keeps it, and the flight is polled by `byHex` from then on
  (adsb.fi `/api/v2/hex/{hex}`, fallback adsb.lol `/v2/hex/{hex}`, same spacing; shared per
  hex every 25 s like callsign polls). The schedule's `callSign` is still preferred over the
  derived callsign before a match. The screen keeps showing the flight number, airline and
  route; the real callsign only appears in a service log line
  (`followed U27618 found by route as EJU94WL (hex 440db0)`).
- **Never on the schedule alone (R7.4):** only a sighting moves `active` → `airborne`; a
  schedule status (Departed, Delayed…) never does.
- **Planes overhead (R3.3):** the `flights` type also skips aircraft whose hex is a matched
  followed flight's (`FollowedTracker.hexes()`), besides the followed callsigns.

## Screen layout (128×64)

```
┌────────────────────────────────────────────────────────────────┐
│ ★ ┌──────┐ SN2093                      (★ = followed marker)   │
│   │ LOGO │ BRU → JFK                                           │
│   └──────┘ Airborne                    (state, colour-coded)   │
│ BRU ███████████░░░░░░░░ JFK            (progress bar)          │
│ 11 280 m  905 km/h   ETA 14:35                                 │
└────────────────────────────────────────────────────────────────┘
```

- **Covers:** R2.1–R2.6
- Accent colour magenta + ★ marker distinguish it from nearby flights (R2.5).
- Progress = great-circle distance flown / total, using airport coordinates from adsbdb (R2.3).
- Times (R2.4) only when the schedule provider gave them, in the device time zone.
  Estimated arrival may also be derived from remaining distance / ground speed.
- Unknown fields omitted (R2.6).

## Rotation and events
- **Covers:** R3, R6
- Screen class `normal` + `with_priority = true` → in the normal cycle and in the
  nearby-flight priority cycle (R3.1, R3.2, arch §5).
- Followed callsign also present in the nearby-flight poll → the `flights` type skips it;
  only the followed screen is shown (R3.3).
- Takeoff/landing → `event` screen (`followed-event:SN2093:takeoff`), same layout with a
  big "TOOK OFF" / "LANDED" banner, `duration_ms` from config (default 30 s) (R6.1–R6.3).
- Device: an `event` screen during the night-off window is dropped instead of shown (R6.4).

## Settings (generated form)
List of `{flight_no, date}` (max 3) · `lead_h` (default 3) · `linger_after_landing_min`
(default 60) · `event_s` (default 30).

## Testing strategy
- **Unit:** IATA → ICAO mapping, state machine with recorded sightings (incl. oceanic
  gap, diversion), landed heuristics, expiry.
- **Golden images:** each state, with/without times, stale overlay.
- **Integration:** fake provider timeline replayed at speed → expected events emitted once.

## Open questions
- [x] Optional schedule provider → AeroDataBox free plan, optional key (owner, 2026-12-10).

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — As built: followed flights live in the `followed` screen type's settings (max 3);
  per-flight state (phase, last sighting, events) in table `followed_state`; when a flight
  expires the service saves a new settings version without it, author "radar (SN2093 is over)".
  The followed screen has a magenta left edge and magenta flight number instead of a ★ (no
  star glyph). Event screens stay available 5 min and play once (rotation `eventsDone`).
  Position polls are shared per callsign every 25 s. `lead_h` is dropped until a schedule
  source exists.
- 2026-12-09 — Sources updated after verification: adsb.fi callsign endpoint; multi-ICAO airlines.
- 2026-12-10 — Schedule times: AeroDataBox with an optional key (owner decision); `lead_h` setting back.
- 2026-12-10 — Real AeroDataBox answer recorded; ADS-B polling uses the schedule's `callSign`.
- 2026-12-18 — "Flights that use another callsign" added for R7 and the widened NFR2 (U27618
  flew as `EJU94WL`): area search around the estimated position, match on both route ends,
  then poll by hex. Status stays Approved: owner go-ahead 2026-12-18.
- 2026-12-18 — Candidate filter tightened after the first deploy still missed U27618: over Spain 58 of 148 aircraft were within 60° of Lisbon and EJU94WL came 30th by distance to the estimate, past the 15 lookups. Now track within 30° and within 150 km of the route, closest to the route first: 10 candidates, EJU94WL 6th (recorded airspace kept as a test fixture).
