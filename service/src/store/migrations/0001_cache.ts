import { sql, type Kysely } from "kysely";

// Provider response cache shared by all devices (arch §7, 007 R7.4).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("cache")
    .addColumn("provider", "varchar(64)", (c) => c.notNull())
    .addColumn("cache_key", "varchar(255)", (c) => c.notNull())
    .addColumn("value", "json", (c) => c.notNull())
    .addColumn("expires_at", "datetime(3)", (c) => c.notNull())
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .addPrimaryKeyConstraint("cache_pk", ["provider", "cache_key"])
    .execute();
  await db.schema.createIndex("cache_expires_idx").on("cache").column("expires_at").execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("cache").execute();
}
