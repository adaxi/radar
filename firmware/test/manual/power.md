# Power bench check (001/T5, NFR1)

Firmware commit: ______  Date: ______  Supply rating: ____ A  Meter: ______

The service estimates each screen's current from its pixels with two constants in
`service/src/render/power.ts`: `FULL_WHITE_AMPS = 8` and `IDLE_AMPS = 0.4`. They are
guesses until this sheet replaces them.

## 1. Measure

Use the device page's **Test pattern** button and a temporary full-white screen (fake-device
or a test screen type). Measure on the 5 V line feeding panel + board.

| Panel content | Brightness | Current (A) |
|---------------|------------|-------------|
| All off (blank) | — | |
| Full white | 25 % | |
| Full white | 50 % | |
| Full white | 100 % — **only if the supply allows; stop if it browns out** | |
| Test pattern | 100 % | |
| Typical flight screen | 60 % | |

## 2. Update the constants

- `IDLE_AMPS` = the "all off" value.
- `FULL_WHITE_AMPS` = (full-white current − idle) ÷ (brightness / 100), from the highest
  brightness you could measure safely. Check the 25 % and 50 % rows give about the same
  figure; if not, note it (the driver's gamma may not be linear).
- Commit the change with the measurements in the message, then re-run
  `npm test -- test/render` in `service/`.

## 3. Check the cap

- [ ] Set "Power supply limit" in the device settings to your supply's rating.
- [ ] Full-white screen at brightness 100 %: measured current ≤ the limit. Found: ___ A
- [ ] Brightness 0 % → panel dark; 1 % → still visible.

## 4. Night (R5.2, R5.3)

- [ ] Night window that includes "now" → night brightness within a minute.
- [ ] "Turn off at night" → panel blank; a followed-flight takeoff during the night stays dark (006 R6.4).
- [ ] Window crossing midnight (e.g. 23:00–07:00) checked once on each side of midnight
      (or with the device time zone temporarily shifted).

## Findings

_(fill in)_
