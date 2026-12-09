import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/** 256-bit random token, URL-safe (device tokens, session ids — arch §8). */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** High-entropy secrets need no slow hash (arch §8). */
export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

// No 0/O, 1/I/L, 5/S, 2/Z: easy to read off the panel and type on a phone.
const PAIRING_ALPHABET = "ABCDEFGHJKMNPQRTUVWXY346789";

export function newPairingCode(length = 6): string {
  let code = "";
  for (let i = 0; i < length; i++) code += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
  return code;
}

export function normalisePairingCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Device secret for web sign-in (007 R2.2): 24 base32 chars (120 bits), shown as XXXX-XXXX-… */
export function newDeviceSecret(): string {
  let s = "";
  for (let i = 0; i < 24; i++) s += BASE32[randomInt(32)];
  return s.match(/.{4}/g)!.join("-");
}

export function normaliseDeviceSecret(input: string): string {
  return input.toUpperCase().replace(/[^A-Z2-7]/g, "");
}

/** Row id: prefix + 20 random hex chars, e.g. `dev_3f9a…`. */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(10).toString("hex")}`;
}
