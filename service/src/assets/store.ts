import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { Http } from "../providers/http.js";
import type { RgbaImage } from "../render/canvas.js";
import type { Db } from "../store/db.js";
import type { AssetKind, AssetRow } from "../store/schema.js";

// Logos and icons for screens (008 R5, 002 R6, 004 R3). Fetched once from their source
// and kept on the data volume; an uploaded file always wins and is never replaced by a
// fetch. Rendering (resizing to the panel) happens here so screen types stay simple.

const RETRY_FAILED_AFTER_MS = 3600_000; // 002 R6.5, 004 R3.4
const REFRESH_FETCHED_AFTER_MS = 7 * 24 * 3600_000; // 008 R5.3
const MAX_BYTES = 2 * 1024 * 1024;

export class AssetStore {
  private readonly decoded = new Map<string, RgbaImage>();
  private readonly inFlight = new Map<string, Promise<AssetRow | undefined>>();

  constructor(
    private readonly db: Db,
    private readonly http: Http,
    private readonly dataDir: string,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The asset fitted into `w`×`h` (aspect kept, transparent padding), or undefined when
   * there is none — callers then fall back to text. `urls` are tried in order on first use.
   */
  async image(kind: AssetKind, key: string, urls: string[], w: number, h: number): Promise<RgbaImage | undefined> {
    const row = await this.resolve(kind, key, urls);
    if (!row?.file) return undefined;
    const cacheKey = `${kind}/${key}/${w}x${h}/${row.updated_at.getTime()}`;
    const hit = this.decoded.get(cacheKey);
    if (hit) return hit;
    try {
      const { data, info } = await sharp(await readFile(row.file))
        .resize(w, h, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: "mitchell" })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const img = { width: info.width, height: info.height, data: new Uint8Array(data) };
      this.decoded.set(cacheKey, img);
      return img;
    } catch {
      await this.markMissing(kind, key, row.url); // can't decode: treat like a failed fetch
      return undefined;
    }
  }

  list(): Promise<AssetRow[]> {
    return this.db.selectFrom("assets").selectAll().orderBy("kind").orderBy("asset_key").execute();
  }

  get(kind: AssetKind, key: string): Promise<AssetRow | undefined> {
    return this.db.selectFrom("assets").selectAll().where("kind", "=", kind).where("asset_key", "=", key).executeTakeFirst();
  }

  /** Owner upload (008 R5.2). Rejects files that aren't images. */
  async upload(kind: AssetKind, key: string, bytes: Buffer, by: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key)) return { ok: false, error: "Key: letters, digits, dot, dash or underscore (e.g. BEL or bitcoin)." };
    if (bytes.length > MAX_BYTES) return { ok: false, error: "Image is larger than 2 MB." };
    try {
      await sharp(bytes).metadata();
    } catch {
      return { ok: false, error: "That file isn't an image sharp can read (PNG, JPEG, WebP, SVG, GIF)." };
    }
    const file = await this.write(kind, key, bytes);
    await this.upsert({ kind, asset_key: key, source: "uploaded", url: null, file, updated_at: new Date(this.now()), uploaded_by: by });
    this.forget(kind, key);
    return { ok: true };
  }

  /** Re-fetches downloaded assets older than a week; uploads are left alone (008 R5.3). */
  async refreshOld(): Promise<number> {
    const old = await this.db
      .selectFrom("assets")
      .selectAll()
      .where("source", "=", "fetched")
      .where("updated_at", "<", new Date(this.now() - REFRESH_FETCHED_AFTER_MS))
      .execute();
    let refreshed = 0;
    for (const a of old) if (a.url && (await this.download(a.kind, a.asset_key, [a.url]))) refreshed++;
    return refreshed;
  }

  private async resolve(kind: AssetKind, key: string, urls: string[]): Promise<AssetRow | undefined> {
    const row = await this.get(kind, key);
    if (row?.file && row.source !== "missing") return row;
    if (row?.source === "missing" && this.now() - row.updated_at.getTime() < RETRY_FAILED_AFTER_MS) return undefined;
    if (urls.length === 0) return undefined;
    const k = `${kind}/${key}`;
    let p = this.inFlight.get(k);
    if (!p) {
      p = this.download(kind, key, urls).finally(() => this.inFlight.delete(k));
      this.inFlight.set(k, p);
    }
    return p;
  }

  private async download(kind: AssetKind, key: string, urls: string[]): Promise<AssetRow | undefined> {
    for (const url of urls) {
      try {
        const bytes = await this.http.bytes(url);
        if (bytes.length === 0 || bytes.length > MAX_BYTES) continue;
        await sharp(bytes).metadata(); // must be an image
        const current = await this.get(kind, key);
        if (current?.source === "uploaded") return current; // an upload always wins
        const file = await this.write(kind, key, bytes);
        this.forget(kind, key);
        const row: AssetRow = { kind, asset_key: key, source: "fetched", url, file, updated_at: new Date(this.now()), uploaded_by: null };
        await this.upsert(row);
        return row;
      } catch {
        // try the next source
      }
    }
    await this.markMissing(kind, key, urls[0] ?? null);
    return undefined;
  }

  /** Drops decoded copies so the next render uses the new file. */
  private forget(kind: AssetKind, key: string): void {
    for (const k of this.decoded.keys()) if (k.startsWith(`${kind}/${key}/`)) this.decoded.delete(k);
  }

  private async markMissing(kind: AssetKind, key: string, url: string | null): Promise<void> {
    const current = await this.get(kind, key);
    if (current?.source === "uploaded") return;
    await this.upsert({ kind, asset_key: key, source: "missing", url, file: null, updated_at: new Date(this.now()), uploaded_by: null });
  }

  private async write(kind: AssetKind, key: string, bytes: Buffer): Promise<string> {
    const dir = join(this.dataDir, "assets", kind);
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${key}.img`);
    await writeFile(`${file}.tmp`, bytes);
    await rename(`${file}.tmp`, file);
    return file;
  }

  private async upsert(row: AssetRow): Promise<void> {
    const { source, url, file, updated_at, uploaded_by } = row;
    await this.db
      .insertInto("assets")
      .values(row)
      .onDuplicateKeyUpdate({ source, url, file, updated_at, uploaded_by })
      .execute();
  }
}
