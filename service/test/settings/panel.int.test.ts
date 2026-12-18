import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { createRegistry } from "../../src/screens/registry.js";
import { helloOn } from "../context.js";
import { signInAs, startDb, startServer, stopDb, type Running, type SignedIn, type TestDb } from "../helpers.js";

// 011 T1: panel timing settings, admins only (R1.1, R1.2, R1.3 service side, R1.6).
describe("panel timing settings (011 R1)", () => {
  let t: TestDb;
  let s: Running;
  let admin: SignedIn;
  let ana: SignedIn; // owns the device, not an admin
  let bob: SignedIn; // a member
  const origin = "http://localhost:80";

  const get = (url: string, who: SignedIn) => s.app.inject({ url, headers: { cookie: who.cookie } });
  const post = (url: string, data: Record<string, string>, who: SignedIn) =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: who.cookie },
    });
  /** Settings form as a browser submits it (inputs and selects), with changes. */
  const form = async (id: string, who: SignedIn, changes: Record<string, string> = {}) => {
    const page = await get(`/d/${id}/settings`, who);
    const body: Record<string, string> = { "general.units": "metric", "general.timezone": "Europe/Brussels" };
    for (const m of page.body.matchAll(/<input type="(\w+)"[^>]*name="([^"]+)" value="([^"]*)"([^>]*)>/g)) {
      const [, type, name, value, rest] = m;
      if (type === "checkbox" && !rest!.includes("checked")) continue;
      body[name!] = value!;
    }
    for (const m of page.body.matchAll(/<select id="[^"]+" name="(panel\.[^"]+)">([\s\S]*?)<\/select>/g)) {
      const selected = /<option value="([^"]*)" selected>/.exec(m[2]!)?.[1];
      if (selected) body[m[1]!] = selected;
    }
    return { ...body, ...changes };
  };
  const panelOf = async (id: string) => (await s.settings.current(id)).doc.panel;

  let d: FakeDevice;
  let id: string;

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { registry: createRegistry([helloOn]) });
    admin = await signInAs(t.db);
    ana = await signInAs(t.db, { name: "Ana", role: "user" });
    bob = await signInAs(t.db, { name: "Bob", role: "user" });
    d = new FakeDevice(s.wsUrl, "a11000000001");
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const res = await post("/devices/add", { code, name: "Bench" }, ana);
    id = (res.headers.location as string).split("/").pop()!;
    await d.waitFor("playlist");
    expect((await post(`/d/${id}/shares`, { email: "bob@example.com" }, ana)).statusCode).toBe(200);
  });
  afterAll(async () => {
    d?.close();
    await s?.app.close();
    await stopDb(t);
  });

  it("offers admins the panel timing with its defaults, and sends a change to the device (R1.1, R1.3)", async () => {
    const page = await get(`/d/${id}/settings`, admin);
    expect(page.body).toContain("Panel timing");
    expect(page.body).toMatch(/<option value="8" selected>8<\/option><option value="10">10<\/option><option value="16">16<\/option><option value="20">20<\/option>/);
    expect(page.body).toContain('name="panel.latch_blanking" value=""');
    expect(page.body).toMatch(/<option value="normal" selected>normal<\/option><option value="inverted">inverted<\/option>/);
    expect((await d.waitFor("config")).doc).toMatchObject({ panel: { clock_mhz: 8, latch_blanking: 0, clock_phase: "normal" } });

    const res = await post(`/d/${id}/settings`, await form(id, admin, { "panel.clock_mhz": "10", "panel.latch_blanking": "3" }), admin);
    expect(res.statusCode).toBe(303);
    const cfg = await d.waitFor("config", (m) => (m.doc.panel as { clock_mhz: number }).clock_mhz === 10);
    expect(cfg.doc.panel).toEqual({ clock_mhz: 10, latch_blanking: 3, clock_phase: "normal" });
  });

  it("refuses a speed or blanking it doesn't offer, keeping the previous values (R1.1)", async () => {
    const before = await panelOf(id);
    const res = await post(`/d/${id}/settings`, await form(id, admin, { "panel.clock_mhz": "12", "panel.latch_blanking": "9" }), admin);
    expect(res.statusCode).toBe(400);
    expect(await panelOf(id)).toEqual(before);
  });

  it("neither shows nor accepts panel timing for the owner or a member (R1.2)", async () => {
    for (const who of [ana, bob]) {
      const page = await get(`/d/${id}/settings`, who);
      expect(page.statusCode).toBe(200);
      expect(page.body).not.toContain("Panel timing");
      expect(page.body).not.toContain('name="panel.');
    }
    const before = await panelOf(id);
    // A forged request with panel fields: the other changes save, panel timing stays.
    const forged = { ...(await form(id, ana, { "general.brightness": "44" })), "panel.clock_mhz": "20", "panel.clock_phase": "inverted", "panel.latch_blanking": "8" };
    expect((await post(`/d/${id}/settings`, forged, ana)).statusCode).toBe(303);
    const { doc } = await s.settings.current(id);
    expect(doc.general.brightness).toBe(44);
    expect(doc.panel).toEqual(before);
    // A plain save by a member keeps it too (the field isn't in their form at all).
    expect((await post(`/d/${id}/settings`, await form(id, bob, { "general.brightness": "45" }), bob)).statusCode).toBe(303);
    expect(await panelOf(id)).toEqual(before);
  });

  it("records changes in the history, shown to admins only, and restores them (R1.6, R1.2)", async () => {
    // Admin: 10 MHz/3 → 16 MHz inverted.
    const versionWith10 = (await s.settings.current(id)).version;
    await post(`/d/${id}/settings`, await form(id, admin, { "panel.clock_mhz": "16", "panel.clock_phase": "inverted", "panel.latch_blanking": "" }), admin);
    expect(await panelOf(id)).toEqual({ clock_mhz: 16, clock_phase: "inverted" });

    const adminHistory = await get(`/d/${id}/history`, admin);
    expect(adminHistory.body).toContain("Panel timing › Clock speed (MHz)");
    const anaHistory = await get(`/d/${id}/history`, ana);
    expect(anaHistory.body).not.toContain("Panel timing");

    // The owner restoring the 10 MHz version gets its other settings back, not its panel timing.
    expect((await post(`/d/${id}/history/${versionWith10}/restore`, {}, ana)).statusCode).toBe(303);
    expect(await panelOf(id)).toEqual({ clock_mhz: 16, clock_phase: "inverted" });

    // An admin restoring it gets the panel timing back, and the device receives it.
    expect((await post(`/d/${id}/history/${versionWith10}/restore`, {}, admin)).statusCode).toBe(303);
    expect(await panelOf(id)).toEqual({ clock_mhz: 10, latch_blanking: 3, clock_phase: "normal" });
    const latest = (await s.settings.current(id)).version;
    const cfg = await d.waitFor("config", (m) => m.version === latest);
    expect(cfg.doc.panel).toEqual({ clock_mhz: 10, latch_blanking: 3, clock_phase: "normal" });
  });
});
