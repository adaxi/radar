# 010 Accounts and sign-in by email — Design

Status: Approved
Requirements: ./requirements.md (Approved)
Architecture: ../../architecture.md
Last updated: 2026-12-12

## Overview
Accounts are rows keyed by a normalised email address. Signing in is two steps: the
service emails a single-use link (only its hash is stored), and opening it shows a page
whose button signs the browser in. Sessions point at an account instead of a scope, and
the role is read from the account on every request. Devices get an `owner_id`; sharing is
a `device_shares` table keyed by email, so a share made before the account exists needs
no extra step. Email goes out through Scaleway Transactional Email's HTTP API (arch D10), and a
monthly counter stops sending at a configurable cap (R10). One migration
moves the deployed database over: devices keep their tokens, and the old sessions and
secrets are dropped.

## Architecture

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as radar service
  participant P as Scaleway TEM
  participant M as Mailbox
  B->>S: POST /signin {email}
  S->>S: human check, rate limit, count against the monthly cap,
  S->>S: drop older links, store hash(token)
  S->>P: POST /email (link with token)
  P->>M: "Sign in to radar"
  S-->>B: "Check your email"
  M->>S: GET /signin/link?t=… (person or mail scanner)
  S-->>B: "Sign in as x@y" button (nothing consumed)
  B->>S: POST /signin/link {t}
  S->>S: consume link, find or create account, create session
  S-->>B: cookie + redirect (to /welcome if no display name yet)
```

New code:

```
service/src/accounts/accounts.ts    AccountStore: find/create, roles, last-admin guard, removal
service/src/accounts/links.ts       SignInLinks: issue, peek, consume, purge
service/src/accounts/shares.ts      ShareStore: share, unshare, leave, members of a device
service/src/accounts/access.ts      access(session, device) → "owner" | "member" | "admin" | null
service/src/accounts/email.ts       normaliseEmail()
service/src/mail/mailer.ts          Mailer interface; ScalewayMailer; LogMailer (dev only)
service/src/mail/budget.ts          MailBudget: monthly count and cap (R10)
service/src/web/rateLimit.ts        + WindowLimiter (N per hour per key)
service/src/web/account-routes.ts   /signin, /signin/link, /welcome
service/src/web/admin-routes.ts     /admin/accounts, /admin/devices (T10)
```

## Components

### Email addresses
- **Covers:** R1.11, R2.3
- `normaliseEmail(s)`: trim, lower-case the whole address, and check it against a
  deliberately loose pattern (`local@domain.tld`, ≤ 254 chars). No provider-specific
  rewriting (dots, `+tags`): they're different addresses to the mail server.
- `accounts.email` is unique, so one account per address (R2.3).

### Sign-in links
- **Covers:** R1.2–R1.7, R1.10, NFR1–NFR3, NFR5
- `POST /signin {email, next, cf-turnstile-response}`:
  1. Validate the address. Invalid → the form again with a message.
  2. Human check (R1.12, R1.13, below). Failed → the form again; unreachable → 503.
     Neither counts against the rate limits.
  3. Monthly budget (R10, below): paused → the paused page. Checked here too, not
     only on `GET /signin`, because the form may have been opened before the cap.
  4. Rate limit (NFR2): a `WindowLimiter` allows 5 requests per hour per address and 20
     per hour per client IP (the proxy-seen IP, arch §8). Over the limit → 429 with "Too
     many sign-in emails were asked for. Try again in N minutes." The address and IP
     limits are checked before anything is stored or sent.
  5. Delete the address's unused links (R1.5), then insert a new one: `token =
     newToken()` (256 bits, NFR1), store `sha256(token)`, the email, `next` (only a
     same-site path, else `/`), and `expires_at = now + 15 min` (R1.4).
  6. Send the email (below). On failure, delete the link, log the error with the
     address (NFR4 allows it there), and show "We couldn't send the email. Please try
     again in a few minutes." with status 503 (R1.10).
  7. Show "Check your email: if <address> can be used, a sign-in link is on its way. It
     works once, for 15 minutes." The same page whether or not an account exists (R1.2,
     R1.3); account lookup doesn't happen in this request at all.
- `GET /signin/link?t=…`: looks the hash up **without consuming it** (NFR3). Valid → a
  page "Sign in to radar as <address>" with one button that POSTs the token in a hidden
  field. Unknown, used or expired → "This sign-in link has expired or was already used"
  plus the email form prefilled (R1.6). Responses carry `Referrer-Policy: same-origin`
  and `Cache-Control: no-store` so the token doesn't leak from the page. (Not
  `no-referrer`: with it, browsers send `Origin: null` on the page's own POST, which the
  same-origin check refuses.)
- `POST /signin/link {t}` (same-origin check as every POST, 007 design "Access"):
  1. Consume atomically: `UPDATE sign_in_links SET used_at = now WHERE token_hash = ?
     AND used_at IS NULL AND expires_at > now`; one row changed or it's the R1.6 page.
  2. Find or create the account (R2.1, R3.2, below), set `last_sign_in_at`.
  3. Create a session for this browser (R1.7) and set the cookie as today: `HttpOnly;
     Secure; SameSite=Lax`, 30 days sliding (R1.8).
  4. Redirect to `/welcome?next=…` if the account has no display name, else to `next`.
- Sign-out (`POST /signout`) deletes only this browser's session (R1.9).
- A job purges links that expired more than a day ago, and expired sessions, run with the
  log purge (hourly).
- Request logs replace the token in `/signin/link?t=…` with `[redacted]`, and no
  info-level log names an address (NFR1, NFR4): the address is logged only with an error
  about sending the email (step 6).
- While `paused()`, the "expired or already used" page shows the paused message instead
  of the form (R10.3).

### Human check
- **Covers:** R1.12, R1.13; arch D11
- **Cloudflare Turnstile** on the sign-in form. The page loads
  `https://challenges.cloudflare.com/turnstile/v0/api.js` and shows the widget with
  `data-sitekey`, `data-action="signin"` and `data-theme="auto"` (follows light/dark).
  Most people see a checkbox at most; the widget adds `cf-turnstile-response` to the form.
