# 007 radar service — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-12

## Overview
One Node.js process written in TypeScript (arch D1) serving the web UI, the device
WebSocket gateway, and background jobs that fetch data and build screens. Packaged as a
small Docker image.

## Hosting
- **Covers:** R1, NFR5
- Image: multi-stage build — `node:22-alpine` compiles TypeScript (`tsc`) and prunes dev
  dependencies; runtime stage `node:22-alpine` with only `dist/`, production
  `node_modules`, fonts and static files; runs as non-root. Roughly 190 MB.
- Environment:

| Variable | Example | Purpose |
|----------|---------|---------|
| `RADAR_DB_URL` | `mysql://radar:pw@mysql:3306/radar?allowPublicKeyRetrieval=true` | MySQL (R1.3); extra `mysql2` options as query parameters, e.g. `ssl` for a remote DB |
| `RADAR_PUBLIC_URL` | `https://radar.example.com` | Links, QR codes, device URL |
| `RADAR_DATA_DIR` | `/data` | Volume for firmware + assets (R1.3) |
| `RADAR_FW_PUBKEY` | base64 Ed25519 public key | Verify uploads before offering them (008) |
| `RADAR_COINGECKO_KEY` etc. | | Free data-source keys |
| `RADAR_ADMIN_EMAILS`, mail and Turnstile variables | | Sign-in (010 design "Configuration") |

- Environment parsed and validated with Zod at start; bad config → clear error and exit.
- Migrations: Kysely `Migrator` with migration files shipped in the image, run on start (R1.4).
- `GET /healthz` → 200 when DB reachable (R1.5). Trusts `X-Forwarded-*` from the proxy (R1.6).
- Example `docker-compose.yml` with MySQL shipped in the repo.
- Footprint target: < 200 MB RSS with a handful of devices (`--max-old-space-size=256`).

## Access
- **Covers:** NFR3, NFR6
- Sign-in, accounts, roles and who may open which device: 010 design.
- Session cookie: `HttpOnly; Secure; SameSite=Lax`, 30 days sliding (010 R1.8, arch §8).
- Rate limit on sign-in (NFR3, 010 NFR2, arch §8). CSRF: session cookie is `SameSite=Lax`
  and every POST must carry an `Origin` (or `Referer`) matching the service's own host;
  no per-form tokens needed.
- Mobile-first layout, plain CSS, htmx for partial updates (NFR6).

## Devices and pairing
- **Covers:** R3
- Dashboard: "My devices" and "Shared with me" (010 R4), cards with name, online dot, last
  seen, firmware (R3.1, R3.2, R5.4).
- Pairing (arch D8): unpaired device connects → gateway creates a 6-character code
  (kept in memory: codes only exist while the device is connected to this instance)
  (no ambiguous characters), 15-min expiry (R3.5), shows it on the panel. Any signed-in
  account enters the code under "Add device" → device row created and owned by that account
  (010 R4.2), token issued via `pair.ok` (R3.3, R3.4).
