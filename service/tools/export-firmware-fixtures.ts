// Writes testdata/firmware/: a signed firmware image and the `cmd ota` that announces it,
// made with the same code as the signing tool and the service. The firmware's native
// tests verify them, so the signing side and the device's check can't drift apart (008).
// The key is a fixed test key: never use it for real releases.
//
//   npx tsx tools/export-firmware-fixtures.ts
import { createPrivateKey, createPublicKey } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { rawPublicKey, sha256, signImage } from "../src/firmware/signature.js";
import type { OtaArgs } from "../src/firmware/rollout.js";

const OUT = new URL("../../testdata/firmware/", import.meta.url);
mkdirSync(OUT, { recursive: true });

// PKCS#8 wrapper around a fixed 32-byte Ed25519 seed (RFC 8410).
const seed = Buffer.alloc(32, 7);
const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
const privatePem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();

const image = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 31 + 7) & 0xff));
const args: OtaArgs = {
  version: "0.2.0",
  url: "https://radar.example.com/device/firmware/0.2.0",
  size: image.length,
  sha256: sha256(image).toString("hex"),
  signature: signImage(image, privatePem),
  urgent: false,
};

writeFileSync(new URL("image.bin", OUT), image);
writeFileSync(new URL("pubkey.b64", OUT), `${rawPublicKey(createPublicKey(privateKey))}\n`);
writeFileSync(new URL("ota.json", OUT), `${JSON.stringify({ type: "cmd", id: "ota:0.2.0:test", name: "ota", args })}\n`);
console.log(`wrote ${new URL(".", OUT).pathname}`);
