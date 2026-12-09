import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateSigningKey, signImage } from "../../src/firmware/signature.js";
import { ADMIN_SECRET, startDb, startServer, stopDb, testConfig, type Running, type TestDb } from "../helpers.js";

// 008 R1.1, NFR1 — only images signed with the owner's key are accepted.
describe("firmware upload", () => {
  let t: TestDb;
  let s: Running;
  let admin: string;
  const key = generateSigningKey();
  const dataDir = mkdtempSync(join(tmpdir(), "radar-data-"));
  const origin = "http://localhost:80";

  const upload = (fields: Record<string, string>, image?: Buffer) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    if (image) form.append("image", new Blob([new Uint8Array(image)]), "firmware.bin");
    return s.app.inject({ method: "POST", url: "/firmware", payload: form, headers: { origin, cookie: admin } });
  };

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { config: testConfig({ dataDir, firmwarePublicKey: key.publicKey }) });
    const res = await s.app.inject({
      method: "POST",
      url: "/signin",
      payload: new URLSearchParams({ secret: ADMIN_SECRET, name: "Owner" }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
    });
    admin = `radar_session=${res.cookies.find((c) => c.name === "radar_session")!.value}`;
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("stores and lists a correctly signed image", async () => {
    const image = Buffer.alloc(200_000, 7);
    const res = await upload({ version: "0.2.0", notes: "First OTA", signature: signImage(image, key.privatePem) }, image);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/firmware?uploaded=0.2.0");
    expect(readFileSync(join(dataDir, "firmware", "radar-0.2.0.bin")).equals(image)).toBe(true);

    const page = await s.app.inject({ url: "/firmware", headers: { cookie: admin } });
    expect(page.body).toContain("0.2.0");
    expect(page.body).toContain("First OTA");
  });

  it("rejects a bad signature, a duplicate version, a bad version and an oversized image", async () => {
    const image = Buffer.alloc(1000, 1);
    const other = generateSigningKey();
    const bad = await upload({ version: "0.3.0", signature: signImage(image, other.privatePem) }, image);
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("signature doesn");

    const dup = await upload({ version: "0.2.0", signature: signImage(image, key.privatePem) }, image);
    expect(dup.body).toContain("already exists");

    const ver = await upload({ version: "latest", signature: signImage(image, key.privatePem) }, image);
    expect(ver.body).toContain("Version must look like");

    const huge = Buffer.alloc(3 * 1024 * 1024 + 10, 0);
    const big = await upload({ version: "0.4.0", signature: signImage(huge, key.privatePem) }, huge);
    expect(big.statusCode).toBe(413);
  });

  it("is admin only", async () => {
    const res = await s.app.inject({ url: "/firmware" });
    expect(res.statusCode).toBe(302);
  });

  it("disables uploads when no public key is configured", async () => {
    const other = await startServer(t.db, { config: testConfig({ dataDir }) });
    const res = await other.app.inject({ url: "/firmware", headers: { cookie: admin } });
    expect(res.body).toContain("RADAR_FW_PUBKEY is not set");
    expect(res.body).toMatch(/<button disabled>Upload<\/button>/);
    await other.app.close();
  });
});
