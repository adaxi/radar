import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeHumanCheck } from "../../src/accounts/turnstile.js";
import { sha256 } from "../../src/crypto.js";
import { MailError, CapturingMailer } from "../../src/mail/mailer.js";
import { migrateTo, migrateToLatest } from "../../src/store/migrate.js";
import type { Running } from "../helpers.js";
import { ADMIN_EMAIL, signInAs, startDb, startServer, stopDb, testConfig, type TestDb } from "../helpers.js";

type Res = Awaited<ReturnType<Running["app"]["inject"]>>;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Requests, links and sessions against one server; `clock` is the server's clock. */
function client(get: () => Running) {
  const origin = "http://localhost:80";
  const form = (data: Record<string, string>) => new URLSearchParams(data).toString();
  const c = {
    post: (url: string, data: Record<string, string>, headers: Record<string, string> = {}) =>
      get().app.inject({
        method: "POST",
        url,
        payload: form(data),
        headers: { "content-type": "application/x-www-form-urlencoded", origin, ...headers },
      }),
    get: (url: string, headers: Record<string, string> = {}) => get().app.inject({ url, headers }),
    cookieOf: (res: Res) => {
      const v = res.cookies.find((x) => x.name === "radar_session")?.value;
      return v ? `radar_session=${v}` : undefined;
    },
    /** POST /signin as the form does, with a Turnstile answer. */
    requestLink: (email: string, opts: { ip?: string; next?: string; check?: string } = {}) =>
      c.post(
        "/signin",
        { email, next: opts.next ?? "/", "cf-turnstile-response": opts.check ?? "turnstile-token" },
        opts.ip ? { "x-forwarded-for": opts.ip } : {},
      ),
    openLink: (token: string) => c.get(`/signin/link?t=${encodeURIComponent(token)}`),
    useLink: (token: string, headers: Record<string, string> = {}) => c.post("/signin/link", { t: token }, headers),
  };
  return c;
}

/** The token in the newest captured email. */
function tokenIn(mailer: CapturingMailer): string {
  const m = /\/signin\/link\?t=([A-Za-z0-9_-]+)/.exec(mailer.last()?.text ?? "");
  if (!m) throw new Error("no sign-in link captured");
  return m[1]!;
}

