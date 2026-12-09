# 001 Display & screen rotation — Requirements

Status: Approved
Last updated: 2026-12-09

## Summary
Drive the 128×64 panel from the ESP32-S3 and cycle between screens (flight, weather,
crypto). Flights interrupt the rotation; everything else takes turns. This is the
foundation the other features plug into.

## Assumptions & dependencies
- Panel wired to the Wemos S3 over HUB75 with address lines A–E.
- Data for each screen comes from features 002–004 and 006; this feature only decides
  *what* is shown *when*, and how a stale or missing screen behaves.
- All settings (order, durations, brightness, night schedule) come from the radar service (007 R4).
- The set of screen types is not fixed; new ones can be added remotely (008 R4).

## Requirements

### R1 — Drive the panel
**User story:** As a household member, I want a stable, flicker-free image, so that the
display is pleasant to have on the wall.

**Acceptance criteria**
1. The system SHALL drive all 128×64 pixels in RGB.
2. The system SHALL refresh the panel without visible flicker or tearing (including on phone camera at normal brightness).
3. WHEN the device boots, the system SHALL show a boot screen within 3 s of power-on.

### R2 — Screen rotation
**User story:** As a household member, I want the display to cycle through information
on its own, so that I see everything without touching it.

**Acceptance criteria**
1. The system SHALL show the enabled screens in a configured order.
2. The system SHALL show each screen for a configured duration (default 10 s).
3. IF a screen has no data yet or its data is older than its staleness limit, THEN the
   system SHALL skip it in the rotation, unless that screen's spec defines a stale display
   instead (006 R5.3).
4. IF no screen has data, THEN the system SHALL show a status screen (time + connectivity state).

### R3 — Flight priority
**User story:** As a household member, I want a plane overhead to appear immediately, so
that I can look up and match it to the sky.

**Acceptance criteria**
1. WHEN a flight enters the watch area, the system SHALL interrupt the rotation and show
   the flight screen within 1 s of the data arriving.
2. WHILE one or more flights are in the watch area, the system SHALL keep going through all
   screens: each flight screen once per cycle at the start of the cycle, then followed
   flights (006 R3.2), then the other screens (weather, crypto, …).
3. WHEN a flight's interruption ends, the system SHALL show the screen it cut short again;
   WHEN the last flight leaves the watch area, the cycle continues without flight screens.
4. WHERE "flight priority" is disabled, the system SHALL treat the flight screen as a
   normal rotation entry.
5. WHEN a followed flight takes off or lands, the system SHALL interrupt the rotation as specified in 006 R6.

### R4 — Transitions
**User story:** As a household member, I want screen changes to look smooth, so that the
display feels polished.

**Acceptance criteria**
1. WHEN switching screens, the system SHALL use a transition lasting no more than 500 ms.
2. WHERE text is wider than the panel, the system SHALL scroll it horizontally rather than truncate it.

### R5 — Brightness
**User story:** As a household member, I want the display dimmer at night, so that it
doesn't light up the room.

**Acceptance criteria**
1. The system SHALL apply a configured brightness level (0–100 %).
2. WHERE a night schedule is configured, the system SHALL use the night brightness between its start and end times.
3. WHERE "display off at night" is enabled, the system SHALL blank the panel during the night window.

## Non-functional requirements
- **NFR1 (power):** The system SHALL cap brightness so that the panel's worst-case current stays within the 5 V supply rating.
- **NFR2 (reliability):** The system SHALL keep running for at least 30 days without a manual reset.
- **NFR3 (reliability):** IF the firmware hangs for more than 30 s, THEN a watchdog SHALL restart the device.
- **NFR4 (readability):** Primary text on every screen SHALL be at least 7 px tall.

## Out of scope
- Physical buttons, touch, ambient light sensor (none in the BOM).
- A clock screen in the rotation. (The status screen in R2.4 still shows the time when nothing else has data.)

## Open questions
- [x] 5 V supply → handled outside this project; its rating sets the NFR1 cap in design.
- [x] Clock screen in the rotation? → No (see Out of scope).
- [x] Transition style → no preference for now; design picks the simplest that meets R4.1.

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Clock screen ruled out.
- 2026-12-09 — Power supply and transition questions closed.
- 2026-12-09 — Followed flights (006) added to R2.3 and R3.2.
- 2026-12-09 — Settings come from the radar service (007); screen types extensible (008).
- 2026-12-09 — Approved.
- 2026-12-09 — Owner change: planes overhead no longer pause the other screens; they join the cycle at its start (R3.2, R3.3 reworded). Approved by owner.
