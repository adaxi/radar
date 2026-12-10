import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { composeLayers } from "../../src/render/compose.js";
import { encodePng } from "../../src/render/encode.js";
import { helloScreen } from "../../src/screens/hello.js";
import { createRegistry } from "../../src/screens/registry.js";
import { helloOn, screenContext } from "../context.js";
import { ADMIN_SECRET, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R4.6–R4.7 (history), R5 (status, logs, preview, offline alert), R6 (commands).
describe("remote management", () => {
  let t: TestDb;
  let s: Running;
  let admin: string;
  const origin = "http://localhost:80";

  const post = (url: string, data: Record<string, string>, cookie = admin, extra: Record<string, string> = {}) =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie, ...extra },
    });
  const get = (url: string, cookie = admin) => s.app.inject({ url, headers: { cookie } });
  const signIn = async (name: string) => {
    const res = await s.app.inject({
      method: "POST",
      url: "/signin",
      payload: new URLSearchParams({ secret: ADMIN_SECRET, name }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
    });
    return `radar_session=${res.cookies.find((c) => c.name === "radar_session")!.value}`;
  };
  const pair = async (hwId: string, name = "Den") => {
    const d = new FakeDevice(s.wsUrl, hwId);
    await d.connect();
    d.hello();
    const id = (await s.gateway.claim((await d.waitFor("pair.code")).code, name))!;
    await d.waitFor("playlist");
    return { d, id };
  };
  /** Settings form as submitted by a browser, with changes. */
  const form = async (id: string, cookie: string, changes: Record<string, string>) => {
    const page = await get(`/d/${id}/settings`, cookie);
    const body: Record<string, string> = { "general.units": "metric", "general.timezone": "Europe/Brussels" };
    for (const m of page.body.matchAll(/<input type="(\w+)"[^>]*name="([^"]+)" value="([^"]*)"([^>]*)>/g)) {
      const [, type, name, value, rest] = m;
      if (type === "checkbox" && !rest!.includes("checked")) continue;
      body[name!] = value!;
    }
    return { ...body, ...changes };
  };

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { commands: { ackTimeoutMs: 500 }, registry: createRegistry([helloOn]) });
    admin = await signIn("Owner");
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  describe("settings history (R4.6, R4.7)", () => {
    it("lists who changed what, and restores an old version as a new one", async () => {
      const { d, id } = await pair("500000000001");
      const sam = await signIn("Sam");
      await post(`/d/${id}/settings`, await form(id, admin, { "general.brightness": "30" }));
      await post(`/d/${id}/settings`, await form(id, sam, { "general.brightness": "80" }), sam);

      const page = await get(`/d/${id}/history`);
      expect(page.body).toContain("Version 2 (current)");
      // Field titles, not config paths (007 design "Look and feel").
      expect(page.body).toMatch(/Sam[\s\S]*General › Brightness \(%\)<\/span>: <del>30<\/del> → <ins>80<\/ins>/);
      expect(page.body).toMatch(/Owner[\s\S]*General › Brightness \(%\)<\/span>: <del>60<\/del> → <ins>30<\/ins>/);
      expect(page.body).toContain('title="general.brightness"');

      const res = await post(`/d/${id}/history/1/restore`, {});
      expect(res.headers.location).toBe(`/d/${id}/history?restored=1`);
      const now = await s.settings.current(id);
      expect(now.version).toBe(3);
      expect(now.doc.general.brightness).toBe(30);
      expect((await d.waitFor("config", (m) => m.version === 3)).doc).toMatchObject({ brightness: 30 });
      expect((await get(`/d/${id}/history`)).body).toContain("Owner (restored v1)");
      d.close();
    });

    it("shows the other person's changes when a save collides", async () => {
      const { d, id } = await pair("500000000002");
      const mine = await form(id, admin, { "general.brightness": "11" });
      const sam = await signIn("Sam");
      await post(`/d/${id}/settings`, await form(id, sam, { "general.night.start": "22:30" }), sam);
      const res = await post(`/d/${id}/settings`, mine);
      expect(res.statusCode).toBe(409);
      expect(res.body).toContain("Sam saved changes while you were editing");
      expect(res.body).toMatch(/General › Night › Night starts<\/span>: <del>23:00<\/del> → <ins>22:30<\/ins>/);
      d.close();
    });
  });

  describe("status and logs (R5.1, R5.2, R5.4)", () => {
    it("shows the last status report and the device's logs, filtered by level", async () => {
      const { d, id } = await pair("500000000003");
      d.sendRaw(JSON.stringify({ type: "status", fw: "0.1.0", uptime_s: 7200, rssi: -61, ssid: "home-wifi", heap_free: 120_000, psram_free: 7_000_000, reset_reason: "power_on", screen: "hello" }));
      d.sendRaw(JSON.stringify({ type: "log", entries: [
        { t: Date.now() - 1000, lvl: "i", msg: "connected to home-wifi" },
        { t: 1000, lvl: "e", msg: "weather fetch failed <x>" }, // device clock not set yet
      ] }));
      await expect.poll(async () => (await s.health.status(id))?.status.ssid).toBe("home-wifi");
      await expect.poll(async () => (await s.health.logs(id)).length).toBe(2);

      const page = await get(`/d/${id}`);
      expect(page.body).toContain("home-wifi (good signal)");
      expect(page.body).toContain("<dt>Showing</dt><dd>Hello (test screen)</dd>"); // names, not ids
      expect(page.body).toContain("-61 dBm");
      expect(page.body).toContain("2 h");
      expect(page.body).toContain("power_on");

      const all = await get(`/d/${id}/logs`);
      expect(all.body).toContain("connected to home-wifi");
      expect(all.body).toContain("weather fetch failed &lt;x&gt;");
      const errors = await get(`/d/${id}/logs?level=e`);
      expect(errors.body).not.toContain("connected to home-wifi");
      // A 1970 timestamp from an unsynced clock is replaced by the arrival time.
      expect((await s.health.logs(id, "e"))[0]!.t.getUTCFullYear()).toBeGreaterThanOrEqual(2026);
      d.close();
    });

    it("purges logs older than 7 days", async () => {
      const { d, id } = await pair("500000000004");
      await t.db
        .insertInto("device_logs")
        .values([
          { device_id: id, t: new Date(Date.now() - 8 * 86400_000), level: "i", msg: "old" },
          { device_id: id, t: new Date(Date.now() - 6 * 86400_000), level: "i", msg: "recent" },
        ])
        .execute();
      expect(await s.health.purge()).toBeGreaterThanOrEqual(1);
      expect((await s.health.logs(id)).map((l) => l.msg)).toEqual(["recent"]);
      d.close();
    });

    it("flags a device offline for longer than the threshold on the dashboard", async () => {
      const { d, id } = await pair("500000000005", "Faraway");
      d.close();
      await d.waitForClose();
      await expect.poll(() => s.gateway.isOnline(id)).toBe(false);
      let list = (await get("/partials/devices")).body;
      expect(list).not.toContain(`class="card device alert" href="/d/${id}"`); // just went offline
      await t.db.updateTable("devices").set({ last_seen: new Date(Date.now() - 3 * 3600_000) }).where("id", "=", id).execute();
      list = (await get("/partials/devices")).body;
      expect(list).toContain(`class="card device alert" href="/d/${id}"`);
      expect(list).toContain("offline for 3 h");
    });
  });

  describe("commands (R6)", () => {
    it("sends a command and shows it done when the device acknowledges", async () => {
      const { d, id } = await pair("500000000006");
      const res = await post(`/d/${id}/commands`, { name: "test_pattern" }, admin, { "hx-request": "true" });
      expect(res.body).toContain("sent");
      const cmd = await d.waitFor("cmd", (m) => m.name === "test_pattern");
      d.sendRaw(JSON.stringify({ type: "ack", id: cmd.id, ok: true }));
      await expect.poll(async () => (await s.commands.get(cmd.id))?.state).toBe("done");
      expect((await get(`/d/${id}/partials/commands`)).body).toContain('<span class="state done">done</span> Test pattern');
      d.close();
    });

    it("marks a command failed when the device doesn't answer, and shows its error", async () => {
      const { d, id } = await pair("500000000007");
      await post(`/d/${id}/commands`, { name: "reboot" });
      const silent = await d.waitFor("cmd", (m) => m.name === "reboot");
      await expect.poll(async () => (await s.commands.get(silent.id))?.result).toBe("The device didn't answer.");

      await post(`/d/${id}/commands`, { name: "setup_mode" });
      const refused = await d.waitFor("cmd", (m) => m.name === "setup_mode");
      d.sendRaw(JSON.stringify({ type: "ack", id: refused.id, ok: false, err: "busy" }));
      await expect.poll(async () => (await s.commands.get(refused.id))?.result).toBe("busy");
      d.close();
    });

    it("queues a command for an offline device and sends it when it reconnects", async () => {
      const { d, id } = await pair("500000000008");
      const token = (await d.waitFor("pair.ok")).token;
      d.close();
      await d.waitForClose();
      await expect.poll(() => s.gateway.isOnline(id)).toBe(false);
      await post(`/d/${id}/commands`, { name: "reboot" });
      const [queued] = await s.commands.list(id);
      expect(queued?.state).toBe("queued");

      const again = new FakeDevice(s.wsUrl, "500000000008");
      await again.connect(token);
      again.hello();
      const cmd = await again.waitFor("cmd");
      expect(cmd.id).toBe(queued!.id);
      again.close();
    });

    it("only offers screens the device has, and refuses unknown commands", async () => {
      const { d, id } = await pair("500000000009");
      expect((await post(`/d/${id}/commands`, { name: "self_destruct" })).statusCode).toBe(400);
      expect((await post(`/d/${id}/commands`, { name: "show_screen", screen: "nope" })).statusCode).toBe(400);
      expect((await post(`/d/${id}/commands`, { name: "show_screen", screen: "hello" })).statusCode).toBe(303);
      expect((await d.waitFor("cmd", (m) => m.name === "show_screen")).args).toEqual({ screen: "hello" });
      d.close();
    });

    it("asks before putting the device into setup mode (R6.2)", async () => {
      const { d, id } = await pair("500000000010");
      const page = await get(`/d/${id}/setup-mode`);
      expect(page.body).toContain("will go offline");
      d.close();
    });
  });

  describe("live preview (R5.3)", () => {
    it("shows the screen the device reports, pixel for pixel, refreshed on request", async () => {
      const { d, id } = await pair("500000000011", "Living room");
      const refresh = post(`/d/${id}/preview`, {}, admin, { "hx-request": "true" });
      const cmd = await d.waitFor("cmd", (m) => m.name === "status_now");
      d.sendRaw(JSON.stringify({ type: "ack", id: cmd.id, ok: true }));
      d.sendRaw(JSON.stringify({ type: "status", fw: "0.1.0", uptime_s: 5, screen: "hello" }));
      expect((await refresh).body).toContain(`src="/d/${id}/preview.png?t=`);

      const png = await get(`/d/${id}/preview.png`);
      expect(png.headers["content-type"]).toBe("image/png");
      const [hello] = await helloScreen.build(screenContext({}, { deviceId: id, name: "Living room" }));
      expect(png.rawPayload.equals(encodePng(composeLayers(hello!.layers), 4))).toBe(true);

      d.close();
      await d.waitForClose();
      await expect.poll(() => s.gateway.isOnline(id)).toBe(false);
      const offline = await get(`/d/${id}/preview.png`);
      expect(offline.rawPayload.equals(png.rawPayload)).toBe(false); // "device offline" placeholder
    });
  });
});
