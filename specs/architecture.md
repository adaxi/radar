# radar — System architecture

Status: Approved
Requirements: product.md and features/*/requirements.md (all Approved)
Last updated: 2026-12-18

Cross-cutting design shared by every feature. Feature `design.md` files refer to the
sections here (e.g. "arch §4") instead of repeating them.

## 1. Overview

```mermaid
flowchart LR
  subgraph Home["Recipient's home"]
    D["Device<br/>ESP32-S3 + 128×64 panel"]
    P["Phone<br/>(setup, config)"]
  end
  subgraph Host["Owner's host (Docker)"]
    S["radar service<br/>TypeScript / Node.js, single container"]
    DB[("MySQL")]
    V[("Volume<br/>firmware, assets")]
  end
  subgraph Ext["Free data sources"]
    F["ADS-B / routes"]
    W["Open-Meteo"]
    C["CoinGecko"]
  end
  D -- "WSS (outbound only)" --> S
  P -- HTTPS --> S
  O["Owner browser"] -- HTTPS --> S
  S --> DB
  S --> V
  S --> F & W & C
```

The service fetches data, **renders every screen to pixels**, and pushes them to the
device. The device stores screens, runs the rotation, drives the panel, and reports
status. (product.md "System overview")

## 2. Key decisions

| # | Decision | Why | Alternatives rejected |
|---|----------|-----|-----------------------|
| D1 | **Service in TypeScript on Node.js 22 LTS**: Fastify (HTTP) + `ws` (device gateway), `mysql2` + Kysely (typed SQL, migrations), Zod (validation and settings schemas), Vitest | Owner's choice; one language for UI and backend; strong typing for the protocol (types shared with test tools) | Go (initial proposal, replaced by owner decision); Python |
| D2 | **Web UI server-rendered** with a small `html` tagged template that escapes every value by default, + htmx; no client-side framework | Phone-friendly, forms generated from screen-type Zod schemas (007 R4.2), little moving parts; safe-by-default escaping | SPA (React/Vue: extra build, API surface to secure); `@kitajs/html` TSX (children are *not* escaped unless marked — easy XSS) |
| D9 | **Own pixel renderer in pure TypeScript** (BDF bitmap fonts, RGB565 buffer); `sharp` only to decode/resize logos | Pixel-exact text without anti-aliasing at 128×64; no native canvas dependency | `node-canvas` / `skia-canvas` (anti-aliased text, native build) |
| D3 | **Device ↔ service over one WebSocket (WSS)**, opened by the device | Outbound only (005 R4.1); push in < 2 s (005 R4.6); one container, no broker | MQTT (needs a broker container); HTTP polling (latency, battery of requests) |
| D4 | **Service renders screens as bitmaps**; device only composites layers and scrolls | New screen types need no firmware (008 R4.1); pixel-perfect preview for free (007 R5.3) | Device-side layout templates (firmware churn) |
| D5 | **Firmware: PlatformIO + Arduino-ESP32 (ESP-IDF 5 underneath)** with `ESP32-HUB75-MatrixPanel-DMA` | Mature HUB75 DMA driver with ESP32-S3 + 1/32 scan support; IDF features (OTA rollback, NVS) still available | Pure ESP-IDF (more boilerplate for the same result) |
| D6 | **App-level Ed25519 signature on firmware**, no Secure Boot | Secure Boot burns eFuses irreversibly — one mistake bricks a device we can't reach | Secure Boot v2 |
| D7 | **Config as versioned JSON documents** in MySQL | History + revert (007 R4.6) and optimistic locking (R4.7) are trivial; schema evolves with screen types | One column per setting |
| D8 | **Pairing code is the only way to link a device** — the owner pairs at home before handover | One mechanism covers 007 R3.3 and R3.4 | Baking tokens in at flash time |
| D10 | **Sign-in by emailed single-use link** (010); email through **Scaleway Transactional Email's HTTP API** with one `fetch`, no SDK, capped per month (010 R10) | Nothing for people to remember or hand over; one HTTP call needs no dependency | Passwords; SMTP with nodemailer |
| D11 | **Cloudflare Turnstile** checks the sign-in form before any email is sent (010 R1.12) | Free, usually no puzzle, works on phones; verified server-side with one HTTP call | hCaptcha (more puzzles); reCAPTCHA (tracking, score tuning); proof of work (doesn't detect bots) |

## 3. Service components

```
service/src/main.ts        config from env (Zod-validated), wires everything
service/src/web/           Fastify routes + `html` templates (htmx), sign-in, settings forms
service/src/gateway/       WebSocket endpoint for devices, sessions, message routing
service/src/protocol/      message types shared with the fake device and tests
service/src/devtools/      FakeDevice: speaks the device protocol (tests + CLI)
service/src/screens/       screen-type registry; one folder per type (settings + build)
service/src/render/        canvas 128×64, BDF fonts, images, layer encoding (D9)
service/src/providers/     data source clients with shared cache + rate limiting
service/src/firmware/      release store, signature check, rollout state
service/src/store/         Kysely repositories + migrations
service/src/jobs/          scheduler: polls providers, rebuilds screens, expiry, cleanup
firmware/                  PlatformIO project (D5)
service/tools/             fake-device CLI (pair and view screens without hardware); later sign-firmware
```

**Screen type interface** (D4, 008 R4):

```ts
interface ScreenType<S extends z.ZodTypeAny> {
  id: string;                                  // "crypto"
  minFirmware: string;                         // semver, 008 R4.3
  settings: S;                                 // Zod schema → settings form (007 R4.2)
  build(dev: DeviceContext<z.infer<S>>): Promise<Screen[]>; // fetch via providers + render
}
```

Adding a screen type = adding a folder under `screens/` that registers itself, then
redeploying the container. Nothing changes on devices.

## 4. Screen model

A **screen** is what the device stores and shows:

| Field | Meaning |
|-------|---------|
| `id` | Stable id, e.g. `flight:4CA7B3`, `crypto:0`, `followed:SN2093` |
| `class` | `normal` · `priority` · `event` (see §5) |
| `with_priority` | `true` → also shown in the priority cycle (followed flights, 006 R3.2) |
| `duration_ms` | How long it shows per turn |
| `expires_at` | Absolute UTC time; device drops it after this (001 R2.3, staleness) |
| `stale_style` | Optional: instead of dropping, overlay a "stale" marker (006 R5.3) |
| `layers[]` | 1–4 layers: `{x, y, w, h, bitmap, scroll?: {px_per_s}}` |

**Bitmaps** are RGB565, zlib-compressed. The device inflates with the inflater built
into ESP32 ROM (miniz `tinfl`). A typical screen is 2–6 KB compressed, 16 KB raw.

**Scrolling** (001 R4.2): the service renders long text into a layer wider than its box;
the device scrolls it horizontally at `px_per_s`. This is the only animation the device
does besides transitions.

## 5. Rotation (device side)

The device decides *when* each screen shows; the service decides *what* screens exist.

```
if an `event` screen is pending          → show it once for its duration (006 R6), then continue
elif a `priority` screen is new           → show it now, cutting the current screen short (001 R3.1)
elif an interruption just ended           → show the screen it cut short again (001 R3.3)
else cycle [priority screens, with_priority screens, other normal screens in playlist order]
     (no priority screens → playlist order)                                  (001 R2, R3.2, 006 R3.2)
skip expired screens; if nothing is left → status screen (001 R2.4)
```

Nearby flights are `priority` screens: the service puts them while the aircraft is in
the watch area and deletes them when it leaves (or they expire after 30 s, 002 R3.1).
Takeoff/landing are `event` screens (006 R6).

## 6. Device ↔ service protocol

One WebSocket at `wss://<service>/device/ws`, opened by the device.
Header `Authorization: Bearer <device token>` (or none while unpaired).
Control messages are JSON text frames. A `screen.put` is followed by **one binary frame**
holding all its layers' compressed bytes back to back; each layer's `bytes` field gives
its length.

| Direction | Message | Purpose |
|-----------|---------|---------|
| D→S | `hello {hw_id, fw, caps}` | Start of session (must arrive within 10 s); token is in the upgrade header (`Authorization: Bearer`), or for browsers in the subprotocol list `["radar.v1", "token.<t>"]` |
| S→D | `hello.ok {device_id, server_time}` | Token accepted; full sync follows |
| S→D | `auth.invalid` | Token unknown/revoked or presented by other hardware → device deletes it; pairing follows |
| S→D | `pair.code {code, expires_at}` / `pair.ok {device_id, token}` | 007 R3.4, R3.5; a new code replaces an expired one while connected |
| S→D | `config {version, doc}` | Device-relevant config (rotation, brightness, night, tz, Wi-Fi list, panel timing — 011 R1) |
| S→D | `screen.put {screen}` + binary layers | Add/replace a screen (005 R4.6) |
| S→D | `screen.del {id}` | Remove a screen |
| S→D | `playlist {ids[]}` | Order of normal screens |
| S→D | `cmd {id, name, args}` | reboot, test pattern, show screen, setup mode, ota (007 R6, 008 R1) |
| D→S | `ack {id, ok, err?}` | Result of config/cmd (007 R6.3) |
| D→S | `ota.progress {version, pct}` | Firmware download/install progress (008 R1.5); `hello` may carry `rolled_back_from` (008 R2.3) |
| D→S | `status {...}` every 60 s | fw, rssi, ssid, uptime, heap, reset reason, current screen (007 R5) |
| D→S | `log {entries[{lvl, msg, t}]}` batched | 007 R5.2 |
| S→D | `log.live {for_s}` | Stream the log for `for_s` s (≤ 60; 0 stops); renewed every 10 s while a live log page is open (011 R2) |
| D→S | `log {live: true, entries[], dropped}` | Live log lines, ≤ 50/s, not stored; `dropped` = lines dropped since the last batch (011 R2.4, R2.7) |
| both | ping/pong every 20 s | Dead-connection detection |

On (re)connect the service sends a full sync (config + all current screens), so the
device never needs a diff history. Reconnect backoff: 1 s → 5 min (005 R5.2).

## 7. Persistence (MySQL)

| Table | Content |
|-------|---------|
| `devices` | id, name, hw_id, token_hash, owner_id, fw_current, fw_target, last_seen |
| `accounts` | id, email (unique), display_name, role (admin/user), last_sign_in_at (010) |
| `sign_in_links` | token_hash, email, next, expires_at, used_at (010) |
| `mail_counts` | month (YYYY-MM, UTC), sent: sign-in emails per month (010 R10) |
| `device_shares` | device_id, email: members of a device, by address (010 R9) |
| `device_events` | device_id, t, actor, kind (shared/unshared/left/moved), detail (010) |
| `config_versions` | device_id, version, doc (JSON), author_id, author_name, created_at — newest = current |
| `followed_flights` | device_id, flight_no, date, state, last_data (JSON), expires_at |
| `device_status` | latest status JSON per device |
| `device_logs` | device_id, t, level, msg — purged after 7 days |
| `commands` | device_id, name, args, created_by, state, result |
| `firmware_releases` | version, notes, file path, sha256, signature, min_hw |
| `assets` | kind (airline_logo, coin_logo, icon), key, file path, source, fetched_at |
| `cache` | provider, key, value (JSON), expires_at — route lookups, etc. |
| `sessions` | browser sessions: account_id, expires_at (010) |

Files (firmware images, asset originals) live on the mounted volume `/data` (007 R1.3).

Device-owned tables (`config_versions`, `device_status`, `device_logs`, `commands`,
`followed_state`) have real foreign keys to `devices` with `ON DELETE CASCADE`, added in
migration 0010: MySQL ignores `REFERENCES` written inline on a column, which is how the
earlier migrations declared them. Use `addForeignKeyConstraint` for new ones.

**MySQL 8 and MariaDB 10.11** are both supported; the integration tests run on each in CI
(`RADAR_TEST_DB=mariadb:10.11 npm run test:int` locally). Use only SQL both accept: lock rows
with `FOR UPDATE`, never `FOR SHARE` (a syntax error in MariaDB), and expect JSON columns to
come back as strings from MariaDB. MariaDB also honours inline `REFERENCES`, so the five
tables above have their foreign key twice there, with the same effect.

From 0012 (010, accounts) migrations are forward-only: 0012, which creates the sessions
table per account, has no `down`. Back up the database before updating.

## 8. Security

- TLS everywhere; the service runs behind the owner's reverse proxy (007 R1.6, NFR1).
- **People** sign in with single-use links sent by email (D10, 010). **Sign-in link
  tokens**, **session cookies** and **device tokens** (firmware auth, 005 R4.2) are
  random 256-bit values stored as SHA-256 hashes (they're high-entropy, so a slow hash
  isn't needed). A link only signs in through a button on the page it opens, so mail
  scanners can't use it (010 NFR3).
- Roles are read from the account on every request; admins are named by
  `RADAR_ADMIN_EMAILS` when their account is created (010 R3).
- The sign-in form needs a passed Turnstile check before an email is sent (D11), and fails
  closed when Turnstile can't be reached.
- Request logs redact a sign-in link's token; email addresses appear in logs only in
  errors about sending email (010 NFR1, NFR4).
- Sign-in emails: 5 per hour per address, 20 per hour per IP (010 NFR2). The IP is
  the one the reverse proxy saw: the service trusts exactly one proxy hop, so a client's own
  `X-Forwarded-For` can't change it. The limiter's memory is bounded.
- Port 8080 is published on `127.0.0.1` only by default (`RADAR_BIND`); Docker bypasses
  host firewalls, so it must not listen publicly.
- Unlinked device connections waiting for a pairing code are capped (50).
- The device sends its token only to the service's own host (same host and port, HTTPS
  when the link is `wss://`) and doesn't follow redirects when downloading firmware.
- Known limit: the device token sits in NVS without flash encryption (D6 rules out burning
  eFuses), so someone with the device in hand could read it. Revoking the device
  (007 R3.6, "Unlink device") makes it useless.
- Firmware: Ed25519 signature over the image's SHA-256; public key compiled into
  firmware; private key stays with the owner, never on the server (008 NFR1, D6).
- The device pins the service's TLS CA bundle (Mozilla bundle in firmware).

## 9. Firmware structure

| Task | Core | Role |
|------|------|------|
| `display` | 1 | HUB75 DMA refresh is hardware; this task composites the current screen, scroll, transitions at 60 fps |
| `rotation` | 1 | §5 state machine, brightness/night schedule |
| `net` | 0 | Wi-Fi manager (005), WebSocket client, message handling |
| `ota` | 0 | Download, verify, flash, rollback marking (008) |
| `health` | 0 | Task watchdog, crash-loop counter, status reports |

Storage: **NVS** (encrypted) for Wi-Fi list, token, service URL, counters; **LittleFS**
for the last config and screens (005 R5.1).

Internal RAM is the scarce resource (measured on the board, 2026-12-10): of ~300 KB the
HUB75 DMA buffers take ~150 KB, Wi-Fi and the tasks ~60 KB, and each TLS connection
~40 KB (two 16 KB record buffers). This core's mbedTLS allocates internal only, which left
28 KB free with the service link on `wss://` — too little for the update download's second
TLS connection. So: frame buffers live in PSRAM, allocations of 512 bytes and up go to
PSRAM (`heap_caps_malloc_extmem_enable(512)`), mbedTLS allocates PSRAM-first through
`mbedtls_platform_set_calloc_free` (what IDF's `MBEDTLS_EXTERNAL_MEM_ALLOC` does), and
the serial log prints internal free / minimum / largest block every minute. Budget:
**≥ 60 KB internal free while online**.

Flash layout (assumes 16 MB flash + PSRAM, see §11): `nvs` · `otadata` · `app0` 3 MB ·
`app1` 3 MB · `littlefs` ~9 MB.

## 10. Data sources (free; all calls made by the service)

| Need | Primary | Fallback | Notes |
|------|---------|----------|-------|
| Aircraft near a point | adsb.fi open data `/api/v3/lat/{lat}/lon/{lon}/dist/{nm}` | adsb.lol `/v2/point/...` (500/day without key → 3-min polling while on fallback) | No key; 1 req/s; readsb JSON incl. callsign, type, alt, gs (see sources.md) |
| Callsign → airline + route | adsbdb `/v0/callsign/{cs}` | adsb.lol `routeset` | Cached per callsign for the day (002 R4) |
| Followed flight live position | adsb.fi `/api/v2/callsign/{cs}` | adsb.lol | Flight number (IATA) → ICAO callsign via adsbdb airline lookup |
| Followed flight schedule times | AeroDataBox free plan, optional `RADAR_AERODATABOX_KEY` | none → times omitted | 006 R2.4 is "when available" |
| Weather | Open-Meteo `/v1/forecast?current=temperature_2m` | — | No key |
| Crypto prices + logos | CoinGecko `/api/v3/coins/markets` (works keyless; optional free demo key) | — | One call covers all coins of all devices |
| Airline logos | Open-source logo set, license-checked; admin upload (008 R5.2) | Text fallback (002 R6.2) | Rendered to fixed size by the service |

Verified 2026-12-09 — results, limits and terms in [sources.md](sources.md).

## 11. Risks & assumptions

| Risk | Mitigation |
|------|------------|
| Exact board variant unknown (flash/PSRAM size, octal PSRAM pins) | Confirm module before pin mapping; octal-PSRAM GPIO 35–37 and strapping pins (0, 3, 45, 46) excluded from HUB75 |
| Free ADS-B sources change terms or disappear | Provider interface with fallback; flights degrade gracefully (002 R5) |
| Bad firmware cuts off the device | IDF app rollback + "valid only after service contact" (008 R2), D6 |
| Service down → content stale | Device keeps last screens until expiry (005 R5); status screen otherwise |
| HUB75 timing on long DuPont wires | 20 cm jumpers OK at lower clock; driver clock configurable |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Service language changed from Go to TypeScript (D1, D2, D9 added).
- 2026-12-09 — Data sources updated after verification: adsb.fi replaces airplanes.live (now key-only).
- 2026-12-09 — §5: planes join the cycle at its start instead of replacing it (owner change to 001 R3.2).
- 2026-12-09 — Browser emulator (009): token may travel as a WebSocket subprotocol; rotation rules live in `service/src/shared/rotation.ts` with shared scenarios in `testdata/rotation/`.
- 2026-12-09 — From 007/T2–T4: D2 uses an escape-by-default `html` template instead of @kitajs/html; protocol gains `hello.ok` / `auth.invalid` and one binary frame per `screen.put`; fake device lives in `service/`.
- 2026-12-09 — Approved.
- 2026-12-10 — Security review: one proxy hop trusted, bounded limiter, localhost port binding, pairing cap, device token pinned to the service host; NVS token limit noted.
- 2026-12-10 — §9: internal RAM budget, from the board (11 KB left before; ~78 KB after moving frames and ≥512-byte allocations to PSRAM).
- 2026-12-10 — §7: foreign keys were never created (inline REFERENCES is ignored by MySQL); migration 0010 adds them. Found while adding device removal (007 R3.7).
- 2026-12-10 — §9: mbedTLS allocates from PSRAM first (bench on wss://radar.adaxisoft.be: 28 KB internal left with TLS in internal RAM).
- 2026-12-12 — D10 (sign-in by emailed link); §7 accounts, links, shares, events, sessions per account, forward-only from 0011; §8 secrets replaced (010).
- 2026-12-12 — D11: Cloudflare Turnstile before sign-in emails (010 R1.12).
- 2026-12-12 — D10: Scaleway TEM instead of Postmark; §7 `mail_counts` (010 R10).
- 2026-12-12 — §8: request logs redact sign-in link tokens; addresses only in email-sending errors (010 T6).
- 2026-12-12 — Removed the shared-secret model from the text; only accounts (010) are described.
- 2026-12-18 — §6: `config` carries panel timing; `log.live` and live `log` batches (011).
- 2026-12-28 — §7: MariaDB 10.11 supported and tested next to MySQL. Moving a device (010 R7.2) failed there because it used `FOR SHARE`.
