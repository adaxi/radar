# Board check (001/T0)

Status: **waiting for the board** — needs it plugged into the dev machine over USB.

The firmware assumes a **LOLIN (Wemos) S3**: ESP32-S3-WROOM-1 with 16 MB flash and 8 MB
octal PSRAM (PlatformIO board `lolin_s3`). The partition table and the pin map depend on
this, so confirm it before wiring the panel.

## 1. Identify the chip, flash and PSRAM

Plug the board in with a data-capable USB-C cable. If it isn't detected, hold **BOOT**,
press **RST**, release BOOT.

```bash
cd firmware
~/.platformio/penv/bin/pio pkg exec -p tool-esptool -- esptool.py --chip esp32s3 flash_id
```

Record here:

| Item | Expected | Found |
|------|----------|-------|
| Chip | ESP32-S3 (QFN56) revision v0.x | |
| Features | WiFi, BLE, Embedded PSRAM 8MB (AP_3v3) *or* external octal PSRAM | |
| Detected flash size | 16MB | |
| MAC | — | |
| Silkscreen / module marking | ESP32-S3-WROOM-1 N16R8 | |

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
production); `RADAR_FW_PUBKEY` is the `RADAR_FW_PUBKEY` from docs/deploy.md §5 — without
it the device refuses every update.

Check, and note the results below:

- [ ] Boot screen ("radar" + version) appears < 3 s after power-on (R1.3)
- [ ] Every row correct — no duplicated top/bottom halves (that would mean the **E** line is wrong) (R1.1)
- [ ] Colours correct — orange title, grey version (if swapped, R/G/B pins are swapped)
- [ ] No flicker by eye or through a phone camera (R1.2)
- [ ] Serial log shows `PSRAM 8388608 bytes`

## Findings

_(fill in after the check)_