- The sign-in button stays disabled until the widget reports success, so nobody submits
  an empty check by accident. Without JavaScript the form says the check needs it.
- Server side, `TurnstileVerifier.verify(token, ip)` POSTs `secret`, `response` and
  `remoteip` to `https://challenges.cloudflare.com/turnstile/v0/siteverify` with a 10 s
  timeout. It passes only when `success` is true, `action` is `signin` and `hostname` is
  the host of `RADAR_PUBLIC_URL`. A token works once (Cloudflare enforces it).
- Outcomes: missing token or `success: false` → 400, the form again with "Please confirm
  you're human and try again." and the address kept (R1.12). Network error, timeout or a
  5xx → 503, "We couldn't check that you're human right now. Please try again in a few
  minutes." and the error logged (R1.13). It fails closed: no email without a passed check.
- Only `POST /signin` is checked. Opening the link and pressing "Sign in" need no second
  check: the link already proves the address.
- `RADAR_CAPTCHA=off` skips the check, and is refused at start unless `RADAR_MAIL=log`,
  so it can't be switched off in production by accident. Tests answer siteverify from a
  fake server (pass, fail, wrong action or hostname, 5xx, timeout); no test calls Cloudflare.
- Cloudflare's published test keys don't pass this check: the always-passes secret answers
  `success: true` with `hostname: "example.com"` and no `action` (checked 2026-12-12), which
  the action and hostname rules refuse. That is kept on purpose (a test secret set by
  mistake in production must not send email). A staging service therefore uses its own
  Turnstile widget for its own hostname; the test keys only show the refusal path.
- Privacy: Cloudflare sees the visitor's IP and browser signals while the widget runs, on
  the sign-in page only. No other page loads it.

### Email
- **Covers:** R1.10, NFR5; arch D10
- `Mailer.send({to, subject, text, html})`. `ScalewayMailer` POSTs to
  `https://api.scaleway.com/transactional-email/v1alpha1/regions/<region>/emails` with
  the `X-Auth-Token` header and a JSON body `{from: {email, name}, to: [{email}], subject,
  text, html, project_id}`. A 10 s timeout and any non-2xx answer count as a failure. No
  SDK: one `fetch` call.
