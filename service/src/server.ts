import fastifyCookie from "@fastify/cookie";
import fastifyFormbody from "@fastify/formbody";
import fastifyMultipart from "@fastify/multipart";
import fastifyWebsocket from "@fastify/websocket";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { Config } from "./config.js";
import { FirmwareReleases } from "./firmware/releases.js";
import { FirmwareRollout } from "./firmware/rollout.js";
import { DEVICE_PROTOCOL, DeviceGateway, deviceToken, type GatewayOptions } from "./gateway/gateway.js";
import { AssetStore } from "./assets/store.js";
import { Http, type Fetch } from "./providers/http.js";
import { createProviders, type Providers } from "./providers/index.js";
import { ScreenPusher } from "./screens/pusher.js";
import { createRegistry, defaultTypes, type ScreenTypeRegistry } from "./screens/registry.js";
import { SettingsService } from "./settings/service.js";
import { Commands, type CommandOptions } from "./status/commands.js";
import { DeviceHealth } from "./status/health.js";
import { LiveLog, type LiveLogOptions } from "./status/livelog.js";
import { ConfigStore } from "./settings/store.js";
import { sha256 } from "./crypto.js";
import { BUILD } from "./version.js";
import { ping, type Db } from "./store/db.js";
import { DeviceRepo } from "./store/devices.js";
import { registerWeb } from "./web/routes.js";
import { SessionStore } from "./web/sessions.js";
import { AccountStore } from "./accounts/accounts.js";
import { DeviceEvents } from "./accounts/events.js";
import { ShareStore } from "./accounts/shares.js";
import { SignInLinks } from "./accounts/links.js";
import { createHumanCheck, type HumanCheck } from "./accounts/turnstile.js";
import { MailBudget } from "./mail/budget.js";
import { createMailer, type Mailer } from "./mail/mailer.js";

export type ServerDeps = {
  db: Db;
  config: Config;
  logger?: FastifyServerOptions["logger"];
  now?: () => number;
  gateway?: Partial<Omit<GatewayOptions, "devices" | "log">>;
  registry?: ScreenTypeRegistry;
  commands?: CommandOptions;
  liveLog?: LiveLogOptions;
  /** Replaces the real HTTP client for data providers (tests use fixtures). */
  fetch?: Fetch;
  providers?: Providers;
  /** Replaces the configured mailer (tests capture sign-in emails). */
  mailer?: Mailer;
  /** Replaces the configured human check (tests use a fake verifier). */
  humanCheck?: HumanCheck;
};

export type Server = {
  app: FastifyInstance;
  gateway: DeviceGateway;
  pusher: ScreenPusher;
  settings: SettingsService;
  health: DeviceHealth;
  commands: Commands;
  liveLog: LiveLog;
  firmware: FirmwareReleases;
  rollout: FirmwareRollout;
};

export async function buildServer(deps: ServerDeps): Promise<Server> {
  const { db, config, logger = false } = deps;
  const now = deps.now ?? Date.now;
  // Runs behind the owner's TLS-terminating reverse proxy (007 R1.6). Trust exactly one
  // hop: the client address is the one that proxy added, not anything the client sent in
  // its own X-Forwarded-For (which would let it dodge the sign-in rate limit).
  const app = Fastify({ logger: redactTokens(logger), trustProxy: (_address: string, hop: number) => hop < 1 });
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
  const settings = new SettingsService(new ConfigStore(db, registry), registry, gateway, pusher, devices, app.log);
  providers.followed.onExpired = (deviceId, entry) => settings.removeFollowed(deviceId, entry);
  providers.followed.onLog = (msg) => app.log.info(msg);

  // Liveness + DB check for monitoring and orchestration (007 R1.5).
  app.get("/healthz", async (_req, reply) => {
    const dbOk = await ping(db);
    return reply.code(dbOk ? 200 : 503).send({ status: dbOk ? "ok" : "degraded", db: dbOk, version: BUILD.version, commit: BUILD.commit });
  });

  const firmware = new FirmwareReleases(db, config.dataDir, config.firmwarePublicKey);
  const rollout = new FirmwareRollout(db, gateway, firmware, config.publicUrl, app.log);

  // Firmware download for a device, authenticated with its own token (008 R1.3).
  app.get<{ Params: { version: string } }>("/device/firmware/:version", async (req, reply) => {
    const token = deviceToken(req.headers);
    const device = token ? await devices.findByTokenHash(sha256(token)) : undefined;
    if (!device) return reply.code(401).send("device token required");
    const file = await rollout.download(req.params.version);
    if (!file) return reply.code(404).send("no such firmware");
    return reply
      .type("application/octet-stream")
      .header("content-length", file.release.size)
      .header("x-radar-sha256", file.release.sha256)
      .send(file.stream);
  });

  // Device link (arch §6). The device authenticates with its token in the upgrade request.
  app.get("/device/ws", { websocket: true }, (socket, req) => {
    gateway.handleConnection(socket, deviceToken(req.headers));
  });

  const health = new DeviceHealth(db, gateway, app.log, now);
  health.start();
  const commands = new Commands(db, gateway, app.log, { now, ...deps.commands });
  const liveLog = new LiveLog(gateway, deps.liveLog); // 011 R2
  // Accounts and sign-in by email (010).
  const sessions = new SessionStore(db, now);
  const links = new SignInLinks(db, now);
  health.alsoPurge(() => links.purge());
  health.alsoPurge(() => sessions.purge());
  registerWeb(app, {
    config,
    sessions,
    accounts: new AccountStore(db, config.adminEmails, now),
    links,
    mailer: deps.mailer ?? createMailer(config.mail, app.log, deps.fetch),
    budget: new MailBudget(db, config.mailMonthlyCap, app.log, now),
    humanCheck: deps.humanCheck ?? createHumanCheck(config.captcha, config.publicUrl, deps.fetch),
    devices,
    gateway,
    settings,
    registry,
    firmware,
    rollout,
    health,
    commands,
    liveLog,
    pusher,
    assets,
    shares: new ShareStore(db),
    events: new DeviceEvents(db),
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
    liveLog.stop();
    clearInterval(assetTimer);
  });
  return { app, gateway, pusher, settings, health, commands, liveLog, firmware, rollout };
}

type LoggerOption = Exclude<FastifyServerOptions["logger"], undefined>;

/**
 * Request logs show the URL; a sign-in link's token (`?t=`) is replaced so it can't be
 * taken from the logs (010 NFR1).
 */
function redactTokens(logger: LoggerOption | undefined): LoggerOption {
  if (!logger || logger === true || typeof logger !== "object") return logger ?? false;
  return {
    ...logger,
    serializers: {
      req: (req: { method: string; url: string; host?: string; ip?: string; socket?: { remotePort?: number } }) => ({
        method: req.method,
        url: req.url.replace(/([?&]t=)[^&#]*/g, "$1[redacted]"),
        host: req.host,
        remoteAddress: req.ip,
        remotePort: req.socket?.remotePort,
      }),
      ...(logger as { serializers?: Record<string, unknown> }).serializers,
    },
  } as LoggerOption;
}