// 010 T6: sign-in by link, accounts and sessions.
describe("sign-in by email link (010 T6)", () => {
  let t: TestDb;
  let s: Running;
  let clock = Date.now();
  const mailer = new CapturingMailer();
  const human = new FakeHumanCheck();
  const logs: { level: number; line: string }[] = [];
  const c = client(() => s);

  /** Requests a link, uses it, and names a new account: the cookie of a signed-in browser. */
  const signIn = async (email: string, name = "Someone"): Promise<string> => {
    expect((await c.requestLink(email)).statusCode).toBe(200);
    const res = await c.useLink(tokenIn(mailer));
    const cookie = c.cookieOf(res)!;
    if (String(res.headers.location).startsWith("/welcome")) await c.post("/welcome", { name, next: "/" }, { cookie });
    return cookie;
  };

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, {
      now: () => clock,
      mailer,
      humanCheck: human,
      logger: {
        level: "info",
        stream: {
          write: (line: string) => {
            logs.push({ level: (JSON.parse(line) as { level: number }).level, line });
          },
        },
      },
    });
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });
  beforeEach(() => {
    // Each test starts in a fresh rate-limit window (NFR2 is tested on its own).
    clock += 2 * HOUR;
    human.result = "pass";
    mailer.failWith = undefined;
  });

  it("asks only for an email address (R1.1)", async () => {
    const page = await c.get("/signin?next=/d/x");
    expect(page.statusCode).toBe(200);
    const fields = [...page.body.matchAll(/<input[^>]*name="([^"]+)"/g)].map((m) => m[1]);
    expect(fields).toEqual(["email", "next"]);
    expect(page.body).not.toMatch(/type="password"/);
    // RADAR_CAPTCHA=off in tests: no Turnstile widget or script.
    expect(page.body).not.toContain("challenges.cloudflare.com");
  });

  it("shows the Turnstile widget with the site key and the signin action when the check is on (R1.12)", async () => {
    const other = await startServer(t.db, {
      config: testConfig({ captcha: { kind: "turnstile", siteKey: "site-key-123", secret: "s" } }),
      mailer,
      humanCheck: human,
    });
    const page = await other.app.inject({ url: "/signin" });
    await other.app.close();
    expect(page.body).toContain('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>');
    expect(page.body).toMatch(/class="cf-turnstile" data-sitekey="site-key-123" data-action="signin"/);
    expect(page.body).toContain('<button id="signin-button" disabled>');
  });

  it("emails a link and shows the same page for known and unknown addresses (R1.2, R1.3)", async () => {
    await signInAs(t.db, { name: "Known", email: "known@example.com", role: "user", now: () => clock });
    const before = mailer.sent.length;
    const known = await c.requestLink("known@example.com");
    const unknown = await c.requestLink("nobody-yet@example.com");
    expect(known.statusCode).toBe(200);
    expect(unknown.statusCode).toBe(200);
    expect(known.body.replaceAll("known@example.com", "X")).toBe(unknown.body.replaceAll("nobody-yet@example.com", "X"));
    expect(known.body).toContain("Check your email");
    expect(known.cookies).toEqual([]);
    expect(mailer.sent.slice(before).map((m) => m.to)).toEqual(["known@example.com", "nobody-yet@example.com"]);
    expect(mailer.last()!.text).toContain("http://localhost/signin/link?t=");
    // Asking for a link creates no account (R2.1: only using it does).
    expect(await t.db.selectFrom("accounts").select("id").where("email", "=", "nobody-yet@example.com").executeTakeFirst()).toBeUndefined();
  });

  it("refuses an invalid address with the form again, sending nothing (R1.11)", async () => {
    const before = mailer.sent.length;
    const res = await c.requestLink("not an address");
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("Please enter a valid email address.");
    expect(res.body).toContain('value="not an address"');
    expect(mailer.sent.length).toBe(before);
  });

  it("stores only a hash of a random 256-bit token (NFR1)", async () => {
    await c.requestLink("  Hash@Example.com ");
    const token = tokenIn(mailer);
    expect(Buffer.from(token, "base64url").length).toBe(32);
    const rows = await t.db.selectFrom("sign_in_links").selectAll().where("email", "=", "hash@example.com").execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).toBe(sha256(token));
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("opening the link consumes nothing; the button does (NFR3), with no Referer off-site and no cache (design)", async () => {
    await c.requestLink("scanner@example.com");
    const token = tokenIn(mailer);
    for (let i = 0; i < 3; i++) {
      // A mail scanner or link preview fetching the address.
      const page = await c.openLink(token);
      expect(page.statusCode).toBe(200);
      expect(page.cookies).toEqual([]);
      expect(page.headers["referrer-policy"]).toBe("same-origin");
      expect(page.headers["cache-control"]).toBe("no-store");
      expect(page.body).toContain("Signing in as <strong>scanner@example.com</strong>");
      expect(page.body).toContain(`<form method="post" action="/signin/link"`);
      expect(page.body).toContain(`name="t" value="${token}"`);
    }
    const used = await c.useLink(token);
    expect(used.statusCode).toBe(303);
    expect(used.headers["referrer-policy"]).toBe("same-origin");
    expect(used.headers["cache-control"]).toBe("no-store");
    expect(c.cookieOf(used)).toBeDefined();
    const row = await t.db.selectFrom("sign_in_links").select("used_at").where("token_hash", "=", sha256(token)).executeTakeFirstOrThrow();
    expect(row.used_at).not.toBeNull();
  });

  it("a link works once (R1.4), and a used one says so and offers a new one (R1.6)", async () => {
    await c.requestLink("once@example.com");
    const token = tokenIn(mailer);
    expect(c.cookieOf(await c.useLink(token))).toBeDefined();
    const again = await c.useLink(token);
    expect(again.statusCode).toBe(410);
    expect(c.cookieOf(again)).toBeUndefined();
    expect(again.body).toContain("This sign-in link has expired or was already used.");
    const opened = await c.openLink(token);
    expect(opened.statusCode).toBe(410);
    // The form to send a new one, prefilled.
    expect(opened.body).toContain('<form method="post" action="/signin"');
    expect(opened.body).toContain('value="once@example.com"');
    expect(opened.body).toContain("Email me a new link");
  });

  it("two clicks at once sign in only one browser (R1.4)", async () => {
    await c.requestLink("race@example.com");
    const token = tokenIn(mailer);
    const results = await Promise.all([c.useLink(token), c.useLink(token), c.useLink(token)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([303, 410, 410]);
  });

  it("a link expires 15 minutes after it was sent (R1.4, R1.6)", async () => {
    await c.requestLink("late@example.com");
    const token = tokenIn(mailer);
    clock += 14 * MIN;
    expect((await c.openLink(token)).statusCode).toBe(200);
    clock += 1 * MIN + 1;
    expect((await c.openLink(token)).statusCode).toBe(410);
    const res = await c.useLink(token);
    expect(res.statusCode).toBe(410);
    expect(res.body).toContain("expired or was already used");
    expect(c.cookieOf(res)).toBeUndefined();
  });

  it("an unknown token gets the same expired page (R1.6)", async () => {
    const res = await c.openLink("not-a-real-token");
    expect(res.statusCode).toBe(410);
    expect(res.body).toContain("expired or was already used");
    expect((await c.get("/signin/link")).statusCode).toBe(410);
  });

  it("a newer link makes the older ones stop working (R1.5)", async () => {
    await c.requestLink("twice@example.com");
    const first = tokenIn(mailer);
    await c.requestLink("TWICE@example.com");
    const second = tokenIn(mailer);
    expect(second).not.toBe(first);
    expect((await c.openLink(first)).statusCode).toBe(410);
    expect((await c.useLink(first)).statusCode).toBe(410);
    expect(c.cookieOf(await c.useLink(second))).toBeDefined();
  });

  it("signs in the browser that opens the link, whichever one asked for it (R1.7)", async () => {
    // Asked on a laptop…
    await c.requestLink("phone@example.com", { ip: "198.51.100.10" });
    const token = tokenIn(mailer);
    // …opened on a phone: a different client with no cookie of its own.
    const phone = { "x-forwarded-for": "203.0.113.50", "user-agent": "Phone" };
    const res = await c.useLink(token, phone);
    const cookie = c.cookieOf(res)!;
    await c.post("/welcome", { name: "Pat", next: "/" }, { cookie, ...phone });
    const home = await c.get("/", { cookie, ...phone });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain("<h1>Devices</h1>");
  });

  it("sets a 30-day HttpOnly, SameSite=Lax cookie, and the session lasts 30 days, sliding (R1.8)", async () => {
    await c.requestLink("month@example.com");
    const res = await c.useLink(tokenIn(mailer));
    const cookie = res.cookies.find((x) => x.name === "radar_session");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/", maxAge: 30 * 24 * 3600 });
    const header = c.cookieOf(res)!;
    await c.post("/welcome", { name: "Mo", next: "/" }, { cookie: header });
    clock += 29 * DAY;
    expect((await c.get("/", { cookie: header })).statusCode).toBe(200); // still signed in, and extended
    clock += 29 * DAY;
    expect((await c.get("/", { cookie: header })).statusCode).toBe(200);
    clock += 31 * DAY; // unused for longer than 30 days
    expect((await c.get("/", { cookie: header })).headers.location).toBe("/signin?next=%2F");
  });

  it("sends the browser to `next` after signing in, never off-site", async () => {
    await signIn(ADMIN_EMAIL, "Owner");
    await c.requestLink(ADMIN_EMAIL, { next: "/firmware" });
    expect((await c.useLink(tokenIn(mailer))).headers.location).toBe("/firmware");
    await c.requestLink(ADMIN_EMAIL, { next: "//evil.example/x" });
    expect((await c.useLink(tokenIn(mailer))).headers.location).toBe("/");
  });

  it("signing out ends that browser's session only (R1.9)", async () => {
    const laptop = await signIn("two@example.com", "Two");
    const phone = await signIn("two@example.com");
    const out = await c.post("/signout", {}, { cookie: laptop });
    expect(out.statusCode).toBe(303);
    expect(out.headers.location).toBe("/signin");
    expect((await c.get("/", { cookie: laptop })).statusCode).toBe(302);
    expect((await c.get("/", { cookie: phone })).statusCode).toBe(200);
  });

  it("when the email can't be sent: 503, try again later, the error logged, and no usable link (R1.10)", async () => {
    mailer.failWith = new MailError("email refused: HTTP 500", 500);
    const before = mailer.sent.length;
    const res = await c.requestLink("bounce@example.com");
    expect(res.statusCode).toBe(503);
    expect(res.body).toContain("We couldn&#39;t send the email. Please try again in a few minutes.");
    expect(mailer.sent.length).toBe(before);
    expect(await t.db.selectFrom("sign_in_links").selectAll().where("email", "=", "bounce@example.com").execute()).toEqual([]);
    // NFR4 allows the address in errors about sending email.
    expect(logs.some((l) => l.level >= 50 && l.line.includes("sign-in email could not be sent") && l.line.includes("bounce@example.com"))).toBe(true);
  });

  it("a failed or missing human check sends nothing and shows the form again (R1.12)", async () => {
    human.result = "fail";
    const before = mailer.sent.length;
    const failed = await c.requestLink("bot@example.com");
    expect(failed.statusCode).toBe(400);
    expect(failed.body).toContain("Please confirm you&#39;re human and try again.");
    expect(failed.body).toContain('value="bot@example.com"'); // the address is kept
    const missing = await c.post("/signin", { email: "bot@example.com", next: "/" });
    expect(missing.statusCode).toBe(400);
    expect(human.calls.at(-1)).toEqual({ token: undefined, ip: "127.0.0.1" });
    expect(mailer.sent.length).toBe(before);
    expect(await t.db.selectFrom("sign_in_links").selectAll().where("email", "=", "bot@example.com").execute()).toEqual([]);
  });

  it("an unreachable verifier sends nothing, answers 503 and logs it (R1.13)", async () => {
    human.result = "unreachable";
    const before = mailer.sent.length;
    const res = await c.requestLink("cloudy@example.com");
    expect(res.statusCode).toBe(503);
    expect(res.body).toContain("We couldn&#39;t check that you&#39;re human right now.");
    expect(mailer.sent.length).toBe(before);
    expect(await t.db.selectFrom("sign_in_links").selectAll().where("email", "=", "cloudy@example.com").execute()).toEqual([]);
    expect(logs.some((l) => l.level >= 50 && l.line.includes("human check unreachable"))).toBe(true);
  });

  it("limits link requests to 5 per address and 20 per IP an hour; a forged X-Forwarded-For doesn't reset them (NFR2)", async () => {
    for (let i = 0; i < 5; i++) expect((await c.requestLink("busy@example.com", { ip: `198.51.100.${i}` })).statusCode).toBe(200);
    const over = await c.requestLink("busy@example.com", { ip: "198.51.100.99" });
    expect(over.statusCode).toBe(429);
    expect(over.body).toContain("Too many sign-in emails were asked for. Try again in 60 minutes.");
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);

    // The proxy appends the real address; only that last hop is trusted.
    for (let i = 0; i < 20; i++) {
      const res = await c.requestLink(`ip${i}@example.com`, { ip: `10.9.9.${i}, 203.0.113.8` });
      expect(res.statusCode).toBe(200);
    }
    const before = mailer.sent.length;
    expect((await c.requestLink("ip99@example.com", { ip: "10.9.9.99, 203.0.113.8" })).statusCode).toBe(429);
    expect(mailer.sent.length).toBe(before);
  });

  it("creates a user account for a new address and asks for a display name first (R2.1, R2.2)", async () => {
    await c.requestLink("new@example.com", { next: "/firmware" });
    const res = await c.useLink(tokenIn(mailer));
    expect(res.headers.location).toBe("/welcome?next=%2Ffirmware");
    const account = await t.db.selectFrom("accounts").selectAll().where("email", "=", "new@example.com").executeTakeFirstOrThrow();
    expect(account).toMatchObject({ role: "user", display_name: null });
    expect(account.last_sign_in_at).not.toBeNull();
    const cookie = c.cookieOf(res)!;

    // Nothing else until it has a name.
    expect((await c.get("/", { cookie })).headers.location).toBe("/welcome?next=%2F");
    const welcome = await c.get("/welcome?next=/firmware", { cookie });
    expect(welcome.statusCode).toBe(200);
    expect(welcome.body).toContain("Your name");
    expect((await c.post("/welcome", { name: "   ", next: "/" }, { cookie })).statusCode).toBe(400);
    expect((await c.post("/welcome", { name: "x".repeat(65), next: "/" }, { cookie })).statusCode).toBe(400);
    const named = await c.post("/welcome", { name: "  Ana  ", next: "/firmware" }, { cookie });
    expect(named.statusCode).toBe(303);
    expect(named.headers.location).toBe("/firmware");
    expect((await t.db.selectFrom("accounts").select("display_name").where("id", "=", account.id).executeTakeFirstOrThrow()).display_name).toBe("Ana");

    // Next time: straight to `next`, same account (R2.3).
    await c.requestLink(" NEW@Example.com ", { next: "/d/x" });
    expect((await c.useLink(tokenIn(mailer))).headers.location).toBe("/d/x");
    expect(await t.db.selectFrom("accounts").select("id").where("email", "=", "new@example.com").execute()).toHaveLength(1);
  });

  it("creates an admin account for an address in RADAR_ADMIN_EMAILS (R3.1, R3.2)", async () => {
    await c.requestLink(ADMIN_EMAIL.toUpperCase());
    await c.useLink(tokenIn(mailer));
    const account = await t.db.selectFrom("accounts").select("role").where("email", "=", ADMIN_EMAIL).executeTakeFirstOrThrow();
    expect(account.role).toBe("admin");
  });

  it("a new user sees only their own devices, and admin pages answer 404 (R4.3, R4.4; 010 T7)", async () => {
    const { cookie: owner, accountId } = await signInAs(t.db, { now: () => clock });
    const id = "dev_signin00000000000001";
    await sql`INSERT INTO devices (id, name, hw_id, owner_id) VALUES (${id}, 'Hall', '700000000001', ${accountId})`.execute(t.db);
    expect((await c.get("/", { cookie: owner })).body).toContain(`/d/${id}`);

    const user = await signIn("plain@example.com", "Plain");
    const home = await c.get("/", { cookie: user });
    expect(home.statusCode).toBe(200);
    expect(home.body).not.toContain(`/d/${id}`);
    expect(home.body).not.toContain('aria-label="Sections"');
    expect((await c.get("/partials/devices", { cookie: user })).body).toContain("No devices yet.");
    expect((await c.get("/devices/add", { cookie: user })).statusCode).toBe(200); // pairing is open to every account (R4.2)
    for (const url of [`/d/${id}`, `/d/${id}/settings`, `/d/${id}/history`, "/firmware", "/assets", "/emulator"]) {
      expect((await c.get(url, { cookie: user })).statusCode, url).toBe(404);
    }
    expect((await c.post(`/d/${id}/remove`, { confirm: "on" }, { cookie: user })).statusCode).toBe(404);
    expect(await t.db.selectFrom("devices").select("id").where("id", "=", id).executeTakeFirst()).toBeDefined();
  });

  it("a role change applies to open sessions at their next request (R3.4)", async () => {
    const cookie = await signIn("promoted@example.com", "Pro");
    expect((await c.get("/firmware", { cookie })).statusCode).toBe(404);
    await t.db.updateTable("accounts").set({ role: "admin" }).where("email", "=", "promoted@example.com").execute();
    expect((await c.get("/firmware", { cookie })).statusCode).toBe(200);
    await t.db.updateTable("accounts").set({ role: "user" }).where("email", "=", "promoted@example.com").execute();
    expect((await c.get("/firmware", { cookie })).statusCode).toBe(404);
  });

  it("keeps email addresses out of info-level logs (NFR4)", async () => {
    await signIn("private.person@example.com", "Private");
    expect(logs.length).toBeGreaterThan(0);
    const leaks = logs.filter((l) => l.level < 50 && l.line.includes("@example.com"));
    expect(leaks).toEqual([]);
    // Nor the token of a link (NFR1): request logs redact `?t=`.
    await c.requestLink("private.person@example.com");
    const token = tokenIn(mailer);
    await c.openLink(token);
    expect(logs.some((l) => l.line.includes(token))).toBe(false);
    expect(logs.some((l) => l.line.includes("/signin/link?t=[redacted]"))).toBe(true);
  });
});

