# 007 radar service — Tasks

Status: Approved
Design: ./design.md (Approved)

- [x] **T1 — Service skeleton**
  - Covers: R1.1–R1.6, NFR5
  - Do: `service/` with TypeScript strict, Fastify, Zod-validated env, Kysely + `mysql2`,
    migration runner on start, `/healthz`, Dockerfile (multi-stage, non-root),
    `docker-compose.yml` with MySQL, Vitest + ESLint, CI workflow.
  - Verify: `test/health.int.test.ts` (empty DB → migrated, `/healthz` 200; DB down → 503);
    `docker compose up` healthy; RSS < 200 MB idle.

- [x] **T2 — Protocol and device gateway with pairing**
  - Covers: R3.3–R3.6
  - Depends on: T1
  - Do: `protocol/` message types (arch §6) with Zod parsers; `/device/ws` with token auth;
    unpaired `hello` → pairing code (6 chars, 15 min); `pair.ok`; revoke closes socket;
    `tools/fake-device`.
  - Verify: `test/gateway/pairing.int.test.ts` (code issued, expires after 15 min, pairing
    issues token, revoked token → back to pairing); malformed-message test.

- [x] **T3 — Admin sign-in and device list**
  - Covers: R2.1, R2.7, R3.1, R3.2, NFR1, NFR3
  - Depends on: T2
  - Do: sign-in page (secret + display name), session cookie, CSRF, rate limit; dashboard
    with device cards; "Add device" by pairing code; mobile CSS.
  - Verify: `test/web/signin.int.test.ts` (wrong secret, rate limit after 5 tries);
    `test/web/devices.int.test.ts`; Playwright phone-viewport smoke test.
  - Done 2026-12-09: tests in `test/web/web.int.test.ts` + `units.test.ts`; Playwright
    phone test `test/web/phone.int.test.ts` (iPhone 13 / Pixel 7 profiles, added with T5).

- [x] **T4 — Render library and screen push**
  - Covers: R7.1–R7.4, 001 NFR4
  - Depends on: T2
  - Do: `render/` canvas (RGB565), BDF font loader + text drawing, layer encoding (zlib),
    scroll layers; screen-type registry; job scheduler; provider cache (in-memory LRU +
    `cache` table); diff and `screen.put`/`screen.del`; built-in `hello` test screen.
  - Verify: `test/render/*.test.ts` golden images (text ≥ 7 px, no anti-aliasing);
    `test/screens/push.int.test.ts` (only changed screens sent; disabled types not sent;
    two devices share one provider call).

- [x] **T5 — Configuration documents and generated forms**
  - Covers: R4.1–R4.5, NFR4
  - Depends on: T3, T4
  - Do: config schema = general + each screen type's Zod settings + Wi-Fi list + followed
    flights; form generator; server-side validation; save → `config` message + rebuild;
    write-only secret fields.
  - Verify: `test/config/form.test.ts` (schema → fields), `test/config/save.int.test.ts`
    (invalid rejected, saved version delivered < 60 s, offline device gets it on reconnect),
    Wi-Fi password never rendered back.
  - Done 2026-12-09: `test/settings/form.test.ts`, `test/settings/settings.int.test.ts`.
    Document shape is `{ general, screens: { <type>: { enabled, position, duration_s, settings } }, wifi }`;
    followed flights join it in 006/T1. A basic stale-save refusal (R4.7) is already in;
    T7 adds the history page and diff. The device `config` carries the IANA time zone;
    the POSIX conversion for the firmware comes with 005/T6.

- [x] **T6 — Device secrets and scoped sessions**
  - Covers: R2.2–R2.6, NFR2
  - Depends on: T3
  - Do: generate/show-once device secret, hashed storage, `secret_version`, scope
    `device:<id>` sessions with full rights on that device, 30-day sliding sessions,
    regenerate.
  - Verify: `test/web/device-secret.int.test.ts` (scoped access only to own device,
    regenerate kills existing sessions, cookie lifetime).
  - Done 2026-12-09: covered in `test/settings/settings.int.test.ts` and the phone test.
    Secrets look like `ABCD-EFGH-…` (24 base32 chars); case, spaces and dashes are ignored
    when typed.

- [x] **T7 — Config history, revert and conflict warning**
  - Covers: R4.6, R4.7
  - Depends on: T5, T6
  - Do: `config_versions` history page with author + diff; restore; optimistic locking
    on save.
  - Verify: `test/config/history.int.test.ts` (restore creates new version; concurrent
    save → warning, nothing overwritten).

- [x] **T8 — Device status and logs**
  - Covers: R5.1, R5.2, R5.4
  - Depends on: T2, T3
  - Do: store `status` and `log` messages; device page; log filter; 7-day purge job;
    offline threshold alert on dashboard.
  - Verify: `test/status/status.int.test.ts` with fake-device; purge job test; offline
    after threshold shown.

