import fastifyCookie from "@fastify/cookie";
import fastifyFormbody from "@fastify/formbody";
import fastifyMultipart from "@fastify/multipart";
import fastifyWebsocket from "@fastify/websocket";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { Config } from "./config.js";
import { FirmwareReleases } from "./firmware/releases.js";
import { DEVICE_PROTOCOL, DeviceGateway, deviceToken, type GatewayOptions } from "./gateway/gateway.js";
import { AssetStore } from "./assets/store.js";
import { Http, type Fetch } from "./providers/http.js";
import { createProviders, type Providers } from "./providers/index.js";
import { ScreenPusher } from "./screens/pusher.js";
import { createRegistry, defaultTypes, type ScreenTypeRegistry } from "./screens/registry.js";
import { SettingsService } from "./settings/service.js";
import { Commands, type CommandOptions } from "./status/commands.js";
import { DeviceHealth } from "./status/health.js";
import { ConfigStore } from "./settings/store.js";
import { ping, type Db } from "./store/db.js";
import { DeviceRepo } from "./store/devices.js";
import { registerWeb } from "./web/routes.js";
import { SessionStore } from "./web/sessions.js";

export type ServerDeps = {
  db: Db;
  config: Config;
  logger?: FastifyServerOptions["logger"];
  now?: () => number;
  gateway?: Partial<Omit<GatewayOptions, "devices" | "log">>;
  registry?: ScreenTypeRegistry;
  commands?: CommandOptions;
  /** Replaces the real HTTP client for data providers (tests use fixtures). */
  fetch?: Fetch;
  providers?: Providers;
};

export type Server = {
  app: FastifyInstance;
  gateway: DeviceGateway;
  pusher: ScreenPusher;
  settings: SettingsService;
  health: DeviceHealth;
  commands: Commands;
};

export async function buildServer(deps: ServerDeps): Promise<Server> {
  const { db, config, logger = false } = deps;
  const now = deps.now ?? Date.now;
  // Runs behind the owner's TLS-terminating reverse proxy (007 R1.6).
  const app = Fastify({ logger, trustProxy: true });
  await app.register(fastifyCookie);
  await app.register(fastifyFormbody);
  await app.register(fastifyMultipart);
  await app.register(fastifyWebsocket, {
    options: {
      maxPayload: 64 * 1024,
      // Browsers can't set headers on a WebSocket, so the emulator sends its token as a
      // subprotocol next to "radar.v1" (009 design, arch §6).
      handleProtocols: (protocols: Set<string>) => (protocols.has(DEVICE_PROTOCOL) ? DEVICE_PROTOCOL : false),
    },
  });

  const devices = new DeviceRepo(db);
  const gateway = new DeviceGateway({ devices, log: app.log, now, ...deps.gateway });
  const assets = new AssetStore(db, new Http(deps.fetch), config.dataDir, now);
  const providers =
    deps.providers ?? createProviders({ config, db, now, logos: assets, ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  const registry = deps.registry ?? createRegistry(defaultTypes(providers));
  // Coin list for validating settings and suggesting coins (004 R2.2); retried on use.
  void providers.crypto.loadIndex().catch(() => undefined);
  void providers.crypto.loadSuggestions().catch(() => undefined);
  // Downloaded logos are refreshed weekly; checked once a day (008 R5.3).
  const assetTimer = setInterval(() => void assets.refreshOld().catch(() => undefined), 24 * 3600_000);
  const pusher = new ScreenPusher({
    gateway,
    registry,
    log: app.log,
    now,
    providers,
  });
  // Feeds the pusher each device's saved settings (007 R4).
  const settings = new SettingsService(new ConfigStore(db, registry), registry, gateway, pusher, devices);
  providers.followed.onExpired = (deviceId, entry) => settings.removeFollowed(deviceId, entry);

  // Liveness + DB check for monitoring and orchestration (007 R1.5).
  app.get("/healthz", async (_req, reply) => {
    const dbOk = await ping(db);
    return reply.code(dbOk ? 200 : 503).send({ status: dbOk ? "ok" : "degraded", db: dbOk });
  });

  // Device link (arch §6). The device authenticates with its token in the upgrade request.
  app.get("/device/ws", { websocket: true }, (socket, req) => {
    gateway.handleConnection(socket, deviceToken(req.headers));
  });

  const firmware = new FirmwareReleases(db, config.dataDir, config.firmwarePublicKey);
  const health = new DeviceHealth(db, gateway, app.log, now);
  health.start();
  const commands = new Commands(db, gateway, app.log, { now, ...deps.commands });
  registerWeb(app, {
    config,
    sessions: new SessionStore(db, now),
    devices,
    gateway,
    settings,
    registry,
    firmware,
    health,
    commands,
    pusher,
    assets,
    unknownFlights: async (flightNos) => {
      const unknown: string[] = [];
      for (const fn of flightNos) if (!(await providers.followed.resolve(fn).catch(() => null))?.route) unknown.push(fn);
      return unknown;
    },
    suggestions: async () => {
      // Fetched at start-up; if that failed (CoinGecko down or rate-limited), try again now (007 R4.12).
      if (providers.crypto.suggestions().length === 0) {
        const wait = new Promise((r) => setTimeout(r, 3000).unref());
        await Promise.race([providers.crypto.loadSuggestions().catch(() => undefined), wait]);
        void providers.crypto.loadIndex().catch(() => undefined);
      }
      return {
        coins: providers.crypto.suggestions().map((c) => ({ value: c.id, label: `${c.name} (${c.symbol.toUpperCase()})` })),
      };
    },
    now,
  });

  app.addHook("onClose", async () => {
    pusher.stop();
    health.stop();
    commands.stop();
    clearInterval(assetTimer);
  });
  return { app, gateway, pusher, settings, health, commands };
}
