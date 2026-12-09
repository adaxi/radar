import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";

// Firmware signatures (arch D6, 008 NFR1): Ed25519 over the image's SHA-256 digest.
// The device holds the raw 32-byte public key; the owner keeps the private key offline.

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function sha256(data: Buffer): Buffer {
  return createHash("sha256").update(data).digest();
}

/** Raw 32-byte public key, base64 — the form used in `RADAR_FW_PUBKEY` and the firmware. */
export function publicKeyFromBase64(b64: string): KeyObject {
  const raw = Buffer.from(b64.trim(), "base64");
  if (raw.length !== 32) throw new Error("RADAR_FW_PUBKEY must be a base64 Ed25519 public key (32 bytes)");
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: "der", type: "spki" });
}

export function rawPublicKey(key: KeyObject): string {
  return key.export({ format: "der", type: "spki" }).subarray(ED25519_SPKI_PREFIX.length).toString("base64");
}

export function generateSigningKey(): { privatePem: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privatePem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    publicKey: rawPublicKey(publicKey),
  };
}

export function signImage(image: Buffer, privatePem: string): string {
  return sign(null, sha256(image), createPrivateKey(privatePem)).toString("base64");
}

export function verifyImage(image: Buffer, signatureB64: string, publicKey: KeyObject): boolean {
  const sig = Buffer.from(signatureB64.trim(), "base64");
  if (sig.length !== 64) return false;
  return verify(null, sha256(image), publicKey, sig);
}
