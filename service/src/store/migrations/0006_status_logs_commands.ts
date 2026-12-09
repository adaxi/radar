import { sql, type Kysely } from "kysely";

// Device health, logs and remote commands (arch §7, 007 R5, R6).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("device_status")
    .addColumn("device_id", "varchar(32)", (c) => c.primaryKey().references("devices.id").onDelete("cascade"))
    .addColumn("status", "json", (c) => c.notNull())
    .addColumn("updated_at", "datetime(3)", (c) => c.notNull())
    .execute();

  await db.schema
    .createTable("device_logs")
    .addColumn("id", "bigint", (c) => c.primaryKey().autoIncrement())
    .addColumn("device_id", "varchar(32)", (c) => c.notNull().references("devices.id").onDelete("cascade"))
    .addColumn("t", "datetime(3)", (c) => c.notNull())
    .addColumn("level", "char(1)", (c) => c.notNull())
    .addColumn("msg", "varchar(500)", (c) => c.notNull())
    .execute();
  await db.schema.createIndex("device_logs_device_t_idx").on("device_logs").columns(["device_id", "t"]).execute();
  await db.schema.createIndex("device_logs_t_idx").on("device_logs").column("t").execute();

  await db.schema
    .createTable("commands")
    .addColumn("id", "varchar(32)", (c) => c.primaryKey())
    .addColumn("device_id", "varchar(32)", (c) => c.notNull().references("devices.id").onDelete("cascade"))
    .addColumn("name", "varchar(32)", (c) => c.notNull())
    .addColumn("args", "json", (c) => c.notNull())
    .addColumn("created_by", "varchar(64)", (c) => c.notNull())
    .addColumn("state", "varchar(8)", (c) => c.notNull())
    .addColumn("result", "varchar(500)")
    .addColumn("created_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .addColumn("updated_at", "datetime(3)", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP(3)`))
    .execute();
  await db.schema.createIndex("commands_device_idx").on("commands").columns(["device_id", "created_at"]).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("commands").execute();
  await db.schema.dropTable("device_logs").execute();
  await db.schema.dropTable("device_status").execute();
}
