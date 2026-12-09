import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import { safeEqual } from "../crypto.js";
import type { DeviceGateway } from "../gateway/gateway.js";
import type { DeviceRepo } from "../store/devices.js";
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
  now?: () => number;
};

declare module "fastify" {
  interface FastifyRequest {
    session?: Session | undefined;
  }
}

const require = createRequire(import.meta.url);
const STATIC: Record<string, { type: string; body: Buffer }> = {
  "app.css": { type: "text/css; charset=utf-8", body: readFileSync(new URL("../../assets/static/app.css", import.meta.url)) },
  "htmx.min.js": { type: "text/javascript; charset=utf-8", body: readFileSync(require.resolve("htmx.org/dist/htmx.min.js")) },
};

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

  app.get<{ Params: { file: string } }>("/static/:file", async (req, reply) => {
    const file = STATIC[req.params.file];
    if (!file) return send(reply, views.notFoundPage(), 404);
    return reply.type(file.type).header("cache-control", "public, max-age=3600").send(file.body);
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
    if (token) req.session = await deps.sessions.lookup(token);
  });

  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.session?.scope !== "admin") return reply.redirect(`/signin?next=${encodeURIComponent(req.url)}`);
  };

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
    // Device secrets are added in 007/T6; for now only the admin secret signs in.
    if (!safeEqual(secret, deps.config.adminSecret)) {
      limiter.fail(key);
      return send(reply, views.signInPage({ error: "That secret isn't right.", name }), 401);
    }
    limiter.succeed(key);
    const token = await deps.sessions.create("admin", displayName);
    reply.setCookie(SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure,
      maxAge: SESSION_TTL_MS / 1000,
    });
    return reply.redirect(safeNext(next), 303);
  });

  app.post("/signout", async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deps.sessions.destroy(token);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.redirect("/signin", 303);
  });

  const cards = async (): Promise<views.DeviceCard[]> =>
    (await deps.devices.list()).map((d) => ({ ...d, online: deps.gateway.isOnline(d.id) }));

  app.get("/", { preHandler: requireAdmin }, async (_req, reply) =>
    send(reply, views.dashboardPage(await cards(), now())),
  );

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

  app.get<{ Params: { id: string } }>("/d/:id", { preHandler: requireAdmin }, async (req, reply) => {
    const d = await deps.devices.get(req.params.id);
    if (!d) return send(reply, views.notFoundPage(), 404);
    return send(reply, views.devicePage({ ...d, online: deps.gateway.isOnline(d.id) }, now()));
  });

  app.setNotFoundHandler((_req, reply) => send(reply, views.notFoundPage(), 404));
}
