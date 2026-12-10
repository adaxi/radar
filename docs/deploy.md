# Deploying the radar service

The radar service is one Docker container plus a MySQL database (007 R1). Devices and
browsers reach it over HTTPS; devices only ever connect *out* to it (005 R4.1).

## 1. What you need

- A host with Docker and Docker Compose (a small VPS or home server is enough: the
  service uses ~60–200 MB of RAM).
- A domain name pointing at it, e.g. `radar.example.com`.
- A reverse proxy that terminates TLS (Caddy or nginx examples below).
- MySQL 8: the bundled `docker-compose.yml` runs one, or use your own.

## 2. Configure

```bash
git clone git@github.com:adaxi/radar.git && cd radar
cp .env.example .env
chmod 600 .env
```

Fill in `.env`:

| Variable | What to put |
|----------|-------------|
| `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD` | Long random strings (`openssl rand -hex 24`) |
| `RADAR_ADMIN_SECRET` | Your admin sign-in secret, ≥ 32 characters (`openssl rand -hex 24`) |
| `RADAR_PUBLIC_URL` | `https://radar.example.com` — used in links, QR codes and firmware download URLs |
| `RADAR_FW_PUBKEY` | Public key from step 4 (leave empty until then; uploads stay disabled) |
| `RADAR_COINGECKO_KEY`, `RADAR_ADSBLOL_KEY` | Optional free keys (specs/sources.md) |
| `RADAR_AERODATABOX_KEY` | Optional: departure/arrival times and delays for followed flights (see below) |
| `RADAR_OFFLINE_ALERT_MIN` | Minutes offline before a device is flagged (default 60) |

**Followed-flight times (optional).** Sign up at rapidapi.com, subscribe to the
*AeroDataBox* API on its free **Basic** plan, and copy your `X-RapidAPI-Key` into
`RADAR_AERODATABOX_KEY`. The free plan covers about 10 followed flights a month; past the
quota the times stop updating until the next month; the rest keeps working. The free plan is for
non-commercial use and asks you to credit AeroDataBox as the source.

Using an external MySQL instead: set `RADAR_DB_URL` on the `radar` service to
`mysql://user:pass@host:3306/radar?ssl={"rejectUnauthorized":true}` and remove the
`mysql` service. The schema is created and migrated automatically at start-up.

## 3. Start

CI publishes the service image for every tested commit on `main` to
`ghcr.io/adaxi/radar` (tags `latest`, `main` and `sha-<commit>`), so the server doesn't
build anything:

```bash
docker compose pull
docker compose up -d
curl -s http://localhost:8080/healthz   # {"status":"ok","db":true}
```

To pin a version, set `RADAR_IMAGE_TAG=sha-<commit>` in `.env`. To build from your
checkout instead (local changes), use `docker compose up -d --build`.

The container listens on port 8080, published on `127.0.0.1` only (`RADAR_BIND`), so
only the reverse proxy on the same machine reaches it. Keep it that way on a server: Docker
publishes ports past host firewalls like ufw. The service trusts exactly one proxy hop for
client addresses, which is what the sign-in rate limit uses.

## 4. Reverse proxy with TLS

The device link is a WebSocket at `/device/ws`, so the proxy must pass `Upgrade`
headers through. The service trusts `X-Forwarded-*` from the proxy (007 R1.6).

**Caddy** (gets certificates by itself):

```caddy
radar.example.com {
  reverse_proxy 127.0.0.1:8080
}
```

**nginx:**

```nginx
server {
  listen 443 ssl http2;
  server_name radar.example.com;
  # ssl_certificate / ssl_certificate_key: e.g. from certbot
  client_max_body_size 4m;           # firmware uploads are up to 3 MB

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 120s;         # the device pings every 20 s
  }
}
```

## 5. Firmware signing key

Updates only install when signed with your key (008 NFR1). Make the key **on your own
machine**, never on the server:

```bash
cd service && npm ci
npx tsx tools/sign-firmware.ts keygen ~/radar-keys
```

It prints `RADAR_FW_PUBKEY=…`: put that in `.env` and restart (`docker compose up -d`).
Back up `~/radar-keys/radar-firmware.key` somewhere safe and offline. Without it you
can't ship updates to devices already in the field, since their firmware only trusts
this key.

To release firmware:

```bash
cd firmware && pio run -e lolin_s3
cd ../service && npx tsx tools/sign-firmware.ts sign ../firmware/.pio/build/lolin_s3/firmware.bin ~/radar-keys/radar-firmware.key
```

Then upload the `.bin` and its `.sig` on the **Firmware** page.

## 6. Hand a device over

1. Build the firmware with your service's address and firmware key, flash it, power the
   device and link it: the panel shows a pairing code, enter it under **Add device** (007 R3).

   ```bash
   cd firmware
   export PLATFORMIO_BUILD_FLAGS='-D RADAR_SERVICE_URL=\"wss://radar.example.com\" -D RADAR_FW_PUBKEY=\"<base64>\"'
   pio run -e lolin_s3 -t upload
   ```
2. On the device page, **Create secret** and give that secret to the recipient
   (007 R2). They sign in at `RADAR_PUBLIC_URL` with it and their name.
3. At their home they join the device to Wi-Fi with their phone (005 R1); it reconnects
   to the service by itself.

## 7. Backups and updates

- **Back up** the MySQL database (`docker compose exec mysql mysqldump -uroot -p radar`)
  and the `radar-data` volume (uploaded firmware and logos). Devices keep working without
  the service; settings and history live in the database.
- **Update the service:** `git pull && docker compose pull && docker compose up -d`.
  Migrations run at start-up. Devices reconnect within seconds and get a full sync.
- **Monitor** `GET /healthz`: `200` when the database is reachable, `503` otherwise.

## 8. Security checklist

- [ ] Only the reverse proxy is reachable from the internet (not 8080, not 3306);
      `RADAR_BIND` is unset or `127.0.0.1`.
- [ ] The firmware's `RADAR_SERVICE_URL` has the same host as `RADAR_PUBLIC_URL`: the
      device only sends its token to that host when downloading updates.
- [ ] `.env` is `chmod 600` and not in git (it's in `.gitignore`).
- [ ] Admin and device secrets are long random strings; regenerate a device secret
      (device page) if it leaks — that signs everyone out of that device.
- [ ] The firmware private key is offline and backed up.
