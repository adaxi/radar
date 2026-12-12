import { Migrator, type Migration, type MigrationProvider, type MigrationResultSet } from "kysely/migration";
import type { Db } from "./db.js";
import * as m0001 from "./migrations/0001_cache.js";
import * as m0002 from "./migrations/0002_devices.js";
import * as m0003 from "./migrations/0003_sessions.js";
import * as m0004 from "./migrations/0004_config_versions.js";
import * as m0005 from "./migrations/0005_firmware_releases.js";
import * as m0006 from "./migrations/0006_status_logs_commands.js";
import * as m0007 from "./migrations/0007_assets.js";
import * as m0008 from "./migrations/0008_followed_state.js";
import * as m0009 from "./migrations/0009_firmware_rollout.js";
import * as m0010 from "./migrations/0010_device_foreign_keys.js";
import * as m0011 from "./migrations/0011_accounts.js";
import * as m0012 from "./migrations/0012_drop_secrets.js";

// Migrations are listed explicitly so they ship inside the compiled bundle (007 R1.4).
const migrations: Record<string, Migration> = {
  "0001_cache": m0001,
  "0002_devices": m0002,
  "0003_sessions": m0003,
  "0004_config_versions": m0004,
  "0005_firmware_releases": m0005,
  "0006_status_logs_commands": m0006,
  "0007_assets": m0007,
  "0008_followed_state": m0008,
  "0009_firmware_rollout": m0009,
  "0010_device_foreign_keys": m0010,
  "0011_accounts": m0011,
  "0012_drop_secrets": m0012,
};

const provider: MigrationProvider = { getMigrations: async () => migrations };

export async function migrateToLatest(db: Db): Promise<string[]> {
  return check(await new Migrator({ db, provider }).migrateToLatest());
}

/** Migrates up or down to exactly `name` (tests of a migration against older data). */
export async function migrateTo(db: Db, name: string): Promise<string[]> {
  return check(await new Migrator({ db, provider }).migrateTo(name));
}

function check({ error, results }: MigrationResultSet): string[] {
  if (error) throw error instanceof Error ? error : new Error(String(error));
  return (results ?? []).filter((r) => r.status === "Success").map((r) => r.migrationName);
}
