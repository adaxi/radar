# 011 Device diagnostics — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-18

## Overview
Panel timing becomes a `panel` section of the device configuration (arch D7), so it gets
saving, delivery, history, restore and the crash revert of 008 R3.1 for free. The section
is marked admin-only: the service leaves it out of the form for everyone else and carries
the saved values over unchanged when they save. The display task compares the received
values with the running driver and re-creates the HUB75 driver when they differ.

The live log is a new pair of protocol messages. While someone watches, the service asks
the device to stream (`log.live {for_s: 30}`) and renews the request every 10 s; the
device mirrors each serial log line into a small rate-limited queue that the network task
sends as `log {live: true}` batches. The service forwards them, without storing, to the
open pages over Server-Sent Events.

Approved by the owner together with the requirements on 2026-12-18 ("go straight on to
design, tasks and implementation").

## Architecture

```mermaid
sequenceDiagram
  participant B as Admin browser
  participant S as Service (LiveLog)
  participant D as Device
  B->>S: GET /d/:id/log/live/stream (SSE)
  S-->>B: event: state {online}
  S->>D: log.live {for_s: 30}
  loop every 10 s while a page is open
    S->>D: log.live {for_s: 30}
  end
  D->>S: log {live: true, entries[], dropped}
  S-->>B: event: lines {entries, dropped}
  Note over D: no renewal for 30 s → stops by itself
```

## Components

### Panel timing in the configuration
- **Covers:** R1.1, R1.2, R1.6, NFR3
- `settings/schema.ts`: `PanelSettings`, the last top-level section of the config document,
  marked `meta({ adminOnly: true })`:

  | Field | Type | Default | Device meaning |
  |-------|------|---------|----------------|
  | `clock_mhz` | 8 · 10 · 16 · 20 (select) | 8 | `HUB75_I2S_CFG::i2sspeed` HZ_8M … HZ_20M |
  | `latch_blanking` | integer 1–8, optional | empty = the driver's own | `latch_blanking`; empty → 0, which the firmware turns into the driver's automatic value (4 up to 10 MHz, 8 above) |
  | `clock_phase` | `normal` · `inverted` | `normal` | `clkphase`: normal = `false`, what the firmware has always used (001 design) |

- `deviceConfig()` adds `panel: {clock_mhz, latch_blanking (0 = auto), clock_phase}` to the
  `config` message (arch §6).
- History and restore (R1.6) need nothing new: a panel change is a config version like any
  other, with readable labels ("Panel timing › Clock speed (MHz)").
- `settings/form.ts`: `withoutAdminOnly(schema)` drops top-level properties marked
  `adminOnly`; `keepAdminOnly(schema, submitted, current)` copies those sections from the
  current document into a submitted one. Number fields with an `enum` render as a select
  and parse back to numbers.
- **Who sees what (R1.2):** the settings page renders the full form for admins and
  `withoutAdminOnly` for everyone else. A save by a non-admin parses with the reduced form
  and then takes `panel` from the current version, so a hand-made request with `panel.*`
  fields changes nothing. The same applies to a non-admin restoring an old version (the
  current panel values are kept) and to the conflict and history diffs (panel lines are
  hidden from non-admins).
- NFR3: the service link never depends on the panel: the display task owns the driver,
  the network task (core 0) is untouched by a re-init, and safe mode always uses the
  defaults.

### Panel driver on the device
- **Covers:** R1.3, R1.4, R1.5, NFR3
- `lib/devconfig`: `Panel {clockMhz, latchBlanking, clockInverted}` parsed from
  `config.panel` (unknown clock → 8, blanking clamped to 0–8), `effectiveLatch()`, `same()`
  and `describe()` ("10 MHz, blanking 4 (auto), clock normal"). Pure, native-tested.
- `src/panel.cpp`: `begin(Panel)` builds the driver from the values; the display task
  compares `app.config.panel` (defaults in safe mode) with the running values each frame and,
  when they differ, stops DMA, deletes the driver and builds a new one (R1.3). The panel is
  dark for the few milliseconds `begin()` takes, well inside 2 s; brightness is re-applied.
  If the new driver can't start (DMA memory), it falls back to the defaults and logs an
  error. A config reaches the device within 1 s of saving and the display task picks it
  up on its next frame (≤ 20 ms), so 30 s holds with room to spare.
- **Power-on (R1.4):** `main.cpp` now runs `storage::begin()` and `health::atBoot()` before
  `panel::begin()`, which reads the panel section from the stored config (pending, else
  good). Mounting LittleFS takes a few tens of ms, so the boot screen still shows well
  under 1 s (001 R1.3).
- **Revert (R1.5):** reuses 008 R3.1 unchanged: a received config is `config.pending` until
  it has run 5 minutes; 3 crashes before that boot with `config.good`, which holds the
  previous panel values. A crashing timing usually crashes at `panel::begin()`, which now
  runs after `atBoot()`, so each such boot counts and the revert takes effect on the same
  boot. When the reverted config's panel values differ from the good one, the boot note
  (sent as a warning `log` entry after `hello.ok`, as 008 does) says so: "panel timing
  reverted to 8 MHz, blanking 4 (auto), clock normal after repeated crashes".
  Like 008 R3.1, a restart counts only when it is a crash (panic or watchdog); unplugging
  isn't one. See "Spec notes".

### Live log on the device
- **Covers:** R2.2, R2.3, R2.7, NFR1, NFR2
- `lib/livelog`: `Stream`, pure and native-tested:
  - `request(for_s, now)`: start or renew until `now + for_s` (capped at 60 s; 0 stops);
    starting afresh clears the queue and the dropped count.
  - `add(now, t, lvl, msg)`: while active, queues the line; more than 50 in one second, or
    a full queue (100), counts as dropped instead (R2.7).
  - `take(max)`: up to 50 queued lines plus the dropped count since the last take.
  - `active(now)`: false 30 s after the last renewal (R2.3).
- `lib/protocol`: parses `log.live {for_s}`; `liveLog(entries, dropped)` builds
  `{type:"log", live:true, entries:[{t,lvl,msg}], dropped}`.
- `src/slog.cpp`: every line gets a level (`event` = info, `warn`, `error`, `memory` =
  debug) and goes to Serial as before plus, under its own mutex, to the `Stream`. `t` is
  Unix ms once the clock is set, else milliseconds since start (the page shows those as
  "+12.345 s"). State lines are mirrored from `diag::changes(…, showPassword = false)`, so
  even the bench build's setup password never reaches the live log (NFR2); nothing else
  ever logs a password or the token (005 R7.3).
- `src/net.cpp`: on `log.live` → `request()`. After the outbox has been sent, at most one
  live batch every 200 ms (NFR1: lowest priority, on core 0; the display task runs on core
  1 and never waits for the network).
- A few existing lines become warnings or errors (joining failed, service unreachable,
  connection lost, config ignored, screen rejected, update failed), so the level column
  means something.
- `FW_VERSION` 0.3.0.

### Live log in the service
- **Covers:** R2.1–R2.4, R2.6, R2.8
- Protocol (`protocol/messages.ts`): `Log` gains `live?: true` and `dropped?: number`;
  `ServiceMessage` gains `{type:"log.live", for_s}`.
- `status/health.ts`: ignores `log` messages with `live` (R2.4); stored logs unchanged.
- `status/livelog.ts` `LiveLog`: per device a set of listeners.
  - First listener → sends `log.live {for_s: 30}` now and every 10 s; last one gone →
    the timer stops and the device stops 30 s later by itself (R2.3).
  - Device (re)connects while listened to → `log.live` again at once, and a
    `state {online: true}` event; device gone → `state {online: false}` (R2.6).
  - `log` with `live` → `lines {entries, dropped}` to every listener, nothing kept (R2.2,
    R2.4).
- Routes (`web/routes.ts`), behind `requireDevice` and then admin-only, anyone else the
  404 page (R2.8):
  - `GET /d/:id/log/live` — the page.
  - `GET /d/:id/log/live/stream` — `text/event-stream`: `state` first, then `lines`; a
    comment every 15 s keeps proxies from closing it. Open streams are ended in a
    `preClose` hook so the service shuts down promptly.
- Device page: a **Live log** button next to "Device logs", for admins only (R2.1).

### Live log page
- **Covers:** R2.5, R2.6, R2.7
- `web-client/livelog.ts` (ES module, like `lists.ts`): an `EventSource` on the stream.
  Each line shows the device time (device time zone, with milliseconds; "+12.345 s" before
  the clock is set), the level as a word (error, warning, info, debug) and the message,
  set with `textContent`. The list keeps the latest 1 000 lines.
- **Pause** holds new lines (still at most 1 000) and says how many are waiting;
  **Resume** shows them; **Clear** empties the list.
- A status line: "Connecting…", "Live", "The device is offline — lines will appear when it
  reconnects", "Connection to radar lost, reconnecting…" (EventSource reconnects by
  itself; no reload, R2.6).
