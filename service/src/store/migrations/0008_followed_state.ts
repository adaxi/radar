import type { Kysely } from "kysely";

// What the service knows about each followed flight, so a restart doesn't replay a takeoff
// or forget a landing (006 R4, R6). The flights themselves are in the config document.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("followed_state")
    .addColumn("device_id", "varchar(32)", (c) => c.notNull().references("devices.id").onDelete("cascade"))
    .addColumn("flight_key", "varchar(32)", (c) => c.notNull())
    .addColumn("callsign", "varchar(16)")
    .addColumn("state", "json", (c) => c.notNull())
    .addColumn("updated_at", "datetime(3)", (c) => c.notNull())
    .addPrimaryKeyConstraint("followed_state_pk", ["device_id", "flight_key"])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("followed_state").execute();
}
