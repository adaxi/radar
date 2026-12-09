# 003 Weather — Requirements

Status: Approved
Last updated: 2026-12-09

## Summary
Show current weather for the configured location as one screen in the rotation.
Temperature is the must-have; the rest fills the remaining pixels.

## Assumptions & dependencies
- Weather comes from a free public internet API that needs no paid key.
- Independent of Home Assistant or any other local system.
- Location from the radar service configuration (007 R4).

## Requirements

### R1 — Current conditions
**User story:** As a household member, I want to see the outside temperature, so that I
know how to dress before going out.

**Acceptance criteria**
1. The weather screen SHALL show the current outdoor temperature in the configured unit (°C default).

### R2 — Refresh
**Acceptance criteria**
1. The system SHALL refresh weather data at a configured interval (default 15 min).
2. IF weather data is older than 1 hour, THEN the system SHALL treat the screen as stale and skip it (001 R2.3).

## Non-functional requirements
- **NFR1 (readability):** The temperature SHALL be the largest element on the screen.
- **NFR2 (independence):** The system SHALL get weather data without depending on Home Assistant or any other local service.

## Out of scope
- Multi-day forecast, weather warnings (candidates for later).
- Details beyond temperature — condition icon, min/max, rain chance, wind, humidity (not for now).

## Open questions
- [x] Anything beyond temperature? → Not for now (Out of scope).
- [x] Home Assistant as source? → No, independent public API (NFR2).

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Independence from Home Assistant made explicit (NFR2).
- 2026-12-09 — Scope narrowed to temperature only; R1.2–R1.4 removed before approval.
- 2026-12-09 — Configuration reference moved from 005 to 007.
- 2026-12-09 — Approved.
