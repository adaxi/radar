import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import { newDeviceSecret, normaliseDeviceSecret, safeEqual, sha256 } from "../crypto.js";
import sharp from "sharp";
import type { AssetStore } from "../assets/store.js";
import { MAX_IMAGE_BYTES, type FirmwareReleases } from "../firmware/releases.js";
import type { FirmwareRollout } from "../firmware/rollout.js";
import type { DeviceGateway } from "../gateway/gateway.js";
import { composeLayers, placeholder } from "../render/compose.js";
import { encodePng } from "../render/encode.js";
import type { ScreenPusher } from "../screens/pusher.js";
import { COMMANDS, type CommandName, type Commands } from "../status/commands.js";
import type { DeviceHealth, LogLevel } from "../status/health.js";
import { blockedReason } from "../screens/gating.js";
import type { ScreenTypeRegistry } from "../screens/registry.js";
import { fieldErrors, fieldLabel, parseForm, renderForm, toJsonSchema, type FormBody, type Suggestions } from "../settings/form.js";
import { buildConfigSchema, type ConfigDoc } from "../settings/schema.js";
import { diffConfig } from "../settings/diff.js";
import type { SettingsService } from "../settings/service.js";
import type { DeviceRepo } from "../store/devices.js";
import type { AssetKind, DeviceRow } from "../store/schema.js";
import { STATIC, webModule } from "./assets.js";
import type { SafeHtml } from "./html.js";
import { FailureLimiter } from "./rateLimit.js";
import { SESSION_TTL_MS, type Session, type SessionStore } from "./sessions.js";
import * as views from "./views.js";

export const SESSION_COOKIE = "radar_session";

export type WebDeps = {
  config: Config;
  sessions: SessionStore;
  devices: DeviceRepo;
  gateway: DeviceGateway;
  settings: SettingsService;
  registry: ScreenTypeRegistry;
  firmware: FirmwareReleases;
  rollout: FirmwareRollout;
  health: DeviceHealth;
  commands: Commands;
  pusher: ScreenPusher;
  assets: AssetStore;
  suggestions?: () => Promise<Suggestions>;
  /** Followed flight numbers that can't be found yet (006 R1.4). */
  unknownFlights?: (flightNos: string[]) => Promise<string[]>;
  now?: () => number;
};

declare module "fastify" {
  interface FastifyRequest {
    session?: Session | undefined;
    device?: DeviceRow | undefined;
  }
}

function send(reply: FastifyReply, page: SafeHtml, code = 200) {
  return reply.code(code).type("text/html; charset=utf-8").send(page.value);
}

/** Only same-site relative paths, so `next` can't become an open redirect. */
function safeNext(next: unknown): string {
  return typeof next === "string" && /^\/(?!\/)[^\\]*$/.test(next) ? next : "/";
}

