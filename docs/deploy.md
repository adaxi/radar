# Deploying the radar service

The radar service is one Docker container plus a MySQL database (007 R1). Devices and
browsers reach it over HTTPS; devices only ever connect *out* to it (005 R4.1).

## 1. What you need

- A host with Docker and Docker Compose (a small VPS or home server is enough: the
  service uses ~60–200 MB of RAM).
- A domain name pointing at it, e.g. `radar.example.com`.
- A reverse proxy that terminates TLS (Caddy or nginx examples below).
- MySQL 8: the bundled `docker-compose.yml` runs one, or use your own.
- A Scaleway account for the sign-in emails (Transactional Email, step 3) and a
  Cloudflare account for the human check on the sign-in form (Turnstile, step 4). Both
  are free at this size. Your domain's DNS doesn't have to be on Cloudflare.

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
| `RADAR_PUBLIC_URL` | `https://radar.example.com` — used in sign-in links, QR codes and firmware download URLs |
| `RADAR_ADMIN_EMAILS` | **Required.** Your email address (comma-separated for several). These addresses become admins when their account is created |
| `RADAR_MAIL` | `scaleway` (default). `log` writes sign-in links to the container log instead of sending them: local development only |
| `RADAR_SCW_SECRET_KEY` | Secret key of the Scaleway IAM application that may only send email (step 3) |
| `RADAR_SCW_PROJECT_ID` | ID of the Scaleway project your sending domain is in (step 3) |
| `RADAR_SCW_REGION` | Region of that domain in Transactional Email (default `fr-par`) |
| `RADAR_MAIL_FROM` | Sender, on the verified domain, e.g. `radar <radar@example.com>` |
| `RADAR_MAIL_MONTHLY_CAP` | Sign-in emails per calendar month (UTC) before sending pauses (default 200, step 3) |
| `RADAR_CAPTCHA` | `turnstile` (default). `off` is refused unless `RADAR_MAIL=log` |
| `RADAR_TURNSTILE_SITE_KEY`, `RADAR_TURNSTILE_SECRET` | Site key and secret key of your Turnstile widget (step 4) |
| `RADAR_FW_PUBKEY` | Public key from step 7 (leave empty until then; uploads stay disabled) |
| `RADAR_COINGECKO_KEY`, `RADAR_ADSBLOL_KEY` | Optional free keys (specs/sources.md) |
| `RADAR_AERODATABOX_KEY` | Optional: departure/arrival times and delays for followed flights (see below) |
| `RADAR_OFFLINE_ALERT_MIN` | Minutes offline before a device is flagged (default 60) |

The service checks these at start and refuses to start, naming each problem, when one is
missing or doesn't fit (for example Scaleway keys missing while `RADAR_MAIL=scaleway`).
`docker compose logs radar` shows the message.

**Followed-flight times (optional).** Sign up at rapidapi.com, subscribe to the
*AeroDataBox* API on its free **Basic** plan, and copy your `X-RapidAPI-Key` into
`RADAR_AERODATABOX_KEY`. The free plan covers about 10 followed flights a month; past the
quota the times stop updating until the next month; the rest keeps working. The free plan is for
non-commercial use and asks you to credit AeroDataBox as the source.

Using an external MySQL instead: set `RADAR_DB_URL` on the `radar` service to
`mysql://user:pass@host:3306/radar?ssl={"rejectUnauthorized":true}` and remove the
`mysql` service. The schema is created and migrated automatically at start-up.

## 3. Sign-in emails: Scaleway Transactional Email

People sign in with a link sent by email (010). The service sends it through Scaleway
Transactional Email (TEM) with one HTTPS call. One-off setup, in the Scaleway console:

1. **Pick the project and region.** Use a project of your own (e.g. `radar`) and the
   region `fr-par` unless you have a reason not to. Note the **project ID** (project
   settings, a UUID): that's `RADAR_SCW_PROJECT_ID`. The region is `RADAR_SCW_REGION`.
2. **Add the sending domain.** *Transactional Email → Domains → Add domain*, in that
   project and region. Use the domain of your sender address, e.g. `example.com` for
   `radar@example.com` (a subdomain such as `mail.example.com` works too and keeps its
   reputation separate).
3. **Publish the DNS records** the console shows for the domain, at your DNS provider,
   copied exactly:
   - **SPF**: a TXT record on the domain that includes Scaleway's sending servers. If the
     domain already has an SPF record, add Scaleway's `include:` to it rather than adding
     a second record (two SPF records make both invalid).
   - **DKIM**: a TXT record under `._domainkey`, with the public key Scaleway generated.
   - **MX**: the MX record the console asks for (needed for the domain to be checked as
     fully configured, and so bounces have somewhere to go). Skip it only if the domain
     already receives mail elsewhere and the console doesn't require it.
   - **DMARC**: a TXT record on `_dmarc.<domain>`, at least `v=DMARC1; p=none;`. Mail
     providers increasingly drop mail from domains without one.
