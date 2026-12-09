import type { Kysely } from "kysely";

// Logos and icons used by screens (008 R5). Files live under <data>/assets/.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("assets")
    .addColumn("kind", "varchar(16)", (c) => c.notNull())
    .addColumn("asset_key", "varchar(64)", (c) => c.notNull())
    .addColumn("source", "varchar(16)", (c) => c.notNull()) // fetched | uploaded | missing
    .addColumn("url", "varchar(500)")
    .addColumn("file", "varchar(255)")
    .addColumn("updated_at", "datetime(3)", (c) => c.notNull())
    .addColumn("uploaded_by", "varchar(64)")
    .addPrimaryKeyConstraint("assets_pk", ["kind", "asset_key"])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("assets").execute();
}
