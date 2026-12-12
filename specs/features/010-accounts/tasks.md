# 010 Accounts and sign-in by email — Tasks

Status: Approved
Design: ./design.md (Approved)

T1–T5 are building blocks with no UI change; the switch from secrets to accounts happens
in T6, so the service stays usable until then. T12 deploys it.

- [x] **T1 — Migration 0011 and store types**
  - Covers: R8.1, R8.3, R8.4, R8.6, R4.5 (columns), arch §7
  - Do: migration `0011_accounts`, adds only (design "Moving from shared secrets"):
    create `accounts`, `sign_in_links`, `device_shares`, `device_events`, `mail_counts`;
    `devices` + `owner_id` (FK restrict); `config_versions` and `commands` + `author_id`
    (FK set null). All foreign keys with `addForeignKeyConstraint`. Kysely types in
    `store/schema.ts`.
  - Verify: `test/accounts/migration.int.test.ts`: a database migrated to 0010 with a
    paired device, config history and a command → after 0011 the device row and token
    are intact and a FakeDevice connects with its token (R8.3), history names are intact
    (R8.4), no shares and no owner (R8.6), and the foreign keys exist in
    `information_schema`; `down` then `up` again works.

- [x] **T2 — Email addresses and the hourly limiter**
  - Covers: R1.11, NFR2
  - Do: `accounts/email.ts` `normaliseEmail()`; `WindowLimiter` (N per hour per key,
    bounded memory) next to `FailureLimiter` in `web/rateLimit.ts`.
  - Verify: `test/accounts/units.test.ts` (case and spaces, invalid addresses, 254-char
    limit); `test/web/units.test.ts` (5 per address, 20 per IP, window slides, memory
    bounded).

- [x] **T3 — Mailer: Scaleway TEM, log and capture**
  - Covers: R1.10, NFR5, arch D10
  - Depends on: T1
  - Do: `mail/mailer.ts` with `ScalewayMailer` (one `fetch`, 10 s timeout, non-2xx =
    failure), `LogMailer`, `CapturingMailer` for tests; the sign-in email text and HTML;
    env `RADAR_MAIL`, `RADAR_SCW_SECRET_KEY`, `RADAR_SCW_PROJECT_ID`, `RADAR_SCW_REGION`,
    `RADAR_MAIL_FROM`, validated in `config.ts` (Scaleway variables required unless
    `RADAR_MAIL=log`).
  - Verify: `test/mail/mailer.test.ts` against a local HTTP stub: URL with region, header,
    JSON body shape with `project_id`; 4xx, 5xx and timeout → failure; email body has the
    link and "15 minutes" (NFR5); `test/config.test.ts` (missing key refused unless log).

- [x] **T4 — Monthly email budget**
  - Covers: R10.1, R10.2, R10.5
  - Depends on: T1
  - Do: `mail/budget.ts` `MailBudget` with `reserve()` (ensure the month's row, then one
    guarded `UPDATE`, design "Monthly email budget") and `paused()`, UTC month from the injected clock; env
    `RADAR_MAIL_MONTHLY_CAP` (default 200); one warning log when the cap is reached.
  - Verify: `test/mail/budget.int.test.ts`: cap 2 → third reserve refused; 10 concurrent
    reserves with cap 3 → exactly 3 succeed; a new `MailBudget` on the same DB sees the
    count (R10.5); next month (fake clock) reserves again; default 200 (R10.2).

- [x] **T5 — Turnstile verifier**
  - Covers: R1.12, R1.13, arch D11
  - Do: `accounts/turnstile.ts` `TurnstileVerifier.verify(token, ip)` (siteverify POST,
    10 s timeout, checks `success`, `action = signin`, `hostname`); results `pass` /
    `fail` / `unreachable`; env `RADAR_CAPTCHA`, `RADAR_TURNSTILE_SITE_KEY`,
    `RADAR_TURNSTILE_SECRET`; `RADAR_CAPTCHA=off` refused at start unless `RADAR_MAIL=log`.
  - Verify: `test/accounts/turnstile.test.ts` against a local stub (pass, `success:false`,
    wrong action, wrong hostname, 5xx and timeout → unreachable); `test/config.test.ts`
    (off without log refused).

