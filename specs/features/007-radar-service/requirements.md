# 007 radar service (remote management) — Requirements

Status: Approved
Last updated: 2026-12-12

## Summary
A web application the owner self-hosts (Docker + MySQL). It manages one or more devices,
fetches all their data and builds their screens. The owner and the recipient both sign in
to it (010) to configure a device, see whether it's healthy, and send it commands. It's the only
way to change settings once a device has left the owner's hands.

## Assumptions & dependencies
- The owner provides the host, a MySQL database, a domain name and TLS (directly or via a
  reverse proxy).
- The device talks to the service over outbound connections only (005 R4).
- Firmware distribution and new screen types are specified in 008.

## Requirements

### R1 — Hosting
**User story:** As the owner, I want to run the service as a container on my own
infrastructure, so that I control it and its data.

**Acceptance criteria**
1. The service SHALL ship as a single Docker image.
2. The service SHALL be configured through environment variables (database connection, public URL, API keys).
3. The service SHALL store all persistent data in the MySQL database given to it, except uploaded files, which SHALL go to a single mountable volume.
4. WHEN the service starts against an empty or older database, it SHALL create or migrate the schema automatically.
5. The service SHALL expose a health endpoint for monitoring and container orchestration.
6. The service SHALL work behind a reverse proxy that terminates TLS.
7. The service SHALL show the version and the commit it was built from, on every signed-in page and in the health endpoint's answer, so the owner can tell which build is running.

### R2 — Withdrawn
Sign-in and access: 010.

### R3 — Several devices, registration and pairing
**User story:** As the owner, I want to manage more than one device from one service, and
link each one before or after I hand it over.

**Acceptance criteria**
1. The service SHALL manage any number of devices, each with its own name, configuration and status.
2. Each signed-in account SHALL see a list of the devices it owns or is a member of (010 R4.3, R7.1) with their online status.
3. An admin SHALL be able to register a device and provision its device credential before handover (e.g. during flashing).
4. WHEN an unlinked device shows a pairing code (005 R4.4), any signed-in account entering that code SHALL link the device to the service, owned by that account (010 R4.2).
5. Pairing codes SHALL expire after 15 minutes.
6. The owner of a device (010 R4.3) SHALL be able to revoke its credential; a revoked device SHALL fall back to showing a pairing code.
7. The owner of a device (010 R4.3) SHALL be able to remove it after confirming it. WHEN a device is removed, the service SHALL delete its configuration and history, status, logs and commands, and, if it is still connected, make it fall back to showing a pairing code.

### R7 — Screen building
**User story:** As a household member, I want the screens to be up to date, so that what I
see on the wall is current.

**Acceptance criteria**
1. The service SHALL fetch all screen data (flights, weather, crypto, followed flights, logos) and build the finished screens for each device.
2. The service SHALL send each device only the screens enabled in its configuration.
3. WHEN a screen's content changes, the service SHALL send the new version to the device without waiting for the next rotation cycle.
4. WHERE several devices need the same data (e.g. same coin prices), the service SHALL fetch it once and share it.

### R4 — Configuration
**User story:** As the owner or recipient, I want to change what the device shows from a
web page, so that I never need physical access to it.

**Acceptance criteria**
1. The service SHALL let users edit all device settings: location, watch radius, min/max altitude, enabled screens and their order, per-screen duration, coin list, fiat currency, units, time zone, brightness and night schedule, followed flights (006), and saved Wi-Fi networks (005 R2).
2. Each screen type SHALL show its own settings section, generated from that screen type's definition, so new screen types (008) get settings without UI changes.
3. IF a value is invalid, THEN the service SHALL reject it with a message and keep the previous value.
4. WHEN a user saves a change, the device SHALL apply it within 60 s while online, without a reboot where possible.
5. WHILE the device is offline, the service SHALL keep the change and deliver it when the device reconnects.
6. The service SHALL record who changed which setting and when, and let users revert to a previous configuration.
7. IF two users edit the same device at the same time, THEN the service SHALL warn the second saver rather than silently overwrite.
8. The time zone SHALL be chosen from a dropdown of all IANA time zones (e.g. `Europe/Brussels`), searchable by typing, with the current zone preselected.
9. The location SHALL be selectable on a map: clicking or dragging a marker sets latitude and longitude, and the map shows the flight watch radius around it. The latitude/longitude fields SHALL stay editable for exact values.
10. IF the map can't load (e.g. map tiles unreachable), THEN the latitude/longitude fields SHALL still work on their own.
11. Lists in the settings (coins, Wi-Fi networks, followed flights) SHALL be edited in place: entries can be added, removed and reordered as often as needed, and one Save stores them all. Each entry is a compact row without a numbered title.
12. WHERE a field has a known set of allowed values (e.g. coins), the service SHALL offer them as a searchable list.
13. The settings SHALL have one section listing every screen type in rotation order, where users reorder screens by drag and drop (with a keyboard alternative) and switch each one in or out of the rotation. Screen-type sections only hold that type's own options.
14. A new device SHALL start with: every screen type in the rotation except the test screen, the coins BTC, ETH and SOL, no followed flights, and Brussels as its location.

