import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

type Asset = { type: string; body: Buffer; version: string };

function asset(type: string, body: Buffer): Asset {
  return { type, body, version: createHash("sha1").update(body).digest("hex").slice(0, 10) };
}

export const STATIC: Record<string, Asset> = {
  "app.css": asset("text/css; charset=utf-8", readFileSync(new URL("../../assets/static/app.css", import.meta.url))),
  "htmx.min.js": asset("text/javascript; charset=utf-8", readFileSync(require.resolve("htmx.org/dist/htmx.min.js"))),
};

/** URL with a content hash, so browsers never keep a stale copy after an update. */
export function assetUrl(name: keyof typeof STATIC & string): string {
  return `/static/${name}?v=${STATIC[name]?.version ?? "0"}`;
}
