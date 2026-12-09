import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { KeyObject } from "node:crypto";
import type { Db } from "../store/db.js";
import type { FirmwareRow } from "../store/schema.js";
import { publicKeyFromBase64, sha256, verifyImage } from "./signature.js";

/** Largest image that fits an app slot (partitions.csv: 3 MB). */
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

export type UploadInput = { version: string; notes: string; image: Buffer; signature: string; uploadedBy: string };
export type UploadResult = { ok: true; release: FirmwareRow } | { ok: false; error: string };

/** Firmware release store (008 R1.1): only images signed with the owner's key are kept. */
export class FirmwareReleases {
  private readonly key: KeyObject | undefined;
  readonly keyError: string | undefined;

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    publicKeyB64: string | undefined,
  ) {
    try {
      this.key = publicKeyB64 ? publicKeyFromBase64(publicKeyB64) : undefined;
      this.keyError = publicKeyB64 ? undefined : "RADAR_FW_PUBKEY is not set, so uploads are disabled.";
    } catch (err) {
      this.keyError = (err as Error).message;
    }
  }

  list(): Promise<FirmwareRow[]> {
    return this.db.selectFrom("firmware_releases").selectAll().orderBy("created_at", "desc").execute();
  }

  async upload(input: UploadInput): Promise<UploadResult> {
    if (!this.key) return { ok: false, error: this.keyError ?? "No signing key configured." };
    const version = input.version.trim();
    if (!VERSION.test(version)) return { ok: false, error: "Version must look like 1.2.3 (optionally 1.2.3-beta.1)." };
    if (input.image.length === 0) return { ok: false, error: "Choose a firmware file." };
    if (input.image.length > MAX_IMAGE_BYTES) return { ok: false, error: "The image is larger than an app slot (3 MB)." };
    if (!verifyImage(input.image, input.signature, this.key)) {
      return { ok: false, error: "The signature doesn't match this image and the configured key." };
    }
    const exists = await this.db.selectFrom("firmware_releases").select("version").where("version", "=", version).executeTakeFirst();
    if (exists) return { ok: false, error: `Version ${version} already exists.` };

    const dir = join(this.dataDir, "firmware");
    await mkdir(dir, { recursive: true });
    const file = join(dir, `radar-${version}.bin`);
    await writeFile(`${file}.tmp`, input.image);
    await rename(`${file}.tmp`, file);
    const row = {
      version,
      notes: input.notes.trim().slice(0, 5000),
      file,
      size: input.image.length,
      sha256: sha256(input.image).toString("hex"),
      signature: input.signature.trim(),
      uploaded_by: input.uploadedBy,
    };
    await this.db.insertInto("firmware_releases").values(row).execute();
    const release = await this.db.selectFrom("firmware_releases").selectAll().where("version", "=", version).executeTakeFirstOrThrow();
    return { ok: true, release };
  }
}
