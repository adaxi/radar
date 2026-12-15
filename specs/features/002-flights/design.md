# 002 Flight info — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-09

## Overview
Screen type `flights` in the service (arch §3). A job polls the ADS-B source for each
watch area, enriches aircraft with route/airline data, renders one `priority` screen per
aircraft and pushes it; the device's rotation does the rest (001).

## Polling
- **Covers:** R1, R5, NFR1, NFR3
- Per device: bounding circle `(lat, lon, radius_km)` → adsb.fi open data
  `/api/v3/lat/{lat}/lon/{lon}/dist/{radius_nm}` (arch §10, sources.md). Devices whose circles overlap share one
  query using the enclosing circle, filtered per device afterwards (NFR3).
- Interval from config, default 10 s, never faster than the provider limit; a global
  token bucket serialises all calls to the provider (R1.2).
- Filters (R1.3, R1.4): drop `alt_baro == "ground"`, drop outside `[min_alt, max_alt]`,
  drop aircraft without callsign *and* without hex. Distance by haversine; sort nearest
  first (R1.5).
- Failure: 3 consecutive errors → exponential backoff 20 s … 5 min, switch to the
  fallback provider (adsb.lol) while the primary is backing off (R5.1). adsb.lol allows
  only 500 requests/day without a key, so the fallback polls every 3 min (90 s with a
  free key in `RADAR_ADSBLOL_KEY`).
- Latency budget (NFR1): ≤ 10 s poll + ≤ 2 s render/push (005 R4.6) → ≤ 12 s.

## Enrichment
- **Covers:** R2, R4
- Callsign → adsbdb `/v0/callsign/{cs}`: airline (name, ICAO, IATA), origin and
  destination (IATA, name, lat/lon). Cached in `cache` until local midnight (R4.1).
- Flight number shown = airline IATA + numeric part of callsign when the airline is
  known (e.g. `BEL3PL` → keep `BEL3PL`; `BEL2093` → `SN2093`); else the raw callsign.
- Aircraft type from the ADS-B `t` field (e.g. `A20N` → shown as `A320neo` via a small
  ICAO-type → display-name table; unknown codes shown as-is).
- Route lookup down → screen built with what we have (R4.2, R2.6).

## Freshness
- **Covers:** R3
- Each flight screen has `expires_at = last_seen + 30 s` (R3.1). Aircraft gone from the
  poll → `screen.del` straight away.
- Each poll re-renders the screen; the diff step (007 R7.3) only pushes it when pixels
  changed, so altitude/speed updates show as soon as they change (R3.2).

## Screen layout (128×64)

```
┌────────────────────────────────────────────────────────────────┐
│ ┌──────┐ SN2093                        (5×7 at ×2, white)      │
│ │ LOGO │ A320                          (5×7, warm grey)        │
│ │24×24 │                                                       │
│ └──────┘                                                       │
│ BRU Brussels                     (code orange, city cream)     │
│ LHR London                                                     │
│ Brussels Airlines                      (5×7, warm grey)        │
│ 1 448 m  462 km/h                      (5×7, warm red)         │
└────────────────────────────────────────────────────────────────┘
```

- **Covers:** R2.1–R2.11, R6.3, product NFR (text ≥ 7 px, 001 NFR4)
- Colours ("sunset", chosen 2026-12-15): flight number white `#FFFFFF`, codes orange
  `#FF823C`, cities cream `#FFE1BE`, type and airline warm grey `#AA8C78`, altitude and
  speed warm red `#F0462D`.
- Rows (top edge of each line): flight number y 2 (×2, or ×1 at y 6 when too wide,
  R2.7), type y 18 beside the logo, origin y 29, destination y 38, airline y 47,
  altitude and speed y 56. Airport codes at x 2, city names at x 26; the airline line
  starts at x 2. Each row keeps its place when a field is unknown (R2.6), so the screen
  doesn't jump between planes.
- City names are adsbdb's `municipality` for each airport (R2.8); the airline name comes
  from the same route lookup (R2.9). A route cached before this change has no city until
  the cache expires at midnight UTC (R4.1); the codes still show.
- Long names (R2.10): a city or airline name wider than its line (cities: 102 px from
  x 26, airline: 126 px from x 2) is drawn on its own layer, one line high, with a 24 px
  gap after the text so the loop reads cleanly, scrolling at 20 px/s. The base layer
  leaves that line empty. At most three such layers, so a screen never exceeds the
  4-layer limit (arch §4). Names that fit are static.
- Accents (R2.11): text is folded to what the font has (Unicode NFD, combining marks
  removed: `Zürich` → `Zurich`) before measuring and drawing.
- Field priority when space runs out (R2.7): logo → flight number → route → city names
  → airline name → type → altitude → speed. Every field has its own row, so nothing is
  dropped for space today; the order decides what goes first if rows are ever shared.
- Units from config (m/ft, km/h/kt) (R2.5). Unknown fields omitted (R2.6).
- Fonts: BDF bitmap fonts. Available now: `glcd-5x7` (Adafruit GFX classic font, BSD),
  drawn at integer scales. Larger/smaller faces (e.g. Spleen / Tom Thumb / 6x10 from X11 misc-fixed, all
  permissively licensed), no anti-aliasing.

## Airline logos
- **Covers:** R6
- Key = airline ICAO. Lookup order: admin-uploaded asset → auto-fetched asset → text.
- Auto-fetch source: `Jxck-S/airline-logos` on GitHub (owner decision, sources.md):
  `<folder>/<ICAO>.png`, trying `custom_logos` → `flightaware_logos` → `radarbox_logos`;
  downloaded once, stored in `/data/assets` (R6.4).
- Rendering: fit into 24×24 keeping aspect ratio, downscale with area averaging, then
  quantise to RGB565; dark backgrounds made transparent (R6.3).
- No logo → airline name, or ICAO code if the name is wider than 24 px … then that slot
  is used for text (R6.2).
- Fetch/decode failure → negative cache entry for 1 hour (R6.5).

## Settings (generated form, 007 R4.2)
`radius_km` (1–100, default 10) · `min_alt_m` (0–15 000, default 0) · `max_alt_m`
(0–15 000, default 12 000) · `poll_s` (5–60, default 10) · `flight_priority` (bool, default on).

## Error handling
| Situation | Behaviour |
|-----------|-----------|
| Provider returns 429 | Treated as failure; honour `Retry-After` |
| Same aircraft appears in two overlapping devices | Rendered per device (units may differ), fetched once |
| Callsign missing | Show ICAO hex + type only |

## Testing strategy
- **Unit:** filters, distance sort, callsign → flight number mapping, layout priority
  dropping, logo fit/quantise — with recorded provider JSON fixtures.
- **Golden images:** render fixtures to PNG and compare with approved snapshots.
- **Integration:** fake provider server; backoff and fallback switching (R5.1).

## Alternatives considered
| Option | Why not |
|--------|---------|
| OpenSky Network | Now requires OAuth client + credit budget; fine as a third fallback |
| FlightAware / FR24 APIs | Paid (product constraint) |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — Primary source changed to adsb.fi after verification (sources.md).
- 2026-12-09 — Airline logo source: Jxck-S/airline-logos (owner decision).
- 2026-12-15 — Layout A: city names, airline line and type beside the logo; long names scroll on their own layer; accents folded (R2.8–R2.11).
- 2026-12-15 — Colours changed to the "sunset" scheme (owner's choice among six renders).
- 2026-12-15 — Altitude and speed: warm red instead of pink (owner's request).
