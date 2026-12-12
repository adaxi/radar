// Outgoing email (010 R1.10, NFR5, arch D10): the `Mailer` interface, Scaleway
// Transactional Email over one `fetch` call, a log-only mailer for local development
// and a capturing mailer for tests. `fetch` is injectable, as in providers/http.ts.

import type { FastifyBaseLogger } from "fastify";
import type { MailConfig } from "../config.js";
import type { Fetch } from "../providers/http.js";
import { escapeHtml } from "../web/html.js";

export type MailMessage = { to: string; subject: string; text: string; html: string };

export interface Mailer {
  /** Resolves once the provider accepted the message; throws `MailError` otherwise. */
  send(msg: MailMessage): Promise<void>;
}

export class MailError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export const SCALEWAY_API = "https://api.scaleway.com";

/** Parses `radar <radar@example.com>` or a bare `radar@example.com`. */
export function parseSender(from: string): { email: string; name: string } {
  const m = /^\s*(.*?)\s*<\s*([^<>\s]+)\s*>\s*$/.exec(from);
  if (m) return { name: m[1]!.replace(/^"(.*)"$/, "$1") || "radar", email: m[2]! };
  return { name: "radar", email: from.trim() };
}

export type ScalewayOptions = {
  secretKey: string;
  projectId: string;
  region: string;
  from: string;
  /** Base URL of the API; tests point it at a local stub. */
  baseUrl?: string;
  timeoutMs?: number;
};

export class ScalewayMailer implements Mailer {
  private readonly sender: { email: string; name: string };
  private readonly url: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly opts: ScalewayOptions,
    private readonly fetchImpl: Fetch = fetch,
  ) {
    this.sender = parseSender(opts.from);
    const base = (opts.baseUrl ?? SCALEWAY_API).replace(/\/+$/, "");
    this.url = `${base}/transactional-email/v1alpha1/regions/${encodeURIComponent(opts.region)}/emails`;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  async send(msg: MailMessage): Promise<void> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-auth-token": this.opts.secretKey },
        body: JSON.stringify({
          from: this.sender,
          to: [{ email: msg.to }],
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
          project_id: this.opts.projectId,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      // Never include the request (key, link) in the error: only what went wrong.
      const e = err as Error;
      const what = e.name === "TimeoutError" ? `timed out after ${this.timeoutMs} ms` : e.message;
      throw new MailError(`email request failed: ${what}`);
    }
    if (!res.ok) {
      throw new MailError(`email refused: HTTP ${res.status}${await errorDetail(res)}`, res.status);
    }
    await res.body?.cancel().catch(() => {});
  }
}

/** Scaleway's own error message, if any (it doesn't echo the request body). */
async function errorDetail(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown };
    return typeof body.message === "string" ? ` (${body.message.slice(0, 200)})` : "";
  } catch {
    return "";
  }
}

/** Development only (`RADAR_MAIL=log`): writes the whole message, link included, at warn. */
export class LogMailer implements Mailer {
  constructor(private readonly log: Pick<FastifyBaseLogger, "warn">) {}

  async send(msg: MailMessage): Promise<void> {
    this.log.warn({ to: msg.to, subject: msg.subject, text: msg.text }, "email not sent (RADAR_MAIL=log)");
  }
}

/** For tests: keeps every message; `failWith` makes the next sends throw. */
export class CapturingMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  failWith: Error | undefined;

  async send(msg: MailMessage): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push(msg);
  }

  last(): MailMessage | undefined {
    return this.sent.at(-1);
  }
}

export function createMailer(config: MailConfig, log: Pick<FastifyBaseLogger, "warn">, fetchImpl: Fetch = fetch): Mailer {
  if (config.kind === "log") return new LogMailer(log);
  return new ScalewayMailer(
    { secretKey: config.secretKey, projectId: config.projectId, region: config.region, from: config.from },
    fetchImpl,
  );
}

/** The sign-in email (NFR5): plain, short, with the link and how long it stays valid. */
export function signInEmail(link: string, publicUrl: string): Omit<MailMessage, "to"> {
  const host = new URL(publicUrl).host;
  const intro = `Click to sign in to radar at ${host}.`;
  const validity = "The link works once and expires in 15 minutes.";
  const ignore = "If you didn't ask for it, ignore this email.";
  const text = `${intro}\n\n${link}\n\n${validity} ${ignore}\n`;
  const html = `<!doctype html>
<html><body style="font-family: sans-serif; font-size: 16px; line-height: 1.5; color: #222;">
<p>${escapeHtml(intro)}</p>
<p><a href="${escapeHtml(link)}">Sign in to radar</a></p>
<p style="font-size: 14px; color: #555;">${escapeHtml(validity)} ${escapeHtml(ignore)}</p>
<p style="font-size: 12px; color: #777; word-break: break-all;">${escapeHtml(link)}</p>
</body></html>
`;
  return { subject: "Sign in to radar", text, html };
}
