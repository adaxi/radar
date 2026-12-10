# Firmware update check (008/T2, T3, T4)

Firmware commit: ______  Date: ______

Needs the signing key (docs/deploy.md §5) and `RADAR_FW_PUBKEY` set in the service.
Build each image with a different `FW_VERSION` (`-D FW_VERSION=\"0.1.1\"` etc.).

## 1. Normal update (008/T2, R1.2–R1.6)

- [ ] Upload a signed 0.1.1; choose it for the device with **Install now** → progress on
      the device page and the panel's "Updating" screen; reboots into 0.1.1 within 15 min.
      Found: ___ min
- [ ] Choose 0.1.0 again (rollback by choice) → installs.
- [ ] Without "Install now", outside the update window → nothing happens until the window.
- [ ] Corrupted image: upload a signed image, then flip a byte in the stored file on the
      server (`/data/firmware`) → device reports "failed: checksum", keeps running.
- [ ] Image signed with another key (`sign-firmware keygen` into a temp dir) → the
      service refuses the upload (008/T1); if forced onto the server, the device refuses it.
- [ ] Pull the power halfway through the download → boots the old firmware, then retries.

## 2. Never lose the device (008/T3, R2.1–R2.4)

- [ ] Build 0.1.2 with a wrong service URL → after installing it, it rolls back to the
      previous version within 10 min; device page shows the red "rolled back" notice.
      Found: ___ min
- [ ] Build 0.1.3 that panics at boot (`abort()` in `setup()`) → rolls back on the first
      reset; red notice.
- [ ] Wi-Fi setup mode and pairing still work on every image above (R2.4).

## 3. Safe mode (008/T4, R3.1–R3.3)

Flash the bench test build: `pio run -e lolin_s3_test -t upload`. It adds two serial
commands (type them in the serial monitor).

- [ ] Type `crashcfg`, then change any setting in the service → the device crashes on
      that config 3 times, then boots the previous one. The device's log page in the
      service shows "config reverted after repeated crashes".
- [ ] Type `crashall` → the device restarts and keeps crashing; after 6 crashes the panel
      shows "Safe mode" and the log page says so. The device page is still reachable.
- [ ] In safe mode, change a setting in the service → the device stores it and restarts
      normally (the crash flag is cleared with it). A firmware update also works in safe mode.
- [ ] After 5 min up, the crash counter resets (the next deliberate crash counts from 1).

## Findings

_(fill in)_
