# 008 Remote updates & new screens — Requirements

Status: Approved
Last updated: 2026-12-09

## Summary
Change what the device can do after it has left the owner's hands: push new firmware,
add new screen types, and recover from mistakes, all without anyone at the device doing
anything. The overriding rule: **no update or configuration may cut the device off from
the radar service.**

## Assumptions & dependencies
- Device and service as in 005 and 007.
- The ESP32-S3 flash has room for two firmware images (A/B), so the previous version
  stays available for rollback.

## Requirements

### R1 — Firmware updates through the service
**User story:** As the owner, I want to upload a new firmware build to my service and roll
it out, so that I can fix bugs and add features remotely.

**Acceptance criteria**
1. The owner SHALL be able to upload a firmware image with a version number and release notes to the service.
2. Any user with access to a device SHALL be able to choose which uploaded firmware version it runs, including rolling back to an older one.
3. WHEN a device is assigned a newer version, it SHALL download it over HTTPS, verify it, install it, and reboot into it without user action.
4. IF the image's signature or checksum does not verify, THEN the device SHALL discard it and report the failure.
5. The device SHALL report the update's progress and result (downloading, installed, rolled back, failed) to the service.
6. WHERE an update window is configured (default 03:00–05:00 local), the device SHALL install non-urgent updates only within it; any user of the device SHALL be able to override with "install now".

### R2 — Never lose the device
**User story:** As the owner, I want a bad update to undo itself, so that I never need
physical access to recover the device.

**Acceptance criteria**
1. The device SHALL keep the previous firmware alongside the new one.
2. WHEN new firmware boots, the device SHALL mark it good only after it has connected to the radar service successfully.
3. IF new firmware does not reach the service within 10 minutes of booting, or crashes 3 times before that, THEN the device SHALL roll back to the previous firmware and report it.
4. The device SHALL keep the Wi-Fi setup mode (005 R1) and the service link (005 R4) working in every firmware version, independent of screens.

### R3 — Safe mode for bad configuration
**User story:** As the owner, I want the device to survive a bad setting, so that a typo
doesn't brick it.

**Acceptance criteria**
1. IF the device crashes 3 times within 5 minutes after a configuration change, THEN it SHALL revert to the last configuration that ran stably and report it.
2. IF it still crashes, THEN it SHALL enter safe mode: no screens, only Wi-Fi, the service link and a status message on the panel.
3. WHILE in safe mode, the device SHALL accept configuration changes and firmware updates from the service.

### R4 — Adding new screen types
**User story:** As the owner, I want to add a new kind of screen later, so that the display
can grow without me visiting it.

**Acceptance criteria**
1. Screen types SHALL be implemented in the service (it fetches the data and builds the screen); adding one SHALL need a service update only, with no firmware update and no action at the device.
2. WHEN a new screen type is deployed to the service, it SHALL appear in the configuration of every device (007 R4.2) and can be enabled and ordered like any other screen.
3. IF a screen type needs a device capability that a device's firmware lacks (e.g. a new animation), THEN the service SHALL not allow enabling it on that device and SHALL say which firmware version is needed.
4. IF the service fails to build a screen (e.g. its data source is down), THEN it SHALL leave that screen out of what it sends and log the error, without affecting other screens.

### R5 — Logos and other assets
**User story:** As the owner, I want to add or fix logos and icons, so that I can improve
how screens look without touching the device.

**Acceptance criteria**
1. Assets used by screens (airline logos, coin logos, icons, fonts for rendering) SHALL live in the service.
2. The owner SHALL be able to upload or replace an asset in the service; screens SHALL use it from the next time they are built.
3. The service SHALL refresh automatically fetched logos at most once per week.

## Non-functional requirements
- **NFR1 (security):** Firmware images SHALL be signed; the device SHALL only install images signed with the owner's key.
- **NFR2 (reliability):** A failed or interrupted download SHALL leave the running firmware untouched.
- **NFR3 (operability):** The full update cycle (upload → installed on an online device) SHALL take under 15 minutes when "install now" is used.

## Out of scope
- Updating devices not linked to the service.
- Running arbitrary scripts on the device.

## Open questions
- [x] Who builds screens → the service (R4.1).
- [x] Recipient can trigger firmware updates → yes (R1.2, R1.6); only the owner uploads images (R1.1).
- [x] Staged rollout → not needed; versions are chosen per device (R1.2).

## Changelog
- 2026-12-09 — Draft created (replaces the local-network OTA from the old 005 R4).
- 2026-12-09 — Service builds screens: R4 and R5 rewritten around service-side screen types and assets; recipient can choose firmware versions.
- 2026-12-09 — Approved.