- [x] **T9 — Live preview**
  - Covers: R5.3
  - Depends on: T4, T8
  - Do: `status_now` command; render current screen as PNG ×4 on the device page.
  - Verify: `test/status/preview.int.test.ts` (PNG matches pushed screen bitmap).

- [x] **T10 — Remote commands**
  - Covers: R6.1–R6.3
  - Depends on: T8
  - Do: reboot, test pattern, show screen, setup mode (with warning dialog); `commands`
    table, queue for 10 min when offline, live state.
  - Verify: `test/commands/commands.int.test.ts` with fake-device (ack → done, no ack →
    failed, offline → queued then sent).

- [x] **T11 — Time zone dropdown and map location picker**
  - Covers: R4.8–R4.10
  - Depends on: T5
  - Do: `widget` meta on schema fields; `<select>` of IANA zones grouped by region; Leaflet
    map (self-served) with draggable marker, click-to-set, radius circle, two-way sync with
    the lat/lon inputs; OSM attribution.
  - Verify: `test/settings/form.test.ts` (zone select contains `Europe/Brussels` selected,
    every option passes validation); Playwright: drag marker → inputs change, type in inputs
    → marker moves, tiles blocked → form still saves.
  - Done 2026-12-09: `test/settings/form.test.ts`, `test/web/map.int.test.ts` (tests never load
    real tiles). Checked by eye at 375 px with real OpenStreetMap tiles.

- [x] **T12 — In-place list editing and allowed-value lists**
  - Covers: R4.11, R4.12
  - Depends on: T5
  - Do: compact list rows with add/move/remove (progressive enhancement), field renumbering,
    `addLabel` meta, coin suggestions reloaded when missing.
  - Verify: `test/settings/form.test.ts` (rows, template, no numbered titles, datalist
    labels); Playwright: add two coins, move one up, remove one, one Save → order kept.

- [x] **T13 — Rotation section with drag and drop; new-device defaults**
  - Covers: R4.13, R4.14
  - Depends on: T12
  - Do: `screen-order` widget; pointer drag for rotation rows and list rows; hide
    `enabled`/`position` in type sections; defaults.
  - Verify: `test/settings/form.test.ts` (section order, no per-type position fields,
    defaults); Playwright: drag weather above flights, switch crypto off, one Save → order and
    enabled flags saved; keyboard ↑ ↓ works too.

- [x] **T14 — Remove a device**
  - Covers: R3.7
  - Depends on: T2
  - Do: `POST /d/:id/remove` (admin, `confirm=on`), `DeviceRepo.remove`, danger-zone form,
    notice on the list.
  - Verify: `test/web/web.int.test.ts` — not confirmed: nothing happens; household and
    signed-out users can't; confirmed: gone from the list, its history and logs and its
    household sessions deleted, a connected fake device gets a pairing code again.

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1–R1.6 | T1 |
| R2.1, R2.7 | T3 |
| R2.2–R2.6 | T6 |
| R3.1, R3.2 | T3 |
| R3.3–R3.6 | T2 |
| R3.7 | T14 |
| R4.1–R4.5 | T5 |
| R4.6, R4.7 | T7 |
| R4.8–R4.10 | T11 |
| R4.11, R4.12 | T12 |
| R4.13, R4.14 | T13 |
| R5.1, R5.2, R5.4 | T8 |
| R5.3 | T9 |
| R6.1–R6.3 | T10 |
| R7.1–R7.4 | T4 |
| NFR1, NFR3 | T3 |
| NFR2 | T6 |
| NFR4 | T5 |
| NFR5 | T1 |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — T1 done: unit + MySQL integration tests pass; compose stack healthy at ~60 MB RSS, image 191 MB.
- 2026-12-09 — T2–T4 done: 36 tests pass; manual run with the fake-device CLI paired and showed the hello screen.
- 2026-12-09 — T7–T10 done: tests in `test/status/remote.int.test.ts` plus emulator command/preview test; 90 tests pass. Checked by hand with the emulator: preview refresh, test pattern, command states.
- 2026-12-09 — T5–T6 done: 51 tests pass incl. a Playwright phone test; settings page checked by eye at 375 px.
- 2026-12-10 — T12 done: `test/settings/form.test.ts`, `test/web/lists.int.test.ts`; checked by eye at 375 px.
- 2026-12-10 — T13 done: `test/settings/form.test.ts`, `test/web/lists.int.test.ts` (drag, ↑ ↓, switch off, one Save); checked by eye at 375 px.
- 2026-12-10 — Gap found while writing bench sheets: R3.6 (revoke) had no button. Added "Unlink device" for the admin on the device page, with a confirm box (`test/web/web.int.test.ts`).
- 2026-12-10 — Security review fixes (arch §8): a forged X-Forwarded-For no longer dodges the sign-in rate limit, the limiter's memory is bounded, unlinked pairing connections are capped, port 8080 binds to localhost by default. Tests: `test/web/web.int.test.ts`, `test/web/units.test.ts`, `test/gateway/pairing.int.test.ts`.
- 2026-12-10 — T14 (remove a device, R3.7) added.