### R5 — Device status
**User story:** As the owner, I want to see how the device is doing, so that I can spot and
fix problems without asking the recipient.

**Acceptance criteria**
1. The service SHALL show per device: online/offline, last seen, firmware version, Wi-Fi network name and signal strength, uptime, free memory, and last reboot reason.
2. The service SHALL show the device's recent log messages and errors (at least the last 24 h).
3. The service SHALL show a preview of what the panel is currently displaying, refreshed on request.
4. WHEN a device has been offline for longer than a configured time (default 1 h), the service SHALL show that clearly on the dashboard.

### R6 — Remote commands
**User story:** As the owner, I want to send basic commands to the device, so that I can
fix common problems remotely.

**Acceptance criteria**
1. The service SHALL let users: reboot the device, show a test pattern, and show a chosen screen immediately.
2. The service SHALL let any user of the device put it into Wi-Fi setup mode (005 R1), with a warning that it will go offline until someone near it picks a network with their phone.
3. The service SHALL show whether each command was received and executed.

## Non-functional requirements
- **NFR1 (security):** All traffic between users, devices and the service SHALL use HTTPS/TLS.
- **NFR2 (security):** Device credentials SHALL be long, randomly generated, stored hashed, revocable and unique per device.
- **NFR3 (security):** Sign-in SHALL be rate-limited (010 NFR2).
- **NFR4 (security):** Sensitive values (API keys, Wi-Fi passwords) SHALL never be shown back in the UI once saved.
- **NFR5 (footprint):** The service SHALL run comfortably on a small VPS or home server (≤ 512 MB RAM).
- **NFR6 (usability):** The UI SHALL be usable on a phone browser.

## Out of scope
- Database backups (owner's MySQL setup).
- Public sign-up, billing, multi-tenant SaaS.
- Native mobile apps.
- Invites, passwords and email other than sign-in links (010 out of scope).

## Open questions
- [x] One device or several → several (R3).
- [x] Accounts/email → accounts with email sign-in links (010).
- [x] Recipient can put the device into setup mode → yes (R6.2).

## Changelog
- 2026-12-09 — Draft created (replaces the on-device settings page from the old 005 R2).
- 2026-12-09 — Accounts replaced by admin + per-device shared secrets (R2); several devices (R3); service builds screens (R7); any user may trigger setup mode.
- 2026-12-09 — Approved.
- 2026-12-10 — R3.7 (remove a device) added at the owner's request, after unlinking left old emulator entries in the list.
- 2026-12-09 — Owner request: time zone dropdown (R4.8), map location picker (R4.9, R4.10). Approved by owner.
- 2026-12-09 — Owner request: in-place list editing (R4.11) and lists of allowed values (R4.12). Approved by owner.
- 2026-12-10 — Owner request: rotation section with drag and drop (R4.13), defaults for new devices (R4.14). Approved by owner.
- 2026-12-12 — Owner request: shared secrets replaced by accounts with email sign-in links (010). R2 deprecated; R3.2, R3.4, R3.6 and R3.7 now refer to the device's owner and members (010 R4, R9); NFR2/NFR3 reworded; phone UI moved to NFR6. Approved by the owner with 010.
- 2026-12-12 — Removed the shared-secret model from the text; only accounts (010) are described. R2 withdrawn.
- 2026-12-18 — R1.7 added at the owner's request: version and commit shown on signed-in pages and in `/healthz`.
