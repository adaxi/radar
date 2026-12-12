// Sign-in by email link, the welcome page and sign-out (010 R1, R2, design "Sign-in
// links", "Human check", "Monthly email budget").

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AccountStore } from "../accounts/accounts.js";
import { normaliseEmail } from "../accounts/email.js";
import type { SignInLinks } from "../accounts/links.js";
import type { HumanCheck } from "../accounts/turnstile.js";
import type { Config } from "../config.js";
import type { MailBudget } from "../mail/budget.js";
import { signInEmail, type Mailer } from "../mail/mailer.js";
import { WindowLimiter } from "./rateLimit.js";
import { safeNext, send, SESSION_COOKIE } from "./reply.js";
import { SESSION_TTL_MS, type SessionStore } from "./sessions.js";
import * as views from "./views.js";

export type AccountDeps = {
  config: Config;
  sessions: SessionStore;
  accounts: AccountStore;
  links: SignInLinks;
  mailer: Mailer;
  budget: MailBudget;
  humanCheck: HumanCheck;
  now: () => number;
};

/** NFR2: sign-in link requests per hour. */
export const LINKS_PER_ADDRESS_PER_HOUR = 5;
export const LINKS_PER_IP_PER_HOUR = 20;

export function registerAccountRoutes(app: FastifyInstance, deps: AccountDeps): void {
  const { config, now } = deps;
  const secure = config.publicUrl.startsWith("https://");
  const siteKey = config.captcha.kind === "turnstile" ? config.captcha.siteKey : undefined;
  const perAddress = new WindowLimiter(LINKS_PER_ADDRESS_PER_HOUR, now);
  const perIp = new WindowLimiter(LINKS_PER_IP_PER_HOUR, now);

  /**
   * The token must not leak through the Referer header or a cache (design "Sign-in links").
   * `same-origin`, not `no-referrer`: with `no-referrer` browsers send `Origin: null` on the
   * page's own POST, which the same-origin check refuses.
   */
  const linkHeaders = (reply: FastifyReply) => reply.header("referrer-policy", "same-origin").header("cache-control", "no-store");

  app.get<{ Querystring: { next?: string } }>("/signin", async (req, reply) => {
    if (await deps.budget.paused()) return send(reply, views.signInPausedPage(now()), 503); // R10.3
    return send(reply, views.signInPage({ next: safeNext(req.query.next), siteKey }));
  });

  app.post<{ Body: { email?: string; next?: string; "cf-turnstile-response"?: string } }>("/signin", async (req, reply) => {
    const body = req.body ?? {};
    const typed = String(body.email ?? "").slice(0, 300);
    const next = safeNext(body.next);
    const again = (error: string, code: number) => send(reply, views.signInPage({ email: typed, next, siteKey, error }), code);

    // 1. The address.
    const email = normaliseEmail(typed);
    if (!email) return again("Please enter a valid email address.", 400);

    // 2. Human check (R1.12, R1.13). Doesn't count against the rate limits.
    const check = await deps.humanCheck.verify(body["cf-turnstile-response"] || undefined, req.ip);
    if (check === "fail") return again("Please confirm you're human and try again.", 400);
    if (check === "unreachable") {
      req.log.error("human check unreachable: Turnstile siteverify failed or timed out");
      return again("We couldn't check that you're human right now. Please try again in a few minutes.", 503);
    }

    // 3. Monthly budget (R10.3): the form may have been opened before the cap was reached.
    if (await deps.budget.paused()) return send(reply, views.signInPausedPage(now()), 503);

    // 4. Rate limits (NFR2), before anything is stored or sent.
    const wait = Math.max(perAddress.retryAfter(email), perIp.retryAfter(req.ip));
    if (wait > 0) {
      const minutes = Math.max(1, Math.ceil(wait / 60_000));
      reply.header("retry-after", Math.ceil(wait / 1000));
      return again(`Too many sign-in emails were asked for. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`, 429);
    }
    perAddress.hit(email);
    perIp.hit(req.ip);
    // Counted whether or not sending then succeeds (R10.1); a race for the last slot loses here.
    if (!(await deps.budget.reserve())) return send(reply, views.signInPausedPage(now()), 503);

    // 5. Older links stop working (R1.5); only the hash of the new one is stored (NFR1).
    const token = await deps.links.issue(email, next);

    // 6. Send (R1.10).
    const link = `${config.publicUrl}/signin/link?t=${encodeURIComponent(token)}`;
    try {
      await deps.mailer.send({ to: email, ...signInEmail(link, config.publicUrl) });
    } catch (err) {
      await deps.links.revoke(token);
      // NFR4 allows the address in errors about sending email.
      req.log.error({ err, to: email }, "sign-in email could not be sent");
      return again("We couldn't send the email. Please try again in a few minutes.", 503);
    }

    // 7. The same page whether or not an account exists (R1.2, R1.3).
    return send(reply, views.checkEmailPage(email));
  });

  // Opening the link consumes nothing: mail scanners and previews fetch it too (NFR3).
  app.get<{ Querystring: { t?: string } }>("/signin/link", async (req, reply) => {
    linkHeaders(reply);
    const token = String(req.query.t ?? "");
    const target = token ? await deps.links.peek(token) : undefined;
    if (!target) return expired(reply, token);
    return send(reply, views.signInLinkPage(target.email, token));
  });

  app.post<{ Body: { t?: string } }>("/signin/link", async (req, reply) => {
    linkHeaders(reply);
    const token = String(req.body?.t ?? "");
    const target = token ? await deps.links.consume(token) : undefined;
    if (!target) return expired(reply, token);
    const { account } = await deps.accounts.signIn(target.email); // R2.1, R3.2, R8.2
    // This browser, whichever one asked for the link (R1.7).
    const session = await deps.sessions.create(account.id);
    reply.setCookie(SESSION_COOKIE, session, { path: "/", httpOnly: true, sameSite: "lax", secure, maxAge: SESSION_TTL_MS / 1000 });
    if (!account.display_name) return reply.redirect(`/welcome?next=${encodeURIComponent(target.next)}`, 303);
    return reply.redirect(safeNext(target.next), 303);
  });

  const expired = async (reply: FastifyReply, token: string) => {
    const email = token ? await deps.links.addressOf(token) : undefined;
    if (await deps.budget.paused()) return send(reply, views.signInPausedPage(now()), 410);
    return send(reply, views.signInLinkExpiredPage({ email, siteKey }), 410); // R1.6
  };

  // ---- Display name (R2.2) ----------------------------------------------------------

  const requireSignedIn = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.session) return reply.redirect(`/signin?next=${encodeURIComponent(req.url)}`);
  };

  app.get<{ Querystring: { next?: string } }>("/welcome", { preHandler: requireSignedIn }, async (req, reply) =>
    send(reply, views.welcomePage({ next: safeNext(req.query.next), name: req.session!.displayName ?? "" })),
  );

  app.post<{ Body: { name?: string; next?: string } }>("/welcome", { preHandler: requireSignedIn }, async (req, reply) => {
    const next = safeNext(req.body?.next);
    const typed = String(req.body?.name ?? "");
    const name = AccountStore.cleanName(typed);
    if (!name) return send(reply, views.welcomePage({ next, name: typed.slice(0, 64), error: "Please enter a name of 1 to 64 characters." }), 400);
    await deps.accounts.setDisplayName(req.session!.accountId, name);
    return reply.redirect(next, 303);
  });

  // Ends this browser's session only (R1.9).
  app.post("/signout", async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deps.sessions.destroy(token);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.redirect("/signin", 303);
  });
}
