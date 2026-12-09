import fastifyCookie from "@fastify/cookie";
import fastifyFormbody from "@fastify/formbody";
import fastifyWebsocket from "@fastify/websocket";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { Config } from "./config.js";
import { DeviceGateway, type GatewayOptions } from "./gateway/gateway.js";
import { ProviderCache } from "./providers/cache.js";
import { defaultSettingsSource, ScreenPusher } from "./screens/pusher.js";
import { createRegistry, type ScreenTypeRegistry } from "./screens/registry.js";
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
};

export type Server = {
  app: FastifyInstance;
  gateway: DeviceGateway;
  pusher: ScreenPusher;
};

export async function buildServer(deps: ServerDeps): Promise<Server> {
  const { db, config, logger = false } = deps;
  const now = deps.now ?? Date.now;
  // Runs behind the owner's TLS-terminating reverse proxy (007 R1.6).
  const app = Fastify({ logger, trustProxy: true });
  await app.register(fastifyCookie);
  await app.register(fastifyFormbody);
  await app.register(fastifyWebsocket, { options: { maxPayload: 64 * 1024 } });

  const devices = new DeviceRepo(db);
  const gateway = new DeviceGateway({ devices, log: app.log, now, ...deps.gateway });
  const pusher = new ScreenPusher({
    gateway,
    registry: deps.registry ?? createRegistry(),
    log: app.log,
    now,
    cache: new ProviderCache(db, now),
    source: defaultSettingsSource(async (id) => (await devices.get(id))?.name ?? id),
  });

  // Liveness + DB check for monitoring and orchestration (007 R1.5).
  app.get("/healthz", async (_req, reply) => {
    const dbOk = await ping(db);
    return reply.code(dbOk ? 200 : 503).send({ status: dbOk ? "ok" : "degraded", db: dbOk });
  });

  // Device link (arch §6). The device authenticates with its token in the upgrade request.
  app.get("/device/ws", { websocket: true }, (socket, req) => {
    gateway.handleConnection(socket, req.headers.authorization);
  });

  registerWeb(app, { config, sessions: new SessionStore(db, now), devices, gateway, now });

  app.addHook("onClose", async () => pusher.stop());
  return { app, gateway, pusher };
}
