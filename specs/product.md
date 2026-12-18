# radar — Product

Status: Approved
Last updated: 2026-12-12

## Problem
Planes fly over the house all day and there's no glanceable way to see what they are.
Phone apps take several taps. Weather and crypto prices have the same problem: they're
useful at a glance but not worth unlocking a phone for.

## Vision
A wall-mounted LED matrix that shows the flight passing overhead right now, and cycles
through weather, crypto prices and followed flights when the sky is quiet. It lives in
someone else's home and is configured, updated and extended entirely over the internet.

## Users
| Persona | Goal | Context |
|---------|------|---------|
| Household member | Glance at the wall and know which plane is overhead | At the device's location; 1–5 s attention, 1–4 m away |
| Recipient | Get the device online, change what it shows, follow their own flights | Lives with the device; non-technical; uses a phone browser |
| Owner / maker | Configure, monitor, update and extend the device without ever touching it | Remote; technical; hosts the radar service |

Everyone signs in with their own account by email (010). The owner is an **admin** and can
manage every account and device; the recipient is a **user** and manages the devices they
own or that were shared with them, with the same configuration rights on them as the owner (007).

## System overview
The system has two parts:
- **radar service** — a web application the owner self-hosts as a Docker container with a
  MySQL database. It manages one or more devices. It **fetches all data** (flights,
  weather, crypto, logos), **builds every screen**, and sends finished screens to the
  device. Both users configure devices through it; it also distributes firmware.
- **Device** — the ESP32-S3 + LED panel at the recipient's home. A thin display: it
  connects outbound over Wi-Fi, receives screens and settings, shows them in rotation,
  and reports its status. It never calls third-party data APIs.

"The system" in feature specs means device + service together.

Consequences:
- New screen types are mostly service-side work; firmware changes only when the device
  needs a new display capability (008 R4).
- API keys, logos and rate limits live in the service, not on the device.
- If the service is down, the device keeps showing its last screens until they go stale.

## Scope
**In scope**
- Flight info for aircraft near a configured location (002).
- Following specific flights anywhere in the world (006).
- Current temperature for the configured location (003).
- Prices of a configurable list of cryptocurrencies (004).
- Cycling between screens, with nearby flights taking priority (001).
- Wi-Fi setup and moving to a new network without cable or tools (005).
- A self-hosted web service where owner and recipient configure the device (007).
- Personal accounts with sign-in links sent by email, and admin/user roles (010).
- Remote firmware updates and adding new screen types remotely (008).
- A device emulator in the browser, for testing and showing screens without hardware (009).
- Diagnostics for admins: panel timing settings and a live device log in the browser (011).

**Out of scope (non-goals)**
- Receiving ADS-B radio signals locally (no SDR; data comes from the internet).
- Touch or button interaction on the device itself (none in the BOM).
- Historical charts, alerts, notifications.
- Battery operation.
- A commercial multi-tenant SaaS (billing, plans, per-account quotas). Anyone may create an
  account (010), but the service is one owner's self-hosted install.

