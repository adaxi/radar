import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newToken, sha256 } from "../../src/crypto.js";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { migrateTo, migrateToLatest } from "../../src/store/migrate.js";
import { startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 010 T1, T6: migrations 0011 and 0012 on a database at 0010 (007 R1.4, 010 R8.3, R4.5).
describe("migrations 0011 (accounts) and 0012 (drop secrets)", () => {
  let t: TestDb;
  let s: Running | undefined;
  const token = newToken();
  const id = "dev_migrated000000000001";

  beforeAll(async () => {
    t = await startDb({ migrate: false });
    await migrateTo(t.db, "0010_device_foreign_keys");
    // What the deployed service holds: a paired device with history and a command.
    await sql`INSERT INTO devices (id, name, hw_id, token_hash, secret_hash, secret_version)
              VALUES (${id}, 'Lathuy', '58e6c55b4c84', ${sha256(token)}, ${sha256("old-secret")}, 2)`.execute(t.db);
    await sql`INSERT INTO config_versions (device_id, version, doc, author_name)
              VALUES (${id}, 1, '{}', 'Owner'), (${id}, 2, '{}', 'Recipient')`.execute(t.db);
    await sql`INSERT INTO commands (id, device_id, name, args, created_by, state)
              VALUES ('cmd_1', ${id}, 'reboot', '{}', 'Owner', 'done')`.execute(t.db);
    expect(await migrateTo(t.db, "0011_accounts")).toEqual(["0011_accounts"]);
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("keeps the device, its token, history and commands, with no owner and no members (R8.3, R4.5)", async () => {
    const device = await t.db.selectFrom("devices").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
    expect(device.token_hash).toBe(sha256(token));
    expect(device.owner_id).toBeNull();
    const history = await t.db.selectFrom("config_versions").select(["author_name", "author_id"]).orderBy("version").execute();
    expect(history).toEqual([
      { author_name: "Owner", author_id: null },
      { author_name: "Recipient", author_id: null },
    ]);
    const command = await t.db.selectFrom("commands").select(["created_by", "author_id"]).executeTakeFirstOrThrow();
    expect(command).toEqual({ created_by: "Owner", author_id: null });
    expect(await t.db.selectFrom("device_shares").selectAll().execute()).toEqual([]);
  });

  it("creates real foreign keys (arch §7)", async () => {
    const fks = await sql<{ name: string; rule: string }>`
      SELECT CONSTRAINT_NAME AS name, DELETE_RULE AS rule FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IN ('accounts', 'devices')
        AND TABLE_NAME IN ('devices', 'device_shares', 'device_events', 'config_versions', 'commands')`.execute(t.db);
    const rules = Object.fromEntries(fks.rows.map((r) => [r.name, r.rule]));
    expect(rules).toMatchObject({
      devices_owner_fk: "RESTRICT",
      device_shares_device_fk: "CASCADE",
      device_events_device_fk: "CASCADE",
      device_events_actor_fk: "SET NULL",
      config_versions_author_fk: "SET NULL",
      commands_author_fk: "SET NULL",
    });
  });

  it("enforces them: an account that owns a device can't be deleted, removing a device drops its shares", async () => {
    await t.db.insertInto("accounts").values({ id: "acc_1", email: "owner@example.com", role: "admin" }).execute();
    await t.db.updateTable("devices").set({ owner_id: "acc_1" }).where("id", "=", id).execute();
    await expect(t.db.deleteFrom("accounts").where("id", "=", "acc_1").execute()).rejects.toThrow(/foreign key/i);

    await sql`INSERT INTO devices (id, name, hw_id) VALUES ('dev_other', 'Other', '000000000099')`.execute(t.db);
    await t.db.insertInto("device_shares").values({ device_id: "dev_other", email: "x@example.com", created_by: "Owner" }).execute();
    await t.db.deleteFrom("devices").where("id", "=", "dev_other").execute();
    expect(await t.db.selectFrom("device_shares").selectAll().execute()).toEqual([]);

    await t.db.updateTable("devices").set({ owner_id: null }).where("id", "=", id).execute();
    await t.db.deleteFrom("accounts").execute();
  });

  it("can be rolled back and applied again (0011 adds only)", async () => {
    expect(await migrateTo(t.db, "0010_device_foreign_keys")).toEqual(["0011_accounts"]);
    const device = await sql<{ secret_version: number }>`SELECT secret_version FROM devices WHERE id = ${id}`.execute(t.db);
    expect(device.rows[0]!.secret_version).toBe(2); // secrets untouched until 0012
    expect(await migrateTo(t.db, "0011_accounts")).toEqual(["0011_accounts"]);
  });

  it("0012 drops the device secrets and recreates sessions per account, on start (007 R1.4, 0012_drop_secrets)", async () => {
    await sql`INSERT INTO sessions (id_hash, scope, display_name, secret_version, expires_at)
              VALUES (${sha256("old-session")}, 'admin', 'Owner', 0, NOW() + INTERVAL 1 DAY)`.execute(t.db);
    expect(await migrateToLatest(t.db)).toEqual(["0012_drop_secrets"]); // 007 R1.4: on start, no manual step
    const columns = await sql<{ t: string; c: string }>`
      SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('devices', 'sessions') ORDER BY TABLE_NAME, ORDINAL_POSITION`.execute(t.db);
    const of = (table: string) => columns.rows.filter((r) => r.t === table).map((r) => r.c);
    expect(of("devices")).not.toContain("secret_hash");
    expect(of("devices")).not.toContain("secret_version");
    expect(of("sessions")).toEqual(["id_hash", "account_id", "expires_at", "created_at"]);
    expect(await t.db.selectFrom("sessions").selectAll().execute()).toEqual([]); // every old session ended
    const fk = await sql<{ rule: string }>`
      SELECT DELETE_RULE AS rule FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'sessions_account_fk' AND REFERENCED_TABLE_NAME = 'accounts'`.execute(t.db);
    expect(fk.rows).toEqual([{ rule: "CASCADE" }]);
  });

  it("0012 is forward-only (arch §7)", async () => {
    await expect(migrateTo(t.db, "0011_accounts")).rejects.toThrow(/forward-only/);
    expect(await migrateToLatest(t.db)).toEqual([]);
  });

  it("lets the paired device connect with its token as before (R8.3)", async () => {
    s = await startServer(t.db);
    const d = new FakeDevice(s.wsUrl, "58e6c55b4c84", "0.2.1");
    await d.connect(token);
    d.hello();
    await d.waitFor("hello.ok");
    expect(d.messages.some((m) => m.type === "pair.code")).toBe(false);
    // Let the connection's config and screens go out before the database closes.
    await d.waitFor("config");
    await d.waitFor("playlist");
    d.close();
    await s.app.close();
    s = undefined;
  });
});
