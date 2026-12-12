# 005 Device setup & connectivity — Requirements

Status: Approved
Last updated: 2026-12-12

## Summary
Get the device online and keep it online at a home the owner never visits. The recipient
sets up Wi-Fi with only a phone, can move the device to a new network even when the old
one is gone, and the device keeps a reliable outbound link to the radar service (007).
Everyday settings are no longer on the device — they live in the service.

## Assumptions & dependencies
- No buttons, no cable access for the recipient: only power, and a phone.
- Networks are 2.4 GHz, WPA2/WPA3-Personal or open. Enterprise (802.1X) and hotel-style
  captive-portal networks are not supported.
- The device is linked to the radar service before or during first setup (007 R3).

## Requirements

### R1 — First-time Wi-Fi setup
**User story:** As the recipient, I want to connect the device to my Wi-Fi with my phone,
so that I can set it up without cables, apps or help.

**Acceptance criteria**
1. WHEN the device has no saved network it can reach, the system SHALL start setup mode: a Wi-Fi access point with a captive setup page.
2. WHILE in setup mode, the panel SHALL show the access point name, its password, and a QR code that joins the phone to it.
3. WHEN a phone joins the access point, the system SHALL open the setup page automatically (captive portal) on iOS and Android.
4. The setup page SHALL list nearby networks and let the recipient pick one and enter its password, or type a hidden network name.
5. WHEN credentials are submitted, the system SHALL try them and show success or failure on both the setup page and the panel within 30 s.
6. IF the credentials fail, THEN the system SHALL stay in setup mode and let the recipient retry.
7. The setup flow SHALL need no app install and no account login.
8. WHEN the device has connected successfully, the setup page SHALL end with a link to this device's page in the radar service, so the recipient can sign in (010) right away.
9. WHEN the device has connected successfully, the panel SHALL show the same link as a QR code for 60 s, in case the phone has already left the setup page.

### R2 — Several saved networks
**User story:** As the recipient or owner, I want the device to remember more than one
network, so that it keeps working when it moves between known places.

**Acceptance criteria**
1. The system SHALL store at least 5 Wi-Fi networks.
2. WHEN booting or after losing connection, the system SHALL try saved networks, strongest signal first.
3. The radar service SHALL let the owner or recipient add a network to the device in advance (e.g. before a move) and remove saved networks (007 R4).

### R3 — Moving to another network
**User story:** As the recipient, I want to move the device to a new home or router, so
that it keeps working even if the old network no longer exists.

**Acceptance criteria**
1. IF no saved network is reachable for 2 minutes, THEN the system SHALL enter setup mode (R1) while continuing to retry saved networks in the background.
2. WHEN a saved network becomes reachable while in setup mode and no one is using the setup page, the system SHALL leave setup mode and connect to it.
3. WHEN the device is power-cycled 3 times within 30 s (unplug/replug), the system SHALL enter setup mode even if a saved network is reachable. (Last resort — normally R3.1 or the remote command in 007 R6.2 covers it.)
4. WHILE in setup mode for a reachable-network override (R3.3, R3.5 or 007 R6.2), the system SHALL return to normal operation after 10 minutes without a submission.
5. WHEN the board's BOOT button is held for 5 s while the device is running, the system SHALL enter setup mode. (The button is reachable from outside the enclosure.)

### R4 — Link to the radar service
**User story:** As the owner, I want the device to stay connected to my service, so that I
can manage it remotely.

**Acceptance criteria**
1. The device SHALL only make outbound connections (no inbound ports, no router changes).
2. The device SHALL authenticate to the service with its own per-device credential.
3. WHEN connected to the internet, the device SHALL reach the service within 30 s and report its status (007 R5).
4. WHEN the device is not yet linked to the service, the panel SHALL show a pairing code (007 R3).
5. WHILE connected, the device SHALL receive configuration changes and remote commands within 60 s of them being made in the service.
6. WHILE connected, the device SHALL receive new or updated screens from the service within 2 s of the service building them (needed for flight priority, 001 R3).

### R5 — Offline resilience
**User story:** As a household member, I want the display to keep working during an
outage, so that it isn't a dead box on the wall.

**Acceptance criteria**
1. The device SHALL store its last received configuration and screens and use them after a reboot, even if the service is unreachable.
2. IF the service is unreachable, THEN the device SHALL keep rotating its last received screens until each reaches its staleness limit (001 R2.3), and retry with exponential backoff up to 5 minutes.
3. IF the service is unreachable but Wi-Fi is fine, THEN the device SHALL NOT enter setup mode.
4. WHILE the service or internet is unreachable, the panel SHALL show a small, unobtrusive indicator rather than replacing the screens.

### R6 — Time
**Acceptance criteria**
1. WHEN connected, the system SHALL sync the clock via NTP.
2. The system SHALL use the configured time zone (default Europe/Brussels) including DST.

### R7 — Serial log
**User story:** As the owner, I want to see what the device is doing over USB, so that I
can test and debug it without the panel (or when the panel shows nothing useful).

**Acceptance criteria**
1. WHEN the device's connection state changes (Wi-Fi mode, setup screen, joining a network, link to the service, offline indicator, pairing code, update progress, BOOT countdown), the device SHALL write one line describing the new state to its USB serial log.
2. WHEN the device receives a configuration, a playlist, a screen or a command, or an update fails, it SHALL write one line saying so (with the reason for a failure).
3. The serial log SHALL NOT contain Wi-Fi passwords or the device credential.
4. The serial log SHALL NOT contain the setup access point password, except in the bench test build (`lolin_s3_test`, never shipped), where it is printed so the portal can be tested without the panel.

## Non-functional requirements
- **NFR1 (recovery):** WHEN a saved network comes back after an outage, the device SHALL be back online within 5 minutes without anyone touching it.
- **NFR2 (security):** Wi-Fi passwords and the device credential SHALL be stored encrypted on the device and never sent back to any UI.
- **NFR3 (security):** The setup access point SHALL be password-protected, with the password shown only on the panel.
- **NFR4 (usability):** A non-technical person SHALL complete Wi-Fi setup in under 5 minutes using only the instructions on the panel.

## Out of scope
- Ethernet, cellular, Bluetooth setup.
- Enterprise Wi-Fi and captive-portal networks (hotels, campuses).
- Everyday settings on the device itself — these are in the radar service (007).

## Open questions
- [x] Unplug/replug 3 times to force setup mode → acceptable as last resort (R3.3).
- [x] Link to the radar service at the end of setup → yes (R1.8, R1.9).
- [x] BOOT button reachable in the enclosure → yes (R3.5).

## Changelog
- 2026-12-09 — Draft created as "Setup & configuration".
- 2026-12-09 — Reworked for a remote, unattended device: settings page and OTA moved to 007/008; multiple networks, moving networks, service link and offline behaviour added. Renamed to "Device setup & connectivity".
- 2026-12-09 — Service builds screens: screen push (R4.6), offline uses last screens (R5); BOOT-button option (R3.5).
- 2026-12-09 — BOOT button confirmed reachable (R3.5 no longer optional); service link after setup (R1.8, R1.9).
- 2026-12-09 — Approved.
- 2026-12-10 — R7 (serial log) added so the network, portal and update checks can run before the panel has power; owner-approved.
- 2026-12-12 — R1.8 points at 010 for signing in.
