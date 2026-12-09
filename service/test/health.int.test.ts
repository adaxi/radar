import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import { createDb, type Db } from "../src/store/db.js";
import { migrateToLatest } from "../src/store/migrate.js";
import { MySqlContainer, type StartedMySqlContainer } from "@testcontainers/mysql";
import { testConfig } from "./helpers.js";

// 007 R1.3–R1.5: empty database is migrated on start; /healthz reflects DB reachability.
describe("health and migrations (MySQL)", () => {
  let container: StartedMySqlContainer;
  let db: Db;

  beforeAll(async () => {
    container = await new MySqlContainer("mysql:8.4").start();
    db = createDb(`${container.getConnectionUri()}?allowPublicKeyRetrieval=true`);
  });

  afterAll(async () => {
    await db?.destroy();
    await container?.stop().catch(() => undefined);
  });

  it("migrates an empty database, and is idempotent", async () => {
    expect(await migrateToLatest(db)).toEqual(["0001_cache", "0002_devices", "0003_sessions", "0004_config_versions", "0005_firmware_releases", "0006_status_logs_commands", "0007_assets", "0008_followed_state", "0009_firmware_rollout"]);
    expect(await migrateToLatest(db)).toEqual([]);
    const { rows } = await sql<{ n: number }>`select count(*) as n from cache`.execute(db);
    expect(Number(rows[0]?.n)).toBe(0);
  });

  it("reports healthy while the database is reachable", async () => {
    const { app } = await buildServer({ db, config: testConfig() });
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", db: true });
    await app.close();
  });

  it("reports 503 when the database goes away", async () => {
    const { app } = await buildServer({ db, config: testConfig() });
    await container.stop();
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: "degraded", db: false });
    await app.close();
  });
});
