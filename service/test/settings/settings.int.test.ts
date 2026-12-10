import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { ADMIN_SECRET, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R4.1–R4.5, R4.7 (basic), NFR4 and R2.2–R2.6 (device secrets).
describe("settings and device secrets", () => {
  let t: TestDb;
  let s: Running;
  const origin = "http://localhost:80";

  const post = (url: string, data: Record<string, string>, cookie?: string, ip = "198.51.100.1") =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin,
        "x-forwarded-for": ip,
        ...(cookie ? { cookie } : {}),
      },
    });
  const signIn = async (secret: string, name: string) => {
    const res = await post("/signin", { secret, name });
    const c = res.cookies.find((x) => x.name === "radar_session");
    return { res, cookie: c ? `radar_session=${c.value}` : undefined };
  };
  const get = (url: string, cookie?: string) => s.app.inject({ url, headers: cookie ? { cookie } : {} });

  const pair = async (hwId: string, name: string) => {
    const d = new FakeDevice(s.wsUrl, hwId);
    await d.connect();
    d.hello();
    const id = (await s.gateway.claim((await d.waitFor("pair.code")).code, name))!;
    await d.waitFor("config");
    return { d, id };
  };

  /** Settings form as the browser would submit it, from the current document. */
  const formFor = async (id: string, cookie: string, changes: Record<string, string> = {}) => {
    const page = await get(`/d/${id}/settings`, cookie);
    const body: Record<string, string> = {};
    for (const m of page.body.matchAll(/<input type="(\w+)"[^>]*name="([^"]+)" value="([^"]*)"([^>]*)>/g)) {
      const [, type, name, value, rest] = m;
      if (type === "checkbox" && !rest!.includes("checked")) continue;
      body[name!] = value!;
    }
    body["general.units"] = "metric";
    return { ...body, ...changes };
  };

  let admin: string;

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db);
    admin = (await signIn(ADMIN_SECRET, "Owner")).cookie!;
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("sends the configuration to a device when it connects (full sync)", async () => {
    const { d } = await pair("200000000001", "Hall");
    const cfg = await d.waitFor("config");
    expect(cfg.version).toBe(0);
    expect(cfg.doc).toMatchObject({ timezone: "Europe/Brussels", brightness: 60, rotation: { order: ["flights", "followed", "weather", "crypto"] } });
    d.close();
  });

  it("saves valid settings and delivers them to the online device straight away (R4.4)", async () => {
    const { d, id } = await pair("200000000002", "Den");
    const body = await formFor(id, admin, { "general.brightness": "35", "wifi.0.ssid": "home", "wifi.0.psk": "supersecret" });
    const started = Date.now();
    const res = await post(`/d/${id}/settings`, body, admin);
    expect(res.statusCode).toBe(303);
    const cfg = await d.waitFor("config", (m) => m.version === 1);
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(cfg.doc).toMatchObject({ brightness: 35, wifi: [{ ssid: "home", psk: "supersecret" }] });

    const page = await get(`/d/${id}/settings?saved=1`, admin);
    expect(page.body).toContain("Saved and sent to the device.");
    expect(page.body).not.toContain("supersecret"); // write-only (NFR4)
    d.close();
  });

  it("turning a screen off removes it from the device's playlist and store", async () => {
    const { d, id } = await pair("200000000008", "Toggle");
    await d.waitFor("playlist", (m) => m.ids.includes("weather"));
    const res = await post(`/d/${id}/settings`, await formFor(id, admin, { "screens.weather.enabled": "false" }), admin);
    expect(res.statusCode).toBe(303);
    await d.waitFor("playlist", (m) => !m.ids.includes("weather"));
    await d.waitFor("screen.del", (m) => m.id === "weather");
    d.close();
  });

  it("rejects invalid values with field messages and saves nothing (R4.3)", async () => {
    const { d, id } = await pair("200000000003", "Office");
    const body = await formFor(id, admin, { "general.brightness": "150", "general.timezone": "Mars/Olympus" });
    const res = await post(`/d/${id}/settings`, body, admin);
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("nothing was saved");
    expect(res.body).toContain('id="f-general-brightness-err"');
    expect(res.body).toContain("Unknown time zone");
    expect((await s.settings.current(id)).version).toBe(0);
    d.close();
  });

  it("keeps a change for an offline device and delivers it on reconnect (R4.5)", async () => {
    const { d, id } = await pair("200000000004", "Attic");
    const token = (await d.waitFor("pair.ok")).token;
    d.close();
    await d.waitForClose();
    const res = await post(`/d/${id}/settings`, await formFor(id, admin, { "general.brightness": "20" }), admin);
    expect(res.statusCode).toBe(303);
    expect((await get(`/d/${id}/settings?saved=1`, admin)).body).toContain("will get it when it reconnects");

    const again = new FakeDevice(s.wsUrl, "200000000004");
    await again.connect(token);
    again.hello();
    expect((await again.waitFor("config")).doc).toMatchObject({ brightness: 20 });
    again.close();
  });

  it("refuses to overwrite a newer save (R4.7)", async () => {
    const { d, id } = await pair("200000000005", "Garage");
    const stale = await formFor(id, admin, { "general.brightness": "11" });
    await post(`/d/${id}/settings`, await formFor(id, admin, { "general.brightness": "22" }), admin);
    const res = await post(`/d/${id}/settings`, stale, admin);
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain("saved changes while you were editing");
    expect((await s.settings.current(id)).doc.general.brightness).toBe(22);
    d.close();
  });

  it("a device secret gives access to that device only, and regenerating it ends those sessions (R2.2–R2.6)", async () => {
    const { d: d1, id: id1 } = await pair("200000000006", "Kitchen");
    const { d: d2, id: id2 } = await pair("200000000007", "Bedroom");

    const shown = await post(`/d/${id1}/secret`, {}, admin);
    expect(shown.headers["cache-control"]).toBe("no-store");
    const secret = /<code>([A-Z2-7-]{29})<\/code>/.exec(shown.body)?.[1];
    expect(secret).toBeDefined();
    expect((await get(`/d/${id1}`, admin)).body).not.toContain(secret!); // shown once

    const { res, cookie } = await signIn(secret!.toLowerCase().replaceAll("-", " "), "Recipient");
    expect(res.headers.location).toBe(`/d/${id1}`);
    expect(res.cookies.find((c) => c.name === "radar_session")?.maxAge).toBe(30 * 24 * 3600);

    const settings = await get(`/d/${id1}/settings`, cookie);
    expect(settings.statusCode).toBe(200);
    // The header's admin sections are for the admin only (007 design "Look and feel").
    expect(settings.body).not.toContain('aria-label="Sections"');
    expect((await get(`/d/${id1}/settings`, admin)).body).toContain('aria-label="Sections"');
    expect((await get(`/d/${id2}`, cookie)).statusCode).toBe(404);
    expect((await get("/devices/add", cookie)).statusCode).toBe(302);
    expect((await get("/", cookie)).headers.location).toBe(`/d/${id1}`);
    expect((await post(`/d/${id1}/secret`, {}, cookie)).statusCode).toBe(302); // admin only

    // Same rights as admin on their device, and changes are attributed to them.
    const save = await post(`/d/${id1}/settings`, await formFor(id1, cookie!, { "general.brightness": "50" }), cookie);
    expect(save.statusCode).toBe(303);

    await post(`/d/${id1}/secret`, {}, admin);
    expect((await get(`/d/${id1}/settings`, cookie)).statusCode).toBe(302); // signed out
    expect((await signIn(secret!, "Recipient")).res.statusCode).toBe(401);
    d1.close();
    d2.close();
    void id2;
  });
});