- [x] **T6 — Sign-in by link, accounts and sessions**
  - Covers: R1.1–R1.10, R1.12, R1.13, R2.1–R2.3, R3.1, R3.2, R3.4, R8.2, R8.5, R10.3,
    R10.4, NFR1, NFR3, NFR4
  - Depends on: T2–T5
  - Do: `accounts/accounts.ts` (find or create, admin from `RADAR_ADMIN_EMAILS`, adopt
    owner-less devices on admin creation), `accounts/links.ts` (issue, peek, consume,
    purge with the hourly job); `SessionStore` keyed by account, lookup joins `accounts`;
    routes `GET/POST /signin` (Turnstile widget, the step order of the design, paused
    page), `GET/POST /signin/link`, `/welcome`, `POST /signout`; `Referrer-Policy` and
    `no-store` on link pages. Remove `RADAR_ADMIN_SECRET`, the secret sign-in and the
    device-secret routes and views. Migration `0012_drop_secrets` (drop the secret
    columns, recreate `sessions` per account). Until T7, admins see everything as before and users
    see an empty dashboard.
  - Verify: `test/accounts/signin.int.test.ts` with `CapturingMailer` and a fake
    verifier: identical pages for known and unknown addresses (R1.3); link works once
    and dies after 15 min (R1.4); a newer link kills older ones (R1.5); used/expired page
    (R1.6); GET doesn't consume, POST does (NFR3); DB holds only the hash (NFR1); another
    browser can use the link (R1.7); 30-day cookie (R1.8); sign-out ends one session
    (R1.9); mailer failure → 503 and no usable link (R1.10); failed or missing check and
    unreachable verifier send nothing (R1.12, R1.13); paused budget shows the paused page
    on GET and POST and signed-in pages still work (R10.3, R10.4); new address → user,
    admin list → admin, welcome asks for a name (R2.1, R2.2, R3.2); role change applies
    on the next request (R3.4); the first admin adopts migrated devices (R8.2); the old
    admin secret no longer signs in and a session from before 0012 is rejected (R8.5); email addresses absent from info logs (NFR4).

- [x] **T7 — Device ownership and access**
  - Covers: R4.1–R4.5, R6.5, 007 R3.2, R3.4, R3.6, R3.7
  - Depends on: T6
  - Do: `accounts/access.ts` `access()`; `requireDevice` uses it (404 when null),
    `requireOwner` for unlink and remove; pairing open to every account and sets
    `owner_id`; dashboard "My devices" / "Shared with me"; `author_id` written with
    config saves, restores and commands.
  - Verify: `test/accounts/access.test.ts` (every role × relation); `test/accounts/
    devices.int.test.ts`: pairing sets the owner (R4.2); another user gets 404 on every
    device route (R4.4); owner can unlink and remove, admin can do all on any device
    (R4.3, R6.5); config history stores author id and name (R4.5). Existing
    `test/web/web.int.test.ts` updated to sign in with accounts.

- [x] **T8 — Sharing and device events**
  - Covers: R9.1–R9.8, R7.4 (events table), NFR4
  - Depends on: T7
  - Do: `accounts/shares.ts`; Sharing section on the device page (owner and admin),
    "Shared with you by …" and Leave for members; `device_events` writer; history page
    merges events with config versions.
  - Verify: `test/accounts/sharing.int.test.ts`: share with an existing account →
    member sees and edits settings but can't unlink, remove or share (R9.1, R9.4); share
    with an unknown address → active once that account is created, no email captured
    (R9.2, R9.3); owner sees members and pending shares, stop sharing ends access on the
    next request (R9.5); leave with confirm (R9.6); own address and duplicate refused
    (R9.7); events in history (R9.8); a member can't see other members' addresses (NFR4).