export function registerWeb(app: FastifyInstance, deps: WebDeps): void {
  const now = deps.now ?? Date.now;
  const limiter = new FailureLimiter(now);
  const secure = deps.config.publicUrl.startsWith("https://");
  const configSchema = buildConfigSchema(deps.registry);
  const alertMs = deps.config.offlineAlertMin * 60_000;
  const suggest = async (): Promise<Suggestions> => (await deps.suggestions?.()) ?? {};
  /** Screen toggles this device's firmware can't use (008 R4.3). */
  const lockedFor = (d: DeviceRow) => {
    const caps = deps.gateway.connected(d.id)?.caps;
    const out: Record<string, string> = {};
    for (const t of deps.registry.values()) {
      const why = blockedReason(t, d.fw_current, caps);
      if (why) out[`screens.${t.id}.enabled`] = why;
    }
    return out;
  };
  const formSchema = toJsonSchema(configSchema);

  app.get<{ Params: { "*": string } }>("/static/web/*", async (req, reply) => {
    const mod = webModule(req.params["*"]);
    if (!mod) return send(reply, views.notFoundPage(), 404);
    reply.header("cache-control", "no-cache").header("etag", mod.etag);
    if (req.headers["if-none-match"] === mod.etag) return reply.code(304).send();
    return reply.type("text/javascript; charset=utf-8").send(mod.body);
  });

  app.get<{ Params: { file: string } }>("/static/:file", async (req, reply) => {
    const file = STATIC[req.params.file];
    if (!file) return send(reply, views.notFoundPage(), 404);
    // URLs carry a content hash (assetUrl), so a long cache is safe.
    return reply.type(file.type).header("cache-control", "public, max-age=31536000, immutable").send(file.body);
  });

  // CSRF: session cookies are SameSite=Lax and every POST must come from our own origin.
  app.addHook("preHandler", async (req, reply) => {
    if (req.method !== "POST" || req.url.startsWith("/device/")) return;
    const source = req.headers.origin ?? req.headers.referer;
    let host: string | undefined;
    try {
      host = source ? new URL(source).host : undefined;
    } catch {
      host = undefined;
    }
    // Normalise both sides through URL so default ports (":80", ":443") compare equal.
    if (host !== new URL(`${req.protocol}://${req.host}`).host) {
      return reply.code(403).send("Cross-site request refused");
    }
  });

  app.addHook("preHandler", async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return;
    const session = await deps.sessions.lookup(token);
    if (session?.scope.startsWith("device:")) {
      // A regenerated device secret ends sessions made with the old one (007 R2.5).
      const device = await deps.devices.get(session.scope.slice("device:".length));
      if (!device || device.secret_version !== session.secretVersion) return;
    }
    req.session = session;
  });

  const toSignIn = (req: FastifyRequest, reply: FastifyReply) =>
    reply.redirect(`/signin?next=${encodeURIComponent(req.url)}`);

  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.session?.scope !== "admin") return toSignIn(req, reply);
  };

  /** Admin, or a session signed in with this device's secret (007 R2.3). */
  const requireDevice = async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const scope = req.session?.scope;
    if (!scope) return toSignIn(req, reply);
    if (scope !== "admin" && scope !== `device:${req.params.id}`) return send(reply, views.notFoundPage(), 404);
    req.device = await deps.devices.get(req.params.id);
    if (!req.device) return send(reply, views.notFoundPage(), 404);
  };

  // ---- Sign-in -----------------------------------------------------------------

  app.get<{ Querystring: { next?: string } }>("/signin", async (req, reply) =>
    send(reply, views.signInPage({ next: safeNext(req.query.next) })),
  );

  app.post<{ Body: { secret?: string; name?: string; next?: string } }>("/signin", async (req, reply) => {
    const { secret = "", name = "", next } = req.body ?? {};
    const key = req.ip;
    const wait = limiter.retryAfter(key);
    if (wait > 0) {
      reply.header("retry-after", Math.ceil(wait / 1000));
      return send(reply, views.signInPage({ error: "Too many attempts. Try again later.", name }), 429);
    }
    const displayName = name.trim().slice(0, 64);
    if (!displayName) return send(reply, views.signInPage({ error: "Please enter your name.", name }), 400);

    let scope: Session["scope"] | undefined;
    let secretVersion = 0;
    let landing = safeNext(next);
    if (safeEqual(secret, deps.config.adminSecret)) {
      scope = "admin";
    } else {
      const normalised = normaliseDeviceSecret(secret);
      const device = normalised.length === 24 ? await deps.devices.findBySecretHash(sha256(normalised)) : undefined;
      if (device) {
        scope = `device:${device.id}`;
        secretVersion = device.secret_version;
        if (!landing.startsWith(`/d/${device.id}`)) landing = `/d/${device.id}`;
      }
    }
    if (!scope) {
      limiter.fail(key);
      return send(reply, views.signInPage({ error: "That secret isn't right.", name }), 401);
    }
    limiter.succeed(key);
    const token = await deps.sessions.create(scope, displayName, secretVersion);
    reply.setCookie(SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure,
      maxAge: SESSION_TTL_MS / 1000,
    });
    return reply.redirect(landing, 303);
  });

  app.post("/signout", async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deps.sessions.destroy(token);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.redirect("/signin", 303);
  });

  // ---- Devices -----------------------------------------------------------------

  const card = (d: DeviceRow): views.DeviceCard => ({ ...d, online: deps.gateway.isOnline(d.id), linked: d.token_hash !== null });
  const cards = async (): Promise<views.DeviceCard[]> => (await deps.devices.list()).map(card);
  const isAdmin = (req: FastifyRequest) => req.session?.scope === "admin";
  /** The device's own time zone, for times on its pages (007 design "Look and feel"). */
  const timeZoneOf = async (id: string): Promise<string> => {
    const tz = (await deps.settings.current(id)).doc.general?.timezone;
    return typeof tz === "string" ? tz : "Europe/Brussels";
  };
  /** "crypto:0" → "Crypto prices", "flight:4ca7b1" → "Planes overhead · 4ca7b1". */
  const SCREEN_TYPE_OF: Record<string, string> = { flight: "flights", "followed-event": "followed" };
  const screenName = (id: string): string => {
    const colon = id.indexOf(":");
    const prefix = colon < 0 ? id : id.slice(0, colon);
    const rest = colon < 0 ? "" : id.slice(colon + 1);
    const title = deps.registry.get(SCREEN_TYPE_OF[prefix] ?? prefix)?.title;
    if (!title) return id;
    if (/^\d+$/.test(rest)) return Number(rest) === 0 ? title : `${title} · ${Number(rest) + 1}`; // crypto pages
    return rest ? `${title} · ${rest.replace(/:/g, " · ")}` : title;
  };

  app.get("/", async (req, reply) => {
    const scope = req.session?.scope;
    if (scope?.startsWith("device:")) return reply.redirect(`/d/${scope.slice("device:".length)}`);
    if (scope !== "admin") return toSignIn(req, reply);
    const removed = (req.query as { removed?: string }).removed;
    return send(reply, views.dashboardPage(await cards(), now(), alertMs, removed));
  });

  app.get("/partials/devices", { preHandler: requireAdmin }, async (_req, reply) =>
    send(reply, views.deviceCards(await cards(), now(), alertMs)),
  );

  app.get("/devices/add", { preHandler: requireAdmin }, async (_req, reply) => send(reply, views.addDevicePage({})));

  app.post<{ Body: { code?: string; name?: string } }>(
    "/devices/add",
    { preHandler: requireAdmin },
    async (req, reply) => {
      const code = (req.body?.code ?? "").trim();
      const name = (req.body?.name ?? "").trim().slice(0, 64);
      if (!code || !name) {
        return send(reply, views.addDevicePage({ error: "Enter both the code and a name.", code, name }), 400);
      }
      const id = await deps.gateway.claim(code, name);
      if (!id) {
        const error = "No device is showing that code. Check the panel; codes change every 15 minutes.";
        return send(reply, views.addDevicePage({ error, code, name }), 400);
      }
      return reply.redirect(`/d/${id}`, 303);
    },
  );

  app.get<{ Params: { id: string } }>("/d/:id", { preHandler: requireDevice }, async (req, reply) => {
    const id = req.device!.id;
    const [status, commands, releases] = await Promise.all([deps.health.status(id), deps.commands.list(id), deps.firmware.list()]);
    return send(
      reply,
      views.devicePage(card(req.device!), now(), {
        admin: isAdmin(req),
        status,
        commands,
        screenIds: deps.pusher.screenIds(id),
        screenName,
        releases,
        notice: (req.query as { fw?: string }).fw,
      }),
    );
  });

  // ---- Firmware updates (008 R1.2, R1.6) ---------------------------------------------

  app.post<{ Params: { id: string }; Body: { version?: string; urgent?: string } }>(
    "/d/:id/firmware",
    { preHandler: requireDevice },
    async (req, reply) => {
      const result = await deps.rollout.setTarget(req.device!, req.body?.version ?? "", req.body?.urgent === "true");
      const note = result.ok ? "" : `?fw=${encodeURIComponent(result.error)}`;
      return reply.redirect(`/d/${req.device!.id}${note}#firmware`, 303);
    },
  );

  // ---- Live preview (007 R5.3) ------------------------------------------------------

  app.get<{ Params: { id: string } }>("/d/:id/preview.png", { preHandler: requireDevice }, async (req, reply) => {
    const id = req.device!.id;
    const online = deps.gateway.isOnline(id);
    const current = (await deps.health.status(id))?.status.screen;
    const screen = online && current ? deps.pusher.screen(id, current) : undefined;
    const canvas = screen
      ? composeLayers(screen.layers)
      : placeholder(!online ? ["device offline"] : current ? ["preview not available"] : ["status screen"]);
    return reply.type("image/png").header("cache-control", "no-store").send(encodePng(canvas, 4));
  });

  app.post<{ Params: { id: string } }>("/d/:id/preview", { preHandler: requireDevice }, async (req, reply) => {
    const id = req.device!.id;
    if (deps.gateway.isOnline(id)) {
      // Ask the device what it shows now; wait briefly for the answer.
      const answer = deps.health.nextStatus(id, 3000);
      await deps.commands.send(id, "status_now", {}, req.session!.displayName);
      await answer;
    }
    if (req.headers["hx-request"]) return send(reply, views.previewImage(id, now()));
    return reply.redirect(`/d/${id}`, 303);
  });

  // ---- Remote commands (007 R6) -------------------------------------------------------

  app.post<{ Params: { id: string }; Body: { name?: string; screen?: string } }>(
    "/d/:id/commands",
    { preHandler: requireDevice },
    async (req, reply) => {
      const id = req.device!.id;
      const name = req.body?.name as CommandName | undefined;
      if (!name || !COMMANDS.includes(name) || name === "status_now") return send(reply, views.notFoundPage(), 400);
      const args: Record<string, unknown> = {};
      if (name === "show_screen") {
        const screen = req.body?.screen ?? "";
        if (!deps.pusher.screenIds(id).includes(screen)) return send(reply, views.notFoundPage(), 400);
        args.screen = screen;
      }
      await deps.commands.send(id, name, args, req.session!.displayName);
      if (req.headers["hx-request"]) return send(reply, views.commandList(id, await deps.commands.list(id), now(), screenName));
      return reply.redirect(`/d/${id}#actions`, 303);
    },
  );

  app.get<{ Params: { id: string } }>("/d/:id/partials/commands", { preHandler: requireDevice }, async (req, reply) =>
    send(reply, views.commandList(req.device!.id, await deps.commands.list(req.device!.id), now(), screenName)),
  );

  app.get<{ Params: { id: string } }>("/d/:id/setup-mode", { preHandler: requireDevice }, async (req, reply) =>
    send(reply, views.setupModePage(req.device!, isAdmin(req))),
  );

  // ---- Logs (007 R5.2) ------------------------------------------------------------------

  app.get<{ Params: { id: string }; Querystring: { level?: string } }>(
    "/d/:id/logs",
    { preHandler: requireDevice },
    async (req, reply) => {
      const level = ["e", "w", "i", "d"].includes(req.query.level ?? "") ? (req.query.level as LogLevel) : undefined;
      const logs = await deps.health.logs(req.device!.id, level);
      return send(reply, views.logsPage(req.device!, logs, level, await timeZoneOf(req.device!.id), isAdmin(req)));
    },
  );

  // Show-once device secret (007 R2.2, R2.5): only the hash is kept.
  app.post<{ Params: { id: string } }>("/d/:id/secret", { preHandler: requireAdmin }, async (req, reply) => {
    const device = await deps.devices.get(req.params.id);
    if (!device) return send(reply, views.notFoundPage(), 404);
    const secret = newDeviceSecret();
    await deps.devices.setSecret(device.id, sha256(normaliseDeviceSecret(secret)));
    reply.header("cache-control", "no-store");
    return send(reply, views.secretPage(device, secret, deps.config.publicUrl));
  });

  // Revoke the device's credential: it disconnects and shows a pairing code again (007 R3.6).
  // Settings and history stay; entering the new code links the same device back.
  app.post<{ Params: { id: string }; Body: { confirm?: string } }>("/d/:id/unlink", { preHandler: requireAdmin }, async (req, reply) => {
    const device = await deps.devices.get(req.params.id);
    if (!device) return send(reply, views.notFoundPage(), 404);
    if (req.body?.confirm !== "on") return reply.redirect(`/d/${device.id}`, 303);
    await deps.gateway.revoke(device.id);
    return reply.redirect(`/d/${device.id}`, 303);
  });

  // Remove a device and everything it had (007 R3.7).
  app.post<{ Params: { id: string }; Body: { confirm?: string } }>("/d/:id/remove", { preHandler: requireAdmin }, async (req, reply) => {
    const device = await deps.devices.get(req.params.id);
    if (!device) return send(reply, views.notFoundPage(), 404);
    if (req.body?.confirm !== "on") return reply.redirect(`/d/${device.id}`, 303);
    await deps.gateway.remove(device.id);
    return reply.redirect(`/?removed=${encodeURIComponent(device.name)}`, 303);
  });

  // ---- Settings (007 R4) -----------------------------------------------------------

  app.get<{ Params: { id: string }; Querystring: { saved?: string; notfound?: string } }>(
    "/d/:id/settings",
    { preHandler: requireDevice },
    async (req, reply) => {
      const { version, doc } = await deps.settings.current(req.device!.id);
      const saved = req.query.saved === "1" ? (deps.gateway.isOnline(req.device!.id) ? "online" : "offline") : undefined;
      const notFound = (req.query.notfound ?? "").split(",").filter((f) => /^[A-Z0-9]{3,9}$/.test(f));
      return send(
        reply,
        views.settingsPage(req.device!, renderForm(formSchema, doc, {}, await suggest(), lockedFor(req.device!)), version, { saved, notFound }, isAdmin(req)),
      );
    },
  );

  app.post<{ Params: { id: string }; Body: FormBody }>(
    "/d/:id/settings",
    { preHandler: requireDevice },
    async (req, reply) => {
      const device = req.device!;
      const body = req.body ?? {};
      const baseVersion = Number(Array.isArray(body.base_version) ? body.base_version[0] : body.base_version) || 0;
      const current = await deps.settings.current(device.id);
      const submitted = parseForm(formSchema, body, current.doc);
      const parsed = configSchema.safeParse(submitted);
      const locked = lockedFor(device);
      const errors = parsed.success ? {} : fieldErrors(parsed.error);
      if (parsed.success) {
        // A gated screen can't be switched on, even by a hand-made request (008 R4.3).
        for (const [path, why] of Object.entries(locked)) {
          const typeId = path.split(".")[1]!;
          if ((parsed.data as ConfigDoc).screens[typeId]?.enabled && !current.doc.screens[typeId]?.enabled) errors[path] = why;
        }
      }
      if (!parsed.success || Object.keys(errors).length) {
        // Nothing is saved; the form comes back with field-level messages (007 R4.3).
        const form = renderForm(formSchema, submitted, errors, await suggest(), locked);
        return send(reply, views.settingsPage(device, form, baseVersion, { invalid: true }, isAdmin(req)), 400);
      }
      const author = req.session!.displayName;
      const result = await deps.settings.save(device.id, parsed.data as ConfigDoc, author, baseVersion);
      if (!result.ok) {
        // Someone saved in between: keep this person's edits on screen, show what the other
        // person changed, don't overwrite (007 R4.7).
        const form = renderForm(formSchema, submitted, {}, await suggest(), locked);
        const base = await deps.settings.version(device.id, baseVersion);
        const latest = (await deps.settings.history(device.id))[0];
        const changes = diffConfig(base, result.conflict.doc).map((c) => ({ ...c, label: fieldLabel(formSchema, c.path) }));
        const conflict = { by: latest?.author ?? "Someone", changes };
        return send(reply, views.settingsPage(device, form, result.conflict.version, { conflict }, isAdmin(req)), 409);
      }
      // Saved either way; flights that can't be found yet only get a warning (006 R1.4).
      const followed = ((parsed.data as ConfigDoc).screens.followed?.settings as { flights?: { flight_no: string }[] } | undefined)?.flights ?? [];
      const unknown = followed.length ? ((await deps.unknownFlights?.(followed.map((f) => f.flight_no))) ?? []) : [];
      const warn = unknown.length ? `&notfound=${encodeURIComponent(unknown.join(","))}` : "";
      return reply.redirect(`/d/${device.id}/settings?saved=1${warn}`, 303);
    },
  );

  // ---- Settings history (007 R4.6) ---------------------------------------------------

  app.get<{ Params: { id: string }; Querystring: { restored?: string } }>(
    "/d/:id/history",
    { preHandler: requireDevice },
    async (req, reply) => {
      const versions = await deps.settings.history(req.device!.id);
      const entries = await Promise.all(
        versions.map(async (v, i) => ({
          version: v.version,
          author: v.author,
          createdAt: v.createdAt,
          current: i === 0,
          changes: diffConfig(versions[i + 1]?.doc ?? (await deps.settings.version(req.device!.id, 0)), v.doc).map((c) => ({
            ...c,
            label: fieldLabel(formSchema, c.path),
          })),
        })),
      );
      const restored = Number(req.query.restored) || undefined;
      return send(reply, views.historyPage(req.device!, entries, restored, await timeZoneOf(req.device!.id), isAdmin(req)));
    },
  );

  app.post<{ Params: { id: string; version: string } }>(
    "/d/:id/history/:version/restore",
    { preHandler: requireDevice },
    async (req, reply) => {
      const device = req.device!;
      const version = Number(req.params.version);
      const doc = Number.isInteger(version) ? await deps.settings.version(device.id, version) : undefined;
      if (!doc) return send(reply, views.notFoundPage(), 404);
      const current = await deps.settings.current(device.id);
      // Restoring = saving an old version again, so it stays in the history too.
      const author = `${req.session!.displayName.slice(0, 40)} (restored v${version})`;
      await deps.settings.save(device.id, doc, author, current.version);
      return reply.redirect(`/d/${device.id}/history?restored=${version}`, 303);
    },
  );

  app.get("/emulator", { preHandler: requireAdmin }, async (_req, reply) => send(reply, views.emulatorPage()));

  // ---- Logos and icons (008 R5) ------------------------------------------------------

  const KINDS: AssetKind[] = ["airline_logo", "coin_logo", "icon"];

  app.get<{ Querystring: { uploaded?: string } }>("/assets", { preHandler: requireAdmin }, async (req, reply) =>
    send(reply, views.assetsPage(await deps.assets.list(), { uploaded: req.query.uploaded })),
  );

  app.get<{ Params: { kind: string; key: string } }>("/assets/:kind/:key.png", { preHandler: requireAdmin }, async (req, reply) => {
    const row = KINDS.includes(req.params.kind as AssetKind)
      ? await deps.assets.get(req.params.kind as AssetKind, req.params.key)
      : undefined;
    if (!row?.file) return send(reply, views.notFoundPage(), 404);
    const png = await sharp(row.file).resize(96, 96, { fit: "inside" }).png().toBuffer();
    return reply.type("image/png").header("cache-control", "no-cache").send(png);
  });

  app.post("/assets", { preHandler: requireAdmin }, async (req, reply) => {
    const fields: Record<string, string> = {};
    let bytes: Buffer = Buffer.alloc(0);
    try {
      for await (const part of req.parts({ limits: { fileSize: 2 * 1024 * 1024 + 1, files: 1, fields: 5 } })) {
        if (part.type === "file") bytes = await part.toBuffer();
        else fields[part.fieldname] = String(part.value);
      }
    } catch {
      return send(reply, views.assetsPage(await deps.assets.list(), { error: "Image is larger than 2 MB." }), 413);
    }
    const kind = fields.kind as AssetKind;
    if (!KINDS.includes(kind)) return send(reply, views.assetsPage(await deps.assets.list(), { error: "Pick a kind." }), 400);
    const key = (fields.key ?? "").trim();
    const result = await deps.assets.upload(kind, key, bytes, req.session!.displayName);
    if (!result.ok) return send(reply, views.assetsPage(await deps.assets.list(), { error: result.error }), 400);
    // Screens pick it up on their next build; rebuild online devices now.
    for (const d of await deps.devices.list()) if (deps.gateway.isOnline(d.id)) void deps.pusher.refresh(d.id);
    return reply.redirect(`/assets?uploaded=${encodeURIComponent(`${kind}/${key}`)}`, 303);
  });

  // ---- Firmware releases (008 R1.1) -------------------------------------------------

  /** Version → names of the devices that run it, marked on the releases list. */
  const runningOn = async (): Promise<Record<string, string[]>> => {
    const out: Record<string, string[]> = {};
    for (const d of await deps.devices.list()) if (d.fw_current) (out[d.fw_current] ??= []).push(d.name);
    return out;
  };

  app.get<{ Querystring: { uploaded?: string } }>("/firmware", { preHandler: requireAdmin }, async (req, reply) =>
    send(
      reply,
      views.firmwarePage(await deps.firmware.list(), { uploaded: req.query.uploaded, keyError: deps.firmware.keyError }, await runningOn()),
    ),
  );

  app.post("/firmware", { preHandler: requireAdmin }, async (req, reply) => {
    const fields: Record<string, string> = {};
    let image: Buffer = Buffer.alloc(0);
    let tooLarge = false;
    try {
      for await (const part of req.parts({ limits: { fileSize: MAX_IMAGE_BYTES + 1, files: 2, fields: 10 } })) {
        if (part.type === "file") {
          const data = await part.toBuffer();
          if (part.fieldname === "image") {
            image = data;
            tooLarge = part.file.truncated;
          } else if (part.fieldname === "signature_file") {
            fields.signature_file = data.toString("utf8");
          }
        } else {
          fields[part.fieldname] = String(part.value);
        }
      }
    } catch {
      tooLarge = true;
    }
    const render = async (error: string, code: number) =>
      send(reply, views.firmwarePage(await deps.firmware.list(), { error, keyError: deps.firmware.keyError }, await runningOn()), code);
    if (tooLarge) return render("The image is larger than an app slot (3 MB).", 413);
    const result = await deps.firmware.upload({
      version: fields.version ?? "",
      notes: fields.notes ?? "",
      image,
      signature: (fields.signature || fields.signature_file || "").trim(),
      uploadedBy: req.session!.displayName,
    });
    if (!result.ok) return render(result.error, 400);
    return reply.redirect(`/firmware?uploaded=${encodeURIComponent(result.release.version)}`, 303);
  });

  app.setNotFoundHandler((_req, reply) => send(reply, views.notFoundPage(), 404));
}
