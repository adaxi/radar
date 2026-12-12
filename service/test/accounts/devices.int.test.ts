import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { createRegistry } from "../../src/screens/registry.js";
import { helloOn } from "../context.js";
import { signInAs, startDb, startServer, stopDb, type Running, type SignedIn, type TestDb } from "../helpers.js";

/** Every route under /d/:id, with a request that would change something if it got through. */
const DEVICE_ROUTES: { method: "GET" | "POST"; url: string; body?: Record<string, string> }[] = [
  { method: "GET", url: "/d/:id" },
  { method: "GET", url: "/d/:id/preview.png" },
  { method: "GET", url: "/d/:id/partials/commands" },
  { method: "GET", url: "/d/:id/setup-mode" },
  { method: "GET", url: "/d/:id/logs" },
  { method: "GET", url: "/d/:id/settings" },
  { method: "GET", url: "/d/:id/history" },
  { method: "POST", url: "/d/:id/firmware", body: { version: "9.9.9" } },
  { method: "POST", url: "/d/:id/preview" },
  { method: "POST", url: "/d/:id/commands", body: { name: "reboot" } },
  { method: "POST", url: "/d/:id/unlink", body: { confirm: "on" } },
  { method: "POST", url: "/d/:id/remove", body: { confirm: "on" } },
  { method: "POST", url: "/d/:id/settings", body: { base_version: "0", "general.units": "metric" } },
  { method: "POST", url: "/d/:id/history/:version/restore" },
  { method: "POST", url: "/d/:id/shares", body: { email: "bob@example.com" } },
  { method: "POST", url: "/d/:id/shares/remove", body: { email: "bob@example.com" } },
  { method: "POST", url: "/d/:id/leave", body: { confirm: "on" } },
];

/** Full paths starting with `prefix` from Fastify's route tree ("└── /", children indented by 4 more). */
function routesUnder(tree: string, prefix: string): string[] {
  const stack: string[] = [];
  const out: string[] = [];
  for (const line of tree.split("\n")) {
    const m = /^([│├└─\s]*)(\S+)/.exec(line);
    if (!m) continue;
    const depth = m[1]!.length / 4 - 1;
    stack[depth] = (depth ? stack[depth - 1]! : "") + m[2]!;
    stack.length = depth + 1;
    if (stack[depth]!.startsWith(prefix) && line.includes("(")) out.push(stack[depth]!);
  }
  return out;
}