- The secret key should belong to an IAM application allowed only to send email in that
  project (`TransactionalEmailEmailApiCreate`), so a leaked key can't do anything else.
- The message: subject "Sign in to radar"; body "Click to sign in to radar at <host>.
  The link works once and expires in 15 minutes. If you didn't ask for it, ignore this
  email." plus the link. Plain text and a minimal HTML part with the same words.
- `LogMailer` writes the link to the log at `warn`. Used only when
  `RADAR_MAIL=log` is set, for local development and the emulator bench; tests inject a
  `CapturingMailer`.
- The sender's domain must be added and verified in Scaleway TEM (SPF, DKIM, MX
  records); this is the owner's one-off setup, noted in `docs/deploy.md`.

### Monthly email budget
- **Covers:** R10
- `mail_counts(month char(7) PK, sent int)`, `month` = `YYYY-MM` in UTC (R10.1, R10.5).
- `MailBudget.reserve()` runs just before a link is created, in two statements:
  `INSERT INTO mail_counts (month, sent) VALUES (?, 0) ON DUPLICATE KEY UPDATE month =
  month` makes sure the month's row exists, then `UPDATE mail_counts SET sent = sent + 1
  WHERE month = ? AND sent < cap` checks and counts under the row lock: 1 row updated →
  a slot taken, 0 → paused. So two requests at once can't both take the last slot, and
  a cap of 0 refuses the first email. (One `INSERT … ON DUPLICATE KEY UPDATE sent =
  IF(…)` can't tell: mysql2 connects with `CLIENT_FOUND_ROWS`, so an unchanged row
  reports 1 affected row, like an insert.)
- A reserved slot is kept even if sending fails (R10.1): the provider may have counted
  it, and erring low keeps us under the real allowance.
- `MailBudget.paused()` reads this month's row. `GET /signin` shows, instead of the form
  and the Turnstile widget, "Signing in by email is paused until 1 January (UTC). If
  you're already signed in, nothing changes." (R10.3). `POST /signin` checks it again
  (step 3 above).
- The cap is `RADAR_MAIL_MONTHLY_CAP` (default 200, R10.2), read at start. Raising it and
  restarting resumes sending in the same month.
- When the count reaches the cap, the service logs one warning ("sign-in emails paused:
  200 of 200 this month").
- `/admin/accounts` shows "Sign-in emails this month: 37 of 200" (R10.6).
- Sessions last 30 days and slide on use (R1.8), so an admin who uses the service won't
  be locked out by a pause. A new device's owner who isn't signed in has to wait for the
  next month.

### Accounts and roles
- **Covers:** R2, R3, R6.3, R8.2
- Creation (on the first consumed link for an address, R2.1): role is `admin` when the
  address is in `RADAR_ADMIN_EMAILS` (comma-separated, normalised), else `user` (R3.2).
  The list is only read at creation: an admin demoted later stays a user.
- Creating an **admin** account also adopts devices with no owner:
  `UPDATE devices SET owner_id = ? WHERE owner_id IS NULL` in the same transaction. Only
  the migration leaves owner-less devices, so this runs once in practice (R8.2).
- `/welcome` asks for the display name (1–64 chars) before anything else (R2.2): while a
  signed-in account has no name, every other page redirects to `/welcome?next=…`
  (sign-in, sign-out and static files excepted). The account page lets it be changed. New
  names only affect changes made after.
- `RADAR_ADMIN_EMAILS` with an address that isn't valid, or with none, is refused at
  start, like other configuration errors (007 R1.2).
- Role changes and removals go through `AccountStore` in a transaction that locks the
  admin rows (`SELECT … WHERE role = 'admin' FOR UPDATE`); if the action would leave zero
  admins it's refused with "radar needs at least one admin" (R3.3). Two demotions at once
  wait for each other on those locks, so the second sees the first's result and is
  refused if it would remove the last admin.
- Removing an admin account (by another admin, R6.4) first makes it a user under that
  guard, **before** any of its devices are removed, so a refused removal changes
  nothing; the final removal transaction checks the guard again.
- The session lookup joins `accounts`, so role, display name and existence are current on
  every request (R3.4); a removed account's sessions are gone by cascade.

### Access to devices
- **Covers:** R4, R6.5, R9.4; 007 R3.2, R3.6, R3.7
- `access(viewer, device, sharedWith)`, pure (the caller reads the device's share
  addresses, so it's unit-tested without a database):
  - `admin` when the account's role is admin;
  - `owner` when `device.owner_id = account.id`;
  - `member` when a `device_shares` row has the account's email;
  - `null` otherwise.
- `requireDevice` (existing preHandler) uses it: `null` → the 404 page (R4.4). A new
  `requireOwner` allows `owner` and `admin` only, for unlink, remove and sharing
  (R4.3, R9.4); a member asking gets 403 "Only the owner can do that" (they can see the
  device, so 404 would be a lie), anyone else the 404 of `requireDevice`. Everything else
  on a device (settings, status, logs, commands, preview, firmware, history, setup mode)
  stays on `requireDevice`.
- Pairing (`POST /devices/add`) is open to any signed-in account and sets `owner_id` to
  that account (R4.2, 007 R3.4). The admin-only "register before handover" path stays
  admin-only (007 R3.3).
- Pairing hardware that is already a device (007 R3.6 keeps its id, settings and history):
  - the claimant can access the old device (owner, member, admin) → it's linked back with
    the same id and **the same owner**, so a member re-pairing an unlinked device doesn't
    take it over;
  - the old device has no owner (from before accounts) → the claimant adopts it (R8.2);
  - otherwise (given away or reset without being removed) → the old device is removed as
    in 007 R3.7 and a new one is created for the claimant (R4.2), so the previous owner's
    settings, history and members don't pass to a stranger (R4.4).
- Dashboard `/`: "My devices" (owned) and "Shared with me" (member, shown when there is
  one), with **Add device** for everyone. Admins see their own devices here too; every
  device is on `/admin/devices` (below), and until that page exists (T10) they reach
  others' devices by link.
- The emulator, firmware upload and assets stay admin-only (009 R4.1, 008).

### Sharing
- **Covers:** R9, NFR4
- On the device page, a **Sharing** section for owner and admins: members (display name
  and email), pending shares (email, "hasn't signed in yet"), a "Share with" email field,
  and "Stop sharing" per row. Members see "Shared with you by <owner name>" and a "Leave
  this device" button with a confirm step (R9.6).
- `device_shares(device_id, email)`: membership is `accounts.email = device_shares.email`,
  so a share for an address without an account takes effect when it's created (R9.2) and
  needs no update. No email is sent (R9.3); the confirmation says "They'll see it once they
  sign in with <address>."
- Refusals (R9.7): the owner's own address → "That's your own address."; already shared
  → "Already shared with <address>." Nothing changes. Also refused: an address that isn't
  valid, and an admin sharing another account's device with its owner's address
  ("<address> owns this device.").
- Routes (`accounts/shares.ts` behind them): `POST /d/:id/shares` and
  `POST /d/:id/shares/remove` (owner and admins, `requireOwner`; a member gets 403),
  `POST /d/:id/leave` (members, with a ticked confirmation like unlink; without it, or
  for the owner, nothing happens). Sharing answers with the device page, which shows
  the confirmation or the refusal (the address stays out of the URL).
- Stop sharing / leave delete the row; the next request sees no access (R9.5).
- Each share, stop and leave writes a `device_events` row in the same transaction (R9.8).

### Account page and removal
- **Covers:** R5
- `/account`: email, display name (editable, `POST /account/name`), sign out, and a
  danger zone **Remove my account**. Every signed-in page links to it with **Account**
  next to Sign out (the admin sections stay admin-only). The confirm page
  (`GET /account/remove`) counts and lists the devices that will be removed and, per
  device, the members and pending shares who'll lose access (R5.1); the user ticks a
  confirmation as for device removal (`POST /account/remove`). Afterwards the session
  cookie is cleared and a "Your account was removed" page is shown.
- For an admin the danger zone says "Admins can't remove their own account. Ask another
  admin to make you a user first." with no button (R5.4). Both `/account/remove` routes answer an admin
  with that message and 403, changing nothing.
- Removal (shared with R6.4), in order:
  1. for each owned device: `gateway.remove(id)` (revoke, close the socket, delete; 007
     R3.7), which cascades its shares, events and history;
  2. delete the account's shares on other devices (`device_shares.email`), writing a
     device event for each (R9.8) so those owners' history shows when the access ended:
     `left` with the account as actor when it removes itself, `unshared` with the admin
     as actor when an admin removes it (R6.4);
  3. delete its sign-in links (by email) and the account; sessions cascade (R5.2).
  Steps 2–3 run in one transaction; step 1 per device, so a crash midway leaves a
  smaller account that can be removed again. The transaction first reads the account's devices
  again `FOR UPDATE`; a device paired in between (the FK would refuse the delete) sends
  removal back to step 1, at most three rounds.
- History rows keep `author_name`, and `author_id` becomes NULL (`ON DELETE SET NULL`),
  so other devices' history still shows the name (R5.3).

### Admin pages
- **Covers:** R3.3, R6, R7, R10.6
- Routes in `web/admin-routes.ts`, all behind `requireAdmin`: anyone else gets the 404
  page on every `/admin` route, as for the other admin pages.
- Nav for admins gains **Accounts**; its pages have two tabs, **Accounts** and
  **Devices**. `/admin/accounts` is a table: email, display name, role, devices owned /
  shared with them, created, last sign-in (R6.1), sorted by last sign-in, newest first
  (never signed in last), with "Sign-in emails this month: N of CAP" above it (R10.6).
  The table scrolls sideways inside its card on a phone; the page doesn't.
- `/admin/accounts/:id`: the same details, owned and shared devices with links (R6.2), a
  role switch (`POST /admin/accounts/:id/role`, admin ↔ user, R6.3; refused per R3.3
  with 409 and the banner), and Remove account (`GET`/`POST
  /admin/accounts/:id/remove`) with the R5.1 confirmation and a ticked box (R6.4),
  removing as in "Account page and removal". The admin's own page has no Remove and both
  routes answer 403 for it (R5.4). An admin may make themselves a user on their own page
  (refused when they're the last admin); they land on the dashboard, without admin pages.
- `/admin/devices`: all devices with owner (name and email), members and pending shares,
  and online state (R7.1).
- Device page, admin only: an **Owner** section with a select (all accounts by display
  name and email) and a Move button, `POST /d/:id/owner` (R7.2; anyone else gets 404). In
  one transaction: lock the device row, set `owner_id`, delete the new owner's share if
  any, write a `moved` event with the old and new owner's display names (R7.4). Config,
  status and the connection are untouched (R7.3). Moving to the current owner changes
  nothing and says so.

### Device events
- **Covers:** R7.4, R9.8
- `device_events(id, device_id, t, actor_id, actor_name, kind, detail)` with kind
  `shared | unshared | left | moved` and `detail` a short JSON (`{email}` or
  `{from, to}` with names). The history page merges them with configuration versions by
  time, as one-line entries ("Ana shared this device with bob@example.com").
- Share events store `{email, name}`, `name` being the account's display name at the
  time (null while pending). Everyone with access sees the history, so for NFR4 the line
  names the address only for the owner and admins ("Bob (bob@example.com)"); members see
  the account's current display name, falling back to the stored one, else "someone who
  hasn't signed in yet", and "you" for their own address.

### Changes attributed to accounts
- **Covers:** R4.5, R5.3, R8.4
- `config_versions` and `commands` gain `author_id` (nullable, FK `accounts.id` `ON DELETE
  SET NULL`) next to the existing `author_name` / `created_by`, which keep being written
  with the display name at the time. Pages show the name column, so old rows (no id) and
  rows of removed accounts read the same. A restore is written as "<name> (restored vN)"
  with the account's id. Changes the service makes itself (a followed flight that's over,
  006 R4.4) have no account: name only, `author_id` NULL.

### Moving from shared secrets
- **Covers:** R8, 007 R1.4
- Two migrations, both run on start like the others, and deployed together:
  - `0011_accounts` only **adds**, so the code before T6 keeps working on it:
    1. create `accounts`, `sign_in_links`, `device_shares`, `device_events`,
       `mail_counts`;
    2. `devices`: add `owner_id` (nullable, FK `accounts.id`, `ON DELETE RESTRICT` so an
       account can't vanish while it owns devices);
    3. `config_versions`, `commands`: add `author_id`.
  - `0012_drop_secrets` ships with the switch to accounts (T6):
    1. `devices`: drop `secret_hash` and `secret_version`;
    2. drop and recreate `sessions` as `(id_hash, account_id → accounts ON DELETE
       CASCADE, expires_at, created_at)`. Every old session ends (R8.5).
- Device tokens (`token_hash`) and everything device-owned are untouched, so paired
  devices stay connected (R8.3) and pre-existing devices have no shares (R8.6).
- `RADAR_ADMIN_SECRET` is no longer read; Zod ignores unknown variables, so an old `.env`
  still starts. Device-secret routes and views are deleted (R8.5).
- Order on the deployed server: set `RADAR_ADMIN_EMAILS`, the `RADAR_SCW_*` variables,
  `RADAR_MAIL_FROM` and the Turnstile keys, deploy, sign in with the admin address → the existing devices,
  the board included, are in your account.
- `0011` has a `down`; `0012` doesn't (the secrets can't be restored). Arch §7 notes that
  migrations are forward-only from 0012.

## Data model

| Table | Columns |
|-------|---------|
| `accounts` | `id` varchar(32) PK (`acc_` + random), `email` varchar(254) unique, `display_name` varchar(64) null, `role` varchar(8) (`admin`/`user`), `created_at`, `last_sign_in_at` null |
| `sign_in_links` | `token_hash` char(64) PK, `email` varchar(254) indexed, `next` varchar(512), `expires_at`, `used_at` null, `created_at` |
| `sessions` (recreated) | `id_hash` char(64) PK, `account_id` FK cascade, `expires_at` indexed, `created_at` |
| `device_shares` | `device_id` FK cascade, `email` varchar(254), `created_by` varchar(64), `created_at`; PK (`device_id`, `email`); index `email` |
| `device_events` | `id` PK auto, `device_id` FK cascade, `t`, `actor_id` FK set null, `actor_name` varchar(64), `kind` varchar(16), `detail` json |
| `mail_counts` | `month` char(7) PK (`YYYY-MM`, UTC), `sent` int (R10) |
| `devices` | + `owner_id` FK restrict, − `secret_hash`, − `secret_version` |
| `config_versions`, `commands` | + `author_id` FK set null |

Foreign keys are declared with `addForeignKeyConstraint` (arch §7).

## Configuration

| Variable | Example | Purpose |
|----------|---------|---------|
| `RADAR_ADMIN_EMAILS` | `owner@example.com` | Addresses that become admins when their account is created (R3.2); required, at least one |
| `RADAR_SCW_SECRET_KEY` | Scaleway API secret key | Sending sign-in emails; required unless `RADAR_MAIL=log` |
| `RADAR_SCW_PROJECT_ID` | Scaleway project UUID | The TEM project the emails belong to |
| `RADAR_SCW_REGION` | `fr-par` (default) | TEM region |
| `RADAR_MAIL_FROM` | `radar <radar@example.com>` | Sender (NFR5); on a domain verified in TEM |
| `RADAR_MAIL_MONTHLY_CAP` | `200` (default) | Sign-in emails per calendar month before sending pauses (R10.2) |
| `RADAR_MAIL` | `scaleway` (default) / `log` | `log` writes links to the log instead of sending (development only) |
| `RADAR_TURNSTILE_SITE_KEY` | from the Cloudflare dashboard | Turnstile widget on the sign-in form (R1.12) |
| `RADAR_TURNSTILE_SECRET` | from the Cloudflare dashboard | Server-side check of the widget's answer; required unless `RADAR_CAPTCHA=off` |
| `RADAR_CAPTCHA` | `turnstile` (default) / `off` | `off` only together with `RADAR_MAIL=log` (development) |

`RADAR_ADMIN_SECRET` is removed.

## Error handling

| Criterion | Handling |
|-----------|----------|
| R1.6 link used, expired or unknown | "Expired or already used" page with the email form prefilled; 410 |
| R1.12 human check missing or failed | Form again with a message, address kept; 400; nothing stored or sent |
| R1.13 Turnstile unreachable | "Couldn't check, try again later"; 503; error logged; nothing sent |
| R1.10 email can't be sent | Link deleted, error logged, "couldn't send, try again" page; 503 |
| NFR2 too many requests | 429 page naming when to retry; nothing stored or sent |
| R3.3 last admin | Action refused with a banner; 409 |
| R4.4 device not accessible | The existing 404 page |
| R9.7 own address / already shared | Banner, nothing changes; 400 |
| Scaleway TEM slow | 10 s timeout counts as a failure (R1.10) |
| R10.3 monthly cap reached | Paused page on `GET` and `POST /signin`, with the date sending resumes; 503; nothing sent |
| Account removed during a session | Session gone by cascade → next request goes to `/signin` |

## Testing strategy
- **Unit:** `normaliseEmail` (R1.11); `WindowLimiter` (NFR2); `access()` for every role
  and relation (R4.3, R4.4, R6.5, R9.4); email text contains link and validity (NFR5).
- **Integration** (MySQL testcontainer, `CapturingMailer`):
  - human check: a failing token and a missing one send nothing (R1.12); the verifier
    timing out sends nothing and answers 503 (R1.13); `RADAR_CAPTCHA=off` is refused
    without `RADAR_MAIL=log`;
  - sign-in: same page for known and unknown addresses (R1.3); link works once (R1.4);
    expired after 15 min with a fake clock (R1.4); a newer link kills older ones (R1.5);
    GET doesn't consume, POST does (NFR3); only the hash is stored (NFR1); mailer failure
    → 503 and no usable link (R1.10); rate limits (NFR2); session lasts 30 days (R1.8);
    sign-out ends one session only (R1.9);
  - budget: with a cap of 2, the third request shows the paused page and sends nothing;
    two requests racing for the last slot send one email; the count survives a new
    service instance; a new month (fake clock) sends again; signed-in pages still work
    while paused (R10.1–R10.5); the admin page shows the count (R10.6);
  - accounts: new address → user, admin list → admin (R2.1, R3.2); welcome asks for a
    name (R2.2); last admin can't be demoted or removed (R3.3); role change applies on the
    next request (R3.4);
  - devices: pairing sets the owner (R4.2); other users get 404 (R4.4); members can change
    settings but not unlink, remove or share (R9.4); author id and name recorded (R4.5);
  - sharing: pending share becomes active on account creation (R9.2); refusals (R9.7);
    stop sharing and leave end access (R9.5, R9.6); events written (R9.8);
  - removal: owned devices removed and a connected FakeDevice falls back to pairing,
    shares on others removed, history names kept (R5.2, R5.3); admin can't remove self
    (R5.4); admin removes another account (R6.4);
  - admin: account list and detail (R6.1, R6.2); move owner keeps config and connection,
    drops the new owner's share, writes an event (R7.2–R7.4);
  - migration: a database at 0010 with a device, history, a session and a device secret
    → after 0011 and 0012 the FakeDevice still connects with its token, history names are
    intact, the old session is rejected, and the first admin adopts the device (R8.1–R8.6).
- **Phone UI (Playwright):** sign in end to end with the captured link, welcome name,
  share a device, and the account page at 375 px (007 NFR6).
- **Manual, once:** the Turnstile widget passes on a phone and in dark mode; a real email from Scaleway TEM arrives, isn't marked as spam, and its link
  works after a mail client's preview fetched it.

## Alternatives considered
| Option | Why not |
|--------|---------|
| hCaptcha | Free too, but shows image puzzles more often, which is harder on a phone |
| Google reCAPTCHA | Tracks visitors across Google's network; v3 returns a score we'd have to tune |
| Self-hosted proof of work (ALTCHA) | No third party, but it only makes requests costly; it doesn't tell bots from people |
| Link that signs in on GET | Mail scanners and link previews open links; they'd use it up or sign a scanner in (NFR3) |
| 6-digit code typed into the page instead of a link | Owner asked for a link; codes are easier to brute-force and need tighter limits |
| Signed stateless tokens (JWT) in the link | Can't be single-use or invalidated by a newer link without storing them anyway (R1.4, R1.5) |
| Scaleway SDK / nodemailer over TEM's SMTP | One HTTP call doesn't need a dependency; SMTP needs another port and connection handling |
| Count emails in memory | Lost on restart, so a crash loop could send past the cap (R10.5) |
| Ask Scaleway for the month's usage | Another API call and permission per sign-in; our own count is exact for this service |
| Members as `account_id` rows filled in at sign-up | Needs a step on account creation; keying shares by email makes pending shares free (R9.2) |
| Cascade-delete devices when an account is deleted | Removing a device must also close its socket and send it back to pairing (007 R3.7); that's app logic, so the FK restricts and the app removes devices first |
| Keep device secrets next to accounts | Withdrawn by the requirements (007 R2 deprecated) |

## Changelog
- 2026-12-12 — Draft created.
- 2026-12-12 — Human check with Cloudflare Turnstile before sending a sign-in link (R1.12, R1.13), at the owner's request.
- 2026-12-12 — Email through Scaleway TEM instead of Postmark (owner's provider); monthly email budget with `mail_counts` (R10).
- 2026-12-12 — Approved by the owner.
- 2026-12-12 — From T1: the migration is split into 0011 (adds only) and 0012 (drops the secrets and old sessions, with T6), because the code before T6 still signs in with secrets.
- 2026-12-12 — T4: `reserve()` uses an ensure-row insert then a guarded `UPDATE`; the single `INSERT … ON DUPLICATE KEY UPDATE` can't detect a refusal because mysql2 sets `CLIENT_FOUND_ROWS`.
- 2026-12-12 — T6: the hourly job also purges expired sessions; request logs redact the link token; every page waits for the welcome name; an invalid `RADAR_ADMIN_EMAILS` is refused at start; the expired-link page shows the paused message while sending is paused. Routes in `web/account-routes.ts` as planned; until T7, accounts with role `user` see no devices and get 404 on device and admin pages.
- 2026-12-12 — T6: link pages use `Referrer-Policy: same-origin` instead of `no-referrer`; found by the phone test: `no-referrer` makes the browser send `Origin: null` on the "Sign in" POST, which the CSRF check refuses. The token still never leaves the site in a Referer.
- 2026-12-12 — T7: `access()` takes the device's share addresses so it stays pure; a member trying to unlink or remove gets 403, not 404; pairing hardware that is already a device keeps its owner when the claimant can access it and otherwise starts a new device (the old one removed), found while giving `link()` an owner; admins' dashboard lists their own devices, others' come with `/admin/devices` (T10); service-made changes have no `author_id`.
- 2026-12-12 — T8: share events keep the name next to the address and the history shows addresses only to the owner and admins (members can read the history, NFR4); sharing routes named; invalid addresses and an admin sharing with the device's owner are refused too.
- 2026-12-12 — T9: account removal is confirmed with a ticked box like device removal (not by typing REMOVE, which no page uses); an **Account** link next to Sign out on every page; route names; the removal transaction re-reads owned devices under lock and repeats step 1 for a device paired meanwhile.
- 2026-12-12 — T10: admin routes in `web/admin-routes.ts` (not `account-routes.ts`) with their names; Accounts and Devices tabs; removing an admin demotes it under the last-admin guard before its devices go, so a refused removal changes nothing; an admin may demote themselves unless last; moving to the current owner is a no-op. Gap from T9 closed: removing an account now writes a `left` (itself) or `unshared` (by an admin) event on each device it was a member of, so those owners' history shows the access ending (R9.8).
- 2026-12-12 — T11: Cloudflare's test keys can't pass the action and hostname check (their siteverify answer has `hostname: "example.com"` and no action), so staging uses its own widget; kept as is so a test secret can't open production. Tests use a fake siteverify server, not the test keys (the text said otherwise).
- 2026-12-12 — Owner confirmed the T7 re-pairing rule: hardware paired by someone with no access to its device gets a new device and the old one is removed (not transferred).
- 2026-12-12 — The IAM permission set for sending is `TransactionalEmailEmailApiCreate` (Scaleway's permission-set reference); `TransactionalEmailEmailCreate` doesn't exist. Found when production answered 403.
