import { sql, type Kysely } from "kysely";

// Real foreign keys to devices. Migrations 0004, 0006 and 0008 declared them inline on the
// column (`.references(...).onDelete("cascade")`), which MySQL parses and silently ignores,
// so none existed: removing a device (007 R3.7) left its rows behind. Orphans from before
// are deleted first so the constraints can be added.
const TABLES = ["config_versions", "device_status", "device_logs", "commands", "followed_state"] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of TABLES) {
    await sql`DELETE FROM ${sql.table(table)} WHERE device_id NOT IN (SELECT id FROM devices)`.execute(db);
    await db.schema
      .alterTable(table)
      .addForeignKeyConstraint(`${table}_device_fk`, ["device_id"], "devices", ["id"], (fk) => fk.onDelete("cascade"))
      .execute();
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of TABLES) await db.schema.alterTable(table).dropConstraint(`${table}_device_fk`).execute();
}
