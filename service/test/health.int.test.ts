import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import { createDb, type Db } from "../src/store/db.js";
import { migrateToLatest } from "../src/store/migrate.js";
import { MySqlContainer, type StartedMySqlContainer } from "@testcontainers/mysql";
import { TEST_DB_IMAGE, testConfig } from "./helpers.js";
import { SERVICE_VERSION } from "../src/web/assets.js";

/** Distinct and sorted here: MariaDB also honours the inline REFERENCES that MySQL ignores
 *  (so migration 0010 doubles five keys there), and collates names differently (arch §7). */
const keys = (rows: { t: string; rule: string }[]) => [...new Set(rows.map((r) => `${r.t}:${r.rule}`))].sort();

// 007 R1.3–R1.5: empty database is migrated on start; /healthz reflects DB reachability.
describe("health and migrations", () => {
  let container: StartedMySqlContainer;
  let db: Db;

  beforeAll(async () => {
    container = await new MySqlContainer(TEST_DB_IMAGE).start();
    db = createDb(`${container.getConnectionUri()}?allowPublicKeyRetrieval=true`);
  });

  afterAll(async () => {
    await db?.destroy();
    await container?.stop().catch(() => undefined);
  });

  it("migrates an empty database, and is idempotent", async () => {
    expect(await migrateToLatest(db)).toEqual(["0001_cache", "0002_devices", "0003_sessions", "0004_config_versions", "0005_firmware_releases", "0006_status_logs_commands", "0007_assets", "0008_followed_state", "0009_firmware_rollout", "0010_device_foreign_keys", "0011_accounts", "0012_drop_secrets"]);
    expect(await migrateToLatest(db)).toEqual([]);
    const { rows } = await sql<{ n: number }>`select count(*) as n from cache`.execute(db);
    expect(Number(rows[0]?.n)).toBe(0);
  });

  it("has real foreign keys to devices, deleting with the device (007 R3.7)", async () => {
    // MySQL ignores inline REFERENCES, so this checks what the server actually has.
    const { rows } = await sql<{ t: string; rule: string }>`
      select table_name as t, delete_rule as rule from information_schema.referential_constraints
      where constraint_schema = database() and referenced_table_name = 'devices' order by table_name`.execute(db);
    expect(keys(rows)).toEqual([
      "commands:CASCADE", "config_versions:CASCADE", "device_events:CASCADE", "device_logs:CASCADE", "device_shares:CASCADE",
      "device_status:CASCADE", "followed_state:CASCADE",
    ]);
  });

  it("has real foreign keys to accounts (010 design \"Data model\")", async () => {
    const { rows } = await sql<{ t: string; rule: string }>`
      select table_name as t, delete_rule as rule from information_schema.referential_constraints
      where constraint_schema = database() and referenced_table_name = 'accounts' order by table_name`.execute(db);
    expect(keys(rows)).toEqual([
      "commands:SET NULL", "config_versions:SET NULL", "device_events:SET NULL", "devices:RESTRICT", "sessions:CASCADE",
    ]);
  });

  it("reports healthy while the database is reachable", async () => {
    const { app } = await buildServer({ db, config: testConfig() });
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", db: true, version: SERVICE_VERSION, commit: "dev" }); // 007 R1.7: local build
    await app.close();
  });

  it("reports 503 when the database goes away", async () => {
    const { app } = await buildServer({ db, config: testConfig() });
    await container.stop();
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: "degraded", db: false });
    await app.close();
  });
});
