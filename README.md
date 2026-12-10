# radar

A wall-mounted 128×64 LED panel that shows the plane flying overhead right now, flights
you follow, the temperature and crypto prices. It lives in someone else's home and is
configured, monitored and updated entirely through a self-hosted web service.

- **Device:** ESP32-S3 (Wemos/LOLIN S3) driving a HUB75 panel. Connects out over Wi-Fi,
  receives finished screens, runs the rotation.
- **radar service:** TypeScript/Node.js + MySQL in Docker. Fetches all data from free
  sources, draws every screen, pushes them to devices; web UI for the owner and the
  household; firmware updates; a browser emulator of the panel.

## Layout

| Path | What |
|------|------|
| `specs/` | Spec-driven development: product, architecture, build plan, per-feature requirements → design → tasks |
| `service/` | The radar service (`npm run dev`, `npm test`, `npm run test:int`) |
| `firmware/` | PlatformIO project (`pio test -e native`, `pio run -e lolin_s3`) |
| `testdata/` | Files both sides are tested against: rotation scenarios, protocol samples |
| `docs/deploy.md` | Hosting the service: TLS proxy, secrets, firmware key, backups |

## Try it locally

```bash
cp .env.example .env          # fill in the secrets
docker compose up -d --build
```

Open http://localhost:8080, sign in with `RADAR_ADMIN_SECRET`, then **Open emulator ↗**
and link its pairing code under **Add device**.

## Status

See the feature table in [specs/product.md](specs/product.md) and the milestones in
[specs/plan.md](specs/plan.md). The service and emulator are complete. The firmware is
written: its logic is tested natively, its hardware code compiles but is untested until the
board arrives. Bench checks for that day are in `firmware/test/manual/`.
