# 004 Crypto prices — Requirements

Status: Approved
Last updated: 2026-12-09

## Summary
Show current prices of a configurable list of cryptocurrencies as part of the rotation.

## Assumptions & dependencies
- Prices come from a public API that needs no paid key.
- Display only; this feature never trades or connects to an exchange account.

## Requirements

### R1 — Price display
**User story:** As a household member, I want to see the prices of the coins I follow,
so that I can keep an eye on them without opening an app.

**Acceptance criteria**
1. The system SHALL show the price of each configured coin in the configured fiat currency (EUR default).
2. The system SHALL show each coin's 24 h change as a percentage, green when up and red when down.
3. The system SHALL show the coin's ticker symbol (e.g. `BTC`).
4. The system SHALL show 2–3 coins per screen as a list, one coin per row, each row with a small logo, ticker, price and 24 h change.
5. WHERE more coins are configured than fit on one screen, the system SHALL split them across several screens in the rotation.

### R2 — Configurable coin list
**User story:** As the owner, I want to choose which coins are shown, so that the display
follows what I care about.

**Acceptance criteria**
1. The system SHALL show the coins in the configured list, in the configured order.
2. WHEN the owner adds a coin, the system SHALL validate it against the price provider and reject unknown coins with a message.
3. WHEN the coin list changes, the system SHALL show the new list from the next rotation cycle without a reboot.

### R3 — Coin logos
**User story:** As a household member, I want to see each coin's logo, so that I can
recognise it at a glance.

**Acceptance criteria**
1. WHEN a logo is available for a coin, the system SHALL show it at the start of the coin's row.
2. IF no logo is available, THEN the system SHALL show the ticker symbol in its place.
3. The service SHALL store logos so that each one is downloaded from its source at most once (until refreshed per 008 R5).
4. IF a logo fails to download or decode, THEN the system SHALL fall back as in R3.2 and SHALL NOT retry it more than once per hour.

### R4 — Refresh
**Acceptance criteria**
1. The system SHALL refresh prices at a configured interval (default 5 min), within the provider's free rate limit.
2. IF price data is older than 30 min, THEN the system SHALL treat the screen as stale and skip it.

## Non-functional requirements
- **NFR1 (readability):** Prices of up to 5 digits before the decimal point SHALL be shown in full (e.g. `€84213`, not `€84.2k`); larger ones SHALL be shortened to fit (e.g. `€123k`) rather than truncated.
- **NFR2 (cost):** The system SHALL use only free data sources that need no paid subscription.

## Out of scope
- Portfolio value, holdings, alerts.
- Price-trend sparklines (not for now).

## Open questions
- [x] Which coins? → Configurable (R2), with logos (R3).
- [x] Coins per screen → list of 2–3 with small logos (R1.4).
- [x] Sparklines → not for now (Out of scope).

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Configurable coin list (R2) and coin logos (R3) added; refresh renumbered to R4; free-only NFR2.
- 2026-12-09 — List layout of 2–3 coins per screen (R1.4); sparklines dropped.
- 2026-12-09 — Service builds screens: logo cache (R3.3) moved to the service.
- 2026-12-09 — Approved.
- 2026-12-28 — NFR1: prices are shown in full up to 5 digits, no longer shortened from 10 000 (owner request).
