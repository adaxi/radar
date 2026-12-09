import { readFileSync } from "node:fs";
import { createProviders, type Providers } from "../src/providers/index.js";
import { helloScreen } from "../src/screens/hello.js";
import type { DeviceContext, ScreenType } from "../src/screens/types.js";
import { GeneralSettings } from "../src/settings/schema.js";

export type Route = {
  match: RegExp;
  status?: number;
  /** A value, or a function called per request (for responses that change over time). */
  body: unknown;
  headers?: Record<string, string>;
};

/** Recorded API response from test/fixtures/<path>. */
export function fixture(path: string): unknown {
  const raw = readFileSync(new URL(`./fixtures/${path}`, import.meta.url));
  return path.endsWith(".json") ? JSON.parse(raw.toString()) : raw;
}

/**
 * A `fetch` that answers from fixtures and records every URL asked for. Unmatched URLs
 * fail loudly, so no test can reach a real API by accident.
 */
export function fakeFetch(routes: Route[]) {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    const r = routes.find((x) => x.match.test(url));
    if (!r) return new Response(`no fixture for ${url}`, { status: 599 });
    const value: unknown = typeof r.body === "function" ? (r.body as (url: string) => unknown)(url) : r.body;
    const body = Buffer.isBuffer(value) ? value : typeof value === "string" ? value : JSON.stringify(value);
    return new Response(body as ConstructorParameters<typeof Response>[0], { status: r.status ?? 200, headers: r.headers ?? {} });
  }) as typeof fetch;
  return { fetch: impl, calls };
}

export function testProviders(routes: Route[] = [], now: () => number = Date.now): Providers {
  return createProviders({ fetch: fakeFetch(routes).fetch, now });
}

export function screenContext<S>(settings: S, overrides: Partial<DeviceContext<S>> = {}): DeviceContext<S> {
  return {
    deviceId: "dev_test",
    name: "Living room",
    fw: "0.1.0",
    caps: [],
    settings,
    general: GeneralSettings.parse({}),
    now: Date.now(),
    providers: testProviders(),
    ...overrides,
  };
}

/** The hello test screen, switched on: a single known screen for tests about mechanics. */
export const helloOn: ScreenType = { ...(helloScreen as ScreenType), defaultEnabled: true };
