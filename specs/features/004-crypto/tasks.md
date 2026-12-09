# 004 Crypto prices — Tasks

Status: Approved
Design: ./design.md (Approved)

- [x] **T0 — Verify CoinGecko free tier**
  - Covers: NFR2 (design prerequisite)
  - Do: confirm demo-key signup, `/coins/markets` and `/coins/list`, rate and monthly
    limits; record fixtures.
  - Verify: fixtures in `service/test/fixtures/crypto/`; limits noted in design if changed.

- [x] **T1 — Provider, coin list and validation**
  - Covers: R2.1–R2.3, R4.1, R4.2, NFR2
  - Depends on: T0, 007/T5
  - Do: `providers/coingecko` (one call per fiat for all devices); daily cached coin list;
    settings schema with search picker; reject unknown coins; `expires_at = fetched + 30 min`.
  - Verify: `test/providers/coingecko.test.ts` (one call for two devices); 
    `test/screens/crypto/settings.int.test.ts` (unknown coin rejected, order kept, change
    applied on next build without reboot).

- [x] **T2 — Crypto screen rendering**
  - Covers: R1.1–R1.5, NFR1
  - Depends on: T1
  - Do: 3 rows per screen (2-row variant), price formatting table, green/red change,
    pagination into `crypto:0..n`.
  - Verify: `test/screens/crypto/format.test.ts` (table of prices → strings ≤ 7 chars);
    golden images for 3, 2 and 1 coin(s); 7 coins → 3 screens.

- [x] **T3 — Coin logos**
  - Covers: R3.1–R3.4
  - Depends on: T2, 008/T6
  - Do: download image URL once into assets; render 16×16; symbol fallback; negative
    cache 1 h.
  - Verify: `test/screens/crypto/logo.test.ts`; golden image with and without logo.

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1–R1.5 | T2 |
| R2.1–R2.3 | T1 |
| R3.1–R3.4 | T3 |
| R4.1, R4.2 | T1 |
| NFR1 | T2 |
| NFR2 | T0, T1 |

## Changelog
- 2026-12-09 — Draft created.
- 2026-12-09 — Approved.
- 2026-12-09 — T0 done: works keyless, demo key optional (specs/sources.md).
- 2026-12-09 — Done in M3; checked live in the emulator with real data.
