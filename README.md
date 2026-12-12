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
| `docs/deploy.md` | Hosting the service: TLS proxy, sign-in email and human check, firmware key, backups, upgrades |

## Try it locally

```bash
cp .env.example .env          # set the MySQL passwords and RADAR_ADMIN_EMAILS
```

For local development, skip the email provider and the human check in `.env`:

```bash
RADAR_ADMIN_EMAILS=you@example.com
RADAR_MAIL=log                # sign-in links go to the log instead of an inbox
RADAR_CAPTCHA=off             # only allowed together with RADAR_MAIL=log
```

```bash
docker compose up -d --build
docker compose logs -f radar  # the sign-in link shows up here ("email not sent")
```

Open http://localhost:8080, enter the address from `RADAR_ADMIN_EMAILS`, and open the
link from the log (`text` field) in the same browser. Then pick a name, open **Emulator ↗**
and link its pairing code under **Add device**. Production uses Scaleway Transactional
Email and Cloudflare Turnstile: see [docs/deploy.md](docs/deploy.md).

## Status

See the feature table in [specs/product.md](specs/product.md) and the milestones in
[specs/plan.md](specs/plan.md). The service and emulator are complete. The firmware is
written: its logic is tested natively, its hardware code compiles but is untested until the
board arrives. Bench checks for that day are in `firmware/test/manual/`.
