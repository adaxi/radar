import { sql, type Kysely } from "kysely";

// Browser sessions, scoped to admin or one device (arch §7, 007 R2).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("sessions")
    .addColumn("id_hash", "char(64)", (c) => c.primaryKey())
    .addColumn("scope", "varchar(48)", (c) => c.notNull())
    .addColumn("display_name", "varchar(64)", (c) => c.notNull())
    .addColumn("secret_version", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("expires_at", "datetime(3)", (c) => c.notNull())
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .execute();
  await db.schema.createIndex("sessions_expires_idx").on("sessions").column("expires_at").execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("sessions").execute();
}
