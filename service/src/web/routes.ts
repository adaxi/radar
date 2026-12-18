import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import sharp from "sharp";
import { access, canManage, type Access } from "../accounts/access.js";
import { AccountStore } from "../accounts/accounts.js";
import type { DeviceEvents } from "../accounts/events.js";
import type { ShareStore } from "../accounts/shares.js";
import type { AssetStore } from "../assets/store.js";
import { MAX_IMAGE_BYTES, type FirmwareReleases } from "../firmware/releases.js";
import type { FirmwareRollout } from "../firmware/rollout.js";
import type { DeviceGateway } from "../gateway/gateway.js";
import { composeLayers, placeholder } from "../render/compose.js";
import { encodePng } from "../render/encode.js";
import type { ScreenPusher } from "../screens/pusher.js";
import { COMMANDS, type CommandName, type Commands } from "../status/commands.js";
import type { DeviceHealth, LogLevel } from "../status/health.js";
import type { LiveEvent, LiveLog } from "../status/livelog.js";
import { blockedReason } from "../screens/gating.js";
import type { ScreenTypeRegistry } from "../screens/registry.js";
import {
  adminOnlyKeys,
  fieldErrors,
  fieldLabel,
  keepAdminOnly,
  parseForm,
  renderForm,
  toJsonSchema,
  withoutAdminOnly,
  type FormBody,
  type Suggestions,
} from "../settings/form.js";
import { buildConfigSchema, type ConfigDoc } from "../settings/schema.js";
import { diffConfig } from "../settings/diff.js";
import type { SettingsService } from "../settings/service.js";
import type { DeviceRepo } from "../store/devices.js";
import type { AssetKind, Author, DeviceRow } from "../store/schema.js";
import { STATIC, webModule } from "./assets.js";
import { registerAccountRoutes, type AccountDeps } from "./account-routes.js";
import { registerAdminRoutes } from "./admin-routes.js";
import { send, SESSION_COOKIE } from "./reply.js";
import type { Session, SessionStore } from "./sessions.js";
import * as views from "./views.js";

export { SESSION_COOKIE };

export type WebDeps = Omit<AccountDeps, "now"> & {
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
  liveLog: LiveLog;
  pusher: ScreenPusher;
  assets: AssetStore;
  shares: ShareStore;
  events: DeviceEvents;
  suggestions?: () => Promise<Suggestions>;
  /** Followed flight numbers that can't be found yet (006 R1.4). */
  unknownFlights?: (flightNos: string[]) => Promise<string[]>;
  now?: () => number;
};

declare module "fastify" {
  interface FastifyRequest {
    session?: Session | undefined;
    device?: DeviceRow | undefined;
    /** What the signed-in account may do with `device` (010 R4.3). */
    access?: Access | undefined;
  }
}

