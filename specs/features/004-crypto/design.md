# 004 Crypto prices — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-09

## Overview
Screen type `crypto` in the service. One CoinGecko call per refresh covers every coin of
every device; coins are laid out 3 per screen, as many screens as needed.

## Data
- **Covers:** R1.1–R1.3, R2.2, R4, NFR2
- `GET /api/v3/coins/markets?vs_currency={fiat}&ids={all ids}` — works keyless; the optional free demo key
  (`x-cg-demo-api-key`, env `RADAR_COINGECKO_KEY`) gives stable limits. Returns price, 24 h change %, symbol and image URL in one call.
- One call per fiat currency in use, every `refresh_min` (default 5). At 5 min that's
  ~8 700 calls/month per currency, inside the free monthly quota (verify in T0) (R4.1).
- Coin validation when saving settings (R2.2): look the id up in a cached copy of
  `/api/v3/coins/list` (refreshed daily). The form offers search-as-you-type by name or
  symbol, storing CoinGecko ids (e.g. `bitcoin`).
- Screens `expires_at = fetched + 30 min` (R4.2).

## Screen layout (128×64)

```
┌────────────────────────────────────────────────────────────────┐
│ (◎16) BTC     €84213      +2.1%      ← green                   │
│                                                                │
│ (◎16) ETH     €3 105      −0.8%      ← red                     │
│                                                                │
│ (◎16) SOL     €182.40     +5.4%      ← green                   │
└────────────────────────────────────────────────────────────────┘
```

- **Covers:** R1.4, R1.5, R2.1, R3.1, R3.2, NFR1
- 3 rows of 21 px; 16×16 logo, symbol (6×10 font), price, change % coloured
  green/red (R1.2). If 2 coins remain for the last screen they get more spacing (R1.4).
- Screens `crypto:0`, `crypto:1`, … in configured order (R1.5, R2.1); list changes take
  effect on the next build, no reboot (R2.3).
- Price formatting to fit ~7 chars (NFR1): ≥ 100 000 → `€123k`; ≥ 1 000 → whole, `€84213`;
  ≥ 1 → up to 2 decimals; < 1 → 4 significant digits (`€0.1234`).
- No logo → symbol in the logo slot (R3.2).

## Logos
- **Covers:** R3.3, R3.4
- Image URL from the markets response → downloaded once into `/data/assets` keyed by
  coin id, rendered to 16×16 (same pipeline as airline logos, 002 design).
- Failure → negative cache 1 h (R3.4).

## Settings (generated form)
`coins` (ordered list, search picker) · `fiat` (EUR default; select from CoinGecko's
supported list) · `refresh_min` (2–60, default 5).

## Testing strategy
- **Unit:** price formatting table, pagination of coins into screens, colour by sign,
  golden images for 2- and 3-row layouts.
- **Integration:** fake CoinGecko; validation of unknown coin; shared call across devices.

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — Demo key made optional after verification (sources.md).
- 2026-12-28 — Prices from 10 000 to 99 999 shown whole instead of as `€84.2k` (NFR1).
