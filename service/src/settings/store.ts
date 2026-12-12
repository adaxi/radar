import { sql } from "kysely";
import type { ScreenTypeRegistry } from "../screens/registry.js";
import type { Db } from "../store/db.js";
import { authorId, authorName, type Author } from "../store/schema.js";
import { buildConfigSchema, defaultConfig, type ConfigDoc } from "./schema.js";

export type CurrentConfig = { version: number; doc: ConfigDoc };
export type VersionInfo = { version: number; author: string; createdAt: Date; doc: ConfigDoc };
export type SaveResult = { ok: true; version: number } | { ok: false; conflict: CurrentConfig };

/** Config documents per device, one row per saved version (007 R4, arch D7). */
export class ConfigStore {
  constructor(
    private readonly db: Db,
    private readonly registry: ScreenTypeRegistry,
  ) {}

  /**
   * The newest version, re-parsed through today's schema so screen types added since it
   * was saved get their defaults (008 R4.2). Version 0 = never saved (all defaults).
   */
  async current(deviceId: string): Promise<CurrentConfig> {
    const row = await this.db
      .selectFrom("config_versions")
      .select(["version", "doc"])
      .where("device_id", "=", deviceId)
      .orderBy("version", "desc")
      .limit(1)
      .executeTakeFirst();
    if (!row) return { version: 0, doc: defaultConfig(this.registry) };
    return { version: row.version, doc: this.parse(row.doc) };
  }

  /** Saved versions, newest first (007 R4.6). Version 0 (defaults) is not listed. */
  async history(deviceId: string, limit = 50): Promise<VersionInfo[]> {
    const rows = await this.db
      .selectFrom("config_versions")
      .select(["version", "doc", "author_name", "created_at"])
      .where("device_id", "=", deviceId)
      .orderBy("version", "desc")
      .limit(limit)
      .execute();
    return rows.map((r) => ({ version: r.version, author: r.author_name, createdAt: r.created_at, doc: this.parse(r.doc) }));
  }

  /** One version; 0 = the defaults a device starts with. */
  async get(deviceId: string, version: number): Promise<ConfigDoc | undefined> {
    if (version === 0) return defaultConfig(this.registry);
    const row = await this.db
      .selectFrom("config_versions")
      .select("doc")
      .where("device_id", "=", deviceId)
      .where("version", "=", version)
      .executeTakeFirst();
    return row ? this.parse(row.doc) : undefined;
  }

  private parse(raw: unknown): ConfigDoc {
    const stored = typeof raw === "string" ? JSON.parse(raw) : raw;
    const parsed = buildConfigSchema(this.registry).safeParse(stored);
    return (parsed.success ? parsed.data : defaultConfig(this.registry)) as ConfigDoc;
  }

  /**
   * Saves `doc` as a new version if nobody saved since `baseVersion` (007 R4.7);
   * otherwise returns the newer configuration untouched.
   */
  async save(deviceId: string, doc: ConfigDoc, author: Author, baseVersion: number): Promise<SaveResult> {
    return this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ v: number | null }>`
        select max(version) as v from config_versions where device_id = ${deviceId} for update`.execute(trx);
      const latest = Number(rows[0]?.v ?? 0);
      if (latest !== baseVersion) return { ok: false as const, conflict: await this.current(deviceId) };
      const version = latest + 1;
      await trx
        .insertInto("config_versions")
        .values({ device_id: deviceId, version, doc: JSON.stringify(doc), author_name: authorName(author), author_id: authorId(author) })
        .execute();
      return { ok: true as const, version };
    });
  }
}