4. **Wait for verification.** The console checks the records by itself (minutes to a few
   hours, depending on DNS caching). Continue once the domain shows as verified, with
   SPF, DKIM, MX and DMARC all green.
5. **Make a key that can only send email.** *IAM → Applications → Create application*
   (e.g. `radar-mail`). Then *IAM → Policies → Create policy* for that application with
   one rule: scope **the project from point 1** (not the whole organization), permission
   **`TransactionalEmailEmailApiCreate`** only. Then on the application, *API keys →
   Generate API key*. Copy the **secret key** (shown once) into `RADAR_SCW_SECRET_KEY`.
   The access key isn't used. A leaked key can then send email from this project and
   nothing else; delete it and generate a new one if that happens.
6. **Sender.** Set `RADAR_MAIL_FROM` to an address on the verified domain, e.g.
   `radar <radar@example.com>`. It doesn't need a mailbox.

**Monthly cap.** The service counts the sign-in emails it hands to Scaleway per calendar
month (UTC) and stops sending at `RADAR_MAIL_MONTHLY_CAP` (default 200), below the free
plan's monthly allowance (300 when this was written; check Scaleway's pricing page), so
signing in never costs money (010 R10). While paused, the sign-in page says so and when it
works again; everyone already signed in stays signed in (sessions last 30 days and renew
on use). Admins see "Sign-in emails this month: N of 200" on **Accounts**. To resume in
the same month, raise the cap and restart (`docker compose up -d`). A failed send still
counts: the count errs low.

## 4. Human check: Cloudflare Turnstile

Before any sign-in email is sent, the form must pass a Cloudflare Turnstile check, so
nobody can make your service send email to strangers (010 R1.12). Most people see at most a
checkbox. If Cloudflare can't be reached, no email is sent and the form asks to try again
later.

1. In the Cloudflare dashboard, *Turnstile → Add widget*.
2. Name it (e.g. `radar`) and add the **hostname of `RADAR_PUBLIC_URL`** (e.g.
   `radar.example.com`). The domain doesn't need to be on Cloudflare.
3. Widget mode: **Managed**. No pre-clearance.
4. Copy the **site key** into `RADAR_TURNSTILE_SITE_KEY` and the **secret key** into
   `RADAR_TURNSTILE_SECRET`.

The service only accepts an answer issued for that hostname and for its `signin` action,
so a key pair copied to another site doesn't work there.

**Staging.** Give a staging service its own widget for its own hostname (same steps), so
the production secret never sits on a test server. Cloudflare's published test keys
(always passes / always fails) are useful to see the widget and the refusal message, but
can't sign anyone in: their "pass" is issued for `example.com` with no action, which the
service refuses on purpose, so a test key left in production can't open it up. For local
development, use `RADAR_MAIL=log` with `RADAR_CAPTCHA=off` instead (README).

## 5. Start

CI publishes the service image for every tested commit on `main` to
`ghcr.io/adaxi/radar` (tags `latest`, `main` and `sha-<commit>`), so the server doesn't
build anything:

```bash
docker compose pull
docker compose up -d
curl -s http://localhost:8080/healthz   # {"status":"ok","db":true}
```

Open `RADAR_PUBLIC_URL`, enter your address from `RADAR_ADMIN_EMAILS` and open the link
from the email (it works once, for 15 minutes). Pick a name: you're the admin.

To pin a version, set `RADAR_IMAGE_TAG=sha-<commit>` in `.env`. To build from your
checkout instead (local changes), use `docker compose up -d --build`.

The container listens on port 8080, published on `127.0.0.1` only (`RADAR_BIND`), so
only the reverse proxy on the same machine reaches it. Keep it that way on a server: Docker
publishes ports past host firewalls like ufw. The service trusts exactly one proxy hop for
client addresses, which is what the sign-in rate limit uses.

## 6. Reverse proxy with TLS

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

## 7. Firmware signing key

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

## 8. Hand a device over

1. Build the firmware with your service's address and firmware key, flash it, power the
   device and link it: the panel shows a pairing code, enter it under **Add device** (007 R3).

   ```bash
   cd firmware
   export PLATFORMIO_BUILD_FLAGS='-D RADAR_SERVICE_URL=\"wss://radar.example.com\" -D RADAR_FW_PUBKEY=\"<base64>\"'
   pio run -e lolin_s3 -t upload
   ```
2. On the device page, under **Sharing**, enter the recipient's email address. No email
   is sent: tell them to sign in at `RADAR_PUBLIC_URL` with that address. Once they do,
   the device is on their **Devices** page and they can change its settings and send
   commands, but not unlink, remove or share it (010 R9). **Stop sharing** ends their
   access at their next click.
3. At their home they join the device to Wi-Fi with their phone (005 R1); it reconnects
   to the service by itself.

## 9. Backups and updates

- **Back up** the MySQL database (`docker compose exec mysql mysqldump -uroot -p radar`)
  and the `radar-data` volume (uploaded firmware and logos). Devices keep working without
  the service; settings and history live in the database.
