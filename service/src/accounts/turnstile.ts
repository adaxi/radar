// Human check before a sign-in email is sent (010 R1.12, R1.13; arch D11).
// Cloudflare Turnstile is verified server-side with one siteverify call. It fails
// closed: anything other than a clean pass is "fail" or "unreachable".

import type { CaptchaConfig } from "../config.js";
import type { Fetch } from "../providers/http.js";

export type HumanCheckResult = "pass" | "fail" | "unreachable";

export interface HumanCheck {
  /** `token` is the form's `cf-turnstile-response`; `ip` the client's address. */
  verify(token: string | undefined, ip: string): Promise<HumanCheckResult>;
}

export const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_ACTION = "signin";

export interface TurnstileOptions {
  secret: string;
  /** Host of `RADAR_PUBLIC_URL`; the token must have been issued on it. */
  hostname: string;
  fetch?: Fetch | undefined;
  url?: string | undefined;
  timeoutMs?: number | undefined;
}

interface SiteverifyResponse {
  success?: unknown;
  action?: unknown;
  hostname?: unknown;
}

export class TurnstileVerifier implements HumanCheck {
  private readonly fetchImpl: Fetch;
  private readonly url: string;
  private readonly timeoutMs: number;

  constructor(private readonly opts: TurnstileOptions) {
    this.fetchImpl = opts.fetch ?? fetch;
    this.url = opts.url ?? TURNSTILE_SITEVERIFY_URL;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  async verify(token: string | undefined, ip: string): Promise<HumanCheckResult> {
    // R1.12: no token means the check wasn't done; don't spend a request on it.
    if (!token) return "fail";
    const body = new URLSearchParams({ secret: this.opts.secret, response: token, remoteip: ip });
    let res: Response;
    let data: SiteverifyResponse;
    try {
      res = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      // R1.13: Cloudflare having trouble is not the visitor's fault.
      if (res.status >= 500) return "unreachable";
      data = (await res.json()) as SiteverifyResponse;
    } catch {
      // Network error, timeout, or a body that isn't JSON.
      return "unreachable";
    }
    if (!data || typeof data !== "object") return "unreachable";
    return data.success === true && data.action === TURNSTILE_ACTION && data.hostname === this.opts.hostname
      ? "pass"
      : "fail";
  }
}

/** RADAR_CAPTCHA=off (only allowed with RADAR_MAIL=log). */
export class NoHumanCheck implements HumanCheck {
  verify(): Promise<HumanCheckResult> {
    return Promise.resolve("pass");
  }
}

/** For tests: answers `result`, and records each call. */
export class FakeHumanCheck implements HumanCheck {
  result: HumanCheckResult = "pass";
  readonly calls: { token: string | undefined; ip: string }[] = [];

  verify(token: string | undefined, ip: string): Promise<HumanCheckResult> {
    this.calls.push({ token, ip });
    return Promise.resolve(this.result);
  }
}

export function createHumanCheck(config: CaptchaConfig, publicUrl: string, fetchImpl?: Fetch): HumanCheck {
  if (config.kind === "off") return new NoHumanCheck();
  return new TurnstileVerifier({ secret: config.secret, hostname: new URL(publicUrl).hostname, fetch: fetchImpl });
}