- Revoke: clears `token_hash`, closes the socket → device returns to pairing (R3.6).
  The list and device page show an unlinked device as such ("unlinked · waiting for its
  pairing code", a notice, no Unlink button) until it pairs again; it never counts as an
  offline alert (R5.4).
- Remove (R3.7): owner and admins (010 R4.3), confirm box, in the device page's danger zone under Unlink.
  Revokes first (closes the socket, so a connected device goes back to pairing), then
  deletes the `devices` row — config versions, status, logs, commands and followed-flight
  state go with it (`ON DELETE CASCADE`). Back to the
  list with a "Removed …" notice. Pairing the same board again creates a new device.

## Configuration
- **Covers:** R4
- Config document per device (JSON), validated against a schema assembled from:
  general settings (location, tz, units, brightness, night schedule, rotation) +
  each screen type's `Settings()` (arch §3) + Wi-Fi list + followed flights (R4.1, R4.2).
- Forms are generated from the schema: number with min/max, text, select, list of items,
  lat/lon picker (a small Leaflet map, optional; plain fields always work).
- Save = new row in `config_versions` with `author_name` (R4.6). Form carries the
  version it was loaded from; if the current version is newer → "Someone else changed
  this, review their change" with a diff, no silent overwrite (R4.7).
- Invalid values: server-side validation, field-level messages, nothing saved (R4.3).
- After save: gateway sends the device-relevant part as `config`; jobs rebuild affected
  screens immediately (R4.4). If offline, nothing special: the full sync on reconnect
  delivers it (R4.5, arch §6).
- History page: list of versions, author, time, diff; "Restore" creates a new version
  equal to an old one (R4.6).
- Wi-Fi passwords in config are write-only: the form shows "••• (saved)" (NFR4).
- Forms are generated from the Zod schema through `z.toJSONSchema()`; field names are dotted
  paths. Screen types carry a `title` for their section. A saved document is re-parsed
  through today's schema on load, so new screen types get defaults (008 R4.2).
- **Lists (R4.11):** arrays of objects render as an ordered list of compact rows (fields
  side by side, no legend) with ↑ ↓ ✕ buttons, plus an "Add …" button (label from
  `meta({ addLabel })`). A small script (`web-client/lists.ts`) adds rows from a
  `<template>`, moves and removes them, and renumbers field names (`coins.0.id`, …) so
  the saved order is the order on screen. Without JavaScript the page still works: one
  blank row to add, a Remove checkbox per row.
- **Rotation section (R4.13):** the `screens` object is marked `meta({ widget: "screen-order" })`.
  It renders first as a list of every screen type sorted by `position`: drag handle, name,
  "Show" checkbox (`screens.<id>.enabled`), ↑ ↓ buttons, and a hidden
  `screens.<id>.position` that the script renumbers after each move. Gated types (008 R4.3)
  show their checkbox disabled with the reason. The type sections below no longer show
  `enabled`/`position`.
- **Drag and drop:** pointer events (mouse, touch and pen) on a handle; the row follows the
  pointer and swaps with neighbours as it passes their middle. The ↑ ↓ buttons stay for
  keyboard and screen-reader users. Same behaviour for list rows (coins, …).
- **Defaults (R4.14):** `defaultEnabled` is true for every type except `hello`; location
  defaults to Brussels (50.85, 4.35, "Brussels"); coins default to bitcoin, ethereum,
  solana; followed flights to none.
- **Allowed values (R4.12):** fields with `meta({ suggest })` get an `<input list>` whose
  `<datalist>` holds the values with readable labels ("Bitcoin (BTC)"). The coin list is
  fetched again whenever it's missing (e.g. CoinGecko was down at start-up).
- Static files are served under content-hash URLs (`/static/app.css?v=…`) with a long cache.
- **Time zone (R4.8):** the schema marks the field with `meta({ widget: "timezone" })`; the
  form renders a `<select>` of `Intl.supportedValuesOf("timeZone")` grouped by region
  (`<optgroup>` Europe, America, …), current value selected. Browsers already jump to an
  option when you type its start; no extra JS. Validation stays the same refine.
- **Map picker (R4.9, R4.10):** the location fieldset is marked `meta({ widget: "map" })`.
  The form renders the lat/lon inputs as usual plus a `<div class="map">` that a small
  script (`/static/map.js`) turns into a Leaflet map: marker draggable, click to move,
  inputs ↔ marker kept in sync, circle = `screens.flights.settings.radius_km` when that
  type exists. Leaflet (BSD-2) is served from the service (npm `leaflet`, content-hash URL);
  tiles come from OpenStreetMap (`tile.openstreetmap.org`, attribution shown) — the only
  third-party request the UI makes. If Leaflet or tiles fail, the inputs keep working
  (progressive enhancement, R4.10).

## Status, logs, preview
- **Covers:** R5
- `status` messages update `device_status` and `devices.last_seen` (R5.1).
- Logs stored in `device_logs`, shown newest first with a level filter; purged after 7 days (R5.2).
  Live log batches (`log` with `live`, 011) are not stored: they only go to open live log pages.
- Preview: the pusher keeps the last sent version of every screen per online device; the
  device reports the current screen id in `status` (also right after connecting), and on
  "Refresh" the service sends a `cmd status_now`, waits up to 3 s for the answer, and
  renders that screen ×4 as PNG without scroll offset (R5.3). Offline → placeholder image.
- Offline alert: dashboard card turns red after `RADAR_OFFLINE_ALERT_MIN` (default 60) minutes;
  "last seen" is set when the device disconnects (R5.4).
- Device log timestamps before 2025 (clock not yet synced) are replaced by the arrival time.

## Commands
- **Covers:** R6
- Buttons: Reboot, Test pattern, Show screen ▸ (list), Setup mode (confirm dialog with the
  warning text, R6.2). Stored in `commands`; sent when online, else queued for 10 min.
- State shown live (htmx polling every 2 s while pending): queued → sent → done/failed (R6.3).
  No ack within 30 s → failed "The device didn't answer."; queued longer than 10 min → failed.
- Setup mode goes through a confirmation page with the warning (R6.2).
- History: each version shows its changes against the previous one (write-only values as
  "•••"); restoring saves the old document again as a new version, author "<name> (restored vN)".
  A save conflict shows the other person's changes (R4.6, R4.7).

## Screen building
- **Covers:** R7
- `jobs` scheduler runs each screen type's `Build` per device at the type's refresh
  interval, and on demand after config changes.
- Providers sit behind a shared cache keyed by request (R7.4): two devices asking for
  BTC in EUR → one CoinGecko call.
- Each build result is diffed with the last one; only changed screens are sent
  (`screen.put` / `screen.del`, R7.3). Only enabled screens are built (R7.2).

## Data model
See arch §7.

## Look and feel
Chosen by the owner on 2026-12-10 after a UI/UX review (Dusk palette, Wave mark).

- **Palette "Dusk"** (CSS custom properties in `assets/static/app.css`). Light: indigo
  `#4c3fc4` primary, magenta `#c2286f` accent, page `#f6f5fb`, text `#1b1830`. Dark:
  `#a99cff` / `#ff7eb6` on `#14121f`. Text and controls meet WCAG AA (≥ 4.5:1) in both modes;
  the old orange failed (3.1:1, 1.9:1 in dark mode).
- **Mark "Wave"**: two offset half circles, primary over accent (`assets/static/mark.svg`,
  also the favicon). Abstract on purpose. The same shape is drawn on the panel's hello
  screen (`render/mark.ts`) and on the device's Wi-Fi setup page.
- **Type**: headings and the name in Nunito (variable font from `@fontsource-variable/nunito`,
  served by the service itself, no third-party font host); body text in the system font.
  The device's setup page keeps the system font (it is served from flash, offline).
- **One filled button per view** (the page's main action); everything else is outlined.
  Destructive actions are red and grouped at the bottom.
- **Navigation** in the header, for the admin: Devices, Logos, Firmware, and Emulator ↗,
  which opens in its own tab without a header (009 design, owner request).
- **Words, not identifiers**: settings history shows field titles, the device page screen
  names, never requirement IDs or config paths. Times are in the device's time zone.


| Situation | Behaviour |
|-----------|-----------|
| DB unreachable at start | Retry for 60 s, then exit non-zero (container restarts) |
| DB lost while running | `/healthz` 503; device sockets stay up, config saves fail with a message |
| Provider down | Screen type returns error → screen omitted, logged (008 R4.4) |
| Device sends malformed message | Log + ignore; 10 in a minute → close socket |

## Testing strategy
- **Unit (Vitest):** Zod schema validation, form generation, optimistic locking, pairing code
  expiry.
- **Integration:** MySQL in Docker (`testcontainers` for Node, Vitest): migrations from empty, config history,
  restore.
- **Gateway:** fake device client (`src/devtools/fake-device.ts`, CLI in `tools/`, shares `protocol/` types) that pairs, receives config/screens, acks commands —
  also reused to test firmware-independent flows end-to-end.
- **UI:** a handful of Playwright checks on a phone viewport for sign-in and settings.

## Alternatives considered
| Option | Why not |
|--------|---------|
| Separate frontend app | More to build and secure; htmx is enough here |
| Redis for cache | One more container; MySQL `cache` table + in-memory LRU is enough |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Switched to TypeScript / Node.js (arch D1).
- 2026-12-09 — Approved.
- 2026-12-09 — DB setting is a `mysql://` URL (`RADAR_DB_URL`); image ~190 MB.
- 2026-12-09 — From T2–T4: Origin-check CSRF instead of form tokens; pairing codes in memory; re-pairing the same hardware keeps its device id.
- 2026-12-09 — From T5–T6: forms generated via JSON Schema; device secret format; content-hash asset URLs.
- 2026-12-09 — Time zone dropdown and map picker designed (R4.8–R4.10); approved.
- 2026-12-10 — Look and feel (Dusk palette, Wave mark, button and navigation rules) after a UI/UX review.
- 2026-12-10 — Nunito for headings (owner choice).
- 2026-12-10 — Unlinked devices are shown as unlinked (owner: unlinking "did nothing" — it worked, but nothing on screen changed).
- 2026-12-12 — Access section and `RADAR_ADMIN_SECRET` superseded by 010 (accounts).
- 2026-12-12 — Removed the shared-secret model from the text; only accounts (010) are described. Access keeps the session cookie, CSRF rule and layout.
- 2026-12-18 — Live log lines (011 R2.4) bypass `device_logs`; panel timing is an admin-only config section (011 R1.2).
- 2026-12-18 — Version and commit (R1.7): CI passes the commit SHA and its time as build args (`RADAR_COMMIT`, `RADAR_BUILT_AT`) into the image; `src/version.ts` reads them with `package.json`'s version (`dev` for local builds). Signed-in pages show a footer "radar 0.1.0 · abc1234 · built …" linking to the commit; `/healthz` adds `version` and `commit`.