- [x] **T9 — Account page and removing an account**
  - Covers: R5.1–R5.4
  - Depends on: T8
  - Do: `/account` (email, display name, sign out, danger zone); confirm page listing
    devices and their members; `AccountStore.remove()` in the order of the design
    (gateway removal per owned device, then shares, links, account).
  - Verify: `test/accounts/removal.int.test.ts`: confirm lists devices and members
    (R5.1); after removal a connected FakeDevice falls back to pairing, the account's
    shares and links are gone, sessions end (R5.2); its changes on another account's
    device still show its name (R5.3); an admin has no remove button and the route
    refuses (R5.4).

- [x] **T10 — Admin pages**
  - Covers: R3.3, R6.1–R6.4, R7.1–R7.4, R10.6
  - Depends on: T9
  - Do: nav "Accounts"; `/admin/accounts` with this month's email count; `/admin/
    accounts/:id` with role switch and remove; `/admin/devices`; Owner select and Move on
    the device page; last-admin guard with row locks.
  - Verify: `test/accounts/admin.int.test.ts`: list columns and email count (R6.1,
    R10.6); detail shows owned and shared devices (R6.2); role switch (R6.3); demoting or
    removing the last admin refused, also with two concurrent demotions (R3.3); remove
    another account (R6.4); devices list with owners and members (R7.1); move keeps config
    and the FakeDevice connection, drops the new owner's share and writes an event
    (R7.2–R7.4); a user gets 404 on every `/admin` route.

- [x] **T11 — Phone check and deployment docs**
  - Covers: 007 NFR6, R1.1, deployment
  - Depends on: T10
  - Do: Playwright phone run; update `docs/deploy.md` (Scaleway TEM domain and IAM key,
    Turnstile widget, new variables, migration order), `.env.example`,
    `docker-compose.yml`, `README.md`.
  - Verify: `test/web/phone.int.test.ts`: sign in with the captured link, welcome name,
    share a device, the account page and the admin pages at 375 px without horizontal
    scroll; docs reviewed by the owner.

- [ ] **T12 — Deploy and check on radar.adaxisoft.be**
  - Covers: R8.1–R8.3, R1.12, NFR5 (manual)
  - Depends on: T11
  - Do (with the owner): back up the database; set the new variables; deploy; sign in
    with the admin address.
  - Verify: the board stays online through the deploy without pairing again and appears
    in the admin's devices (R8.2, R8.3); the Turnstile widget passes on a phone and in
    dark mode (R1.12); a real email from Scaleway TEM arrives, isn't marked as spam, and
    its link still works after the mail app previewed it (NFR3, NFR5); the email count
    on the admin page went up by one. Results in `docs/deploy.md` or the changelog here.

## Coverage check
| Requirement | Tasks |
|-------------|-------|
| R1.1–R1.10 | T6 (R1.1 also T11) |
| R1.11 | T2 |
| R1.12, R1.13 | T5, T6 (R1.12 also T12) |
| R2.1–R2.3 | T6 |
| R3.1, R3.2, R3.4 | T6 |
| R3.3 | T10 |
| R4.1–R4.5 | T7 (R4.5 columns T1) |
| R5.1–R5.4 | T9 |
| R6.1–R6.4 | T10 |
| R6.5 | T7 |
| R7.1–R7.4 | T10 (events table T8) |
| R8.1, R8.3 | T1, T12 |
| R8.2 | T6, T12 |
| R8.4, R8.6 | T1 |
| R8.5 | T6 |
| R9.1–R9.8 | T8 |
| R10.1, R10.2, R10.5 | T4 |
| R10.3, R10.4 | T6 |
| R10.6 | T10 |
| NFR1, NFR3 | T6 (NFR3 also T12) |
| NFR2 | T2 |
| NFR4 | T6, T8 |
| NFR5 | T3, T12 |

## Changelog
- 2026-12-12 — Draft created.
- 2026-12-12 — Approved by the owner.
- 2026-12-12 — T1 and T6: migration split into 0011 (adds, T1) and 0012 (drops secrets and old sessions, T6); see the design changelog.
- 2026-12-12 — T1 done: `test/accounts/migration.int.test.ts` (5 tests); health test updated for 0011 and the new foreign keys; 200 tests pass. Found on the way: the gateway could send a config push before `hello.ok` to a reconnecting device (a flaky pairing test); `hello.ok` now goes out before any await.
- 2026-12-12 — T2–T5 done: `test/accounts/units.test.ts`, `test/web/units.test.ts` (WindowLimiter), `test/mail/mailer.test.ts`, `test/mail/budget.int.test.ts`, `test/accounts/turnstile.test.ts`, `test/config.test.ts`. T4's `reserve()` changed to two statements (design changelog). Config for T3–T5 is read now but nothing uses it until T6.
- 2026-12-12 — T6 done: `test/accounts/signin.int.test.ts` (27 tests: R1.1–R1.10, R1.12, R1.13, R2.1–R2.3, R3.1, R3.2, R3.4, R8.2, R8.5, R10.3, R10.4, NFR1–NFR4, and the T6 interim rule that users see no devices); `test/accounts/migration.int.test.ts` extended for 0012 (drops secrets, sessions per account with a cascading FK, forward-only); `test/health.int.test.ts` (0012, foreign keys to `accounts`); `test/config.test.ts` (`RADAR_ADMIN_EMAILS`). Tests that signed in with the admin secret now use the `signInAs` helper (account + session in the database); the device-secret tests were removed (007 R2 withdrawn); `test/web/phone.int.test.ts` signs in with the captured link and the welcome page (sharing on a phone comes with T8/T11). Found on the way: `Referrer-Policy: no-referrer` broke the link page's POST (`Origin: null`), now `same-origin` (design changelog). Not done here, left to T11: `docker-compose.yml`, `.env.example`, `README.md` and `docs/deploy.md` still name `RADAR_ADMIN_SECRET` and lack the 010 variables.
- 2026-12-12 — T7 done: `test/accounts/access.test.ts` (12 tests: admin and user × owner, member, owner and member, stranger, owner-less; `canManage`); `test/accounts/devices.int.test.ts` (11 tests: pairing by a user and by an admin sets the owner (R4.2); another user gets 404 on all 14 routes under `/d/:id`, checked against the server's route table, and nothing changes (R4.4); owner unlinks, re-pairs and removes (R4.3, 007 R3.6, R3.7); a member manages but gets 403 on unlink and remove (R9.4); an admin does everything on another account's device (R6.5); re-pairing rules; config saves, restores and commands store author id and name (R4.5); firmware, logos and emulator stay admin-only). Updated: `test/accounts/signin.int.test.ts` (the T6 interim test now checks the T7 rule), `test/web/web.int.test.ts` (names), `test/status/remote.int.test.ts` (pairs as the admin so the device is on the admin's dashboard). Design updated (changelog): 403 for members on owner-only actions, re-pairing hardware that is already a device, admins' dashboard until T10, service-made changes without `author_id`. 307 tests pass.
- 2026-12-12 — T8 done: `test/accounts/sharing.int.test.ts` (9 tests: share with an existing account, the member edits but gets 403 on unlink, remove, share and stop sharing (R9.1, R9.4); an admin shares and stops on another account's device (R6.5); a pending share sends no email and works once the address signs in through the emailed link (R9.2, R9.3); members by name and address and pending shares, stop sharing ends access at the next request (R9.5); leave only with the confirmation (R9.6); own, owner's, duplicate and invalid addresses refused with nothing changed (R9.7); events written and merged with config versions newest first (R9.8); a member sees no other address on the device page, history or dashboard, and shared addresses aren't logged (NFR4); event lines per viewer incl. `moved` (R7.4)); `test/accounts/devices.int.test.ts` lists the three new routes (`/d/:id/shares`, `/d/:id/shares/remove`, `/d/:id/leave`), which strangers get 404 on. Design updated (changelog): history shows addresses only to the owner and admins. Found on the way: the screen pusher and the settings service started database work on device connect without catching errors, so a query still connecting when the pool closed became an unhandled rejection (a flaky full run; a database error there would also have crashed the service); now logged. 316 tests pass.
- 2026-12-12 — T9 done: `test/accounts/removal.int.test.ts` (5 tests: the Account link and page, name change (R2.2); the confirmation counts devices and names members and pending shares, nothing happens without the ticked box (R5.1); removal closes a connected FakeDevice that then gets a new pairing code, removes the owned device, the account's shares on another device, its unused sign-in link (which no longer recreates the account) and both its sessions (R5.2); its config version, command and device event on another account's device keep the name "Cleo" with `author_id`/`actor_id` NULL, shown on the history and device pages (R5.3); an admin sees the "Ask another admin" text and no button, both `/account/remove` routes answer 403 and change nothing, and once a user the account can remove itself (R5.4)). Design updated (changelog): ticked confirmation instead of typing REMOVE, Account link, route names, owned devices re-read under lock. 321 tests pass.
- 2026-12-12 — T10 done: `test/accounts/admin.int.test.ts` (10 tests: list columns, order and "Sign-in emails this month: 37 of 200" (R6.1, R10.6); detail with owned and member devices (R6.2); role switch both ways, effective at the next request, and an admin demoting themselves (R6.3, R3.4); demoting or removing the last admin refused with nothing changed, its device still connected (R3.3); two admins demoting each other at once, through the store and the pages, five rounds, and a removal racing a demotion, always leave one admin (R3.3; fails without the row locks); an admin removes another account with the R5.1 confirmation, its device falls back to pairing, sessions end, and another admin can be removed too (R6.4); devices list with owner, members and pending shares (R7.1); move keeps config v1 and the FakeDevice connection, which then receives the new owner's v2, drops the new owner's share, keeps the other member, writes the `moved` event shown in history, is refused for owners, members, the current owner and unknown accounts (R7.2–R7.4); a user gets 404 on all 6 `/admin` routes, checked against the server's route table (R6)). Gap from T9 closed, tested in the same file: removing an account writes `left` (itself) or `unshared` (by an admin) on each device it was a member of (R9.8; design changelog). `test/accounts/devices.int.test.ts` lists `/d/:id/owner` (strangers get 404); `routesUnder` moved to `test/helpers.ts`. Design updated (changelog): `web/admin-routes.ts`, route names, Accounts/Devices tabs, removing an admin demotes it under the guard first, self-demotion. 331 tests pass.
- 2026-12-12 — T11 done, except "docs reviewed by the owner" (pending): `test/web/phone.int.test.ts` ("007 NFR6, 010 R1.1: …", 1 test) runs at 375 px and checks for horizontal scroll on the sign-in, "check your email", link, welcome, devices, add device, settings, device (after sharing with a long address), history, account, admin accounts, admin account and admin devices pages, and names the overflowing elements when it fails. Found: on the settings page the followed-flight date picker (the blank no-JS row) pushed the page 4 px wide; `.field` now has a `minmax(0, 1fr)` column, inputs in it `min-width: 0`, and a date field in a list row a 10rem basis. Unused `.secret` style removed. Deployment: `docker-compose.yml` (no `RADAR_ADMIN_SECRET`; `RADAR_ADMIN_EMAILS` required; mail, Scaleway, cap, captcha and Turnstile variables with the config's defaults), `.env.example`, `README.md` (local dev with `RADAR_MAIL=log`, `RADAR_CAPTCHA=off`), `docs/deploy.md` (Scaleway TEM domain and IAM key, Turnstile widget, monthly cap, migrations 0011/0012 forward-only with backup and rollback, upgrade checklist for radar.adaxisoft.be, security checklist). Gap found: Cloudflare's test keys can't pass the action and hostname check, so staging needs its own widget (design changelog). `specs/plan.md` M5 handover and `specs/product.md` feature map updated.
