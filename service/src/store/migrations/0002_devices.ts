import { sql, type Kysely } from "kysely";

// Devices linked to the service (arch §7, 007 R3).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("devices")
    .addColumn("id", "varchar(32)", (c) => c.primaryKey())
    .addColumn("name", "varchar(64)", (c) => c.notNull())
    .addColumn("hw_id", "varchar(12)", (c) => c.notNull().unique())
    .addColumn("token_hash", "char(64)", (c) => c.unique())
    .addColumn("secret_hash", "char(64)")
    .addColumn("secret_version", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("fw_current", "varchar(32)")
    .addColumn("fw_target", "varchar(32)")
    .addColumn("last_seen", "datetime(3)")
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("devices").execute();
}
