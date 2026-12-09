import { MySqlContainer, type StartedMySqlContainer } from "@testcontainers/mysql";
import type { AddressInfo } from "node:net";
import type { Config } from "../src/config.js";
import { buildServer, type Server, type ServerDeps } from "../src/server.js";
import { createDb, type Db } from "../src/store/db.js";
import { migrateToLatest } from "../src/store/migrate.js";

export const ADMIN_SECRET = "test-admin-secret-0123456789abcdef";

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    dbUrl: "mysql://unused",
    publicUrl: "http://localhost",
    adminSecret: ADMIN_SECRET,
    dataDir: "/tmp/radar-test",
    port: 0,
    logLevel: "fatal",
    firmwarePublicKey: undefined,
    coingeckoKey: undefined,
    adsblolKey: undefined,
    offlineAlertMin: 60,
    ...overrides,
  };
}

export type TestDb = { container: StartedMySqlContainer; db: Db };

/** Fresh MySQL 8.4 in Docker, migrated. */
export async function startDb(): Promise<TestDb> {
  const container = await new MySqlContainer("mysql:8.4").start();
  // Same option as docker-compose.yml: plain connection on a private network.
  const db = createDb(`${container.getConnectionUri()}?allowPublicKeyRetrieval=true`);
  await migrateToLatest(db);
  return { container, db };
}

export async function stopDb(t: TestDb | undefined): Promise<void> {
  await t?.db.destroy();
  await t?.container.stop().catch(() => undefined);
}

export type Running = Server & { baseUrl: string; wsUrl: string };

/** Server listening on a random local port, so real WebSocket clients can connect. */
export async function startServer(db: Db, deps: Partial<ServerDeps> = {}): Promise<Running> {
  const server = await buildServer({ db, config: testConfig(), ...deps });
  await server.app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = server.app.server.address() as AddressInfo;
  return { ...server, baseUrl: `http://127.0.0.1:${port}`, wsUrl: `ws://127.0.0.1:${port}/device/ws` };
}
