import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { generateSigningKey, sha256, signImage } from "../../src/firmware/signature.js";
import type { OtaArgs } from "../../src/firmware/rollout.js";
import { helloOn } from "../context.js";
import { createRegistry } from "../../src/screens/registry.js";
import { ADMIN_SECRET, startDb, startServer, stopDb, testConfig, type Running, type TestDb } from "../helpers.js";

// 008 R1.2–R1.6 and R2.3, service half, with a fake device playing the firmware's part.
describe("firmware rollout", () => {
  let t: TestDb;
  let s: Running;
  let admin: string;
  const key = generateSigningKey();
  const image = Buffer.alloc(150_000, 0x42);
  const origin = "http://localhost:80";

  const post = (url: string, data: Record<string, string>) =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: admin },
    });

  const pair = async (hwId: string) => {
    const d = new FakeDevice(s.wsUrl, hwId, "0.1.0");
    await d.connect();
    d.hello();
    const id = (await s.gateway.claim((await d.waitFor("pair.code")).code, "Den"))!;
    const token = (await d.waitFor("pair.ok")).token;
    await d.waitFor("hello.ok");
    return { d, id, token };
  };
  const row = (id: string) => t.db.selectFrom("devices").selectAll().where("id", "=", id).executeTakeFirstOrThrow();

  beforeAll(async () => {
    t = await startDb();
    const dataDir = mkdtempSync(join(tmpdir(), "radar-fw-"));
    s = await startServer(t.db, { config: testConfig({ dataDir, firmwarePublicKey: key.publicKey }), registry: createRegistry([helloOn]) });
    const res = await s.app.inject({
      method: "POST",
      url: "/signin",
      payload: new URLSearchParams({ secret: ADMIN_SECRET, name: "Owner" }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
    });
    admin = `radar_session=${res.cookies.find((c) => c.name === "radar_session")!.value}`;
    const r = await s.firmware.upload({ version: "0.2.0", notes: "Faster scroll", image, signature: signImage(image, key.privatePem), uploadedBy: "Owner" });
    expect(r.ok).toBe(true);
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("sends the update, serves the file to that device only, tracks progress and the new version (R1.2–R1.5)", async () => {
    const { d, id, token } = await pair("900000000001");
    const res = await post(`/d/${id}/firmware`, { version: "0.2.0", urgent: "true" });
    expect(res.statusCode).toBe(303);
    const cmd = await d.waitFor("cmd", (m) => m.name === "ota");
    const args = cmd.args as OtaArgs;
    expect(args).toMatchObject({ version: "0.2.0", size: image.length, sha256: sha256(image).toString("hex"), urgent: true });
    expect(args.url).toBe("http://localhost/device/firmware/0.2.0");

    const path = new URL(args.url).pathname;
    expect((await s.app.inject({ url: path })).statusCode).toBe(401);
    expect((await s.app.inject({ url: path, headers: { authorization: "Bearer nope" } })).statusCode).toBe(401);
    expect((await s.app.inject({ url: "/device/firmware/9.9.9", headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(404);
    const dl = await s.app.inject({ url: path, headers: { authorization: `Bearer ${token}` } });
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.equals(image)).toBe(true);

    d.sendRaw(JSON.stringify({ type: "ota.progress", version: "0.2.0", pct: 40 }));
    await expect.poll(async () => (await row(id)).fw_progress).toBe(40);
    expect((await row(id)).fw_state).toBe("downloading");
    expect((await s.app.inject({ url: `/d/${id}`, headers: { cookie: admin } })).body).toContain("Update to 0.2.0: downloading 40%.");

    d.sendRaw(JSON.stringify({ type: "ack", id: cmd.id, ok: true }));
    // Between the verified install and the new version's hello (bench: it still said "downloading").
    await expect.poll(async () => (await row(id)).fw_state).toBe("restarting");
    expect((await s.app.inject({ url: `/d/${id}`, headers: { cookie: admin } })).body).toContain(
      "Update to 0.2.0: verified and installed, restarting…",
    );
    d.close();
    await d.waitForClose();
    const rebooted = new FakeDevice(s.wsUrl, "900000000001", "0.2.0");
    await rebooted.connect(token);
    rebooted.hello();
    await expect.poll(async () => (await row(id)).fw_state).toBe("installed");
    const done = (await s.app.inject({ url: `/d/${id}`, headers: { cookie: admin } })).body;
    expect(done).toContain("This device runs <strong>0.2.0</strong>.");
    expect(done).not.toContain("Update to 0.2.0");
    rebooted.close();
  });

  it("delivers an update chosen while the device was offline when it reconnects", async () => {
    const { d, id, token } = await pair("900000000002");
    d.close();
    await d.waitForClose();
    await post(`/d/${id}/firmware`, { version: "0.2.0" });
    expect((await row(id)).fw_state).toBe("pending");
    const again = new FakeDevice(s.wsUrl, "900000000002", "0.1.0");
    await again.connect(token);
    again.hello();
    const cmd = await again.waitFor("cmd", (m) => m.name === "ota");
    expect((cmd.args as OtaArgs).urgent).toBe(false); // waits for the night window (R1.6)
    again.close();
  });

  it("records a rollback and doesn't push the broken version again (R2.3)", async () => {
    const { d, id, token } = await pair("900000000003");
    await post(`/d/${id}/firmware`, { version: "0.2.0", urgent: "true" });
    await d.waitFor("cmd", (m) => m.name === "ota");
    d.close();
    await d.waitForClose();
    const back = new FakeDevice(s.wsUrl, "900000000003", "0.1.0");
    await back.connect(token);
    back.sendRaw(JSON.stringify({ type: "hello", hw_id: "900000000003", fw: "0.1.0", rolled_back_from: "0.2.0" }));
    await expect.poll(async () => (await row(id)).fw_state).toBe("rolled_back");
    expect((await row(id)).fw_target).toBe("0.1.0");
    const page = await s.app.inject({ url: `/d/${id}`, headers: { cookie: admin } });
    expect(page.body).toContain("0.2.0 didn&#39;t start properly, so the device went back to 0.1.0.");
    expect(back.messages.some((m) => m.type === "cmd" && m.name === "ota")).toBe(false);
    back.close();
    await back.waitForClose();

    // The next reconnect (no rollback to report any more) keeps the notice (found on the bench).
    const again = new FakeDevice(s.wsUrl, "900000000003", "0.1.0");
    await again.connect(token);
    again.hello();
    await again.waitFor("hello.ok");
    await new Promise((r) => setTimeout(r, 200)); // the rollout check runs after hello.ok
    expect((await row(id)).fw_state).toBe("rolled_back");
    again.close();
  });

  it("refuses unknown versions and the version already running", async () => {
    const { d, id } = await pair("900000000004");
    expect((await post(`/d/${id}/firmware`, { version: "7.7.7" })).headers.location).toMatch(/fw=Version%207\.7\.7/);
    d.close();
  });
});