- **Update the service:** `git pull && docker compose pull && docker compose up -d`.
  Migrations run at start-up. Devices reconnect within seconds and get a full sync.
  Back up the database first: from migration 0012 on, migrations are forward-only, so
  going back means restoring that backup and running the previous image.
- **Monitor** `GET /healthz`: `200` when the database is reachable, `503` otherwise.

## 10. Upgrading from shared secrets to accounts (010)

Releases before 010 signed in with `RADAR_ADMIN_SECRET` and per-device secrets. This
release replaces them with accounts and sign-in links. Two migrations run by themselves at
start-up, in order:

- **0011** only adds: accounts, sign-in links, shares, device events, the monthly email
  count, a device owner and change authors. Nothing existing changes.
- **0012** drops the device secrets and recreates the sessions table per account:
  **everyone is signed out**, and neither the admin secret nor a device secret signs in any
  more. Device tokens are untouched, so paired boards stay connected and keep their
  settings, history, status and logs. Nobody pairs again.

0012 is **forward-only** (the secrets can't be restored). Rolling back means restoring the
database backup taken before the upgrade and running the previous image
(`RADAR_IMAGE_TAG=sha-<previous commit>`). Changes made after the upgrade are lost then.

The devices that exist at the upgrade go to the **first admin account created after it**
(010 R8.2), so the first admin to sign in must be you.

### Checklist for the existing deployment (radar.adaxisoft.be)

1. [ ] Scaleway TEM (step 3): domain verified, sending-only IAM key, project ID and region
       noted.
2. [ ] Turnstile widget for `radar.adaxisoft.be`, managed mode (step 4).
3. [ ] Note the image now running (`docker compose images radar`, or the `sha-…` tag) for
       a rollback.
4. [ ] **Back up the database:**
       `docker compose exec mysql sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction radar' > radar-before-010.sql`
       and check the file isn't empty.
5. [ ] In `.env`: remove `RADAR_ADMIN_SECRET` (it's ignored now, but shouldn't linger) and
       set
       - `RADAR_ADMIN_EMAILS=<owner's email address>`: only yours for now, so your first
         sign-in adopts the existing devices, the board included. Add more admins later
         (or make an account admin on **Accounts**);
       - `RADAR_SCW_SECRET_KEY`, `RADAR_SCW_PROJECT_ID`, `RADAR_SCW_REGION`,
         `RADAR_MAIL_FROM`, and `RADAR_MAIL_MONTHLY_CAP` if not 200;
       - `RADAR_TURNSTILE_SITE_KEY`, `RADAR_TURNSTILE_SECRET`.
       Leave `RADAR_MAIL` and `RADAR_CAPTCHA` unset (or `scaleway` / `turnstile`).
6. [ ] Pull the latest `docker-compose.yml` (`git pull`): it passes the new variables.
7. [ ] Deploy: `docker compose pull && docker compose up -d`. Check
       `docker compose logs radar` for a config error and `curl -s
       http://localhost:8080/healthz` for `{"status":"ok","db":true}`.
8. [ ] The board stays online: it reconnects within seconds without a pairing code.
9. [ ] Sign in at `https://radar.adaxisoft.be` with the owner's address: the Turnstile
       check passes, the email arrives (not in spam), the link signs you in, and the
       existing devices, the board included, are on your **Devices** page and under
       **Accounts › Devices** with you as owner.
10. [ ] **Accounts** shows "Sign-in emails this month: 1 of 200" (or your cap).
11. [ ] Share the board with the people who used its device secret before (device page,
        **Sharing**) and tell them to sign in with that address.

## 11. Security checklist

- [ ] Only the reverse proxy is reachable from the internet (not 8080, not 3306);
      `RADAR_BIND` is unset or `127.0.0.1`.
- [ ] The firmware's `RADAR_SERVICE_URL` has the same host as `RADAR_PUBLIC_URL`: the
      device only sends its token to that host when downloading updates.
- [ ] `.env` is `chmod 600` and not in git (it's in `.gitignore`).
- [ ] `RADAR_ADMIN_EMAILS` lists only addresses whose mailbox you trust: whoever reads
      that mail can sign in as admin. `RADAR_ADMIN_SECRET` is gone from `.env`.
- [ ] `RADAR_MAIL=scaleway` and `RADAR_CAPTCHA=turnstile` (or unset) in production;
      `log` and `off` are for local development only.
- [ ] The Scaleway key belongs to an IAM application allowed only
      `TransactionalEmailEmailApiCreate` on the radar project; delete and regenerate it if
      it leaks.
- [ ] The sending domain has SPF, DKIM and DMARC records, so nobody else can send mail
      that looks like your sign-in links.
- [ ] The Turnstile widget lists only your service's hostname(s); the production secret
      isn't used on staging.
- [ ] `RADAR_MAIL_MONTHLY_CAP` is below the provider's free allowance.
- [ ] The firmware private key is offline and backed up.
