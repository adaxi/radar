import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { FONT_5X7, loadFont } from "../render/font.js";

const require = createRequire(import.meta.url);

type Asset = { type: string; body: Buffer; version: string };

function asset(type: string, body: Buffer): Asset {
  return { type, body, version: createHash("sha1").update(body).digest("hex").slice(0, 10) };
}

/** The 5×7 font as JSON for the browser emulator's own screens (009 R2.5). */
function fontJson(): Buffer {
  const font = loadFont(FONT_5X7);
  const glyphs: Record<string, number[]> = {};
  for (const [code, g] of font.glyphs) glyphs[code] = g.rows.map((r) => r[0] ?? 0);
  return Buffer.from(JSON.stringify({ ascent: font.ascent, advance: 6, glyphs }));
}

export const SERVICE_VERSION = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }
).version;

export const STATIC: Record<string, Asset> = {
  "leaflet.js": asset("text/javascript; charset=utf-8", readFileSync(require.resolve("leaflet/dist/leaflet.js"))),
  "leaflet.css": asset("text/css; charset=utf-8", readFileSync(require.resolve("leaflet/dist/leaflet.css"))),
  "font-5x7.json": asset("application/json", fontJson()),
  "app.css": asset("text/css; charset=utf-8", readFileSync(new URL("../../assets/static/app.css", import.meta.url))),
  // Headings in Nunito (007 design "Look and feel"), served here: no third-party font host.
  "nunito-latin.woff2": asset("font/woff2", readFileSync(require.resolve("@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2"))),
  "nunito-latin-ext.woff2": asset("font/woff2", readFileSync(require.resolve("@fontsource-variable/nunito/files/nunito-latin-ext-wght-normal.woff2"))),
  // The "Wave" mark (007 design "Look and feel"): header, favicon.
  "mark.svg": asset("image/svg+xml", readFileSync(new URL("../../assets/static/mark.svg", import.meta.url))),
  "htmx.min.js": asset("text/javascript; charset=utf-8", readFileSync(require.resolve("htmx.org/dist/htmx.min.js"))),
  // QR encoder for the emulator's setup screen (009); an ES module with no imports.
  "uqr.mjs": asset("text/javascript; charset=utf-8", readFileSync(join(dirname(require.resolve("uqr")), "index.mjs"))),
};

const WEB_DIR = new URL("../../dist/web/", import.meta.url);

/**
 * A compiled browser module from dist/web (009/T2), or undefined. Read per request so a
 * `npm run build:web` shows up without a restart; modules import each other by plain
 * relative paths, so they're served with `no-cache` + ETag rather than hashed URLs.
 */
export function webModule(path: string): { body: Buffer; etag: string } | undefined {
  if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*\.js$/i.test(path)) return undefined;
  try {
    const body = readFileSync(new URL(path, WEB_DIR));
    return { body, etag: `"${createHash("sha1").update(body).digest("hex").slice(0, 16)}"` };
  } catch {
    return undefined;
  }
}

/** URL with a content hash, so browsers never keep a stale copy after an update. */
export function assetUrl(name: keyof typeof STATIC & string): string {
  return `/static/${name}?v=${STATIC[name]?.version ?? "0"}`;
}
