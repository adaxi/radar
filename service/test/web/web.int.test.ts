import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { signInAs, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R3.1, R3.2, R3.4, NFR3, NFR6 — device list, add by code. Signing in: test/accounts/signin.int.test.ts (010).
describe("web: devices", () => {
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
  const admin = async () => (await signInAs(t.db)).cookie;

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

  it("refuses cross-site form posts", async () => {
    const res = await post("/signin", { email: "owner@example.com" }, { origin: "https://evil.example" });
    expect(res.statusCode).toBe(403);
    const cookie = await admin();
    expect((await post("/devices/add", { code: "ABCDEF", name: "Den" }, { cookie, origin: "https://evil.example" })).statusCode).toBe(403);
  });

  it("shows the admin the dashboard", async () => {
    const page = await s.app.inject({ url: "/", headers: { cookie: await admin() } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Devices");
    expect(page.body).toContain('name="viewport"');
    // The emulator is a device of its own: it opens in a new tab (009).
    expect(page.body).toContain('<a href="/emulator" target="_blank" rel="noopener">');
  });

  it("adds a device by its pairing code and lists it as online", async () => {
    const cookie = await admin();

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

  it("unlinks a device: it falls back to a pairing code, only for the owner or an admin (007 R3.6, 010 R4.3)", async () => {
    const cookie = await admin();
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
    // The server forgets the socket on its own close event, which may come just after the device saw it.
    await expect.poll(async () => (await s.app.inject({ url: "/partials/devices", headers: { cookie } })).body).toContain("unlinked · waiting for its pairing code");
    await d.connect();
    d.hello();
    expect((await d.waitFor("pair.code")).code).toMatch(/^[A-Z0-9]{6}$/);
    d.close();
  });

  it("removes a device with everything it had, only for the owner or an admin and only when confirmed (007 R3.7, 010 R4.3)", async () => {
    const cookie = await admin();
    const d = new FakeDevice(s.wsUrl, "0000000000cc");
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const id = ((await post("/devices/add", { code, name: "Pantry" }, { cookie })).headers.location as string).split("/").pop()!;
    await d.waitFor("pair.ok");
    const user = (await signInAs(t.db, { name: "Hal", role: "user" })).cookie;
    await t.db.insertInto("device_logs").values({ device_id: id, t: new Date(), level: "w", msg: "hello" }).execute();
    expect((await s.app.inject({ url: `/d/${id}`, headers: { cookie } })).body).toContain("Remove device");

    expect((await post(`/d/${id}/remove`, {}, { cookie })).statusCode).toBe(303); // not confirmed: nothing happens
    expect((await post(`/d/${id}/remove`, { confirm: "on" }, { cookie: user })).statusCode).toBe(404); // not theirs (010 R4.4); owners and members: test/accounts/devices
    expect(await t.db.selectFrom("devices").select("id").where("id", "=", id).executeTakeFirst()).toBeDefined();

    const removed = await post(`/d/${id}/remove`, { confirm: "on" }, { cookie });
    expect(removed.statusCode).toBe(303);
    expect(removed.headers.location).toBe("/?removed=Pantry");
    const list = (await s.app.inject({ url: "/?removed=Pantry", headers: { cookie } })).body;
    expect(list).toContain("Removed Pantry.");
    expect(list).not.toContain(`/d/${id}"`);
    expect(await t.db.selectFrom("devices").select("id").where("id", "=", id).executeTakeFirst()).toBeUndefined();
    expect(await t.db.selectFrom("device_logs").select("id").where("device_id", "=", id).executeTakeFirst()).toBeUndefined();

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
