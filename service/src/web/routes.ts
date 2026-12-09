import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import { newDeviceSecret, normaliseDeviceSecret, safeEqual, sha256 } from "../crypto.js";
import { MAX_IMAGE_BYTES, type FirmwareReleases } from "../firmware/releases.js";
import type { DeviceGateway } from "../gateway/gateway.js";
import type { ScreenTypeRegistry } from "../screens/registry.js";
import { fieldErrors, parseForm, renderForm, toJsonSchema, type FormBody } from "../settings/form.js";
import { buildConfigSchema, type ConfigDoc } from "../settings/schema.js";
import type { SettingsService } from "../settings/service.js";
import type { DeviceRepo } from "../store/devices.js";
import type { DeviceRow } from "../store/schema.js";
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

  const card = (d: DeviceRow): views.DeviceCard => ({ ...d, online: deps.gateway.isOnline(d.id) });
  const cards = async (): Promise<views.DeviceCard[]> => (await deps.devices.list()).map(card);

  app.get("/", async (req, reply) => {
    const scope = req.session?.scope;
    if (scope?.startsWith("device:")) return reply.redirect(`/d/${scope.slice("device:".length)}`);
    if (scope !== "admin") return toSignIn(req, reply);
    return send(reply, views.dashboardPage(await cards(), now()));
  });

  app.get("/partials/devices", { preHandler: requireAdmin }, async (_req, reply) =>
    send(reply, views.deviceCards(await cards(), now())),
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

  app.get<{ Params: { id: string } }>("/d/:id", { preHandler: requireDevice }, async (req, reply) =>
    send(reply, views.devicePage(card(req.device!), now(), { admin: req.session?.scope === "admin" })),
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

  // ---- Settings (007 R4) -----------------------------------------------------------

  app.get<{ Params: { id: string }; Querystring: { saved?: string } }>(
    "/d/:id/settings",
    { preHandler: requireDevice },
    async (req, reply) => {
      const { version, doc } = await deps.settings.current(req.device!.id);
      const saved = req.query.saved === "1" ? (deps.gateway.isOnline(req.device!.id) ? "online" : "offline") : undefined;
      return send(reply, views.settingsPage(req.device!, renderForm(formSchema, doc), version, { saved }));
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
      if (!parsed.success) {
        // Nothing is saved; the form comes back with field-level messages (007 R4.3).
        const form = renderForm(formSchema, submitted, fieldErrors(parsed.error));
        return send(reply, views.settingsPage(device, form, baseVersion, { invalid: true }), 400);
      }
      const author = req.session!.displayName;
      const result = await deps.settings.save(device.id, parsed.data as ConfigDoc, author, baseVersion);
      if (!result.ok) {
        // Someone saved in between: keep this person's edits on screen, don't overwrite (007 R4.7).
        const form = renderForm(formSchema, submitted);
        return send(reply, views.settingsPage(device, form, result.conflict.version, { conflict: true }), 409);
      }
      return reply.redirect(`/d/${device.id}/settings?saved=1`, 303);
    },
  );

  app.get("/emulator", { preHandler: requireAdmin }, async (_req, reply) => send(reply, views.emulatorPage()));

  // ---- Firmware releases (008 R1.1) -------------------------------------------------

  app.get<{ Querystring: { uploaded?: string } }>("/firmware", { preHandler: requireAdmin }, async (req, reply) =>
    send(
      reply,
      views.firmwarePage(await deps.firmware.list(), { uploaded: req.query.uploaded, keyError: deps.firmware.keyError }),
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
      send(reply, views.firmwarePage(await deps.firmware.list(), { error, keyError: deps.firmware.keyError }), code);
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
