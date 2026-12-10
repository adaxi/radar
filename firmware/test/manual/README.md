# Bench checks

Everything the native tests can't prove needs the board. These sheets are the hardware
half of the tasks in `specs/features/00{1,5,8}-*/tasks.md`: each step names the
requirement it checks. Tick the boxes, fill in the "Found" columns, and commit the sheet;
a task is done when its sheet passes (CLAUDE.md: "tick it off only when its tests pass").

Do them in this order: each one needs the previous to work.

| # | Sheet | Tasks | Needs |
|---|-------|-------|-------|
| 1 | [../../BOARD.md](../../BOARD.md) | 001/T0, T1 | Board + USB cable, then the panel wired |
| 2 | [display.md](display.md) | 001/T2, T4, T6 | Wiring done, local service running |
| 3 | [power.md](power.md) | 001/T5 | USB-C power meter or clamp meter on the 5 V line |
| 4 | [network.md](network.md) | 005/T1, T2, T4, T5, T6 | A Wi-Fi router you can switch off, the service |
| 5 | [portal.md](portal.md) | 005/T3 | One iPhone, one Android phone |
| 6 | [updates.md](updates.md) | 008/T2, T3, T4 | Signing key, a few deliberately bad builds |
| 7 | [usability.md](usability.md) | 005/T7 | A non-technical person, not you |
| 8 | [soak.md](soak.md) | 001/T7 | The finished device, 30 days |

## Setup used by every sheet

- The service on your machine: `RADAR_BIND=0.0.0.0` in `.env` (so the board can reach
  it over the LAN), `docker compose up -d` in the repo root, then
  `RADAR_PUBLIC_URL` pointing at an address the board can reach (your machine's LAN IP,
  e.g. `http://192.168.1.20:8080`), and the same URL compiled into the firmware.
- Serial log: `~/.platformio/penv/bin/pio device monitor -b 115200` (timestamps: add
  `-f time`).
- A phone camera for timing: most record at 60 fps, so one frame is ~17 ms.

Record the firmware commit (`git rev-parse --short HEAD`) at the top of each sheet.
