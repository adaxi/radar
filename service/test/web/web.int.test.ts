import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { ADMIN_SECRET, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R2.1, R2.7, R3.1, R3.2, R3.4, NFR3 — admin sign-in, device list, add by code.
describe("web: sign-in and devices", () => {
  let t: TestDb;
  let s: Running;
  let origin: string;

  const form = (data: Record<string, string>) => new URLSearchParams(data).toString();
  const post = (url: string, data: Record<string, string>, headers: Record<string, string> = {}) =>
    s.app.inject({
      method: "POST",
      url,
      payload: form(data),
      headers: { "content-type": "application/x-www-form-urlencoded", origin, ...headers },
    });
  const cookieOf = (res: { cookies: { name: string; value: string }[] }) =>
    `radar_session=${res.cookies.find((c) => c.name === "radar_session")?.value}`;

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db);
    origin = "http://localhost:80";
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("redirects anonymous visitors to sign-in", async () => {
    const res = await s.app.inject({ url: "/" });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/signin?next=%2F");
  });

  it("rejects a wrong secret, then locks out after 5 failures per IP", async () => {
    const ip = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < 5; i++) {
      const res = await post("/signin", { secret: "nope", name: "Eve" }, ip);
      expect(res.statusCode).toBe(401);
    }
    const locked = await post("/signin", { secret: ADMIN_SECRET, name: "Eve" }, ip);
    expect(locked.statusCode).toBe(429);
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("counts failures per real client: a forged X-Forwarded-For entry doesn't reset them (security review)", async () => {
    // The proxy appends the real address; only that last hop is trusted.
    for (let i = 0; i < 5; i++) {
      const res = await post("/signin", { secret: "nope", name: "Eve" }, { "x-forwarded-for": `10.9.9.${i}, 203.0.113.8` });
      expect(res.statusCode).toBe(401);
    }
    const locked = await post("/signin", { secret: ADMIN_SECRET, name: "Eve" }, { "x-forwarded-for": "10.9.9.99, 203.0.113.8" });
    expect(locked.statusCode).toBe(429);
  });

  it("refuses cross-site form posts", async () => {
    const res = await post("/signin", { secret: ADMIN_SECRET, name: "Owner" }, { origin: "https://evil.example" });
    expect(res.statusCode).toBe(403);
  });

  it("signs the admin in with a 30-day HttpOnly cookie and shows the dashboard", async () => {
    const res = await post("/signin", { secret: ADMIN_SECRET, name: "Owner", next: "/devices/add" });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/devices/add");
    const cookie = res.cookies.find((c) => c.name === "radar_session");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", maxAge: 30 * 24 * 3600 });

    const page = await s.app.inject({ url: "/", headers: { cookie: cookieOf(res) } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Devices");
    expect(page.body).toContain('name="viewport"');
    // The emulator is a device of its own: it opens in a new tab (009).
    expect(page.body).toContain('<a href="/emulator" target="_blank" rel="noopener">');
  });

  it("ignores an off-site `next` after sign-in", async () => {
    const res = await post("/signin", { secret: ADMIN_SECRET, name: "Owner", next: "//evil.example/x" });
    expect(res.headers.location).toBe("/");
  });

  it("adds a device by its pairing code and lists it as online", async () => {
    const signin = await post("/signin", { secret: ADMIN_SECRET, name: "Owner" });
    const cookie = cookieOf(signin);

    const d = new FakeDevice(s.wsUrl, "0000000000aa");
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");

    const wrong = await post("/devices/add", { code: "ZZZZZZ", name: "Den" }, { cookie });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.body).toContain("No device is showing that code");

    const res = await post("/devices/add", { code, name: "Den <b>" }, { cookie });
    expect(res.statusCode).toBe(303);
    await d.waitFor("pair.ok");

    const list = await s.app.inject({ url: "/partials/devices", headers: { cookie } });
    expect(list.body).toContain("Den &lt;b&gt;"); // escaped
    expect(list.body).toContain("dot on");
    expect(list.body).toContain("firmware 0.1.0");

    const page = await s.app.inject({ url: res.headers.location as string, headers: { cookie } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("0000000000aa");
    d.close();
  });

  it("unlinks a device: it falls back to a pairing code, only for the admin (007 R3.6)", async () => {
    const cookie = cookieOf(await post("/signin", { secret: ADMIN_SECRET, name: "Owner" }));
    const d = new FakeDevice(s.wsUrl, "0000000000bb");
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const added = await post("/devices/add", { code, name: "Kitchen" }, { cookie });
    const page = added.headers.location as string;
    await d.waitFor("pair.ok");
    const id = page.split("/").pop()!;
    expect((await s.app.inject({ url: page, headers: { cookie } })).body).toContain("Unlink device");

    expect((await post(`/d/${id}/unlink`, {}, { cookie })).statusCode).toBe(303); // not confirmed: nothing happens
    expect(s.gateway.isOnline(id)).toBe(true);
    expect((await post(`/d/${id}/unlink`, { confirm: "on" })).statusCode).toBe(302); // signed out: to sign-in

    expect((await post(`/d/${id}/unlink`, { confirm: "on" }, { cookie })).statusCode).toBe(303);
    expect(await d.waitForClose()).toMatchObject({ code: 4001 });
    // It shows that it worked (bench: the page looked the same, so it seemed to do nothing).
    const after = (await s.app.inject({ url: page, headers: { cookie } })).body;
    expect(after).toContain("Kitchen is unlinked");
    expect(after).not.toContain("Unlink device");
    expect((await s.app.inject({ url: "/partials/devices", headers: { cookie } })).body).toContain("unlinked · waiting for its pairing code");
    await d.connect();
    d.hello();
    expect((await d.waitFor("pair.code")).code).toMatch(/^[A-Z0-9]{6}$/);
    d.close();
  });

  it("removes a device with everything it had, only for the admin and only when confirmed (007 R3.7)", async () => {
    const cookie = cookieOf(await post("/signin", { secret: ADMIN_SECRET, name: "Owner" }));
    const d = new FakeDevice(s.wsUrl, "0000000000cc");
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const id = ((await post("/devices/add", { code, name: "Pantry" }, { cookie })).headers.location as string).split("/").pop()!;
    await d.waitFor("pair.ok");
    const secret = /<code>([A-Z2-7-]{29})<\/code>/.exec((await post(`/d/${id}/secret`, {}, { cookie })).body)![1]!;
    const household = cookieOf(await post("/signin", { secret, name: "Hal" }));
    await t.db.insertInto("device_logs").values({ device_id: id, t: new Date(), level: "w", msg: "hello" }).execute();
    expect((await s.app.inject({ url: `/d/${id}`, headers: { cookie } })).body).toContain("Remove device");

    expect((await post(`/d/${id}/remove`, {}, { cookie })).statusCode).toBe(303); // not confirmed: nothing happens
    expect((await post(`/d/${id}/remove`, { confirm: "on" }, { cookie: household })).statusCode).toBe(302); // admin only
    expect(await t.db.selectFrom("devices").select("id").where("id", "=", id).executeTakeFirst()).toBeDefined();

    const removed = await post(`/d/${id}/remove`, { confirm: "on" }, { cookie });
    expect(removed.statusCode).toBe(303);
    expect(removed.headers.location).toBe("/?removed=Pantry");
    const list = (await s.app.inject({ url: "/?removed=Pantry", headers: { cookie } })).body;
    expect(list).toContain("Removed Pantry.");
    expect(list).not.toContain(`/d/${id}"`);
    expect(await t.db.selectFrom("devices").select("id").where("id", "=", id).executeTakeFirst()).toBeUndefined();
    expect(await t.db.selectFrom("device_logs").select("id").where("device_id", "=", id).executeTakeFirst()).toBeUndefined();
    expect(await t.db.selectFrom("sessions").select("scope").where("scope", "=", `device:${id}`).executeTakeFirst()).toBeUndefined();
    expect((await s.app.inject({ url: `/d/${id}`, headers: { cookie: household } })).statusCode).toBe(302); // signed out

    // Still plugged in: it goes back to showing a pairing code.
    expect(await d.waitForClose()).toMatchObject({ code: 4001 });
    await d.connect();
    d.hello();
    expect((await d.waitFor("pair.code")).code).toMatch(/^[A-Z0-9]{6}$/);
    d.close();
  });

  it("serves the stylesheet and htmx", async () => {
    expect((await s.app.inject({ url: "/static/app.css" })).statusCode).toBe(200);
    const js = await s.app.inject({ url: "/static/htmx.min.js" });
    expect(js.statusCode).toBe(200);
    expect(js.headers["content-type"]).toContain("javascript");
  });
});