- Dropped lines: "N lines dropped by the device (more than 50 a second)", a running total
  (R2.7).

### Emulator
- **Covers:** R2 (trying it without hardware), 009 R1
- `shared/livelog.ts`: the same `Stream` as the firmware's, in TypeScript, with the same
  test cases.
- `emulator/client.ts` handles `log.live`; every line of its inspector log (now also
  "screen … received", "playlist: n screens") is mirrored as info and sent every 250 ms.
  It ignores `config.panel` (no panel timing in a browser).

## Data model
- Config document: new `panel` section (above). No migration: documents saved before are
  re-parsed through today's schema and get the defaults (007 design "Configuration").
- Live log lines are never stored (R2.4).
- Device: no new NVS keys; panel values live in the stored config (`config.pending` /
  `config.good`, 008).

## Error handling
| Criterion | Handling |
|-----------|----------|
| R1.2 non-admin edits panel | Not in the form; saved and restored values kept from the current version |
| R1.5 timing crashes the device | 008 R3.1 revert at boot; warning log entry names the panel values it went back to |
| New driver fails to start | Defaults, `error` log line |
| R2.6 device offline / reconnects | `state` events; `log.live` sent again on reconnect |
| R2.6 browser loses the service | EventSource reconnects; page shows it |
| R2.7 > 50 lines/s | Dropped on the device, count sent with the next batch, total on the page |
| R2.8 non-admin | 404 page for the page and the stream; no button |
| Unknown `log.live` on old firmware | Ignored by `protocol::parse` (unknown type) |

