import { Migrator, type Migration, type MigrationProvider } from "kysely/migration";
import type { Db } from "./db.js";
import * as m0001 from "./migrations/0001_cache.js";

// Migrations are listed explicitly so they ship inside the compiled bundle (007 R1.4).
const migrations: Record<string, Migration> = {
  "0001_cache": m0001,
};

const provider: MigrationProvider = { getMigrations: async () => migrations };

export async function migrateToLatest(db: Db): Promise<string[]> {
  const migrator = new Migrator({ db, provider });
  const { error, results } = await migrator.migrateToLatest();
  if (error) throw error instanceof Error ? error : new Error(String(error));
  return (results ?? []).filter((r) => r.status === "Success").map((r) => r.migrationName);
}
