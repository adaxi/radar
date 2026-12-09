import { sql, type Kysely } from "kysely";

// Uploaded firmware images; files live on the data volume (arch §7, 008 R1.1).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("firmware_releases")
    .addColumn("version", "varchar(32)", (c) => c.primaryKey())
    .addColumn("notes", "text", (c) => c.notNull())
    .addColumn("file", "varchar(255)", (c) => c.notNull())
    .addColumn("size", "integer", (c) => c.notNull())
    .addColumn("sha256", "char(64)", (c) => c.notNull())
    .addColumn("signature", "varchar(128)", (c) => c.notNull())
    .addColumn("uploaded_by", "varchar(64)", (c) => c.notNull())
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("firmware_releases").execute();
}
