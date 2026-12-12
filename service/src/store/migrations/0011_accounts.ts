import { sql, type Kysely } from "kysely";

// Accounts, sign-in links, device sharing, device events and the monthly email count
// (010 design "Moving from shared secrets", arch §7). Adds only: the secrets and the old
// sessions are dropped by 0012, with the switch to accounts.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("accounts")
    .addColumn("id", "varchar(32)", (c) => c.primaryKey())
    .addColumn("email", "varchar(254)", (c) => c.notNull().unique())
    .addColumn("display_name", "varchar(64)")
    .addColumn("role", "varchar(8)", (c) => c.notNull())
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .addColumn("last_sign_in_at", "datetime(3)")
    .execute();

  await db.schema
    .createTable("sign_in_links")
    .addColumn("token_hash", "char(64)", (c) => c.primaryKey())
    .addColumn("email", "varchar(254)", (c) => c.notNull())
    .addColumn("next", "varchar(512)", (c) => c.notNull())
    .addColumn("expires_at", "datetime(3)", (c) => c.notNull())
    .addColumn("used_at", "datetime(3)")
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .execute();
  await db.schema.createIndex("sign_in_links_email_idx").on("sign_in_links").column("email").execute();

  await db.schema
    .createTable("device_shares")
    .addColumn("device_id", "varchar(32)", (c) => c.notNull())
    .addColumn("email", "varchar(254)", (c) => c.notNull())
    .addColumn("created_by", "varchar(64)", (c) => c.notNull())
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .addPrimaryKeyConstraint("device_shares_pk", ["device_id", "email"])
    .addForeignKeyConstraint("device_shares_device_fk", ["device_id"], "devices", ["id"], (fk) => fk.onDelete("cascade"))
    .execute();
  await db.schema.createIndex("device_shares_email_idx").on("device_shares").column("email").execute();

  await db.schema
    .createTable("device_events")
    .addColumn("id", "bigint", (c) => c.primaryKey().autoIncrement())
    .addColumn("device_id", "varchar(32)", (c) => c.notNull())
    .addColumn("t", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .addColumn("actor_id", "varchar(32)")
    .addColumn("actor_name", "varchar(64)", (c) => c.notNull())
    .addColumn("kind", "varchar(16)", (c) => c.notNull())
    .addColumn("detail", "json", (c) => c.notNull())
    .addForeignKeyConstraint("device_events_device_fk", ["device_id"], "devices", ["id"], (fk) => fk.onDelete("cascade"))
    .addForeignKeyConstraint("device_events_actor_fk", ["actor_id"], "accounts", ["id"], (fk) => fk.onDelete("set null"))
    .execute();

  await db.schema
    .createTable("mail_counts")
    .addColumn("month", "char(7)", (c) => c.primaryKey())
    .addColumn("sent", "integer", (c) => c.notNull())
    .execute();

  await db.schema.alterTable("devices").addColumn("owner_id", "varchar(32)").execute();
  await db.schema
    .alterTable("devices")
    .addForeignKeyConstraint("devices_owner_fk", ["owner_id"], "accounts", ["id"], (fk) => fk.onDelete("restrict"))
    .execute();

  for (const table of ["config_versions", "commands"] as const) {
    await db.schema.alterTable(table).addColumn("author_id", "varchar(32)").execute();
    await db.schema
      .alterTable(table)
      .addForeignKeyConstraint(`${table}_author_fk`, ["author_id"], "accounts", ["id"], (fk) => fk.onDelete("set null"))
      .execute();
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ["config_versions", "commands"] as const) {
    await db.schema.alterTable(table).dropConstraint(`${table}_author_fk`).execute();
    await db.schema.alterTable(table).dropColumn("author_id").execute();
  }
  await db.schema.alterTable("devices").dropConstraint("devices_owner_fk").execute();
  await db.schema.alterTable("devices").dropColumn("owner_id").execute();
  for (const table of ["mail_counts", "device_events", "device_shares", "sign_in_links", "accounts"]) {
    await db.schema.dropTable(table).execute();
  }
}
