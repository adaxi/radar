import type { Kysely } from "kysely";

// Where each device's firmware update stands (008 R1.2–R1.6, R2.3).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("devices")
    .addColumn("fw_state", "varchar(16)") // pending | downloading | restarting | installed | failed | rolled_back
    .addColumn("fw_progress", "integer")
    .addColumn("fw_message", "varchar(200)")
    .addColumn("fw_urgent", "boolean", (c) => c.notNull().defaultTo(false))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("devices").dropColumn("fw_state").dropColumn("fw_progress").dropColumn("fw_message").dropColumn("fw_urgent").execute();
}
