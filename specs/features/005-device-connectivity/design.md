# 005 Device setup & connectivity — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-09

## Overview
A small state machine in the firmware's `net` task (arch §9) owns Wi-Fi: connect to saved
networks, fall back to a captive-portal access point, and keep the WebSocket to the
service alive. Setup mode is the same code path whether triggered by no network, the
BOOT button, the power-cycle trick, or a remote command.

## Wi-Fi state machine

```mermaid
stateDiagram-v2
  [*] --> Connecting
  Connecting --> Online: saved network joined
  Connecting --> Setup: none reachable for 2 min (R3.1)
  Online --> Connecting: link lost
  Online --> Setup: BOOT 5 s (R3.5) / power-cycle x3 (R3.3) / cmd setup (007 R6.2)
  Setup --> Online: credentials OK (R1.5)
  Setup --> Online: saved network back & portal idle (R3.2)
  Setup --> Online: override timeout 10 min (R3.4)
```

- **Covers:** R1, R2, R3, NFR1
- Saved networks: up to 8 in NVS (R2.1), each `{ssid, psk, last_ok}`. Scan, then try
  known ones strongest first (R2.2). The list is merged with the `wifi` section of the
  config from the service (R2.3); local additions from the portal are reported back.
- While in `Setup`, the radio runs **AP+STA**: the AP serves the portal while STA keeps
  trying saved networks every 30 s while the page is idle (R3.1, R3.2). Setup ends only on
  an actual join: a saved network in range that refuses the device (changed password)
  must not take the setup network away.
- A device with no saved network at all starts in setup mode at once (R1.1).
- "Portal idle" = no HTTP request in the last 2 minutes.

## Setup mode (captive portal)

- **Covers:** R1.1–R1.9, NFR3, NFR4
- AP name `radar-XXXX` (last 4 hex of MAC); WPA2 password: 8 random digits generated per
  setup session, shown only on the panel (NFR3).
- Panel shows: QR code `WIFI:T:WPA;S:radar-XXXX;P:12345678;;` (version 3, 29×29 modules,
  scaled ×2 → 58 px high, 3 px lit margin instead of the standard 4-module quiet zone —
  the dark panel around it does the rest; checked with a QR reader), AP name and password
  in text (R1.2). The setup screens are
  built into firmware (they must work with no service).
- DNS server answers every name with the AP IP; HTTP handlers for the OS probe URLs
  (`/generate_204`, `/hotspot-detect.html`, `/connecttest.txt`, …) redirect to `/` so
  iOS and Android open the page automatically (R1.3).
- Portal page: plain HTML + a few lines of JS, served from flash: network list from a
  scan, password field, "other network" field (R1.4). Endpoints: `GET /scan`,
  `POST /join`, `GET /status` (`firmware/lib/setup/src/portal_page.h`). On submit: try to join in STA while
  keeping the AP up, report result on page and panel within 30 s (R1.5, R1.6).
- On success: page shows a link `https://<service>/d/<device-id>`; panel shows the same
  as a QR for 60 s (R1.8, R1.9). The service URL comes from firmware/NVS (arch §6).

## Forcing setup mode

- **Covers:** R3.3, R3.5, R3.4
- **Power-cycle ×3:** at boot, increment `boot_burst` in NVS; clear it after 10 s of
  uptime. If it reaches 3 → enter Setup with `override=true`.
- **BOOT button (GPIO 0):** sampled by the `health` task after boot (it is only a
  strapping pin at reset). Held ≥ 5 s → Setup with `override=true`. Panel shows a
  countdown after 2 s so the user knows it's working.
- `override=true` adds the 10-minute idle timeout (R3.4).

## Service link

- **Covers:** R4.1–R4.6, R5
- WebSocket per arch §6. URL in NVS, default compiled in. TLS with the embedded CA bundle.
- Unpaired (no token in NVS): `hello` without token → service replies `pair.code`;
  panel shows the code large (R4.4). On `pair.ok` the token is stored and the
  connection continues as normal.
- Token rejected (revoked, 007 R3.6) → delete token, back to pairing.
- Reconnect backoff 1 s, 2 s, 4 s … capped at 5 min (R5.2). Wi-Fi up but service down
  never triggers Setup (R5.3).
- Offline indicator: a 2×2 px dot in the top-right corner, amber = no service,
  red = no internet (R5.4). Drawn by the display task over every screen.
- Persistence: last `config` and all screens are written to LittleFS when received;
  loaded at boot before the network is up (R5.1).

## Time

- **Covers:** R6
- SNTP (`pool.ntp.org`, plus the service's `Date` header as fallback). POSIX TZ string
  comes from the service config as `tz_posix` (it converts `Europe/Brussels` →
  `<+01>-1<+02>,M3.5.0/2,M10.5.0/3`; numeric names are always valid POSIX).

## Error handling
| Situation | Behaviour |
|-----------|-----------|
| Wrong Wi-Fi password in portal | Stay in Setup, show "Wrong password" on page + panel (R1.6) |
| Network has no internet | Online but service unreachable → keep screens, amber dot |
| NVS corrupted | Erase NVS namespace, start in Setup (device still pairs again) |
| Portal open but nobody finishes | Keeps retrying saved networks (R3.2) |

## Serial log (R7)
Two kinds of line, written to the native-USB serial port at 115200 baud, prefixed with
seconds since boot:

- **State lines** — the health task copies the shown state from `app` into a plain
  `diag::Snapshot` every 100 ms; `diag::changes(before, after)` returns one line per field
  that changed (`wifi: setup (no network)`, `link: pairing, code 4F7K2Q`, `update: 40 %`).
  Polling one snapshot keeps the log out of the code paths it describes; a change shorter
  than 100 ms may be missed, which is fine for a human reading along.
- **Event lines** — things that aren't state: config/playlist/screen received, commands,
  join attempts and their result, socket connect failures, update failures with the reason.

- **Memory lines** — internal heap free, minimum and largest block, and PSRAM free, at
  boot stages and every minute (arch §9 budget; the soak test watches them).

Secrets never go in (R7.3). The setup password is added to the setup line only when built
with `RADAR_LOG_SETUP_PASSWORD`, which only `lolin_s3_test` sets (R7.4, NFR3).

## Testing strategy
- **Unit (host, PlatformIO native):** state machine transitions incl. timers (R3.x),
  boot-burst counter, backoff schedule.
- **On hardware:** captive portal on iOS + Android (R1.3), QR scan (R1.2), BOOT and
  power-cycle triggers, router switched off/on (NFR1).
- **Usability (NFR4):** one non-technical person sets it up from the panel instructions.

## Alternatives considered
| Option | Why not |
|--------|---------|
| ESP-IDF `wifi_provisioning` (SoftAP/BLE) | Needs Espressif's phone app (R1.7) |
| WiFiManager library | Hard to integrate with our panel UI, AP+STA retry and override timer |
| Open (no password) AP | Neighbours could hijack setup; password costs one QR scan |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-10 — QR margin and portal endpoints recorded as built; the QR library is vendored (C23 fix).
- 2026-12-10 — Setup exit on an actual rejoin only; immediate setup without saved networks.
- 2026-12-10 — Serial log (R7) design added.
- 2026-12-10 — Bench: only power-on resets count towards the 3-power-cycle trigger (R3.3); crash restarts had put the device in setup mode.