## Testing strategy
- **Firmware native (Unity):** `test_devconfig` (panel parse, defaults, clamping,
  auto blanking, describe — R1.1, R1.3, R1.5), `test_livelog` (request/renew/expiry, rate
  limit and dropped count, queue cap, take, plus `log.live` parsing and the `liveLog`
  JSON — R2.2, R2.3, R2.7).
- **Service unit:** `test/settings/form.test.ts` (admin-only stripping and keeping, number
  selects — R1.1, R1.2); `test/status/livelog.test.ts` (renewal, stop after the last
  viewer, reconnect, forwarding — R2.2, R2.3, R2.6); `test/shared/livelog.test.ts`
  (R2.7).
- **Service integration (MySQL in Docker):** `test/settings/panel.int.test.ts` (admin sees
  and saves, device gets `panel`, non-admin owner sees nothing and can't change it by a
  forged request or a restore, history labels — R1.1, R1.2, R1.3, R1.6);
  `test/status/livelog.int.test.ts` (FakeDevice ↔ SSE stream: lines within 2 s, not
  stored, offline/online states, renewal, 404 for owner and member — R2.1–R2.4, R2.6,
  R2.8).
- **Browser (Playwright):** emulator + live log page: lines appear, Pause/Resume/Clear,
  offline notice when the emulator goes offline and lines again after reconnecting (R2.1,
  R2.5, R2.6).
- **On the bench (manual, `firmware/test/manual/display.md`):** clock 10/16/20 MHz and
  blanking changes from the settings, panel dark ≤ 2 s, values kept after a power cut,
  revert after forced crashes, live log while the panel runs (R1.3–R1.5, NFR1).

## Alternatives considered
| Option | Why not |
|--------|---------|
| Panel timing as a `cmd` | Not kept across restarts, no history or restore, no crash revert; config gives all of it |
| A separate admin-only config document | Second history, second delivery path; one admin-only section is enough |
| Live log through `cmd` with an ack | Clutters the command list every 10 s; acks add nothing to a stream that renews itself |
| WebSocket to the browser | SSE is one-way, as needed, reconnects by itself and needs no new dependency |
| htmx polling of an in-memory buffer | 2 s polling would eat most of R2.2's budget and keep lines on the server |
| Counting every restart for R1.5 | Unplugging would revert settings; 008 R3.1 counts crashes only and R1.5 says "as 008 R3.1" |

## Spec notes
- R1.5 says "restarts"; with "as 008 R3.1" it is read as 008's crashes (panic or watchdog),
  so moving the device around never reverts panel timing. A timing that only looks wrong
  (corruption without a crash) is fixed from the settings or the history, which keep
  working because the link doesn't depend on the panel (NFR3).

## Changelog
- 2026-12-18 — Draft created; approved by the owner with the requirements (go-ahead of 2026-12-18).
