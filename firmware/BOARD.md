# Board check (001/T0)

Status: **step 1 done (2026-12-10)** — chip, flash and PSRAM confirmed; step 2 needs the panel wired.

The firmware assumes a **LOLIN (Wemos) S3**: ESP32-S3-WROOM-1 with 16 MB flash and 8 MB
octal PSRAM (PlatformIO board `lolin_s3`). The partition table and the pin map depend on
this, so confirm it before wiring the panel.

## 1. Identify the chip, flash and PSRAM

Plug the board in with a data-capable USB-C cable, into the port marked **USB**/**OTG**
(native USB). The firmware logs over native USB (`ARDUINO_USB_CDC_ON_BOOT=1`), so the
**UART**/**COM** port stays silent. It appears as `/dev/ttyACM0` (USB ID `303a:…`). If it
isn't detected, try another cable (many are power-only), then hold **BOOT**, press **RST**,
release BOOT.

```bash
cd firmware
~/.platformio/packages/tool-esptool/esptool --chip esp32s3 --port /dev/ttyACM0 flash-id
```

Record here:

| Item | Expected | Found |
|------|----------|-------|
| Chip | ESP32-S3 (QFN56) revision v0.x | ESP32-S3 (QFN56) revision v0.2 ✓ |
| Features | WiFi, BLE, Embedded PSRAM 8MB (AP_3v3) *or* external octal PSRAM | Wi-Fi, BT 5 (LE), dual core 240 MHz, Embedded PSRAM 8MB (AP_3v3) ✓ |
| Detected flash size | 16MB | 16MB (quad, 3.3 V) ✓ |
| MAC | — | 58:e6:c5:5b:4c:84 (`hw_id` 58e6c55b4c84) |
| Silkscreen / module marking | ESP32-S3-WROOM-1 N16R8 | _(check the module's shield)_ |

If the flash is **8 MB** or smaller, `partitions.csv` must shrink (two 3 MB app slots
still fit in 8 MB with a ~1.9 MB LittleFS). If PSRAM is **quad** instead of octal,
GPIO 35–37 become free; nothing else changes.

## 2. Flash the skeleton and check the boot screen (001/T1)

Wire the panel per `include/pins.h`, the 2200 µF capacitor across the panel's 5 V input,
and a **common ground** between the 5 V supply and the board. Then:

```bash
export PLATFORMIO_BUILD_FLAGS='-D RADAR_SERVICE_URL=\"ws://192.168.1.20:8080\" -D RADAR_FW_PUBKEY=\"<base64>\"'
~/.platformio/penv/bin/pio run -e lolin_s3 -t upload -t monitor
```

`RADAR_SERVICE_URL` is where the device connects (`ws://` on the bench, `wss://` in
production); `RADAR_FW_PUBKEY` is the `RADAR_FW_PUBKEY` from docs/deploy.md §7 — without
it the device refuses every update.

Check, and note the results below:

- [ ] Boot screen ("radar" + version) appears < 3 s after power-on (R1.3)
- [ ] Every row correct — no duplicated top/bottom halves (that would mean the **E** line is wrong) (R1.1)
- [ ] Colours correct — orange title, grey version (if swapped, R/G/B pins are swapped)
- [ ] No flicker by eye or through a phone camera (R1.2)
- [ ] Serial log shows `PSRAM 8388608 bytes`

## Findings

- 2026-12-10, step 1: board matches the `lolin_s3` target (16 MB flash, 8 MB PSRAM), so
  `partitions.csv` and the pin map stay as they are. It came with Espressif's factory
  firmware (USB ID `303a:4001`).
- 2026-12-15, step 2: the panel shows the flight, weather and crypto screens. A loose G1
  jumper (panel pin 2 → GPIO 5) left the top half without green (white looked purple) and
  drew faint horizontal trails left of lit pixels; reseating it fixed both. The clock
  settings in `src/panel.cpp` (10 MHz, `clkphase = false`) are fine as they are.
