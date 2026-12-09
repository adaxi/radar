import { sql } from "kysely";
import type { ScreenTypeRegistry } from "../screens/registry.js";
import type { Db } from "../store/db.js";
import { buildConfigSchema, defaultConfig, type ConfigDoc } from "./schema.js";

export type CurrentConfig = { version: number; doc: ConfigDoc };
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
    const stored = typeof row.doc === "string" ? JSON.parse(row.doc) : row.doc;
    const parsed = buildConfigSchema(this.registry).safeParse(stored);
    return { version: row.version, doc: (parsed.success ? parsed.data : defaultConfig(this.registry)) as ConfigDoc };
  }

  /**
   * Saves `doc` as a new version if nobody saved since `baseVersion` (007 R4.7);
   * otherwise returns the newer configuration untouched.
   */
  async save(deviceId: string, doc: ConfigDoc, author: string, baseVersion: number): Promise<SaveResult> {
    return this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ v: number | null }>`
        select max(version) as v from config_versions where device_id = ${deviceId} for update`.execute(trx);
      const latest = Number(rows[0]?.v ?? 0);
      if (latest !== baseVersion) return { ok: false as const, conflict: await this.current(deviceId) };
      const version = latest + 1;
      await trx
        .insertInto("config_versions")
        .values({ device_id: deviceId, version, doc: JSON.stringify(doc), author_name: author })
        .execute();
      return { ok: true as const, version };
    });
  }
}
