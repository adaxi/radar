import WebSocket from "ws";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R3.3–R3.6 and the device side of 005 R4.2/R4.4 (arch §6, D8).
describe("device gateway and pairing", () => {
  let t: TestDb;
  let s: Running;
  const devices: FakeDevice[] = [];
  const device = (hwId?: string) => {
    const d = new FakeDevice(s.wsUrl, hwId);
    devices.push(d);
    return d;
  };

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { gateway: { pairingTtlMs: 300, helloTimeoutMs: 500, maxPairing: 3 } });
  });
  afterEach(() => devices.splice(0).forEach((d) => d.close()));
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("gives an unpaired device a pairing code", async () => {
    const d = device("000000000001");
    await d.connect();
    d.hello();
    const msg = await d.waitFor("pair.code");
    expect(msg.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(msg.expires_at).toBeGreaterThan(Date.now());
  });

  it("replaces an expired code with a new one while the device stays connected", async () => {
    const d = device("000000000002");
    await d.connect();
    d.hello();
    const first = await d.waitFor("pair.code");
    const second = await d.waitFor("pair.code", (m) => m.code !== first.code, 2000);
    expect(second.expires_at).toBeGreaterThan(first.expires_at);
    expect(await s.gateway.claim(first.code, "Old code")).toBeNull();
  });

  it("links the device when the code is claimed, and accepts its token on reconnect", async () => {
    const d = device("000000000003");
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const id = await s.gateway.claim(code.toLowerCase(), "Living room");
    expect(id).toMatch(/^dev_/);
    const ok = await d.waitFor("pair.ok");
    expect(ok.device_id).toBe(id);
    await d.waitFor("hello.ok");
    expect(s.gateway.isOnline(id!)).toBe(true);

    d.close();
    await d.waitForClose();
    const again = device("000000000003");
    await again.connect(ok.token);
    again.hello();
    expect((await again.waitFor("hello.ok")).device_id).toBe(id);
    expect(again.messages.some((m) => m.type === "pair.code")).toBe(false);
  });

  it("sends a revoked device back to pairing", async () => {
    const d = device("000000000004");
    await d.connect();
    d.hello();
    const id = (await s.gateway.claim((await d.waitFor("pair.code")).code, "Kitchen"))!;
    const { token } = await d.waitFor("pair.ok");

    await s.gateway.revoke(id);
    expect((await d.waitForClose()).code).toBe(4001);

    const again = device("000000000004");
    await again.connect(token);
    again.hello();
    await again.waitFor("auth.invalid");
    await again.waitFor("pair.code");
    // Re-pairing the same hardware keeps the device id (and so its configuration).
    const code = (await again.waitFor("pair.code")).code;
    expect(await s.gateway.claim(code, "Kitchen")).toBe(id);
  });

  it("rejects a token presented by different hardware", async () => {
    const d = device("000000000005");
    await d.connect();
    d.hello();
    await s.gateway.claim((await d.waitFor("pair.code")).code, "Hall");
    const { token } = await d.waitFor("pair.ok");

    const imposter = device("0000000000ff");
    await imposter.connect(token);
    imposter.hello();
    await imposter.waitFor("auth.invalid");
  });

  it("accepts the token as a subprotocol, as browsers must send it (009 design)", async () => {
    const d = device("000000000007");
    await d.connect();
    d.hello();
    const id = await s.gateway.claim((await d.waitFor("pair.code")).code, "Browser");
    const { token } = await d.waitFor("pair.ok");
    d.close();

    const ws = new WebSocket(s.wsUrl, ["radar.v1", `token.${token}`]);
    const first = new Promise<string>((resolve) => ws.once("message", (m) => resolve(m.toString())));
    await new Promise((r) => ws.once("open", r));
    expect(ws.protocol).toBe("radar.v1");
    ws.send(JSON.stringify({ type: "hello", hw_id: "000000000007", fw: "emulator-test" }));
    expect(JSON.parse(await first)).toMatchObject({ type: "hello.ok", device_id: id });
    ws.close();
  });

  it("closes a connection that never says hello", async () => {
    const d = device();
    await d.connect();
    expect((await d.waitForClose()).code).toBe(4000);
  });

  it("closes a connection after 10 malformed messages in a minute", async () => {
    const d = device("000000000006");
    await d.connect();
    d.hello();
    await d.waitFor("pair.code");
    for (let i = 0; i < 10; i++) d.sendRaw("{not json");
    expect((await d.waitForClose()).code).toBe(1008);
  });

  it("caps how many unlinked connections wait for a code at once (security review)", async () => {
    const waiting = ["0000000000c1", "0000000000c2", "0000000000c3"].map(device);
    for (const d of waiting) {
      await d.connect();
      d.hello();
      await d.waitFor("pair.code");
    }
    const extra = device("0000000000c4");
    await extra.connect();
    extra.hello();
    expect(await extra.waitForClose()).toMatchObject({ code: 1013 });
    waiting[0]!.close();
    await new Promise((r) => setTimeout(r, 100));
    const next = device("0000000000c5"); // a slot is free again
    await next.connect();
    next.hello();
    expect((await next.waitFor("pair.code")).code).toMatch(/^[A-Z0-9]{6}$/);
  });
});
