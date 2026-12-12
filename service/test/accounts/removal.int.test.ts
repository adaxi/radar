import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { SignInLinks } from "../../src/accounts/links.js";
import { createRegistry } from "../../src/screens/registry.js";
import { helloOn } from "../context.js";
import { signInAs, startDb, startServer, stopDb, type Running, type SignedIn, type TestDb } from "../helpers.js";

// 010 T9: the account page and removing an account (R5.1–R5.4, R2.2).
describe("account page and removal (010 T9)", () => {
  let t: TestDb;
  let s: Running;
  let admin: SignedIn;
  const origin = "http://localhost:80";
  let hw = 0;

  const get = (url: string, who: SignedIn | string) => s.app.inject({ url, headers: { cookie: typeof who === "string" ? who : who.cookie } });
  const post = (url: string, data: Record<string, string>, who?: SignedIn | string) =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin,
        ...(who ? { cookie: typeof who === "string" ? who : who.cookie } : {}),
      },
    });
  const pairAs = async (who: SignedIn, name: string) => {
    const d = new FakeDevice(s.wsUrl, `7300000000${String(++hw).padStart(2, "0")}`);
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const res = await post("/devices/add", { code, name }, who);
    expect(res.statusCode).toBe(303);
    await d.waitFor("playlist");
    return { d, id: (res.headers.location as string).split("/").pop()!, code };
  };
  const share = (id: string, email: string) => t.db.insertInto("device_shares").values({ device_id: id, email, created_by: "test" }).execute();
  const exists = async (table: "accounts" | "devices", id: string) =>
    (await t.db.selectFrom(table).select("id").where("id", "=", id).executeTakeFirst()) !== undefined;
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
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("R2.2: every page links to the account page, which shows the address and changes the name", async () => {
    const eve = await signInAs(t.db, { name: "Eve", role: "user" });
    expect((await get("/", eve)).body).toContain('<a href="/account">Account</a>');
    const page = await get("/account", eve);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Signed in as <strong>eve@example.com</strong>");
    expect(page.body).toContain('name="name" maxlength="64" required autocomplete="nickname" value="Eve"');
    expect(page.body).toContain('action="/signout"');
    expect(page.body).toContain("Remove my account");
    expect(page.body).toContain('href="/account/remove"');

    const bad = await post("/account/name", { name: "   " }, eve);
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("Please enter a name of 1 to 64 characters.");

    const res = await post("/account/name", { name: "  Eve   Smith " }, eve);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/account?saved=1");
    const after = await get("/account?saved=1", eve);
    expect(after.body).toContain("Name saved.");
    expect(after.body).toContain('value="Eve Smith"');
    expect((await get("/account", "radar_session=nope")).headers.location).toBe("/signin?next=%2Faccount");
  });

  it("R5.1: the confirmation counts the devices that go and names the members who lose access", async () => {
    const fay = await signInAs(t.db, { name: "Fay", role: "user" });
    await signInAs(t.db, { name: "Gus", role: "user" });
    const kitchen = await pairAs(fay, "Fay's kitchen");
    const hall = await pairAs(fay, "Fay's hall");
    await share(kitchen.id, "gus@example.com");
    await share(kitchen.id, "pending@example.com");

    const page = await get("/account/remove", fay);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("<strong>2 devices</strong> will be removed with your account");
    const kitchenItem = /<li><strong>Fay&#39;s kitchen<\/strong>[\s\S]*?<\/ul><\/li>/.exec(page.body)?.[0] ?? "";
    expect(kitchenItem).toContain("These people lose access to it:");
    expect(kitchenItem).toContain("<strong>Gus</strong> <span class=\"muted\">gus@example.com</span>");
    expect(kitchenItem).toContain("pending@example.com <span class=\"muted\">· hasn't signed in yet</span>");
    expect(page.body).toContain("<li><strong>Fay&#39;s hall</strong> <span class=\"muted\">· not shared</span></li>");
    expect(page.body).toContain('<input type="checkbox" name="confirm" required> I want to remove my account and its 2 devices');

    // Without the ticked confirmation nothing happens.
    const unconfirmed = await post("/account/remove", {}, fay);
    expect(unconfirmed.statusCode).toBe(303);
    expect(unconfirmed.headers.location).toBe("/account/remove");
    expect(await exists("accounts", fay.accountId)).toBe(true);
    expect(await exists("devices", kitchen.id)).toBe(true);
    kitchen.d.close();
    hall.d.close();
  });

  it("R5.2: removal removes owned devices (a connected one falls back to pairing), shares, links and every session", async () => {
    const ana = await signInAs(t.db, { name: "Ana", role: "user" });
    const anaPhone = await signInAs(t.db, { name: "Ana", email: "ana@example.com" });
    const bob = await signInAs(t.db, { name: "Bob", role: "user" });
    const owned = await pairAs(ana, "Ana's kitchen");
    const bobs = await pairAs(bob, "Bob's den");
    await share(owned.id, "bob@example.com");
    await share(bobs.id, "ana@example.com");
    const link = await new SignInLinks(t.db).issue("ana@example.com", "/");
    expect((await get("/", ana)).body).toMatch(/Shared with me<\/h2>[\s\S]*Bob&#39;s den/);

    const res = await post("/account/remove", { confirm: "on" }, ana);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("Your account was removed");
    expect(res.headers["set-cookie"]).toMatch(/radar_session=;/);

    // The owned device: gone, its socket closed; reconnecting with its old token it gets
    // a new pairing code (007 R3.7).
    expect(await exists("devices", owned.id)).toBe(false);
    expect(await owned.d.waitForClose()).toMatchObject({ code: 4001 });
    await owned.d.connect();
    owned.d.hello();
    await owned.d.waitFor("auth.invalid");
    expect((await owned.d.waitFor("pair.code", (m) => m.code !== owned.code)).code).toBeTruthy();
    expect(await t.db.selectFrom("device_shares").select("email").where("device_id", "=", owned.id).execute()).toEqual([]);

    // Off Bob's device; Bob's device stays.
    expect(await t.db.selectFrom("device_shares").select("device_id").where("email", "=", "ana@example.com").execute()).toEqual([]);
    expect(await exists("devices", bobs.id)).toBe(true);
    expect(s.gateway.isOnline(bobs.id)).toBe(true);

    // Account, sessions and unused sign-in link gone: the link doesn't bring the account back.
    expect(await exists("accounts", ana.accountId)).toBe(false);
    expect(await t.db.selectFrom("sessions").select("id_hash").where("account_id", "=", ana.accountId).execute()).toEqual([]);
    expect(await t.db.selectFrom("sign_in_links").select("email").where("email", "=", "ana@example.com").execute()).toEqual([]);
    for (const who of [ana, anaPhone]) {
      const home = await get("/", who);
      expect(home.statusCode).toBe(302);
      expect(home.headers.location).toBe("/signin?next=%2F");
    }
    expect((await post("/signin/link", { t: link })).statusCode).toBe(410);
    expect(await t.db.selectFrom("accounts").select("id").where("email", "=", "ana@example.com").execute()).toEqual([]);
    owned.d.close();
    bobs.d.close();
  });

  it("R5.3: changes the removed account made on another account's device keep its name", async () => {
    const cleo = await signInAs(t.db, { name: "Cleo", role: "user" });
    const dan = await signInAs(t.db, { name: "Dan", role: "user" });
    const { d, id } = await pairAs(dan, "Dan's study");
    await share(id, "cleo@example.com");
    expect((await post(`/d/${id}/settings`, await form(id, cleo, { "general.brightness": "37" }), cleo)).statusCode).toBe(303);
    expect((await post(`/d/${id}/commands`, { name: "test_pattern" }, cleo)).statusCode).toBe(303);
    expect((await post(`/d/${id}/leave`, { confirm: "on" }, cleo)).statusCode).toBe(303);
    await share(id, "cleo@example.com");

    expect((await post("/account/remove", { confirm: "on" }, cleo)).statusCode).toBe(200);
    expect(await exists("accounts", cleo.accountId)).toBe(false);

    const version = await t.db.selectFrom("config_versions").select(["author_id", "author_name"]).where("device_id", "=", id).orderBy("version", "desc").executeTakeFirstOrThrow();
    expect(version).toEqual({ author_id: null, author_name: "Cleo" });
    const command = await t.db.selectFrom("commands").select(["author_id", "created_by"]).where("device_id", "=", id).where("name", "=", "test_pattern").executeTakeFirstOrThrow();
    expect(command).toEqual({ author_id: null, created_by: "Cleo" });
    const event = await t.db.selectFrom("device_events").select(["actor_id", "actor_name"]).where("device_id", "=", id).where("kind", "=", "left").executeTakeFirstOrThrow();
    expect(event).toEqual({ actor_id: null, actor_name: "Cleo" });

    const history = await get(`/d/${id}/history`, dan);
    expect(history.statusCode).toBe(200);
    expect(history.body).toContain("Cleo");
    expect((await get(`/d/${id}`, dan)).body).toContain("Cleo"); // the command list
    expect((await s.settings.current(id)).doc.general.brightness).toBe(37);
    d.close();
  });

  it("R5.4: an admin has no remove button and the routes refuse", async () => {
    const page = await get("/account", admin);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Admins can&#39;t remove their own account. Ask another admin to make you a user first.");
    expect(page.body).not.toContain('href="/account/remove"');
    expect(page.body).not.toContain('action="/account/remove"');

    for (const res of [await get("/account/remove", admin), await post("/account/remove", { confirm: "on" }, admin)]) {
      expect(res.statusCode).toBe(403);
      expect(res.body).toContain("Admins can&#39;t remove their own account.");
    }
    expect(await exists("accounts", admin.accountId)).toBe(true);
    expect((await get("/account", admin)).statusCode).toBe(200);

    // Once made a user (by another admin, T10), the same account can remove itself.
    const second = await signInAs(t.db, { name: "Hal", role: "admin" });
    await t.db.updateTable("accounts").set({ role: "user" }).where("id", "=", second.accountId).execute();
    expect((await get("/account", second)).body).toContain('href="/account/remove"');
    expect((await post("/account/remove", { confirm: "on" }, second)).statusCode).toBe(200);
    expect(await exists("accounts", second.accountId)).toBe(false);
  });
});
