import { sql, type Kysely } from "kysely";

// Versioned configuration documents; newest version = current (arch D7, 007 R4.6).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("config_versions")
    .addColumn("device_id", "varchar(32)", (c) => c.notNull().references("devices.id").onDelete("cascade"))
    .addColumn("version", "integer", (c) => c.notNull())
    .addColumn("doc", "json", (c) => c.notNull())
    .addColumn("author_name", "varchar(64)", (c) => c.notNull())
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .addPrimaryKeyConstraint("config_versions_pk", ["device_id", "version"])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("config_versions").execute();
}