// 010 T7: devices belong to an account (R4.1–R4.5, R6.5; 007 R3.2, R3.4, R3.6, R3.7).
describe("device ownership and access (010 T7)", () => {
  let t: TestDb;
  let s: Running;
  let admin: SignedIn;
  let ana: SignedIn;
  let bob: SignedIn;
  const origin = "http://localhost:80";
  let hw = 0;

  const get = (url: string, who: SignedIn) => s.app.inject({ url, headers: { cookie: who.cookie } });
  const post = (url: string, data: Record<string, string>, who: SignedIn) =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: who.cookie },
    });
  /** A FakeDevice paired through the Add device form by `who`. */
  const pairAs = async (who: SignedIn, name: string, hwId = `7100000000${String(++hw).padStart(2, "0")}`) => {
    const d = new FakeDevice(s.wsUrl, hwId);
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const res = await post("/devices/add", { code, name }, who);
    expect(res.statusCode).toBe(303);
    await d.waitFor("playlist");
    return { d, id: (res.headers.location as string).split("/").pop()!, hwId };
  };
  const ownerOf = async (id: string) =>
    (await t.db.selectFrom("devices").select("owner_id").where("id", "=", id).executeTakeFirst())?.owner_id;
  const exists = async (id: string) => (await t.db.selectFrom("devices").select("id").where("id", "=", id).executeTakeFirst()) !== undefined;
  /** Settings form as a browser submits it, with changes. */
  const form = async (id: string, who: SignedIn, changes: Record<string, string>) => {
    const page = await get(`/d/${id}/settings`, who);
    const body: Record<string, string> = { "general.units": "metric", "general.timezone": "Europe/Brussels" };
    for (const m of page.body.matchAll(/<input type="(\w+)"[^>]*name="([^"]+)" value="([^"]*)"([^>]*)>/g)) {
      const [, type, name, value, rest] = m;
      if (type === "checkbox" && !rest!.includes("checked")) continue;
      body[name!] = value!;
    }
    return { ...body, ...changes };
  };
  const share = (id: string, email: string) =>
    t.db.insertInto("device_shares").values({ device_id: id, email, created_by: "test" }).execute();

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { commands: { ackTimeoutMs: 500 }, registry: createRegistry([helloOn]) });
    admin = await signInAs(t.db);
    ana = await signInAs(t.db, { name: "Ana", role: "user" });
    bob = await signInAs(t.db, { name: "Bob", role: "user" });
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("R4.2, 007 R3.4: any signed-in user can pair a device, and it is theirs", async () => {
    const add = await get("/devices/add", ana);
    expect(add.statusCode).toBe(200);
    expect(add.body).not.toContain('aria-label="Sections"'); // no admin sections for a user
    expect((await get("/", ana)).body).toContain('href="/devices/add"');

    const { d, id } = await pairAs(ana, "Ana's kitchen");
    expect(await ownerOf(id)).toBe(ana.accountId);
    const home = (await get("/", ana)).body;
    expect(home).toMatch(/My devices<\/h2>[\s\S]*Ana&#39;s kitchen/);
    expect(home).not.toContain("Shared with me");
    expect((await get(`/d/${id}`, ana)).statusCode).toBe(200);
    d.close();
  });

  it("R4.2: a device paired by an admin is the admin's", async () => {
    const { d, id } = await pairAs(admin, "Admin's hall");
    expect(await ownerOf(id)).toBe(admin.accountId);
    expect((await get("/partials/devices", admin)).body).toContain(`/d/${id}"`);
    d.close();
  });

  it("R4.4, 007 R3.2: another user doesn't see the device and gets 404 on every device route", async () => {
    const { d, id } = await pairAs(ana, "Ana's den");
    await post(`/d/${id}/settings`, await form(id, ana, { "general.brightness": "33" }), ana);
    const before = await s.settings.current(id);
    expect(before.version).toBe(1);

    expect((await get("/", bob)).body).not.toContain(`/d/${id}"`);
    expect((await get("/partials/devices", bob)).body).toContain("No devices yet.");

    // Every route under /d/:id is listed above (checked against the server's routes).
    expect(new Set(routesUnder(s.app.printRoutes({ commonPrefix: false }), "/d/:id"))).toEqual(new Set(DEVICE_ROUTES.map((r) => r.url)));

    for (const r of DEVICE_ROUTES) {
      const url = r.url.replace(":id", id).replace(":version", "1");
      const res = r.method === "GET" ? await get(url, bob) : await post(url, r.body ?? {}, bob);
      expect(res.statusCode, `${r.method} ${url}`).toBe(404);
      expect(res.body, `${r.method} ${url}`).not.toContain("Ana&#39;s den");
    }
    // An id that doesn't exist answers the same way (R4.4: as if it didn't exist).
    expect((await get("/d/dev_doesnotexist00000000", bob)).statusCode).toBe(404);

    // Nothing happened to the device.
    expect(await exists(id)).toBe(true);
    expect(s.gateway.isOnline(id)).toBe(true);
    expect((await s.settings.current(id)).version).toBe(before.version);
    expect(await s.commands.list(id)).toEqual([]);
    expect((await t.db.selectFrom("devices").select("fw_target").where("id", "=", id).executeTakeFirstOrThrow()).fw_target).toBeNull();
    d.close();
  });

  it("R4.3, 007 R3.6: the owner can unlink their device and pair it again; it stays theirs", async () => {
    const { d, id, hwId } = await pairAs(ana, "Ana's office");
    const page = (await get(`/d/${id}`, ana)).body;
    expect(page).toContain("Unlink device");
    expect(page).toContain("Remove device");
    expect((await post(`/d/${id}/unlink`, { confirm: "on" }, ana)).statusCode).toBe(303);
    expect(await d.waitForClose()).toMatchObject({ code: 4001 });

    const again = await pairAs(ana, "Ana's office", hwId);
    expect(again.id).toBe(id); // same device: settings and history kept (007 R3.6)
    expect(await ownerOf(id)).toBe(ana.accountId);
    again.d.close();
  });

  it("R4.3, 007 R3.7: the owner can remove their device", async () => {
    const { d, id } = await pairAs(ana, "Ana's attic");
    const res = await post(`/d/${id}/remove`, { confirm: "on" }, ana);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/?removed=Ana's%20attic");
    expect(await exists(id)).toBe(false);
    expect(await d.waitForClose()).toMatchObject({ code: 4001 });
  });

  it("R4.3, R9.4: a member sees the device under Shared with me and can manage it, but not unlink or remove it", async () => {
    const { d, id } = await pairAs(ana, "Ana's lounge");
    await share(id, "bob@example.com");

    const home = (await get("/", bob)).body;
    expect(home).toMatch(/Shared with me<\/h2>[\s\S]*Ana&#39;s lounge/);
    const page = await get(`/d/${id}`, bob);
    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain("Unlink device");
    expect(page.body).not.toContain("Remove device");

    // Settings, history, logs and commands (R4.3).
    expect((await post(`/d/${id}/settings`, await form(id, bob, { "general.brightness": "44" }), bob)).statusCode).toBe(303);
    expect((await s.settings.current(id)).doc.general.brightness).toBe(44);
    expect((await post(`/d/${id}/commands`, { name: "test_pattern" }, bob)).statusCode).toBe(303);
    expect((await get(`/d/${id}/logs`, bob)).statusCode).toBe(200);
    expect((await get(`/d/${id}/history`, bob)).statusCode).toBe(200);

    // Owner only: unlink and remove.
    for (const action of ["unlink", "remove"]) {
      const res = await post(`/d/${id}/${action}`, { confirm: "on" }, bob);
      expect(res.statusCode, action).toBe(403);
      expect(res.body).toContain("Only the owner can do that");
    }
    expect(await exists(id)).toBe(true);
    expect(s.gateway.isOnline(id)).toBe(true);

    // The share ends: the device is gone for them at the next request (R9.5 in T8).
    await t.db.deleteFrom("device_shares").where("device_id", "=", id).execute();
    expect((await get(`/d/${id}`, bob)).statusCode).toBe(404);
    d.close();
  });

  it("R6.5: an admin can do everything on any account's device", async () => {
    const { d, id } = await pairAs(ana, "Ana's porch");
    expect((await get("/", admin)).body).not.toContain(`/d/${id}"`); // not theirs: listed in /admin/devices (T10)
    const page = await get(`/d/${id}`, admin);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Unlink device");
    expect((await post(`/d/${id}/settings`, await form(id, admin, { "general.brightness": "55" }), admin)).statusCode).toBe(303);
    expect((await post(`/d/${id}/commands`, { name: "reboot" }, admin)).statusCode).toBe(303);
    expect((await post(`/d/${id}/history/1/restore`, {}, admin)).statusCode).toBe(303);
    expect((await post(`/d/${id}/unlink`, { confirm: "on" }, admin)).statusCode).toBe(303);
    expect(await d.waitForClose()).toMatchObject({ code: 4001 });
    expect((await post(`/d/${id}/remove`, { confirm: "on" }, admin)).statusCode).toBe(303);
    expect(await exists(id)).toBe(false);
  });

  it("R4.4: hardware paired by someone who can't see its old device becomes a new device of theirs", async () => {
    const { d, id, hwId } = await pairAs(ana, "Ana's garage");
    await post(`/d/${id}/settings`, await form(id, ana, { "general.brightness": "21" }), ana);
    await post(`/d/${id}/unlink`, { confirm: "on" }, ana);
    await d.waitForClose();

    const taken = await pairAs(bob, "Bob's garage", hwId);
    expect(taken.id).not.toBe(id);
    expect(await ownerOf(taken.id)).toBe(bob.accountId);
    expect(await exists(id)).toBe(false); // Ana's settings and history don't pass to Bob
    expect((await s.settings.current(taken.id)).version).toBe(0);
    expect((await get(`/d/${id}`, ana)).statusCode).toBe(404);
    taken.d.close();
  });

  it("R4.3: a member pairing an unlinked shared device links it back for its owner", async () => {
    const { d, id, hwId } = await pairAs(ana, "Ana's study");
    await share(id, "bob@example.com");
    await post(`/d/${id}/unlink`, { confirm: "on" }, ana);
    await d.waitForClose();
    const again = await pairAs(bob, "Study", hwId);
    expect(again.id).toBe(id);
    expect(await ownerOf(id)).toBe(ana.accountId);
    again.d.close();
  });

  it("R4.5: config saves, restores and commands record the account and its display name", async () => {
    const { d, id } = await pairAs(ana, "Ana's bedroom");
    await share(id, "bob@example.com");
    await post(`/d/${id}/settings`, await form(id, ana, { "general.brightness": "12" }), ana);
    await post(`/d/${id}/settings`, await form(id, bob, { "general.brightness": "13" }), bob);
    await post(`/d/${id}/history/1/restore`, {}, bob);
    await post(`/d/${id}/commands`, { name: "test_pattern" }, ana);

    const versions = await t.db
      .selectFrom("config_versions")
      .select(["version", "author_id", "author_name"])
      .where("device_id", "=", id)
      .orderBy("version")
      .execute();
    expect(versions).toEqual([
      { version: 1, author_id: ana.accountId, author_name: "Ana" },
      { version: 2, author_id: bob.accountId, author_name: "Bob" },
      { version: 3, author_id: bob.accountId, author_name: "Bob (restored v1)" },
    ]);
    const commands = await t.db.selectFrom("commands").select(["name", "author_id", "created_by"]).where("device_id", "=", id).execute();
    expect(commands).toEqual([{ name: "test_pattern", author_id: ana.accountId, created_by: "Ana" }]);

    // A later name change doesn't rewrite history: it keeps the name it was made under.
    await t.db.updateTable("accounts").set({ display_name: "Ana B." }).where("id", "=", ana.accountId).execute();
    const history = (await get(`/d/${id}/history`, ana)).body;
    expect(history).toContain("Bob (restored v1)");
    expect(history).toContain('class="muted">Ana · ');
    expect(history).not.toContain("Ana B.");
    await t.db.updateTable("accounts").set({ display_name: "Ana" }).where("id", "=", ana.accountId).execute();
    d.close();
  });

  it("009 R4.1, 008: firmware upload, logos and the emulator stay admin-only", async () => {
    for (const url of ["/firmware", "/assets", "/assets/icon/x.png", "/emulator"]) {
      expect((await get(url, ana)).statusCode, url).toBe(404);
      expect((await get(url, admin)).statusCode === 404, url).toBe(url === "/assets/icon/x.png");
    }
    expect((await post("/firmware", {}, ana)).statusCode).toBe(404);
    expect((await post("/assets", {}, ana)).statusCode).toBe(404);
  });
});
