import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeEvent } from "../../src/web/views.js";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { CapturingMailer } from "../../src/mail/mailer.js";
import { createRegistry } from "../../src/screens/registry.js";
import { helloOn } from "../context.js";
import { signInAs, startDb, startServer, stopDb, type Running, type SignedIn, type TestDb } from "../helpers.js";

type Res = Awaited<ReturnType<Running["app"]["inject"]>>;

// 010 T8: sharing a device and device events (R9.1–R9.8, NFR4).
describe("sharing and device events (010 T8)", () => {
  let t: TestDb;
  let s: Running;
  let admin: SignedIn;
  let ana: SignedIn;
  let bob: SignedIn;
  let cleo: SignedIn;
  const mailer = new CapturingMailer();
  const logs: string[] = [];
  const origin = "http://localhost:80";
  let hw = 0;

  const get = (url: string, who: SignedIn | string) => s.app.inject({ url, headers: { cookie: typeof who === "string" ? who : who.cookie } });
  const post = (url: string, data: Record<string, string>, who: SignedIn | string) =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: typeof who === "string" ? who : who.cookie },
    });
  const pairAs = async (who: SignedIn, name: string) => {
    const d = new FakeDevice(s.wsUrl, `7200000000${String(++hw).padStart(2, "0")}`);
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const res = await post("/devices/add", { code, name }, who);
    expect(res.statusCode).toBe(303);
    await d.waitFor("playlist");
    return { d, id: (res.headers.location as string).split("/").pop()! };
  };
  const shares = async (id: string) =>
    (await t.db.selectFrom("device_shares").select("email").where("device_id", "=", id).orderBy("email").execute()).map((r) => r.email);
  const events = (id: string) =>
    t.db.selectFrom("device_events").select(["kind", "actor_id", "actor_name", "detail"]).where("device_id", "=", id).orderBy("id").execute();
  /** The Sharing section of a device page. */
  const sharingOf = (page: Res) => /<section class="card stack" id="sharing">[\s\S]*?<\/section>/.exec(page.body)?.[0] ?? "";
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
    s = await startServer(t.db, {
      commands: { ackTimeoutMs: 500 },
      registry: createRegistry([helloOn]),
      mailer,
      logger: { level: "info", stream: { write: (line: string) => void logs.push(line) } },
    });
    admin = await signInAs(t.db);
    ana = await signInAs(t.db, { name: "Ana", role: "user" });
    bob = await signInAs(t.db, { name: "Bob", role: "user" });
    cleo = await signInAs(t.db, { name: "Cleo", role: "user" });
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("R9.1, R9.4: shared with an existing account, the member sees and edits it but can't unlink, remove or share", async () => {
    const { d, id } = await pairAs(ana, "Kitchen");
    const before = (await get(`/d/${id}`, ana)).body;
    expect(sharingOf({ body: before } as Res)).toContain('action="/d/' + id + '/shares"');

    // The address is normalised (R1.11).
    const res = await post(`/d/${id}/shares`, { email: "  Bob@Example.COM " }, ana);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("Shared with bob@example.com. They'll see it once they sign in with bob@example.com.");
    expect(await shares(id)).toEqual(["bob@example.com"]);

    // Bob: on his dashboard, the page says who shared it, settings save.
    expect((await get("/", bob)).body).toMatch(/Shared with me<\/h2>[\s\S]*Kitchen/);
    const page = await get(`/d/${id}`, bob);
    expect(page.statusCode).toBe(200);
    expect(sharingOf(page)).toContain("Shared with you by <strong>Ana</strong>.");
    expect(sharingOf(page)).toContain("Leave this device");
    expect(page.body).not.toContain(`action="/d/${id}/shares"`);
    expect(page.body).not.toContain("Unlink device");
    expect(page.body).not.toContain("Remove device");
    expect((await post(`/d/${id}/settings`, await form(id, bob, { "general.brightness": "61" }), bob)).statusCode).toBe(303);
    expect((await s.settings.current(id)).doc.general.brightness).toBe(61);
    expect((await post(`/d/${id}/commands`, { name: "test_pattern" }, bob)).statusCode).toBe(303);

    // Owner-only: unlink, remove, share and stop sharing (R9.4).
    for (const [url, body] of [
      ["unlink", { confirm: "on" }],
      ["remove", { confirm: "on" }],
      ["shares", { email: "cleo@example.com" }],
      ["shares/remove", { email: "bob@example.com" }],
    ] as const) {
      const r = await post(`/d/${id}/${url}`, body, bob);
      expect(r.statusCode, url).toBe(403);
      expect(r.body).toContain("Only the owner can do that");
    }
    expect(await shares(id)).toEqual(["bob@example.com"]);
    expect(s.gateway.isOnline(id)).toBe(true);
    d.close();
  });

  it("R6.5: an admin can share another account's device and stop sharing it", async () => {
    const { d, id } = await pairAs(ana, "Porch");
    expect(sharingOf(await get(`/d/${id}`, admin))).toContain("Share with");
    expect((await post(`/d/${id}/shares`, { email: "cleo@example.com" }, admin)).statusCode).toBe(200);
    expect(await shares(id)).toEqual(["cleo@example.com"]);
    expect((await post(`/d/${id}/shares/remove`, { email: "cleo@example.com" }, admin)).statusCode).toBe(303);
    expect(await shares(id)).toEqual([]);
    d.close();
  });

  it("R9.2, R9.3: a share with an unknown address is pending, sends no email, and works once that account is created", async () => {
    const { d, id } = await pairAs(ana, "Hall");
    const mails = mailer.sent.length;
    const res = await post(`/d/${id}/shares`, { email: "dora@example.com" }, ana);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("They'll see it once they sign in with dora@example.com.");
    expect(mailer.sent.length).toBe(mails); // R9.3
    expect(sharingOf(res)).toMatch(/dora@example\.com <span class="muted">· hasn't signed in yet<\/span>/);

    // Dora signs in with the emailed link for the first time: the account is created and
    // the device is hers to see, with no further step (R2.1, R9.2).
    expect((await s.app.inject({ method: "POST", url: "/signin", payload: "email=dora%40example.com&next=%2F", headers: { "content-type": "application/x-www-form-urlencoded", origin } })).statusCode).toBe(200);
    const token = /\/signin\/link\?t=([A-Za-z0-9_-]+)/.exec(mailer.last()!.text)![1]!;
    const used = await s.app.inject({ method: "POST", url: "/signin/link", payload: `t=${token}`, headers: { "content-type": "application/x-www-form-urlencoded", origin } });
    const cookie = `radar_session=${used.cookies.find((c) => c.name === "radar_session")!.value}`;
    expect((await post("/welcome", { name: "Dora", next: "/" }, cookie)).statusCode).toBe(303);
    expect((await get("/", cookie)).body).toMatch(/Shared with me<\/h2>[\s\S]*Hall/);
    expect((await get(`/d/${id}`, cookie)).statusCode).toBe(200);

    // The owner now sees Dora as a member.
    expect(sharingOf(await get(`/d/${id}`, ana))).toMatch(/<strong>Dora<\/strong> <span class="muted">dora@example\.com<\/span>/);
    d.close();
  });

  it("R9.5: the owner sees members and pending shares, and stopping ends access at the next request", async () => {
    const { d, id } = await pairAs(ana, "Study");
    await post(`/d/${id}/shares`, { email: "bob@example.com" }, ana);
    await post(`/d/${id}/shares`, { email: "zed@example.com" }, ana);
    const section = sharingOf(await get(`/d/${id}`, ana));
    // Members by display name and address, then pending shares by address.
    expect(section).toMatch(/<strong>Bob<\/strong> <span class="muted">bob@example\.com<\/span>[\s\S]*zed@example\.com <span class="muted">· hasn't signed in yet/);
    expect(section.match(/Stop sharing/g)).toHaveLength(2);

    expect((await get(`/d/${id}`, bob)).statusCode).toBe(200);
    const res = await post(`/d/${id}/shares/remove`, { email: "bob@example.com" }, ana);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(`/d/${id}#sharing`);
    expect(await shares(id)).toEqual(["zed@example.com"]);
    // Bob's session is unchanged, and the device is gone for him (R4.4).
    expect((await get(`/d/${id}`, bob)).statusCode).toBe(404);
    expect((await get(`/d/${id}/settings`, bob)).statusCode).toBe(404);
    expect((await get("/", bob)).body).not.toContain(`/d/${id}"`);

    // A pending share can be stopped too.
    await post(`/d/${id}/shares/remove`, { email: "zed@example.com" }, ana);
    expect(await shares(id)).toEqual([]);
    expect(sharingOf(await get(`/d/${id}`, ana))).not.toContain("Stop sharing");
    d.close();
  });

  it("R9.6: a member can leave after confirming", async () => {
    const { d, id } = await pairAs(ana, "Attic");
    await post(`/d/${id}/shares`, { email: "bob@example.com" }, ana);

    // Without the confirmation nothing happens.
    const unconfirmed = await post(`/d/${id}/leave`, {}, bob);
    expect(unconfirmed.statusCode).toBe(303);
    expect(unconfirmed.headers.location).toBe(`/d/${id}#sharing`);
    expect(await shares(id)).toEqual(["bob@example.com"]);
    expect(sharingOf(await get(`/d/${id}`, bob))).toMatch(/<input type="checkbox" name="confirm" required> I want to leave Attic/);

    const res = await post(`/d/${id}/leave`, { confirm: "on" }, bob);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/?left=Attic");
    expect((await get("/?left=Attic", bob)).body).toContain("You left Attic.");
    expect(await shares(id)).toEqual([]);
    expect((await get(`/d/${id}`, bob)).statusCode).toBe(404);

    // The owner can't "leave" their own device, and a stranger gets 404.
    expect((await post(`/d/${id}/leave`, { confirm: "on" }, ana)).headers.location).toBe(`/d/${id}#sharing`);
    expect((await post(`/d/${id}/leave`, { confirm: "on" }, cleo)).statusCode).toBe(404);
    expect((await get(`/d/${id}`, ana)).statusCode).toBe(200);
    d.close();
  });

  it("R9.7: sharing with one's own address, the owner's, an existing share or an invalid address is refused and changes nothing", async () => {
    const { d, id } = await pairAs(ana, "Garage");
    await post(`/d/${id}/shares`, { email: "bob@example.com" }, ana);
    const count = (await events(id)).length;

    const cases: [SignedIn, string, string][] = [
      [ana, "ana@example.com", "That&#39;s your own address."],
      [ana, " ANA@example.com", "That&#39;s your own address."],
      [ana, "Bob@example.com", "Already shared with bob@example.com."],
      [admin, "ana@example.com", "ana@example.com owns this device."],
      [ana, "not an address", "Please enter a valid email address."],
    ];
    for (const [who, typed, error] of cases) {
      const res = await post(`/d/${id}/shares`, { email: typed }, who);
      expect(res.statusCode, typed).toBe(400);
      expect(sharingOf(res), typed).toContain(`<p class="error" role="alert">${error}</p>`);
    }
    expect(await shares(id)).toEqual(["bob@example.com"]);
    expect(await events(id)).toHaveLength(count);
    d.close();
  });

  it("R9.8: sharing, stopping and leaving are in the device's history, between settings versions", async () => {
    const { d, id } = await pairAs(ana, "Bedroom");
    await post(`/d/${id}/settings`, await form(id, ana, { "general.brightness": "20" }), ana);
    await post(`/d/${id}/shares`, { email: "bob@example.com" }, ana);
    await post(`/d/${id}/shares`, { email: "erin@example.com" }, ana);
    await post(`/d/${id}/settings`, await form(id, bob, { "general.brightness": "30" }), bob);
    await post(`/d/${id}/shares/remove`, { email: "erin@example.com" }, ana);
    await post(`/d/${id}/leave`, { confirm: "on" }, bob);

    expect(await events(id)).toEqual([
      { kind: "shared", actor_id: ana.accountId, actor_name: "Ana", detail: { email: "bob@example.com", name: "Bob" } },
      { kind: "shared", actor_id: ana.accountId, actor_name: "Ana", detail: { email: "erin@example.com", name: null } },
      { kind: "unshared", actor_id: ana.accountId, actor_name: "Ana", detail: { email: "erin@example.com", name: null } },
      { kind: "left", actor_id: bob.accountId, actor_name: "Bob", detail: { email: "bob@example.com", name: "Bob" } },
    ]);

    const page = (await get(`/d/${id}/history`, ana)).body;
    const order = [
      "Bob left this device",
      "Ana stopped sharing this device with erin@example.com",
      "Version 2 (current)",
      "Ana shared this device with erin@example.com",
      "Ana shared this device with Bob (bob@example.com)",
      "Version 1",
    ].map((text) => page.indexOf(text));
    expect(order.every((i) => i >= 0), String(order)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order); // newest first, in time order
    d.close();
  });

  it("NFR4: a member doesn't see other members' addresses, on the device page or in its history", async () => {
    const { d, id } = await pairAs(ana, "Lounge");
    await post(`/d/${id}/shares`, { email: "bob@example.com" }, ana);
    await post(`/d/${id}/shares`, { email: "cleo@example.com" }, ana);
    await post(`/d/${id}/shares`, { email: "fern@example.com" }, ana); // pending

    for (const url of [`/d/${id}`, `/d/${id}/history`, "/"]) {
      const body = (await get(url, bob)).body;
      expect(body, url).not.toContain("cleo@example.com");
      expect(body, url).not.toContain("fern@example.com");
      expect(body, url).not.toContain("ana@example.com");
    }
    const history = (await get(`/d/${id}/history`, bob)).body;
    expect(history).toContain("Ana shared this device with you");
    expect(history).toContain("Ana shared this device with Cleo");
    expect(history).toContain("Ana shared this device with someone who hasn&#39;t signed in yet");
    // The owner sees the addresses they typed.
    expect((await get(`/d/${id}/history`, ana)).body).toContain("Ana shared this device with fern@example.com");

    // Shared addresses aren't logged (NFR4).
    expect(logs.join("\n")).not.toMatch(/(bob|cleo|dora|fern|zed)@example\.com/);
    d.close();
  });

  it("R7.4, R9.8: event lines, by viewer", () => {
    const t0 = new Date();
    const shared = { kind: "shared", t: t0, actorName: "Ana", detail: { email: "bob@example.com", name: null } } as const;
    const owner = { canManage: true, email: "ana@example.com" };
    const member = { canManage: false, email: "cleo@example.com" };
    expect(describeEvent(shared, owner, () => null)).toBe("Ana shared this device with bob@example.com");
    expect(describeEvent(shared, owner, () => "Bob")).toBe("Ana shared this device with Bob (bob@example.com)");
    expect(describeEvent(shared, member, () => "Bob")).toBe("Ana shared this device with Bob");
    expect(describeEvent(shared, member, () => null)).toBe("Ana shared this device with someone who hasn't signed in yet");
    expect(describeEvent(shared, { canManage: false, email: "bob@example.com" }, () => "Bob")).toBe("Ana shared this device with you");
    expect(describeEvent({ ...shared, kind: "unshared" }, owner, () => null)).toBe("Ana stopped sharing this device with bob@example.com");
    expect(describeEvent({ ...shared, kind: "left", actorName: "Bob" }, owner, () => null)).toBe("Bob left this device");
    expect(describeEvent({ kind: "moved", t: t0, actorName: "Owner", detail: { from: "Ana", to: "Bob" } }, member, () => null)).toBe(
      "Owner moved this device from Ana to Bob",
    );
  });
});
