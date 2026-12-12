// Admin pages (010 R6, R7.1, R10.6, R3.3, design "Admin pages"): every account and every
// device. Every route here is behind `requireAdmin`, so anyone else gets the 404 page.

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { LAST_ADMIN, type AccountChange } from "../accounts/accounts.js";
import type { Actor } from "../accounts/events.js";
import type { DeviceRow, Role } from "../store/schema.js";
import { send } from "./reply.js";
import type { WebDeps } from "./routes.js";
import * as views from "./views.js";

export type AdminHelpers = {
  requireAdmin: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
  card: (d: DeviceRow) => views.DeviceCard;
  actorOf: (req: FastifyRequest) => Actor;
  now: () => number;
  alertMs: number;
};

type ById = { Params: { id: string } };

export function registerAdminRoutes(app: FastifyInstance, deps: WebDeps, h: AdminHelpers): void {
  const { requireAdmin, card, now, alertMs } = h;
  const isSelf = (req: FastifyRequest<ById>) => req.params.id === req.session!.accountId;

  // R6.1, R10.6
  app.get<{ Querystring: { removed?: string } }>("/admin/accounts", { preHandler: requireAdmin }, async (req, reply) => {
    const [accounts, sent] = await Promise.all([deps.accounts.list(), deps.budget.sentThisMonth()]);
    const notice = req.query.removed === "1" ? "Account removed." : undefined;
    return send(reply, views.adminAccountsPage(accounts, { sent, cap: deps.budget.cap }, now(), notice));
  });

  /** The account page, with a notice or why an action was refused. */
  const showAccount = async (req: FastifyRequest<ById>, reply: FastifyReply, extra: { notice?: string; error?: string } = {}, code = 200) => {
    const account = await deps.accounts.get(req.params.id);
    if (!account) return send(reply, views.notFoundPage(), 404);
    const [owned, shared] = await Promise.all([deps.devices.listOwned(account.id), deps.devices.listSharedWith(account.email)]);
    const data = { account, owned: owned.map(card), shared: shared.map(card), self: isSelf(req), ...extra };
    return send(reply, views.adminAccountPage(data, now(), alertMs), code);
  };

  /** A refused role change or removal (R3.3): 409 with the banner. */
  const refused = (req: FastifyRequest<ById>, reply: FastifyReply, r: Extract<AccountChange, { ok: false }>) =>
    r.reason === "missing" ? send(reply, views.notFoundPage(), 404) : showAccount(req, reply, { error: LAST_ADMIN }, 409);

  // R6.2
  app.get<ById & { Querystring: { role?: string } }>("/admin/accounts/:id", { preHandler: requireAdmin }, async (req, reply) =>
    showAccount(req, reply, req.query.role === "1" ? { notice: "Role changed." } : {}),
  );

  // R6.3, refused when it would leave no admin (R3.3). The new role applies at the account's next request (R3.4).
  app.post<ById & { Body: { role?: string } }>("/admin/accounts/:id/role", { preHandler: requireAdmin }, async (req, reply) => {
    const role = req.body?.role;
    if (role !== "admin" && role !== "user") return reply.redirect(`/admin/accounts/${req.params.id}`, 303);
    const result = await deps.accounts.setRole(req.params.id, role as Role);
    if (!result.ok) return refused(req, reply, result);
    // An admin who made themselves a user has no admin pages any more.
    if (isSelf(req) && role === "user") return reply.redirect("/", 303);
    return reply.redirect(`/admin/accounts/${req.params.id}?role=1#role`, 303);
  });

  // The R5.1 confirmation for someone else's account (R6.4); never one's own (R5.4).
  app.get<ById>("/admin/accounts/:id/remove", { preHandler: requireAdmin }, async (req, reply) => {
    if (isSelf(req)) return send(reply, views.adminCantRemovePage(), 403);
    const account = await deps.accounts.get(req.params.id);
    if (!account) return send(reply, views.notFoundPage(), 404);
    const [owned, shared] = await Promise.all([deps.devices.listOwned(account.id), deps.devices.listSharedWith(account.email)]);
    const devices = await Promise.all(owned.map(async (d) => ({ id: d.id, name: d.name, shares: await deps.shares.list(d.id) })));
    return send(reply, views.adminRemoveAccountPage(account, devices, shared.length));
  });

  // Removes another account and its devices, as R5.2 (R6.4); the last admin stays (R3.3).
  app.post<ById & { Body: { confirm?: string } }>("/admin/accounts/:id/remove", { preHandler: requireAdmin }, async (req, reply) => {
    if (isSelf(req)) return send(reply, views.adminCantRemovePage(), 403);
    if (req.body?.confirm !== "on") return reply.redirect(`/admin/accounts/${req.params.id}/remove`, 303);
    const result = await deps.accounts.remove(req.params.id, deps.gateway, h.actorOf(req));
    if (!result.ok) return refused(req, reply, result);
    return reply.redirect("/admin/accounts?removed=1", 303);
  });

  // R7.1
  app.get("/admin/devices", { preHandler: requireAdmin }, async (_req, reply) => {
    const [devices, accounts, shares] = await Promise.all([deps.devices.list(), deps.accounts.list(), deps.shares.all()]);
    const byId = new Map(accounts.map((a) => [a.id, { id: a.id, name: a.display_name, email: a.email }]));
    const rows = devices.map((d) => ({ device: card(d), owner: d.owner_id ? byId.get(d.owner_id) : undefined, shares: shares.get(d.id) ?? [] }));
    return send(reply, views.adminDevicesPage(rows, now(), alertMs));
  });
}