## Constraints
**Hardware (fixed)**
| Part | Notes |
|------|-------|
| Cailiang D-P2.5(1515)-32S-320X160 | 128×64 RGB, HUB75, 1/32 scan (needs address line E), 320×160 mm |
| Wemos S3 (ESP32-S3) | Wi-Fi 2.4 GHz only, drives the panel directly over HUB75 |
| 2200 µF 25 V capacitor | Across the panel's 5 V input to absorb current spikes |
| DuPont F-F jumpers 20 cm | ESP32 → HUB75 wiring |
| Goobay 230 V power cable | Mains lead (5 V supply sourced separately, outside this project's scope) |

**Deployment**
- **No physical access after handover.** Everything after the device leaves the owner's
  hands — configuration, diagnosis, firmware updates, new screens — happens remotely.
  A failed update or bad config must never leave the device unreachable.
- **No cable, no tools for the recipient.** The only things the recipient can do
  physically are plug it in, unplug it, and use their phone.
- **Outbound connections only** from the device. No port forwarding or router changes at
  the recipient's home.
- **Service hosting:** Docker container + MySQL, hosted by the owner, reachable over HTTPS
  from the internet.

**Other**
- 128×64 px: with a 5×7 font that's about 21 characters × 8 lines. Every screen must be
  designed for that budget.
- The ESP32 has limited RAM and flash; what the service sends must be compact.
- **Free data sources only** — no paid APIs or subscriptions (free sign-up keys are fine).
- **No dependency on Home Assistant** or other services at the recipient's home.
- Logos (airlines, coins) are stored in the service and drawn into screens there; text fallback when missing.

## Success measures
- A plane visible overhead appears on the display within ~15 s of it entering the area.
- Text is readable from 3 m.
- Runs for months without anyone touching it.
- A config change made in the service shows on the device within 1 minute.
- A new screen type can be rolled out without anyone at the device doing anything.

## Feature map
| ID  | Feature | Spec | Status |
|-----|---------|------|--------|
| 001 | Display & screen rotation | `features/001-display-rotation/` | Spec approved · in progress |
| 002 | Flight info | `features/002-flights/` | Service done · firmware pending |
| 003 | Weather | `features/003-weather/` | Service done · firmware pending |
| 004 | Crypto prices | `features/004-crypto/` | Service done · firmware pending |
| 005 | Device setup & connectivity | `features/005-device-connectivity/` | Device code written · logic tested natively · needs the board |
| 006 | Followed flight | `features/006-followed-flight/` | Service done · firmware pending |
| 007 | radar service (remote management) | `features/007-radar-service/` | Done |
| 008 | Remote updates & new screens | `features/008-remote-updates/` | T1, T5, T6 done · device code written · needs the board |
| 009 | Device emulator | `features/009-device-emulator/` | Done |
| 010 | Accounts and sign-in by email | `features/010-accounts/` | Built (T1–T11) · deploy to radar.adaxisoft.be pending (T12) |
| 011 | Device diagnostics (panel timing, live log) | `features/011-device-diagnostics/` | Built (T1–T7) · bench check on the panel pending (T8) |

## Open questions
- [x] Who builds screens → the service (see System overview).
- [x] One device or several → several (007).
- [x] Recipient may trigger firmware updates and setup mode → yes (007 R6, 008 R1).
- [x] Logins → personal accounts with email sign-in links (010).
- [x] Power supply → taken care of outside the specs.
- [x] Night brightness → covered by the configurable brightness and night schedule (001 R5).
- [x] Location, watch radius, altitude limits → all configurable (007).
- [x] Paid data sources? → No, free only.
- [x] Home Assistant integration? → No, standalone.
- [x] Clock screen? → No.

## Glossary
| Term | Meaning |
|------|---------|
| Device | The ESP32-S3 + LED panel at the recipient's home |
| radar service | The self-hosted web app (Docker + MySQL) used to configure and update devices |
| Screen | One full-panel view (flight, weather, crypto, …) |
| Screen type | A kind of screen (e.g. "crypto"); new types can be added remotely (008) |
| Rotation | The ordered cycle of screens shown when no flight takes priority |
| Watch area | Radius around the configured location in which flights are shown |
| Nearby flight | An aircraft currently in the watch area (002) |
| Followed flight | A flight entered by number + date, shown wherever it is (006) |
| Callsign | Flight identifier broadcast by the aircraft, e.g. `BEL3PL` |
| HUB75 | The parallel interface the LED panel uses |
| OTA | Over-the-air firmware update |
| Account | A person's login to the radar service, identified by their email address (010) |
| Sign-in link | A single-use link sent by email that signs the browser in (010) |
| Admin / user | The two account roles: admins manage everything, users their own devices (010) |

## Changelog
- 2026-12-09 — Draft created; reworked for a remote, unattended device.
- 2026-12-09 — Approved.
- 2026-12-09 — Feature 009 (device emulator) added at owner request.
- 2026-12-12 — Feature 010 (accounts and sign-in by email) added at owner request; replaces the shared secrets of 007 R2. Anyone with an email may create an account; the SaaS non-goal reworded to match.
- 2026-12-12 — Feature map: 010 built, deploy pending.
- 2026-12-12 — Removed the shared-secret model from the text; only accounts (010) are described.
