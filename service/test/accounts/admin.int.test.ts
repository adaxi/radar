import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AccountStore } from "../../src/accounts/accounts.js";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { utcMonth } from "../../src/mail/budget.js";
import { createRegistry } from "../../src/screens/registry.js";
import { helloOn } from "../context.js";
import { routesUnder, signInAs, startDb, startServer, stopDb, type Running, type SignedIn, type TestDb } from "../helpers.js";

/** Every route under /admin, with a request that would change something if it got through. */
const ADMIN_ROUTES: { method: "GET" | "POST"; url: string; body?: Record<string, string> }[] = [
  { method: "GET", url: "/admin/accounts" },
  { method: "GET", url: "/admin/accounts/:id" },
  { method: "POST", url: "/admin/accounts/:id/role", body: { role: "user" } },
  { method: "GET", url: "/admin/accounts/:id/remove" },
  { method: "POST", url: "/admin/accounts/:id/remove", body: { confirm: "on" } },
  { method: "GET", url: "/admin/devices" },
];

// 010 T10: admin pages (R3.3, R6.1–R6.4, R7.1–R7.4, R10.6), and the device events written
// when an account with shares is removed (R9.8, closing a gap left by T9).
describe("admin pages (010 T10)", () => {
  let t: TestDb;
  let s: Running;
  let admin: SignedIn;
  let store: AccountStore;
  const origin = "http://localhost:80";
  let hw = 0;

  const get = (url: string, who: SignedIn | string) => s.app.inject({ url, headers: { cookie: typeof who === "string" ? who : who.cookie } });
  const post = (url: string, data: Record<string, string>, who: SignedIn) =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: who.cookie },
    });
  const pairAs = async (who: SignedIn, name: string) => {
    const d = new FakeDevice(s.wsUrl, `7400000000${String(++hw).padStart(2, "0")}`);
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const res = await post("/devices/add", { code, name }, who);
    expect(res.statusCode).toBe(303);
    await d.waitFor("playlist");
    return { d, id: (res.headers.location as string).split("/").pop()! };
  };
  const share = (id: string, email: string) => t.db.insertInto("device_shares").values({ device_id: id, email, created_by: "test" }).execute();
  const exists = async (table: "accounts" | "devices", id: string) =>
    (await t.db.selectFrom(table).select("id").where("id", "=", id).executeTakeFirst()) !== undefined;
  const roleOf = async (id: string) => (await t.db.selectFrom("accounts").select("role").where("id", "=", id).executeTakeFirst())?.role;
  const admins = async () => (await t.db.selectFrom("accounts").select("id").where("role", "=", "admin").execute()).map((r) => r.id);
  /** Only these accounts are admins. */
  const onlyAdmins = async (...ids: string[]) => {
    await t.db.updateTable("accounts").set({ role: "user" }).execute();
    await t.db.updateTable("accounts").set({ role: "admin" }).where("id", "in", ids).execute();
  };
  const events = async (deviceId: string) =>
    (
      await t.db.selectFrom("device_events").select(["kind", "actor_id", "actor_name", "detail"]).where("device_id", "=", deviceId).orderBy("id").execute()
    ).map((e) => ({ ...e, detail: typeof e.detail === "string" ? JSON.parse(e.detail) : e.detail }));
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

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { commands: { ackTimeoutMs: 500 }, registry: createRegistry([helloOn]) });
    admin = await signInAs(t.db);
    store = new AccountStore(t.db, []);
  });
  // Tests that change roles leave the default admin as the only one again.
  beforeEach(async () => {
    if (admin) await onlyAdmins(admin.accountId);
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("R6.1, R10.6: the account list has every column, newest sign-in first, and this month's email count", async () => {
    const day = 24 * 3600_000;
    const ida = await signInAs(t.db, { name: "Ida", role: "user" });
    const jon = await signInAs(t.db, { name: "Jon", role: "user" });
    const kim = await signInAs(t.db, { name: "Kim", email: "kim@example.com", role: "user" });
    await t.db.updateTable("accounts").set({ display_name: null }).where("id", "=", kim.accountId).execute();
    await t.db.updateTable("accounts").set({ last_sign_in_at: new Date(Date.now() - 3 * day) }).where("id", "=", ida.accountId).execute();
    await t.db.updateTable("accounts").set({ last_sign_in_at: new Date(Date.now() - 2 * 3600_000) }).where("id", "=", jon.accountId).execute();
    await t.db.updateTable("accounts").set({ last_sign_in_at: new Date() }).where("id", "=", admin.accountId).execute();
    const one = await pairAs(ida, "Ida's hall");
    const two = await pairAs(ida, "Ida's den");
    await share(one.id, "jon@example.com");
    await share(two.id, "jon@example.com");
    await t.db.insertInto("mail_counts").values({ month: utcMonth(Date.now()), sent: 37 }).execute();

    const page = await get("/admin/accounts", admin);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<a href="/admin/accounts" aria-current="page">Accounts</a>'); // nav (R6.1)
    expect(page.body).toContain("Sign-in emails this month: <strong>37 of 200</strong>"); // R10.6
    expect(page.body).toContain(
      "<th scope=\"col\">Email</th><th scope=\"col\">Name</th><th scope=\"col\">Role</th><th scope=\"col\">Owns</th><th scope=\"col\">Shared with them</th><th scope=\"col\">Created</th><th scope=\"col\">Last sign-in</th>",
    );
    const row = (email: string) => new RegExp(`<tr><td><a href="/admin/accounts/acc_[^"]+">${email}</a></td>.*?</tr>`).exec(page.body)?.[0] ?? "";
    expect(row("ida@example.com")).toMatch(/<td>Ida<\/td><td>user<\/td><td>2<\/td><td>0<\/td><td>\d{4}-\d{2}-\d{2}<\/td><td>3 d ago<\/td>/);
    expect(row("jon@example.com")).toMatch(/<td>Jon<\/td><td>user<\/td><td>0<\/td><td>2<\/td><td>\d{4}-\d{2}-\d{2}<\/td><td>2 h ago<\/td>/);
    expect(row("kim@example.com")).toContain("No name yet");
    expect(row("kim@example.com")).toMatch(/<td>never<\/td><\/tr>$/);
    expect(row("owner@example.com")).toContain("<td>Owner</td><td>admin</td>");
    const order = ["owner@example.com", "jon@example.com", "ida@example.com", "kim@example.com"].map((e) => page.body.indexOf(`>${e}</a>`));
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    // A user has no Accounts link.
    expect((await get("/", ida)).body).not.toContain('href="/admin/accounts"');
    one.d.close();
    two.d.close();
  });

  it("R6.2: an account's page shows the devices it owns and the ones it is a member of", async () => {
    const lea = await signInAs(t.db, { name: "Lea", role: "user" });
    const max = await signInAs(t.db, { name: "Max", role: "user" });
    const own = await pairAs(lea, "Lea's attic");
    const other = await pairAs(max, "Max's garage");
    await share(other.id, "lea@example.com");

    const page = await get(`/admin/accounts/${lea.accountId}`, admin);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("<dt>Email</dt><dd>lea@example.com</dd>");
    expect(page.body).toMatch(new RegExp(`Owns</h2>[\\s\\S]*href="/d/${own.id}"[\\s\\S]*Member of</h2>[\\s\\S]*href="/d/${other.id}"`));
    expect(page.body).toContain("Lea&#39;s attic");
    expect(page.body).toContain("Max&#39;s garage");
    expect(page.body).toContain(`href="/admin/accounts/${lea.accountId}/remove"`);
    expect((await get("/admin/accounts/acc_nobody", admin)).statusCode).toBe(404);
    own.d.close();
    other.d.close();
  });

  it("R6.3, R3.4: an admin switches another account between user and admin, effective at its next request", async () => {
    const ned = await signInAs(t.db, { name: "Ned", role: "user" });
    expect((await get("/admin/accounts", ned)).statusCode).toBe(404);
    const page = await get(`/admin/accounts/${ned.accountId}`, admin);
    expect(page.body).toContain('<input type="hidden" name="role" value="admin">');
    expect(page.body).toContain("Make admin");

    const res = await post(`/admin/accounts/${ned.accountId}/role`, { role: "admin" }, admin);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(`/admin/accounts/${ned.accountId}?role=1#role`);
    expect(await roleOf(ned.accountId)).toBe("admin");
    expect((await get("/admin/accounts", ned)).statusCode).toBe(200);
    expect((await get(`/admin/accounts/${ned.accountId}?role=1`, admin)).body).toContain("Role changed.");

    expect((await post(`/admin/accounts/${ned.accountId}/role`, { role: "user" }, admin)).statusCode).toBe(303);
    expect(await roleOf(ned.accountId)).toBe("user");
    expect((await get("/admin/accounts", ned)).statusCode).toBe(404);

    // An admin can make themselves a user while another admin remains; the admin pages go with it.
    const ora = await signInAs(t.db, { name: "Ora", role: "admin" });
    const self = await post(`/admin/accounts/${ora.accountId}/role`, { role: "user" }, ora);
    expect(self.statusCode).toBe(303);
    expect(self.headers.location).toBe("/");
    expect(await roleOf(ora.accountId)).toBe("user");
    expect((await get("/admin/accounts", ora)).statusCode).toBe(404);
  });

  it("R3.3: demoting or removing the last admin is refused and changes nothing", async () => {
    const { d, id } = await pairAs(admin, "Owner's office");
    expect(await admins()).toEqual([admin.accountId]);

    // Demoting oneself as the last admin.
    const page = await get(`/admin/accounts/${admin.accountId}`, admin);
    expect(page.body).toContain("You'll lose the admin pages straight away.");
    expect(page.body).not.toContain(`/admin/accounts/${admin.accountId}/remove`); // R5.4
    const res = await post(`/admin/accounts/${admin.accountId}/role`, { role: "user" }, admin);
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain("radar needs at least one admin.");
    expect(await roleOf(admin.accountId)).toBe("admin");

    // Removing the last admin: refused before any of its devices goes.
    expect(await store.remove(admin.accountId, s.gateway)).toEqual({ ok: false, reason: "last-admin" });
    expect(await store.setRole(admin.accountId, "user")).toEqual({ ok: false, reason: "last-admin" });
    expect(await exists("accounts", admin.accountId)).toBe(true);
    expect(await roleOf(admin.accountId)).toBe("admin");
    expect(await exists("devices", id)).toBe(true);
    expect(s.gateway.isOnline(id)).toBe(true);
    expect(d.closed).toBeUndefined();

    // An admin removing their own account is refused too (R5.4).
    expect((await get(`/admin/accounts/${admin.accountId}/remove`, admin)).statusCode).toBe(403);
    expect((await post(`/admin/accounts/${admin.accountId}/remove`, { confirm: "on" }, admin)).statusCode).toBe(403);
    expect(await exists("accounts", admin.accountId)).toBe(true);
    d.close();
  });

  it("R3.3: two admins demoting each other at the same moment leave one admin", async () => {
    const pia = await signInAs(t.db, { name: "Pia", role: "admin" });
    const quy = await signInAs(t.db, { name: "Quy", role: "admin" });
    for (let round = 0; round < 5; round++) {
      // Through the store: both transactions start together; the row locks order them.
      await onlyAdmins(pia.accountId, quy.accountId);
      const results = await Promise.all([store.setRole(pia.accountId, "user"), store.setRole(quy.accountId, "user")]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "last-admin" }]);
      expect(await admins()).toHaveLength(1);

      // Through the pages: each demotes the other.
      await onlyAdmins(pia.accountId, quy.accountId);
      const pages = await Promise.all([
        post(`/admin/accounts/${quy.accountId}/role`, { role: "user" }, pia),
        post(`/admin/accounts/${pia.accountId}/role`, { role: "user" }, quy),
      ]);
      const codes = pages.map((p) => p.statusCode).sort();
      // The loser is refused by the guard (409) or, if the winner committed before its
      // request was checked, is no longer an admin (404). Never two demotions.
      expect(codes.filter((c) => c === 303)).toHaveLength(1);
      expect([404, 409]).toContain(codes.find((c) => c !== 303));
      expect(await admins()).toHaveLength(1);
    }
    // Removal races with a demotion the same way.
    await onlyAdmins(pia.accountId, quy.accountId);
    const [removed, demoted] = await Promise.all([store.remove(pia.accountId, s.gateway, { id: quy.accountId, name: "Quy" }), store.setRole(quy.accountId, "user")]);
    expect([removed.ok, demoted.ok].filter(Boolean)).toHaveLength(1);
    expect(await admins()).toHaveLength(1);
  });

  it("R6.4, R9.8: an admin removes another account and its devices; its shares end with an event", async () => {
    const uma = await signInAs(t.db, { name: "Uma", role: "user" });
    const umaPhone = await signInAs(t.db, { name: "Uma" });
    const vic = await signInAs(t.db, { name: "Vic", role: "user" });
    const owned = await pairAs(uma, "Uma's kitchen");
    const vics = await pairAs(vic, "Vic's lounge");
    await share(owned.id, "vic@example.com");
    await share(vics.id, "uma@example.com");

    const confirm = await get(`/admin/accounts/${uma.accountId}/remove`, admin);
    expect(confirm.statusCode).toBe(200);
    expect(confirm.body).toContain("<strong>1 device</strong> will be removed with the account");
    expect(confirm.body).toContain("<strong>Vic</strong> <span class=\"muted\">vic@example.com</span>");
    expect(confirm.body).toContain("They'll also lose access to the device shared with them.");
    expect(confirm.body).toContain(`<input type="checkbox" name="confirm" required> I want to remove Uma's account and its device`);

    // Without the ticked box nothing happens.
    const unconfirmed = await post(`/admin/accounts/${uma.accountId}/remove`, {}, admin);
    expect(unconfirmed.headers.location).toBe(`/admin/accounts/${uma.accountId}/remove`);
    expect(await exists("accounts", uma.accountId)).toBe(true);

    const res = await post(`/admin/accounts/${uma.accountId}/remove`, { confirm: "on" }, admin);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/admin/accounts?removed=1");
    expect((await get("/admin/accounts?removed=1", admin)).body).toContain("Account removed.");

    // As R5.2: the device is gone and the panel goes back to pairing; account and sessions gone.
    expect(await exists("devices", owned.id)).toBe(false);
    expect(await owned.d.waitForClose()).toMatchObject({ code: 4001 });
    expect(await exists("accounts", uma.accountId)).toBe(false);
    for (const who of [uma, umaPhone]) expect((await get("/", who)).statusCode).toBe(302);

    // Off Vic's device, which stays, with an event naming the admin (R9.8).
    expect(await t.db.selectFrom("device_shares").select("email").where("email", "=", "uma@example.com").execute()).toEqual([]);
    expect(s.gateway.isOnline(vics.id)).toBe(true);
    expect((await events(vics.id)).at(-1)).toEqual({
      kind: "unshared",
      actor_id: admin.accountId,
      actor_name: "Owner",
      detail: { email: "uma@example.com", name: "Uma" },
    });
    expect((await get(`/d/${vics.id}/history`, vic)).body).toContain("Owner stopped sharing this device with Uma (uma@example.com)");

    // Another admin (not the last) can be removed too.
    const wes = await signInAs(t.db, { name: "Wes", role: "admin" });
    expect((await post(`/admin/accounts/${wes.accountId}/remove`, { confirm: "on" }, admin)).statusCode).toBe(303);
    expect(await exists("accounts", wes.accountId)).toBe(false);
    expect(await admins()).toEqual([admin.accountId]);
    owned.d.close();
    vics.d.close();
  });

  it("R9.8: an account removing itself leaves the devices shared with it, in their history", async () => {
    const xia = await signInAs(t.db, { name: "Xia", role: "user" });
    const yan = await signInAs(t.db, { name: "Yan", role: "user" });
    const { d, id } = await pairAs(yan, "Yan's study");
    await share(id, "xia@example.com");

    expect((await post("/account/remove", { confirm: "on" }, xia)).statusCode).toBe(200);
    // actor_id becomes NULL with the account (R5.3); the name stays.
    expect((await events(id)).at(-1)).toEqual({ kind: "left", actor_id: null, actor_name: "Xia", detail: { email: "xia@example.com", name: "Xia" } });
    expect((await get(`/d/${id}/history`, yan)).body).toContain("Xia left this device");
    d.close();
  });

  it("R7.1: the devices list shows every device with its owner and members", async () => {
    const zed = await signInAs(t.db, { name: "Zed", role: "user" });
    await signInAs(t.db, { name: "Amy", role: "user" });
    const { d, id } = await pairAs(zed, "Zed's loft");
    await share(id, "amy@example.com");
    await share(id, "later@example.com");

    const page = await get("/admin/devices", admin);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<a href="/admin/devices" aria-current="true">Devices</a>');
    const block = new RegExp(`href="/d/${id}"[\\s\\S]*?</p>`).exec(page.body)?.[0] ?? "";
    expect(block).toContain("Zed&#39;s loft");
    expect(block).toContain('<span class="dot on"');
    expect(block).toContain(`Owner: <a href="/admin/accounts/${zed.accountId}">Zed</a> zed@example.com`);
    expect(block).toContain("Members: Amy (amy@example.com), later@example.com (hasn't signed in yet)");
    // Every device, not only the admin's own.
    for (const device of await t.db.selectFrom("devices").select("id").execute()) expect(page.body).toContain(`href="/d/${device.id}"`);
    expect((await get("/", admin)).body).toContain('href="/admin/devices"');
    d.close();
  });

  it("R7.2–R7.4: moving a device keeps its config and connection, drops the new owner's share and writes an event", async () => {
    const ann = await signInAs(t.db, { name: "Ann", role: "user" });
    const ben = await signInAs(t.db, { name: "Ben", role: "user" });
    const cat = await signInAs(t.db, { name: "Cat", role: "user" });
    const { d, id } = await pairAs(ann, "Ann's hall");
    expect((await post(`/d/${id}/settings`, await form(id, ann, { "general.brightness": "41" }), ann)).statusCode).toBe(303);
    await d.waitFor("config", (m) => m.version === 1);
    await share(id, "ben@example.com");
    await share(id, "cat@example.com");

    // Admins see the Owner section; owners and members don't, and can't use the route.
    const page = await get(`/d/${id}`, admin);
    expect(page.body).toContain("Owned by <strong>Ann</strong>");
    expect(page.body).toContain(`<option value="${ann.accountId}" selected>Ann (ann@example.com)</option>`);
    expect(page.body).toContain(`<option value="${ben.accountId}">Ben (ben@example.com)</option>`);
    expect((await get(`/d/${id}`, ann)).body).not.toContain('action="/d/' + id + '/owner"');
    for (const who of [ann, ben]) expect((await post(`/d/${id}/owner`, { owner: who.accountId }, who)).statusCode).toBe(404);
    expect((await t.db.selectFrom("devices").select("owner_id").where("id", "=", id).executeTakeFirstOrThrow()).owner_id).toBe(ann.accountId);

    const res = await post(`/d/${id}/owner`, { owner: ben.accountId }, admin);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("Moved to Ben.");
    expect(res.body).toContain("Owned by <strong>Ben</strong>");

    // R7.2: Ben owns it and is no longer a member; Cat keeps access; Ann has none.
    expect((await t.db.selectFrom("devices").select("owner_id").where("id", "=", id).executeTakeFirstOrThrow()).owner_id).toBe(ben.accountId);
    expect((await t.db.selectFrom("device_shares").select("email").where("device_id", "=", id).execute()).map((r) => r.email)).toEqual(["cat@example.com"]);
    expect((await get(`/d/${id}`, ben)).body).toContain("Unlink device");
    expect((await get(`/d/${id}`, cat)).statusCode).toBe(200);
    expect((await get(`/d/${id}`, ann)).statusCode).toBe(404);

    // R7.3: same config, still connected, and the connection still carries changes.
    expect(d.closed).toBeUndefined();
    expect(s.gateway.isOnline(id)).toBe(true);
    const current = await s.settings.current(id);
    expect(current.version).toBe(1);
    expect(current.doc.general.brightness).toBe(41);
    expect((await post(`/d/${id}/settings`, await form(id, ben, { "general.brightness": "42" }), ben)).statusCode).toBe(303);
    expect((await d.waitFor("config", (m) => m.version === 2)).doc).toMatchObject({ brightness: 42 });

    // R7.4: who moved it, from whom, to whom, when.
    const moved = await t.db.selectFrom("device_events").select(["kind", "actor_id", "actor_name", "detail", "t"]).where("device_id", "=", id).where("kind", "=", "moved").executeTakeFirstOrThrow();
    expect({ ...moved, detail: typeof moved.detail === "string" ? JSON.parse(moved.detail) : moved.detail, t: undefined }).toEqual({
      kind: "moved",
      actor_id: admin.accountId,
      actor_name: "Owner",
      detail: { from: "Ann", to: "Ben" },
      t: undefined,
    });
    expect(Math.abs(moved.t.getTime() - Date.now())).toBeLessThan(60_000);
    expect((await get(`/d/${id}/history`, cat)).body).toContain("Owner moved this device from Ann to Ben");

    // Moving to the current owner or an unknown account changes nothing.
    const again = await post(`/d/${id}/owner`, { owner: ben.accountId }, admin);
    expect(again.statusCode).toBe(400);
    expect(again.body).toContain("Ben already owns it.");
    expect((await post(`/d/${id}/owner`, { owner: "acc_nobody" }, admin)).statusCode).toBe(400);
    expect((await events(id)).filter((e) => e.kind === "moved")).toHaveLength(1);

    // An admin can make themselves the owner.
    expect((await post(`/d/${id}/owner`, { owner: admin.accountId }, admin)).statusCode).toBe(200);
    expect((await get("/", admin)).body).toContain(`href="/d/${id}"`);
    d.close();
  });

  it("a user gets 404 on every /admin route and nothing changes; signed out goes to sign-in", async () => {
    const user = await signInAs(t.db, { name: "Dot", role: "user" });
    const victim = await signInAs(t.db, { name: "Eli", role: "user" });
    expect(new Set(routesUnder(s.app.printRoutes({ commonPrefix: false }), "/admin"))).toEqual(new Set(ADMIN_ROUTES.map((r) => r.url)));
    for (const r of ADMIN_ROUTES) {
      const url = r.url.replace(":id", victim.accountId);
      const res = r.method === "GET" ? await get(url, user) : await post(url, r.body ?? {}, user);
      expect(res.statusCode, `${r.method} ${url}`).toBe(404);
      expect(res.body, `${r.method} ${url}`).not.toContain("eli@example.com");
      const out = r.method === "GET" ? await get(url, "radar_session=nope") : undefined;
      if (out) expect(out.headers.location, url).toBe(`/signin?next=${encodeURIComponent(url)}`);
    }
    // The user can't promote themselves either.
    expect((await post(`/admin/accounts/${user.accountId}/role`, { role: "admin" }, user)).statusCode).toBe(404);
    expect(await roleOf(user.accountId)).toBe("user");
    expect(await roleOf(victim.accountId)).toBe("user");
    expect(await exists("accounts", victim.accountId)).toBe(true);
    expect((await get("/", user)).body).not.toContain('aria-label="Sections"');
  });
});
