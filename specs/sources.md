# radar — Data source check

Checked: 2026-12-09, by calling each API from the dev machine. Fixtures recorded in
`service/test/fixtures/`. Covers tasks 002/T0, 004/T0 and 006/T0.

## Results

| Source | Endpoint tried | Result | Key | Limits | Terms |
|--------|----------------|--------|-----|--------|-------|
| **adsb.fi open data** | `/api/v3/lat/{lat}/lon/{lon}/dist/{nm}` (≤ 250 NM), `/api/v2/callsign/{cs}`, `/api/v2/hex/{hex}` | ✅ 200, readsb JSON (`ac[]` with `flight`, `t`, `desc`, `alt_baro` incl. `"ground"`, `gs`, `lat`, `lon`) | None | 1 req/s per IP; 400/401/403/404/429 count toward it | Personal, non-commercial use only |
| **adsb.lol** | `/v2/point/{lat}/{lon}/{nm}`, `/v2/callsign/{cs}`, `/v2/hex/{hex}` | ✅ 200, same readsb format | Optional `x-api-key` | **500 requests/day per IP** without key; free "adhoc" key 1 000/day; feeders 7 200/day | ODbL 1.0 |
| airplanes.live | `/v2/point/...` | ❌ 403 "Missing or invalid API key" | Now required | Unknown | Unknown |
| OpenSky Network | `/api/states/all?lamin…` | ✅ 200 anonymously | Optional (OAuth client) | 400 credits/day anonymous | Non-commercial |
| **adsbdb** | `/v0/callsign/{cs}`, `/v0/airline/{iata or icao}` | ✅ 200. Callsign → airline (name, ICAO, IATA) + origin/destination (IATA, ICAO, lat/lon). Airline lookup works with IATA **and** ICAO; `SN` returns two ICAO codes (`BEL`, `DAT`) | None | Not stated | Free |
| **Open-Meteo** | `/v1/forecast?current=temperature_2m` | ✅ 200 | None | 600/min (headers) | Free for non-commercial use |
| **CoinGecko** | `/api/v3/coins/markets`, `/coins/list` (20 976 coins) | ✅ 200 **without** key | Demo key optional | Keyless public rate is lower and unstable; demo key ~30/min, ~10 000/month | Attribution requested |

## Consequences for the design

1. **Nearby flights: primary source changes from airplanes.live to adsb.fi.**
   airplanes.live now requires a key. adsb.fi allows 1 req/s with no key, enough for
   a 10 s poll on many devices (all requests go through one rate limiter).
2. **adsb.lol is only a limited fallback.** 500 requests/day without a key can't sustain
   a 10 s poll (8 640/day). While on fallback the service polls every 3 minutes
   (≈ 480/day). A free adhoc key (1 000/day) allows ~90 s.
3. **Followed flights:** adsb.fi `/v2/callsign/{cs}` works; same fallback rules.
   Checked 2026-12-18: adsb.fi `/api/v2/hex/{hex}` and adsb.lol `/v2/hex/{hex}` both answer
   200 in the same readsb format (`ac[]`, incl. `track`); used once a followed flight is
   found by route (006 R7). Recorded: `followed/adsbfi-v2-hex-440db0-recorded.json`
   (U27618 flying as `EJU94WL`).
4. **Flight number → callsign:** adsbdb airline lookup works. When an IATA code maps to
   several ICAO codes (`SN` → `BEL`, `DAT`), try `/v0/callsign/{ICAO}{number}` for each and
   use the first that has a route; otherwise default to the first.
5. **Crypto:** works keyless; keep the demo key optional (`RADAR_COINGECKO_KEY`) for
   stable limits. One `/coins/markets` call per currency per 5 min ≈ 8 700/month — inside
   the demo quota.
6. All sources are non-commercial or ODbL — fine for this private project.

## Airline logos

No airline logo collection found with a licence:

| Repository | Licence | Notes |
|------------|---------|-------|
| `Jxck-S/airline-logos` | none stated | Maintained (updated 2026-07), ~90 stars |
| `sexym0nk3y/airline-logos` | none stated | Stale since 2021 |

Logos are also airline trademarks. The repository's README describes its own use as
fair use for non-commercial identification in flight-tracking apps.

**Decision (owner, 2026-12-09): use `Jxck-S/airline-logos`** for this private display.

- Files are PNGs named by airline ICAO code (`BEL.png`), in `custom_logos/`,
  `flightaware_logos/` (1 000+) and `radarbox_logos/` (~815).
- The service fetches a logo on first need from
  `https://raw.githubusercontent.com/Jxck-S/airline-logos/main/<folder>/<ICAO>.png`,
  trying `custom_logos` → `flightaware_logos` → `radarbox_logos`, and stores it as an
  asset (008 R5). Uploads in the service still take precedence.

## Still to do

- Record a full followed-flight timeline (takeoff → landing) as a fixture for 006/T2:
  needs a ~2 h recording script; done as part of 006/T2.

## AeroDataBox (optional, followed-flight times)

Verified 2026-12-10 from aerodatabox.com/pricing and the RapidAPI OpenAPI spec.

- `GET https://aerodatabox.p.rapidapi.com/flights/number/{number}/{YYYY-MM-DD}`, headers
  `X-RapidAPI-Key: <key>`, `X-RapidAPI-Host: aerodatabox.p.rapidapi.com`. Flight number in
  IATA or ICAO form. 200 → array of legs, 204 → nothing found.
- Free "Basic" plan on RapidAPI ("free forever"): 400 API units/month; this endpoint is
  tier 2 = 2 units → ~200 calls/month; 1 request/s.
- Terms on the free plan: no commercial use; attribute AeroDataBox; cache up to 7 days.
- Live check 2026-12-10: SN2093 → 200 with scheduled, revised and runway times, `status`,
  airport positions and `callSign` `BEL2AH` (differs from the flight number).
- **Decision (owner, 2026-12-10):** use it when `RADAR_AERODATABOX_KEY` is set (006 design).
