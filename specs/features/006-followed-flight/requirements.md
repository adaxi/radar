# 006 Followed flight — Requirements

Status: Approved
Last updated: 2026-12-09

## Summary
Let the owner enter a specific flight (e.g. one they or family are taking) in the settings
page and show its status as an extra screen in the rotation, wherever in the world it is.
Unlike 002, this doesn't depend on the flight being near the configured location.

## Assumptions & dependencies
- Free data sources only (product constraint). Live position by callsign is generally
  available for free; scheduled/estimated times and delays may be limited or unavailable
  on free tiers. Which fields can be filled is a design question.
- Reuses the flight screen building blocks from 002 (airline logos R6, field layout).
- Entered through the radar service (007) by the owner or the recipient.

## Requirements

### R1 — Enter a flight to follow
**User story:** As the owner or recipient, I want to enter a flight number and date in the
radar service, so that I can follow a flight I or someone I know is taking.

**Acceptance criteria**
1. The radar service SHALL let any user of the device add a followed flight by flight number (e.g. `SN2093`) and departure date.
2. The radar service SHALL let any user of the device remove a followed flight.
3. The system SHALL support up to 3 followed flights at the same time.
4. WHEN a followed flight is added, the system SHALL check it against the data source and warn if it can't be found, while still allowing it to be saved (data may appear closer to departure).
5. The system SHALL persist followed flights across power loss.

### R2 — Followed flight screen
**User story:** As a household member, I want to see where the followed flight is and how
it's doing, so that I know when to expect the traveller.

**Acceptance criteria**
1. The screen SHALL show the airline logo (002 R6, with the same fallback), flight number, and route as origin → destination codes.
2. The screen SHALL show the flight's state: scheduled, departed / airborne, landed, or unknown.
3. WHILE the flight is airborne, the screen SHALL show altitude, ground speed and progress along the route (e.g. a progress bar or % of distance flown).
4. WHERE scheduled or estimated departure/arrival times are available, the screen SHALL show them in the configured time zone.
5. The screen SHALL be visually distinguishable from nearby-flight screens (002), e.g. with a marker or different accent colour.
6. IF a field is unknown, THEN the system SHALL omit it rather than show a placeholder error.

### R3 — Rotation
**User story:** As a household member, I want the followed flight to keep coming back on
screen, so that I see it even when other things are being shown.

**Acceptance criteria**
1. WHILE a followed flight is active (R4), the system SHALL include its screen in the rotation alongside weather and crypto.
2. WHILE nearby flights are in the cycle (001 R3.2), the system SHALL show the followed flight screen right after them.
3. IF the followed flight is also in the watch area, THEN the system SHALL show it once, as the followed flight screen.

### R4 — Active window
**User story:** As the owner, I want a followed flight to appear only around the time it
flies and clean up after itself, so that I don't have to remember to remove it.

**Acceptance criteria**
1. The system SHALL treat a followed flight as active from a configured time before scheduled departure (default 3 h) — or from 00:00 on its date if no schedule is known — until it is removed or expires.
2. WHEN a followed flight has landed, the system SHALL keep showing it for a configured time (default 1 h) and then mark it expired.
3. IF no data is found for the flight by the end of its departure date + 1 day, THEN the system SHALL mark it expired.
4. WHEN a followed flight expires, the system SHALL remove it from the rotation and from the settings list.

### R5 — Refresh
**Acceptance criteria**
1. WHILE a followed flight is airborne, the system SHALL refresh its data at least every 60 s, within the provider's free limits.
2. WHILE a followed flight is active but not airborne, the system SHALL refresh at least every 10 min.
3. IF data for an airborne followed flight is older than 5 min, THEN the system SHALL show its last known state marked as stale instead of skipping it.

### R6 — Takeoff and landing moments
**User story:** As a household member, I want to see right away when the followed flight
takes off or lands, so that I know the traveller is on their way or has arrived.

**Acceptance criteria**
1. WHEN a followed flight's state changes to departed/airborne, the system SHALL interrupt the rotation and show its screen with a "took off" message within 1 s of detecting it.
2. WHEN a followed flight's state changes to landed, the system SHALL interrupt the rotation and show its screen with a "landed" message within 1 s of detecting it.
3. The interruption SHALL last a configured time (default 30 s), after which the previous rotation resumes.
4. IF a takeoff or landing is detected during the night window with the display off (001 R5.3), THEN the system SHALL NOT turn the display on for it.

### R7 — Flights that use another callsign
**User story:** As a household member, I want a followed flight to be found even when the
airline flies it under a radio callsign unrelated to its flight number (e.g. easyJet U27618
flying as `EJU94WL`), so that the screen doesn't stay at "not yet departed" while it flies.

**Acceptance criteria**
1. IF a followed flight can't be found by its callsign WHILE it is expected in the air (after its expected departure, or after its scheduled departure when no estimate is known, and before its expected arrival), THEN the system SHALL look for it among the aircraft near its expected position on the route between origin and destination.
2. The system SHALL accept a candidate only when its own route (from the route lookup, 002 R4) has the same origin and destination as the followed flight.
3. WHEN a candidate is accepted, the system SHALL follow that aircraft by its transponder address (hex) for the rest of the flight, and show it as airborne with takeoff (R6) as usual.
4. IF no candidate matches, THEN the system SHALL try again at most every 5 minutes, and SHALL NOT mark the flight as departed on the schedule alone.
5. IF the route (origin and destination) isn't known, THEN the system SHALL NOT search by area.

## Non-functional requirements
- **NFR1 (cost):** The system SHALL use only free data sources (free sign-up keys allowed).
- **NFR2 (memory):** Followed-flight lookups SHALL be by callsign, flight number or transponder address, plus at most one area search within 250 NM of the flight's expected position per 5 minutes (R7); never by downloading worldwide traffic.

## Out of scope
- Map of the flight's path.
- Notifications (takeoff/landing alerts).
- Following by anything other than flight number + date (e.g. aircraft registration).

## Open questions
- [x] 3 followed flights at once → enough (R1.3).
- [x] Interrupt at takeoff and landing → yes (R6).
- [x] Keep showing a stale position rather than hide → yes (R5.3).

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Flights entered via the radar service (007) by owner or recipient.
- 2026-12-09 — Takeoff/landing interruptions added (R6); open questions closed.
- 2026-12-09 — Approved.
- 2026-12-09 — R3.2 follows the 001 R3.2 change: the followed flight comes right after the planes in the shared cycle.
- 2026-12-18 — R7 added and NFR2 widened: easyJet U27618 flew as `EJU94WL` while the tracker looked for `EZY7618` and showed "not yet departed" (owner approved).
