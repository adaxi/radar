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

**2026-12-10, before the panel had power** (bench build, bench signing key in
`~/radar-bench-keys`, service on the dev machine; panel rows checked over the serial log).

- §1 normal update: 0.1.0 → 0.1.1 → 0.1.2 → 0.1.4 with **Install now**: offer to
  restart in ~13 s (download ~12 s for 1.4 MB), back online 4 s after the restart. Each
  new image logs `new firmware confirmed` once the service answers.
- §1 corrupted image: one byte flipped in `/data/firmware/radar-0.1.6.bin` → device:
  `update failed: checksum mismatch`, kept running 0.1.4; device page: failed, same reason.
- §2 wrong service URL (0.1.3, 0.1.5 on port 9999): rolled back at exactly 600 s to the
  previous version; device page shows "0.1.5 didn't start properly, so the device went
  back to 0.1.4." The service did not push the broken version again.
- Bugs found and fixed: the Arduino core confirmed every image at boot, so rollback could
  never happen (`verifyRollbackLater()`); creating the update task failed silently with
  ~11 KB internal RAM left (frames and ≥512-byte allocations moved to PSRAM: ~78 KB free
  now, arch §9); the rollback notice named the image's internal version ("1088015").
- §2 panic at boot: 0.1.8 installed while the crash flag was set → it panicked on its first
  boot and the bootloader went straight back to 0.1.9 (`rolled back from firmware 0.1.8`).
  This also covers "rollback by choice" (0.1.9 → 0.1.8 installed on request).
- §3 safe mode (0.1.9): `crashcfg` + a brightness change → 3 crashes, `config reverted after
  repeated crashes` in the service log; the service's re-send of that config is ignored
  (`config ignored: it crashed the device before`), device online on the good config.
  `crashall` → 6 crashes → safe mode, online, stays there (re-sent bad config ignored).
  An update installs in safe mode. A settings change in safe mode → stored, restart, normal.
- More bugs found and fixed: revert took 4 crashes and safe mode 7 when the device had run
  5 minutes (counter now = crashes in a row); crash restarts counted as power cycles and put
  the device in Wi-Fi setup mode; the service re-sends the config on every connect, so a
  reverted config was applied again and the device crash-looped forever (it now remembers
  the reverted config); the service hid the red rollback notice on the next reconnect.
- §1 power pulled mid-download (owner, USB unplugged at 70 % of 0.1.7 → 0.1.9): booted
  0.1.7 normally, online in 4.5 s, the service re-sent the update at once, it installed in
  13 s and 0.1.9 confirmed itself. Device page now shows a "restarting" step after the
  download (it said "downloading" until the device already ran the new version).
- §1 update window: window set to 21:05–21:11, 0.1.8 chosen without "Install now" at
  21:01:53 → device logged "waiting for the update window", started at 21:05:01, confirmed.
- §1 other key: image signed with a throwaway key → upload refused ("The signature doesn't
  match this image and the configured key."). Forced (signature swapped in the database
  after a valid upload) → device downloaded it, `update failed: bad signature`, kept 0.1.8;
  device page: failed, bad signature. Tampered release removed afterwards.
- Seen, harmless: `wifi scan failed (-2)` once while an update was running.
- **Production, 2026-12-10** (https://radar.adaxisoft.be, wss://, owner's signing key):
  paired with the code, then 0.2.0 → 0.2.1 with Install now: downloaded over HTTPS in
  18 s, verified, restarted, back online in 7 s, confirmed. Internal RAM ~79 KB free
  (lowest 75 KB) with the TLS link up — only after moving mbedTLS buffers to PSRAM; before
  that it was 40 KB (lowest 28 KB), too little for the download's second TLS connection.
- Still to do: the panel's "Updating" and "Safe mode" screens (needs the panel).

_(fill in)_
