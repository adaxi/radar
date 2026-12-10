# 006 Followed flight — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-09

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
  Active --> Airborne: callsign seen, not on ground → TAKEOFF event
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
- Airborne: adsb.fi `/api/v2/callsign/{cs}` every 30 s (≤ 60 s, R5.1). Per-callsign
  lookup only, never worldwide downloads (NFR2).
- Active, not airborne: every 5 min (R5.2) — catches takeoff within 5 min.
- Screen `expires_at = last_seen + 5 min`, `stale_style` set → stays visible with a stale
  marker after that (R5.3, 001 store rules).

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