// R10.3, R10.4: the monthly email budget, as seen on the sign-in pages.
describe("sign-in while the monthly email budget is used up (010 T6)", () => {
  let t: TestDb;
  let s: Running;
  const clock = Date.UTC(2026, 11, 12, 10);
  const mailer = new CapturingMailer();
  const human = new FakeHumanCheck();
  const c = client(() => s);

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { now: () => clock, mailer, humanCheck: human, config: testConfig({ mailMonthlyCap: 1 }) });
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("shows the paused page on GET and POST, sends nothing, and signed-in pages still work (R10.3, R10.4)", async () => {
    const admin = (await signInAs(t.db, { now: () => clock })).cookie;
    expect((await c.requestLink("first@example.com")).statusCode).toBe(200); // the one email this month
    const token = tokenIn(mailer);
    expect(mailer.sent).toHaveLength(1);

    const form = await c.get("/signin");
    expect(form.statusCode).toBe(503);
    expect(form.body).toContain("Signing in by email is paused until 1 January (UTC). If you're already signed in, nothing changes.");
    expect(form.body).not.toContain('name="email"');
    expect(form.body).not.toContain("challenges.cloudflare.com");

    const post = await c.requestLink("second@example.com");
    expect(post.statusCode).toBe(503);
    expect(post.body).toContain("Signing in by email is paused until 1 January (UTC).");
    expect(mailer.sent).toHaveLength(1);
    expect(await t.db.selectFrom("sign_in_links").selectAll().where("email", "=", "second@example.com").execute()).toEqual([]);

    // R10.4: signed-in browsers carry on, and a link sent before the pause still works.
    expect((await c.get("/", { cookie: admin })).statusCode).toBe(200);
    expect((await c.get("/firmware", { cookie: admin })).statusCode).toBe(200);
    expect(c.cookieOf(await c.useLink(token))).toBeDefined();
  });
});

