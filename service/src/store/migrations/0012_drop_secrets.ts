import { sql, type Kysely } from "kysely";

// The switch from shared secrets to accounts (010 design "Moving from shared secrets",
// R8.5, arch §7). Device secrets go, and sessions are recreated per account: every
// session signed in with the admin secret or a device secret ends. Device tokens are
// untouched, so paired devices stay connected (R8.3).
//
// Forward-only: the secrets can't be restored.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("devices").dropColumn("secret_hash").execute();
  await db.schema.alterTable("devices").dropColumn("secret_version").execute();

  await db.schema.dropTable("sessions").execute();
  await db.schema
    .createTable("sessions")
    .addColumn("id_hash", "char(64)", (c) => c.primaryKey())
    .addColumn("account_id", "varchar(32)", (c) => c.notNull())
    .addColumn("expires_at", "datetime(3)", (c) => c.notNull())
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    // MySQL ignores inline REFERENCES: the constraint must be declared (arch §7).
    .addForeignKeyConstraint("sessions_account_fk", ["account_id"], "accounts", ["id"], (fk) => fk.onDelete("cascade"))
    .execute();
  await db.schema.createIndex("sessions_expires_idx").on("sessions").column("expires_at").execute();
}

export async function down(): Promise<void> {
  throw new Error("0012_drop_secrets is forward-only: device secrets and old sessions can't be restored");
}
