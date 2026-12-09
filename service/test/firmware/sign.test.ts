import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  generateSigningKey,
  publicKeyFromBase64,
  signImage,
  verifyImage,
} from "../../src/firmware/signature.js";

const run = promisify(execFile);

// 008 R1.1, NFR1 — Ed25519 over the image's SHA-256.
describe("firmware signatures", () => {
  const image = Buffer.from("pretend firmware image \u0000\u0001\u0002".repeat(1000));

  it("verifies an image signed with the matching key", () => {
    const { privatePem, publicKey } = generateSigningKey();
    expect(Buffer.from(publicKey, "base64")).toHaveLength(32);
    const sig = signImage(image, privatePem);
    expect(verifyImage(image, sig, publicKeyFromBase64(publicKey))).toBe(true);
  });

  it("rejects a modified image, another key, or garbage", () => {
    const a = generateSigningKey();
    const b = generateSigningKey();
    const sig = signImage(image, a.privatePem);
    const tampered = Buffer.from(image);
    tampered.writeUInt8(tampered.readUInt8(100) ^ 1, 100);
    expect(verifyImage(tampered, sig, publicKeyFromBase64(a.publicKey))).toBe(false);
    expect(verifyImage(image, sig, publicKeyFromBase64(b.publicKey))).toBe(false);
    expect(verifyImage(image, "not-a-signature", publicKeyFromBase64(a.publicKey))).toBe(false);
  });

  it("refuses a malformed public key", () => {
    expect(() => publicKeyFromBase64("c2hvcnQ=")).toThrow(/32 bytes/);
  });

  it("the CLI makes a key and a .sig the service accepts, and never overwrites a key", async () => {
    const dir = mkdtempSync(join(tmpdir(), "radar-sign-"));
    const tool = new URL("../../tools/sign-firmware.ts", import.meta.url).pathname;
    const keygen = await run("npx", ["tsx", tool, "keygen", dir]);
    const pub = /RADAR_FW_PUBKEY=(\S+)/.exec(keygen.stdout)?.[1];
    expect(pub).toBeDefined();

    const bin = join(dir, "firmware.bin");
    writeFileSync(bin, image);
    await run("npx", ["tsx", tool, "sign", bin, join(dir, "radar-firmware.key")]);
    const sig = readFileSync(`${bin}.sig`, "utf8");
    expect(verifyImage(image, sig, publicKeyFromBase64(pub!))).toBe(true);

    await expect(run("npx", ["tsx", tool, "keygen", dir])).rejects.toThrow(/refusing to overwrite/);
  }, 60_000);
});