export function registerWeb(app: FastifyInstance, deps: WebDeps): void {
  const now = deps.now ?? Date.now;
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
  // Panel timing and any other admin-only section stay out of everyone else's form (011 R1.2).
  const userFormSchema = withoutAdminOnly(formSchema);
  const ADMIN_ONLY = adminOnlyKeys(formSchema);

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
    if (token) req.session = await deps.sessions.lookup(token);
  });

  // A new account names itself before anything else (010 R2.2).
  app.addHook("preHandler", async (req, reply) => {
    if (!req.session || req.session.displayName) return;
    const path = req.url.split("?")[0]!;
    if (path === "/welcome" || path === "/signout" || path.startsWith("/signin") || path.startsWith("/static/") || path.startsWith("/device/")) return;
    return reply.redirect(`/welcome?next=${encodeURIComponent(req.method === "GET" ? req.url : "/")}`, 303);
  });

  const toSignIn = (req: FastifyRequest, reply: FastifyReply) =>
    reply.redirect(`/signin?next=${encodeURIComponent(req.url)}`);

  // Admin pages (firmware, logos, emulator) answer other accounts as if they didn't exist.
  const isAdmin = (req: FastifyRequest) => req.session?.role === "admin";

  const formFor = (req: FastifyRequest) => (isAdmin(req) ? formSchema : userFormSchema);
  /** Changes someone may see: no admin-only settings for anyone else (011 R1.2). */
  const visibleChanges = <C extends { path: string }>(req: FastifyRequest, changes: C[]): C[] =>
    isAdmin(req) ? changes : changes.filter((c) => !ADMIN_ONLY.includes(c.path.split(".")[0]!));

  const requireSession = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.session) return toSignIn(req, reply);
  };

  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.session) return toSignIn(req, reply);
    if (!isAdmin(req)) return send(reply, views.notFoundPage(), 404);
  };

  /** Owner, member or admin (010 R4.3, R6.5); anyone else: as if it didn't exist (R4.4). */
  const requireDevice = async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    if (!req.session) return toSignIn(req, reply);
    const device = await deps.devices.get(req.params.id);
    const a = device ? access(req.session, device, await deps.devices.sharedWith(device.id)) : null;
    if (!device || !a) return send(reply, views.notFoundPage(), 404);
    req.device = device;
    req.access = a;
  };

  /** Unlink and remove: the owner and admins only (010 R4.3, R6.5, R9.4). */
  const requireOwner = async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    await requireDevice(req, reply);
    if (reply.sent) return reply;
    if (!canManage(req.access ?? null)) return send(reply, views.ownerOnlyPage(req.device!, isAdmin(req)), 403);
  };

  /** Account and display name for attributing a change (R4.5); the name is set before any page is reachable (R2.2). */
  const authorOf = (req: FastifyRequest): Exclude<Author, string> => ({ id: req.session!.accountId, name: req.session!.displayName ?? "?" });

  registerAccountRoutes(app, { ...deps, now });
  registerAdminRoutes(app, deps, {
    requireAdmin,
    card: (d) => card(d),
    actorOf: (req) => authorOf(req),
    now,
    alertMs,
  });

  // ---- Account page and removal (010 R2.2, R5) ------------------------------------------

  const accountView = (req: FastifyRequest, extra: Partial<views.AccountPageData> = {}) => {
    const s = req.session!;
    return views.accountPage({ email: s.email, name: s.displayName ?? "", admin: isAdmin(req), ...extra });
  };

  app.get<{ Querystring: { saved?: string } }>("/account", { preHandler: requireSession }, async (req, reply) =>
    send(reply, accountView(req, { saved: req.query.saved === "1" })),
  );

  // The name only applies to changes made from now on (R2.2, R4.5).
  app.post<{ Body: { name?: string } }>("/account/name", { preHandler: requireSession }, async (req, reply) => {
    const typed = String(req.body?.name ?? "");
    const name = AccountStore.cleanName(typed);
    if (!name) return send(reply, accountView(req, { name: typed.slice(0, 64), error: "Please enter a name of 1 to 64 characters." }), 400);
    await deps.accounts.setDisplayName(req.session!.accountId, name);
    return reply.redirect("/account?saved=1", 303);
  });

  // The confirmation names what goes: owned devices and who loses access to them (R5.1).
  app.get("/account/remove", { preHandler: requireSession }, async (req, reply) => {
    if (isAdmin(req)) return send(reply, views.adminCantRemovePage(), 403); // R5.4
    const s = req.session!;
    const [owned, shared] = await Promise.all([deps.devices.listOwned(s.accountId), deps.devices.listSharedWith(s.email)]);
    const devices = await Promise.all(owned.map(async (d) => ({ id: d.id, name: d.name, shares: await deps.shares.list(d.id) })));
    return send(reply, views.removeAccountPage(devices, shared.length));
  });

  // Removes the account after the ticked confirmation (R5.2); admins can't (R5.4).
  app.post<{ Body: { confirm?: string } }>("/account/remove", { preHandler: requireSession }, async (req, reply) => {
    if (isAdmin(req)) return send(reply, views.adminCantRemovePage(), 403);
    if (req.body?.confirm !== "on") return reply.redirect("/account/remove", 303);
    await deps.accounts.remove(req.session!.accountId, deps.gateway);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return send(reply, views.accountRemovedPage());
  });

  // ---- Devices -----------------------------------------------------------------

  const card = (d: DeviceRow): views.DeviceCard => ({ ...d, online: deps.gateway.isOnline(d.id), linked: d.token_hash !== null });
  /** "My devices" and "Shared with me" (010 design "Access to devices"). */
  const sections = async (session: Session): Promise<views.DeviceSections> => {
    const [mine, shared] = await Promise.all([deps.devices.listOwned(session.accountId), deps.devices.listSharedWith(session.email)]);
    return { mine: mine.map(card), shared: shared.map(card) };
  };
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
    if (!req.session) return toSignIn(req, reply);
    const q = req.query as { removed?: string; left?: string };
    const notice = q.removed ? `Removed ${q.removed}.` : q.left ? `You left ${q.left}.` : undefined;
    return send(reply, views.dashboardPage(await sections(req.session), now(), alertMs, notice, isAdmin(req)));
  });

  app.get("/partials/devices", async (req, reply) => {
    if (!req.session) return toSignIn(req, reply);
    return send(reply, views.deviceSections(await sections(req.session), now(), alertMs));
  });

  // Pairing is open to every signed-in account; the device becomes theirs (010 R4.2, 007 R3.4).
  app.get("/devices/add", { preHandler: requireSession }, async (req, reply) => send(reply, views.addDevicePage({}, isAdmin(req))));

  app.post<{ Body: { code?: string; name?: string } }>(
    "/devices/add",
    { preHandler: requireSession },
    async (req, reply) => {
      const admin = isAdmin(req);
      const code = (req.body?.code ?? "").trim();
      const name = (req.body?.name ?? "").trim().slice(0, 64);
      if (!code || !name) {
        return send(reply, views.addDevicePage({ error: "Enter both the code and a name.", code, name }, admin), 400);
      }
      const id = await deps.gateway.claim(code, name, req.session!);
      if (!id) {
        const error = "No device is showing that code. Check the panel; codes change every 15 minutes.";
        return send(reply, views.addDevicePage({ error, code, name }, admin), 400);
      }
      return reply.redirect(`/d/${id}`, 303);
    },
  );

  /** Sharing section: members and pending shares for the owner and admins, who shared it for a member (010 R9). */
  const sharingOf = async (req: FastifyRequest, form: Partial<views.SharingForm> = {}): Promise<views.Sharing | undefined> => {
    const device = req.device!;
    if (canManage(req.access ?? null)) return { kind: "manage", shares: await deps.shares.list(device.id), ...form };
    if (req.access === "member") {
      const owner = device.owner_id ? await deps.accounts.get(device.owner_id) : undefined;
      return { kind: "member", ownerName: owner?.display_name ?? "its owner" };
    }
    return undefined;
  };

  /** The Owner section, for admins only (010 R7.2). */
  const ownershipOf = async (req: FastifyRequest, form: { moved?: string; error?: string }): Promise<views.Ownership | undefined> => {
    if (!isAdmin(req)) return undefined;
    const accounts = (await deps.accounts.list())
      .map((a) => ({ id: a.id, name: a.display_name, email: a.email }))
      .sort((a, b) => (a.name ?? a.email).localeCompare(b.name ?? b.email) || a.email.localeCompare(b.email));
    return { ownerId: req.device!.owner_id, accounts, ...form };
  };

  const showDevice = async (
    req: FastifyRequest,
    reply: FastifyReply,
    form?: Partial<views.SharingForm>,
    code = 200,
    owner: { moved?: string; error?: string } = {},
  ) => {
    const id = req.device!.id;
    const [status, commands, releases, sharing, ownership] = await Promise.all([
      deps.health.status(id),
      deps.commands.list(id),
      deps.firmware.list(),
      sharingOf(req, form),
      ownershipOf(req, owner),
    ]);
    return send(
      reply,
      views.devicePage(card(req.device!), now(), {
        admin: isAdmin(req),
        canManage: canManage(req.access ?? null),
        status,
        commands,
        screenIds: deps.pusher.screenIds(id),
        screenName,
        releases,
        notice: (req.query as { fw?: string }).fw,
        sharing,
        ownership,
      }),
      code,
    );
  };

  app.get<{ Params: { id: string } }>("/d/:id", { preHandler: requireDevice }, async (req, reply) => showDevice(req, reply));

  // ---- Sharing (010 R9) ---------------------------------------------------------------

  /** The signed-in account as the actor of a device event, with its address. */
  const actorOf = (req: FastifyRequest) => ({ ...authorOf(req), email: req.session!.email });

  // Share with an address (R9.1, R9.2). No email is sent (R9.3); refusals change nothing (R9.7).
  app.post<{ Params: { id: string }; Body: { email?: string } }>("/d/:id/shares", { preHandler: requireOwner }, async (req, reply) => {
    const typed = String(req.body?.email ?? "").slice(0, 300);
    const result = await deps.shares.add(req.device!, typed, actorOf(req));
    if (!result.ok) return showDevice(req, reply, { error: result.error, typed }, 400);
    return showDevice(req, reply, { shared: result.email });
  });

  // Stop sharing with a member or a pending address (R9.5): their next request has no access.
  app.post<{ Params: { id: string }; Body: { email?: string } }>("/d/:id/shares/remove", { preHandler: requireOwner }, async (req, reply) => {
    await deps.shares.stop(req.device!.id, String(req.body?.email ?? ""), authorOf(req));
    return reply.redirect(`/d/${req.device!.id}#sharing`, 303);
  });

  // A member leaves, after ticking the confirmation (R9.6).
  app.post<{ Params: { id: string }; Body: { confirm?: string } }>("/d/:id/leave", { preHandler: requireDevice }, async (req, reply) => {
    const device = req.device!;
    if (req.access !== "member" || req.body?.confirm !== "on") return reply.redirect(`/d/${device.id}#sharing`, 303);
    await deps.shares.leave(device.id, actorOf(req));
    return reply.redirect(`/?left=${encodeURIComponent(device.name)}`, 303);
  });

  // ---- Moving a device to another account (010 R7.2–R7.4), admins only -------------------

  // Config, status and the connection stay (R7.3); anyone but an admin: as if the route didn't exist.
  app.post<{ Params: { id: string }; Body: { owner?: string } }>("/d/:id/owner", { preHandler: requireDevice }, async (req, reply) => {
    if (!isAdmin(req)) return send(reply, views.notFoundPage(), 404);
    const result = await deps.accounts.moveDevice(req.device!.id, String(req.body?.owner ?? ""), authorOf(req));
    if (!result.ok) return showDevice(req, reply, {}, 400, { error: result.error });
    req.device = (await deps.devices.get(req.device!.id)) ?? req.device;
    req.access = access(req.session!, req.device!, await deps.devices.sharedWith(req.device!.id));
    return showDevice(req, reply, {}, 200, { moved: result.to });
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
      await deps.commands.send(id, "status_now", {}, authorOf(req));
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
      await deps.commands.send(id, name, args, authorOf(req));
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

  // ---- Live log (011 R2), admins only -------------------------------------------------

  /** A device page only admins may see; anyone else gets the 404 page, as for other admin pages (R2.8). */
  const requireAdminDevice = async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    await requireDevice(req, reply);
    if (reply.sent) return reply;
    if (!isAdmin(req)) return send(reply, views.notFoundPage(), 404);
  };

  app.get<{ Params: { id: string } }>("/d/:id/log/live", { preHandler: requireAdminDevice }, async (req, reply) =>
    send(reply, views.liveLogPage(req.device!, await timeZoneOf(req.device!.id))),
  );

  // Server-Sent Events: `state` first, then `lines` as the device sends them (R2.2, R2.6). Nothing is kept (R2.4).
  const streams = new Set<() => void>();
  app.addHook("preClose", async () => {
    for (const end of [...streams]) end();
  });
  app.get<{ Params: { id: string } }>("/d/:id/log/live/stream", { preHandler: requireAdminDevice }, async (req, reply) => {
    const res = reply.raw;
    reply.hijack();
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no", // nginx: don't buffer the stream
      connection: "keep-alive",
    });
    const write = (e: LiveEvent) => {
      const { kind, ...data } = e;
      res.write(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    res.write("retry: 2000\n\n");
    const unsubscribe = deps.liveLog.subscribe(req.device!.id, write);
    // A comment now and then keeps proxies from closing a quiet stream.
    const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
    const end = () => {
      clearInterval(ping);
      unsubscribe();
      streams.delete(end);
      if (!res.writableEnded) res.end();
    };
    streams.add(end);
    req.raw.on("close", end);
  });

  // Revoke the device's credential: it disconnects and shows a pairing code again (007 R3.6).
  // Settings and history stay; entering the new code links the same device back.
  app.post<{ Params: { id: string }; Body: { confirm?: string } }>("/d/:id/unlink", { preHandler: requireOwner }, async (req, reply) => {
    const device = req.device!;
    if (req.body?.confirm !== "on") return reply.redirect(`/d/${device.id}`, 303);
    await deps.gateway.revoke(device.id);
    return reply.redirect(`/d/${device.id}`, 303);
  });

  // Remove a device and everything it had (007 R3.7).
  app.post<{ Params: { id: string }; Body: { confirm?: string } }>("/d/:id/remove", { preHandler: requireOwner }, async (req, reply) => {
    const device = req.device!;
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
        views.settingsPage(req.device!, renderForm(formFor(req), doc, {}, await suggest(), lockedFor(req.device!)), version, { saved, notFound }, isAdmin(req)),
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
      const form = formFor(req);
      const parsedForm = parseForm(form, body, current.doc) as object;
      // Someone who isn't an admin keeps the current admin-only values, whatever they sent (011 R1.2).
      const submitted = isAdmin(req) ? parsedForm : keepAdminOnly(formSchema, parsedForm, current.doc);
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
        const page = renderForm(form, submitted, errors, await suggest(), locked);
        return send(reply, views.settingsPage(device, page, baseVersion, { invalid: true }, isAdmin(req)), 400);
      }
      const author = authorOf(req);
      const result = await deps.settings.save(device.id, parsed.data as ConfigDoc, author, baseVersion);
      if (!result.ok) {
        // Someone saved in between: keep this person's edits on screen, show what the other
        // person changed, don't overwrite (007 R4.7).
        const page = renderForm(form, submitted, {}, await suggest(), locked);
        const base = await deps.settings.version(device.id, baseVersion);
        const latest = (await deps.settings.history(device.id))[0];
        const changes = visibleChanges(req, diffConfig(base, result.conflict.doc)).map((c) => ({ ...c, label: fieldLabel(formSchema, c.path) }));
        const conflict = { by: latest?.author ?? "Someone", changes };
        return send(reply, views.settingsPage(device, page, result.conflict.version, { conflict }, isAdmin(req)), 409);
      }
      // Saved either way; flights that can't be found yet only get a warning (006 R1.4).
      const followed = ((parsed.data as ConfigDoc).screens.followed?.settings as { flights?: { flight_no: string }[] } | undefined)?.flights ?? [];
      const unknown = followed.length ? ((await deps.unknownFlights?.(followed.map((f) => f.flight_no))) ?? []) : [];
      const warn = unknown.length ? `&notfound=${encodeURIComponent(unknown.join(","))}` : "";
      return reply.redirect(`/d/${device.id}/settings?saved=1${warn}`, 303);
    },
  );

  // ---- History: settings versions (007 R4.6) and device events (010 R9.8, R7.4) ---------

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
          changes: visibleChanges(req, diffConfig(versions[i + 1]?.doc ?? (await deps.settings.version(req.device!.id, 0)), v.doc)).map((c) => ({
            ...c,
            label: fieldLabel(formSchema, c.path),
          })),
        })),
      );
      // Members see other members by name only, never by address (NFR4).
      const events = await deps.events.list(req.device!.id);
      const addresses = [...new Set(events.flatMap((e) => (e.kind === "moved" ? [] : [e.detail.email])))];
      const names = new Map<string, string | null>();
      if (addresses.length) for (const a of await deps.accounts.namesByEmail(addresses)) names.set(a.email, a.display_name);
      const viewer = { canManage: canManage(req.access ?? null), email: req.session!.email };
      const lines = events.map((e) => ({ t: e.t, text: views.describeEvent(e, viewer, (email) => names.get(email) ?? null) }));
      const restored = Number(req.query.restored) || undefined;
      return send(reply, views.historyPage(req.device!, entries, lines, restored, await timeZoneOf(req.device!.id), isAdmin(req)));
    },
  );

  app.post<{ Params: { id: string; version: string } }>(
    "/d/:id/history/:version/restore",
    { preHandler: requireDevice },
    async (req, reply) => {
      const device = req.device!;
      const version = Number(req.params.version);
      const old = Number.isInteger(version) ? await deps.settings.version(device.id, version) : undefined;
      if (!old) return send(reply, views.notFoundPage(), 404);
      const current = await deps.settings.current(device.id);
      // Admins restore panel timing too (011 R1.6); anyone else keeps the current one (R1.2).
      const doc = isAdmin(req) ? old : keepAdminOnly(formSchema, old, current.doc);
      // Restoring = saving an old version again, so it stays in the history too.
      const who = authorOf(req);
      const author = { ...who, name: `${who.name.slice(0, 40)} (restored v${version})` };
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
    const result = await deps.assets.upload(kind, key, bytes, authorOf(req).name);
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
      uploadedBy: authorOf(req).name,
    });
    if (!result.ok) return render(result.error, 400);
    return reply.redirect(`/firmware?uploaded=${encodeURIComponent(result.release.version)}`, 303);
  });

  app.setNotFoundHandler((_req, reply) => send(reply, views.notFoundPage(), 404));
}
