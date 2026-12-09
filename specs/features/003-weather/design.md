# 003 Weather — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-09

## Overview
Screen type `weather` in the service: Open-Meteo current temperature for the device
location, rendered as one big number.

## Data
- **Covers:** R2, NFR2
- `GET https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m`
  (arch §10). No key, no Home Assistant (NFR2).
- Cache key = coordinates rounded to 0.01° (~1 km) so nearby devices share a call.
- Refresh every `refresh_min` (default 15) (R2.1). Screen `expires_at = fetched + 1 h` (R2.2).

## Screen layout (128×64)

```
┌────────────────────────────────────────────────────────────────┐
│                                                                │
│                         7°C                (font ~24 px high)  │
│                                                                │
│                       Brussels             (font 5×7, grey)    │
└────────────────────────────────────────────────────────────────┘
```

- **Covers:** R1.1, NFR1
- Temperature rounded to whole degrees, unit from config (°C/°F), largest element (NFR1).
- Colour by temperature: blue ≤ 0°, white 1–24°, orange ≥ 25° (cheap, glanceable).
- Place name optional (from config label), shown small.

## Settings (generated form)
`refresh_min` (5–60, default 15) · `label` (text, optional).

## Testing strategy
- **Unit:** URL building, rounding, unit conversion, colour thresholds; golden image.
- **Integration:** fake Open-Meteo; expiry after 1 h with the provider down.

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
