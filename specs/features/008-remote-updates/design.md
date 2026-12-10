# 008 Remote updates & new screens — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-09

## Overview
Firmware updates use ESP-IDF's A/B OTA partitions with **app rollback**, plus our own
signature check and "valid only after the service answered" rule. New screen types are
service-side code (arch D4), so most "updates" never touch the device.

## Release flow

```mermaid
sequenceDiagram
  participant O as Owner (laptop)
  participant S as Service
  participant D as Device
  O->>O: pio run → firmware.bin; sign SHA-256 with Ed25519 private key
  O->>S: upload bin + version + notes + signature (R1.1)
  S->>S: verify signature with RADAR_FW_PUBKEY, store in /data/firmware
  O->>S: (or recipient) set target version for device (R1.2)
  S->>D: cmd ota {version, url, sha256, sig, urgent}
  D->>D: wait for update window unless urgent (R1.6)
  D->>S: GET firmware (HTTPS, token auth) → write to inactive slot
  D->>D: verify SHA-256 + Ed25519 sig (R1.4, Monocypher) → set boot slot, reboot
  D->>S: hello {fw: new} → service replies → mark app valid (R2.2)
  D-->>S: ack ota ok / rolled_back / failed (R1.5)
```

- **Covers:** R1, NFR1–NFR3
- Signing tool: `service/tools/sign-firmware.ts` (TypeScript, Node's built-in Ed25519 in `node:crypto`), run on the owner's machine; private key never
  uploaded (arch D6). The service re-verifies so a bad upload is rejected early.
- Progress messages: `ota.progress {pct}` every 10 % (R1.5); shown on the device page.
- "Install now" = `urgent: true` (R1.6). Rolling back to an older version is the same flow
  with an older image (R1.2).
- Download streams straight into the inactive partition; any error before the boot slot
  switches leaves the running app untouched (NFR2).

## Never lose the device
- **Covers:** R2
- `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y`. New image boots as `PENDING_VERIFY`.
- `ota` task: after the first successful `hello`/reply exchange → `esp_ota_mark_app_valid_cancel_rollback()` (R2.2).
- If not valid after 10 min → `esp_ota_mark_app_invalid_rollback_and_reboot()` (R2.3).
  Any reset while still `PENDING_VERIFY` makes the bootloader roll back on its own — so
  the first crash already rolls back, which is stricter than R2.3's "3 crashes".
  Next `hello` reports `rolled_back_from`.
- Wi-Fi/setup/pairing/service-link code lives in a `core` module that screen-related
  changes never touch; CI runs the 005 test suite on every firmware build (R2.4).

## Safe mode
- **Covers:** R3
- Crash counter in RTC memory + NVS: incremented at boot, cleared after 5 min uptime.
- On `config` receipt the device stores it as `config.pending`; after 5 min stable it
  becomes `config.good`.
- A crash is a boot whose reset reason is a panic or a watchdog (`ESP_RST_PANIC`,
  `_INT_WDT`, `_TASK_WDT`). Any other reset — power cut, unplugging, reset button, USB,
  planned restart — starts the count over, so moving the device never triggers safe mode.
- 3 crashes within 5 min of a new config → boot with `config.good`, report (R3.1).
- Still crashing (counter ≥ 6) → **safe mode**: display task shows a fixed "Safe mode"
  text, no screens loaded, only `net` + `ota` run (R3.2, R3.3). A config received in safe
  mode is stored, not applied; if it differs from the stored one the device restarts with
  the crash counter at 0 to try it (the service re-sends the same config on every connect,
  so applying it in place could crash safe mode too).
- A revert or safe mode is reported to the service as a `log` entry after `hello.ok`.

## Screen types
- **Covers:** R4
- Implemented in the service per arch §3. Registering a new type makes its settings
  appear for every device (R4.1, R4.2).
- `MinFirmware()` compared with the device's reported version; the enable toggle is
  disabled with "needs firmware ≥ x.y" (R4.3).
- Build errors: the screen is omitted from the next push, error logged with the screen
  type and device (R4.4).
- Device capabilities are declared by the firmware in `hello {caps: ["scroll", "fade", …]}`
  so the service can also gate on capability rather than version.

## Assets
- **Covers:** R5
- `assets` table + files in `/data/assets` (arch §7). Admin page: list, upload PNG/SVG to
  replace a logo by key (airline ICAO / coin id) (R5.2).
- Logos are re-rendered into screens on the next build — no device involvement.
- Auto-fetched logos store `fetched_at`; a weekly job refreshes the oldest ones (R5.3).
  Uploaded logos are never overwritten by auto-fetch.

## Error handling
| Situation | Behaviour |
|-----------|-----------|
| Upload signature invalid | Rejected with a message, nothing stored |
| Device offline when target set | Delivered on reconnect (full sync includes `fw_target`) |
| Download interrupted | Retry 3× with backoff, then `ack failed`; running app untouched |
| Device reports rollback | Service sets `fw_target = fw_current`, shows a red notice |

## Testing strategy
- **Unit (service):** signature verification, version comparison, capability gating.
- **Unit (firmware, native):** crash counter, config good/pending logic.
- **On hardware:** OTA happy path; pull power mid-download; flash a build that never
  contacts the service → must roll back within 10 min; build that panics at boot.

## Alternatives considered
| Option | Why not |
|--------|---------|
| Secure Boot v2 + flash encryption | Irreversible eFuses; a mistake can't be fixed remotely (arch D6) |
| Device pulls updates from GitHub releases | Extra dependency; service already has auth and status |
| Scriptable screens on device (Lua/Berry) | Larger attack surface; service-side rendering already covers new screens |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Signing tool in TypeScript (arch D1).
- 2026-12-09 — Approved.
- 2026-12-10 — Device check uses Monocypher 4.0.2 (vendored; mbedTLS has no Ed25519). Crash counter as built: revert when 3 short boots preceded this one with a pending config, safe mode after 6.
- 2026-12-10 — Safe-mode config handling and reporting as built; SHA-256 via the Arduino Hash library (mbedTLS 4 made its SHA-256 header private); download via esp_http_client with the CA bundle.
- 2026-12-10 — Security review: firmware downloads only from the service's own host, no redirects (`ota::downloadAllowed`, `test/test_ota`).
- 2026-12-10 — Only panics and watchdog resets count as crashes (bench: quick resets reached safe mode).
- 2026-12-10 — Bench: the Arduino core confirmed every new image at boot (its weak `verifyRollbackLater()` returns false), so a bad update could never roll back; `main.cpp` now overrides it. The update task's creation is checked (it failed silently with ~20 KB internal heap left) and the update fails with a reason instead.
- 2026-12-10 — Bench: rollback reports use the version written to NVS (`ota_ver`) at install, not the image descriptor.
- 2026-12-10 — Crash counter = crashes in a row (0 after 5 minutes up); revert at 3, safe mode at 6. It used to include the first boot, so a device that had run 5 minutes needed 4 and 7.
- 2026-12-10 — Bench: the config reverted from is remembered by its hash (NVS `bad_cfg`) and ignored when the service re-sends it, in normal and safe mode; a config is only stored as pending when it differs from the current one. The service keeps the "rolled back" notice across reconnects.
- 2026-12-10 — Bench: device page shows a "restarting" step (verified and installed, waiting for the new version's hello) instead of "downloading 100%" until the jump to "Running".
