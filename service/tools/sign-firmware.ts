// Firmware signing tool (008/T1). Run on the owner's machine; the private key never goes
// to the service (arch D6).
//
//   npx tsx tools/sign-firmware.ts keygen <dir>
//       writes <dir>/radar-firmware.key (keep it safe!) and prints RADAR_FW_PUBKEY
//   npx tsx tools/sign-firmware.ts sign <firmware.bin> <radar-firmware.key>
//       writes <firmware.bin>.sig and prints the SHA-256
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateSigningKey, sha256, signImage } from "../src/firmware/signature.js";

const [command, a, b] = process.argv.slice(2);

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

if (command === "keygen") {
  if (!a) fail("usage: sign-firmware keygen <dir>");
  const file = join(a, "radar-firmware.key");
  if (existsSync(file)) fail(`${file} already exists — refusing to overwrite a signing key`);
  const { privatePem, publicKey } = generateSigningKey();
  mkdirSync(a, { recursive: true, mode: 0o700 });
  writeFileSync(file, privatePem, { mode: 0o600 });
  console.log(`private key: ${file}  (back it up; without it you can't ship updates)`);
  console.log(`RADAR_FW_PUBKEY=${publicKey}`);
} else if (command === "sign") {
  if (!a || !b) fail("usage: sign-firmware sign <firmware.bin> <radar-firmware.key>");
  const image = readFileSync(a);
  const signature = signImage(image, readFileSync(b, "utf8"));
  writeFileSync(`${a}.sig`, `${signature}\n`);
  console.log(`sha256:    ${sha256(image).toString("hex")}`);
  console.log(`signature: ${a}.sig`);
} else {
  fail("usage: sign-firmware keygen <dir> | sign <firmware.bin> <key>");
}
