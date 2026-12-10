# Network bench check (005/T1, T2, T4, T5, T6)

Firmware commit: ______  Date: ______  Router: ______

## 1. Pairing and the service link (005/T1, R4.1–R4.4, R4.6)

- [ ] Fresh board (NVS erased: `pio run -t erase`, then flash) → panel shows a pairing code.
- [ ] Enter it under **Add device** → panel switches to screens; device page shows "online".
- [ ] Screen latency: a `screen.put` logged by the service at T, shown on the panel by
      T + 2 s (serial log timestamps). Found: ___ ms
- [ ] **Unlink device** on the device page (admin) → panel shows a new pairing code; entering
      it links the same device back with its settings (007 R3.6).

## 2. Losing and finding Wi-Fi (005/T2, R2.2, R3.1, R3.2, NFR1)

- [ ] Router off → after 2 min the panel shows the setup screen; screens are not lost.
- [ ] Router back on, nobody on the setup page → back online < 5 min. Found: ___ min
- [ ] Two saved networks in range → it joins the stronger one (check RSSI in `status`).

## 3. Forcing setup mode (005/T4, R3.3–R3.5, 007 R6.2)

For each trigger: setup screen appears, then with nobody using the page the device returns
to normal after 10 minutes.

| Trigger | Setup shown | Back after 10 min idle |
|---------|-------------|------------------------|
| Unplug/replug 3 times within 30 s | | |
| Hold BOOT 5 s (countdown from 3 after 2 s) | | |
| **Put it in setup mode** on the device page | | |

## 4. Service down, offline, moving (005/T5, R2.3, R5.1–R5.4)

- [ ] Stop the service (`docker compose stop radar`) → screens keep rotating, amber dot
      top-right, no setup mode. Start it → dot gone, reconnect within the backoff (≤ 5 min).
- [ ] Unplug the router's internet (WAN) only → red dot.
- [ ] Power-cycle with the service down → last screens shown from flash.
- [ ] Add a second network in the service's Wi-Fi settings, then switch the router to it
      (or move to a phone hotspot with that name) → the device follows without setup mode.

## 5. Time (005/T6, R6.1, R6.2)

- [ ] Status screen time matches a phone's within a minute.
- [ ] Device time zone set to one with DST: the offset in the serial log matches
      `date` for that zone. (A DST switch itself was checked against glibc in
      `service/test/settings/tz.test.ts`.)
- [ ] NTP blocked on the router → time still set from the service's `Date` header.

## Findings

_(fill in)_
