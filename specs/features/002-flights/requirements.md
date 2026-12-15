# 002 Flight info — Requirements

Status: Approved
Last updated: 2026-12-15

## Summary
Show information about aircraft flying near the configured location, so a household
member can look at the wall and know which plane is overhead. This is the headline
feature and takes priority over other screens (see 001 R3).

## Assumptions & dependencies
- No local ADS-B receiver; positions come from an internet API.
- Live position data and route data (origin/destination, airline name) may come from
  different providers. Choosing them is a design decision.
- Location and watch radius come from the radar service configuration (007 R4).

## Requirements

### R1 — Detect nearby flights
**User story:** As a household member, I want the display to know which planes are near
the house, so that what it shows matches what I see in the sky.

**Acceptance criteria**
1. The system SHALL poll for aircraft within the configured watch radius (default 10 km) of the configured location.
2. The system SHALL poll at a configured interval (default 10 s), respecting the provider's rate limits.
3. The system SHALL ignore aircraft above the configured maximum altitude (default 12 000 m) or below the configured minimum altitude (default 0 m).
4. The system SHALL ignore aircraft reported as on the ground.
5. WHEN several flights are in the watch area, the system SHALL order them by distance, nearest first.

### R2 — Flight screen
**User story:** As a household member, I want to see who's flying and where to, so that
I can satisfy my curiosity at a glance.

**Acceptance criteria**
1. The flight screen SHALL show the flight number or callsign.
2. The flight screen SHALL show the route as origin → destination airport codes (IATA, e.g. `BRU → LHR`) when known.
3. The flight screen SHALL show the airline logo when one is available (see R6).
4. The flight screen SHALL show the aircraft type (e.g. `A320`) when known.
5. The flight screen SHALL show altitude and ground speed in configured units.
6. IF a field is unknown, THEN the system SHALL omit it rather than show a placeholder error.
7. IF not all fields fit on the panel, THEN the system SHALL keep them in this priority order and drop from the end: airline logo, flight number, route, city names, airline name, aircraft type, altitude, ground speed.
8. The flight screen SHALL show the name of the origin and destination cities when known, each on its own line next to its airport code (e.g. `BRU Brussels`, `LHR London`).
9. The flight screen SHALL show the airline's name when known (e.g. `Brussels Airlines`), in addition to its logo.
10. IF a city or airline name is wider than its line, THEN the system SHALL scroll that line horizontally (001 R4.2) rather than cut it or let it overlap other text.
11. WHERE a name contains letters the panel font can't draw (e.g. `Zürich`, `Málaga`), the system SHALL show them without their accents (`Zurich`, `Malaga`) rather than as unknown characters.

### R3 — Freshness
**User story:** As a household member, I want the information to be current, so that I
don't see a plane that left minutes ago.

**Acceptance criteria**
1. WHEN an aircraft has not been reported in the watch area for 30 s, the system SHALL drop it.
2. The system SHALL update altitude and speed on screen whenever new data arrives.

### R4 — Lookup caching
**User story:** As the owner, I want route and airline lookups cached, so that the device
stays within free API limits.

**Acceptance criteria**
1. The system SHALL cache route/airline lookups per callsign for at least the rest of the day.
2. IF the route provider is unreachable, THEN the system SHALL still show the flight with the data it has (callsign, altitude, speed).

### R5 — Provider failure
**Acceptance criteria**
1. IF the position provider fails for 3 consecutive polls, THEN the system SHALL back off exponentially up to 5 minutes and keep the rotation running without the flight screen.

### R6 — Airline logos
**User story:** As a household member, I want to see the airline's logo, so that I can
recognise the airline instantly without reading.

**Acceptance criteria**
1. WHEN the airline of a flight is known and a logo exists for it, the system SHALL show the logo on the flight screen.
2. IF no logo is available for the airline, THEN the system SHALL show the airline name (or ICAO code if the name doesn't fit) in its place.
3. The system SHALL render logos scaled to the panel at a fixed size, keeping their aspect ratio.
4. The service SHALL store logos so that each one is downloaded from its source at most once (until refreshed per 008 R5).
5. IF a logo fails to download or decode, THEN the system SHALL fall back as in R6.2 and SHALL NOT retry it more than once per hour.

## Non-functional requirements
- **NFR1 (latency):** A flight entering the watch area SHALL appear on screen within 15 s.
- **NFR2 (cost):** The system SHALL use only free data sources that need no paid subscription (free registration for an API key is acceptable).
- **NFR3 (efficiency):** The service SHALL query only the watch area (bounding box) per device, and SHALL share one poll between devices whose watch areas overlap.

## Out of scope
- Map / radar-style plot of aircraft positions (could be a later feature).
- Flight history or logging.

## Open questions
- [x] Field priority when space runs out → logo, flight number, route, type, altitude (R2.7).
- [x] Watch radius and altitude limits → configurable (R1.1, R1.3; settings in 007 R4.1).
- [x] Paid API acceptable? → No, free sources only (NFR2).
- [x] Airline logos or text? → Logos, with text fallback (R6).
- [x] Show city and airline names? → Yes, one line per airport plus an airline line, layout A of the 2026-12-15 proposals (R2.8–R2.11).

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Free sources only; airline logos added (R6); min altitude added to R1.3.
- 2026-12-09 — Field priority order added (R2.7).
- 2026-12-09 — Configuration references moved from 005 to 007.
- 2026-12-09 — Service builds screens: logo cache (R6.4) and NFR3 moved to the service.
- 2026-12-09 — Approved.
- 2026-12-15 — City names (R2.8), airline name (R2.9), scrolling of long names (R2.10) and accent folding (R2.11) added; R2.7 priority order extended.
- 2026-12-15 — Approved.
