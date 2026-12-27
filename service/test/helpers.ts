import { MySqlContainer, type StartedMySqlContainer } from "@testcontainers/mysql";
import type { AddressInfo } from "node:net";
import type { Config } from "../src/config.js";
import { fakeFetch, fixture, type Route } from "./context.js";
import { buildServer, type Server, type ServerDeps } from "../src/server.js";
import { createDb, type Db } from "../src/store/db.js";
import { migrateToLatest } from "../src/store/migrate.js";
import { newId } from "../src/crypto.js";
import type { Role } from "../src/store/schema.js";
import { SessionStore } from "../src/web/sessions.js";

/** In RADAR_ADMIN_EMAILS of `testConfig` (010 R3.2). */
export const ADMIN_EMAIL = "owner@example.com";

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    dbUrl: "mysql://unused",
    publicUrl: "http://localhost",
    adminEmails: [ADMIN_EMAIL],
    dataDir: "/tmp/radar-test",
    port: 0,
    logLevel: "fatal",
    firmwarePublicKey: undefined,
    coingeckoKey: undefined,
    adsblolKey: undefined,
    aerodataboxKey: undefined,
    offlineAlertMin: 60,
    mail: { kind: "log" },
    mailMonthlyCap: 200,
    captcha: { kind: "off" },
    ...overrides,
  };
}

export type TestDb = { container: StartedMySqlContainer; db: Db };

/** Image the integration tests run on: MySQL 8.4, or e.g. `RADAR_TEST_DB=mariadb:10.11` (arch §7). */
export const TEST_DB_IMAGE = process.env.RADAR_TEST_DB || "mysql:8.4";

/** Fresh database in Docker, migrated unless `migrate` is false. */
export async function startDb({ migrate = true } = {}): Promise<TestDb> {
  const container = await new MySqlContainer(TEST_DB_IMAGE).start();
  // Same option as docker-compose.yml: plain connection on a private network.
  const db = createDb(`${container.getConnectionUri()}?allowPublicKeyRetrieval=true`);
  if (migrate) await migrateToLatest(db);
  return { container, db };
}

export async function stopDb(t: TestDb | undefined): Promise<void> {
  await t?.db.destroy();
  await t?.container.stop().catch(() => undefined);
}

export const DEFAULT_ROUTES: Route[] = [
  { match: /api\.open-meteo\.com/, body: fixture("weather/open-meteo-current.json") },
  // No aircraft by default, so tests that don't care about flights see a stable rotation.
  { match: /opendata\.adsb\.fi|api\.adsb\.lol/, body: { ac: [] } },
  { match: /api\.coingecko\.com\/api\/v3\/coins\/markets/, body: fixture("crypto/coingecko-markets-eur.json") },
  {
    match: /api\.coingecko\.com\/api\/v3\/coins\/list/,
    body: [
      { id: "bitcoin", symbol: "btc", name: "Bitcoin" },
      { id: "ethereum", symbol: "eth", name: "Ethereum" },
      { id: "solana", symbol: "sol", name: "Solana" },
      { id: "cardano", symbol: "ada", name: "Cardano" },
    ],
  },
];

export type Running = Server & { baseUrl: string; wsUrl: string };

/** Server listening on a random local port, so real WebSocket clients can connect. */
export async function startServer(db: Db, deps: Partial<ServerDeps> = {}): Promise<Running> {
  // Data providers answer from recorded fixtures: tests never call real APIs.
  const server = await buildServer({ db, config: testConfig(), fetch: fakeFetch(DEFAULT_ROUTES).fetch, ...deps });
  await server.app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = server.app.server.address() as AddressInfo;
  return { ...server, baseUrl: `http://127.0.0.1:${port}`, wsUrl: `ws://127.0.0.1:${port}/device/ws` };
}

export type SignedIn = { accountId: string; token: string; cookie: string };

/**
 * An account with a signed-in session, made directly in the database, for tests that
 * aren't about signing in (those go through the emailed link: test/accounts/signin).
 * The account is reused when the address already has one. Defaults: an admin named
 * "Owner"; the address is derived from the name.
 */
export async function signInAs(
  db: Db,
  { name = "Owner", email, role = "admin", now = Date.now }: { name?: string; email?: string; role?: Role; now?: () => number } = {},
): Promise<SignedIn> {
  const address = email ?? (name === "Owner" ? ADMIN_EMAIL : `${name.toLowerCase().replace(/[^a-z0-9]+/g, ".")}@example.com`);
  let account = await db.selectFrom("accounts").select("id").where("email", "=", address).executeTakeFirst();
  if (!account) {
    account = { id: newId("acc") };
    await db.insertInto("accounts").values({ id: account.id, email: address, role, display_name: name }).execute();
  }
  const token = await new SessionStore(db, now).create(account.id);
  return { accountId: account.id, token, cookie: `radar_session=${token}` };
}

/** Full paths starting with `prefix` from Fastify's route tree ("└── /", children indented by 4 more). */
export function routesUnder(tree: string, prefix: string): string[] {
  const stack: string[] = [];
  const out: string[] = [];
  for (const line of tree.split("\n")) {
    const m = /^([│├└─\s]*)(\S+)/.exec(line);
    if (!m) continue;
    const depth = m[1]!.length / 4 - 1;
    stack[depth] = (depth ? stack[depth - 1]! : "") + m[2]!;
    stack.length = depth + 1;
    if (stack[depth]!.startsWith(prefix) && line.includes("(")) out.push(stack[depth]!);
  }
  return out;
}