// R8.2, and migration 0012_drop_secrets on a database from 0010.
describe("migration 0012 and owner-less devices (010 T6, R8.2)", () => {
  let t: TestDb;
  let s: Running;
  const mailer = new CapturingMailer();
  const c = client(() => s);
  const deviceId = "dev_beforeaccounts000001";
  const oldSession = "old-admin-session-cookie-value";
  const ADMIN_SECRET = "test-admin-secret-0123456789abcdef";

  beforeAll(async () => {
    t = await startDb({ migrate: false });
    await migrateTo(t.db, "0010_device_foreign_keys");
    await sql`INSERT INTO devices (id, name, hw_id, secret_hash, secret_version)
              VALUES (${deviceId}, 'Lathuy', '58e6c55b4c85', ${sha256("ABCDABCDABCDABCDABCDABCD")}, 1)`.execute(t.db);
    await sql`INSERT INTO sessions (id_hash, scope, display_name, secret_version, expires_at)
              VALUES (${sha256(oldSession)}, 'admin', 'Owner', 0, NOW() + INTERVAL 20 DAY)`.execute(t.db);
    expect(await migrateToLatest(t.db)).toEqual(["0011_accounts", "0012_drop_secrets"]);
    s = await startServer(t.db, {
      mailer,
      humanCheck: new FakeHumanCheck(),
      config: testConfig({ adminEmails: [ADMIN_EMAIL, "second-admin@example.com"] }),
    });
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("ends sessions from before the switch, and the old secrets no longer sign in (0012_drop_secrets)", async () => {
    const old = await c.get("/", { cookie: `radar_session=${oldSession}` });
    expect(old.statusCode).toBe(302);
    expect(old.headers.location).toBe("/signin?next=%2F");
    for (const secret of [ADMIN_SECRET, "ABCD-ABCD-ABCD-ABCD-ABCD-ABCD"]) {
      const res = await c.post("/signin", { secret, name: "Owner" });
      expect(res.statusCode).toBe(400);
      expect(c.cookieOf(res)).toBeUndefined();
    }
    expect((await c.post(`/d/${deviceId}/secret`, {}, { cookie: (await signInAs(t.db, { name: "Probe", role: "admin" })).cookie })).statusCode).toBe(404);
    await t.db.deleteFrom("accounts").where("email", "=", "probe@example.com").execute();
    expect(mailer.sent).toEqual([]);
  });

  it("gives the devices from before to the first admin account created, not to users or later admins (R8.2)", async () => {
    const owner = async () => (await t.db.selectFrom("devices").select("owner_id").where("id", "=", deviceId).executeTakeFirstOrThrow()).owner_id;

    await c.requestLink("someone@example.com");
    await c.useLink(tokenIn(mailer));
    expect(await owner()).toBeNull();

    await c.requestLink(ADMIN_EMAIL);
    await c.useLink(tokenIn(mailer));
    const admin = await t.db.selectFrom("accounts").select(["id", "role"]).where("email", "=", ADMIN_EMAIL).executeTakeFirstOrThrow();
    expect(admin.role).toBe("admin");
    expect(await owner()).toBe(admin.id);

    await c.requestLink("second-admin@example.com");
    await c.useLink(tokenIn(mailer));
    expect(await owner()).toBe(admin.id);
  });
});
