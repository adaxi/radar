// Takes the emulator screenshot used in the README (docs/images/emulator.png).
// Runs a throwaway service on a test database (Docker), with recorded data instead of
// real APIs, pairs the emulator and waits for the flight screen.
//   cd service && npx tsx tools/readme-screenshot.ts
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { fakeFetch, fixture } from "../test/context.js";
import { DEFAULT_ROUTES, signInAs, startDb, startServer, stopDb } from "../test/helpers.js";

const out = new URL("../../docs/images/", import.meta.url);
const emu = <T>(page: Page, fn: string) => page.evaluate<T>(`window.__radarEmu.${fn}`);
const until = async (what: string, ok: () => Promise<boolean>, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) if (await ok()) return;
  throw new Error(`timed out waiting for ${what}`);
};

const t = await startDb();
const routes = [
  { match: /opendata\.adsb\.fi|api\.adsb\.lol/, body: fixture("flights/adsbfi-v3-point.json") },
  { match: /adsbdb\.com\/v0\/callsign\//, body: fixture("flights/adsbdb-callsign-BEL2093.json") },
  ...DEFAULT_ROUTES,
];
const s = await startServer(t.db, { fetch: fakeFetch(routes).fetch });
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ baseURL: s.baseUrl, viewport: { width: 1100, height: 670 }, deviceScaleFactor: 2 });
  await ctx.addCookies([{ name: "radar_session", value: (await signInAs(t.db)).token, url: s.baseUrl }]);
  const page = await ctx.newPage();
  await page.goto("/emulator");
  await until("a pairing code", async () => /^[A-Z0-9]{6}$/.test((await emu<string | undefined>(page, "pairCode()")) ?? ""));
  await s.gateway.claim((await emu<string>(page, "pairCode()"))!, "Living room");

  mkdirSync(out, { recursive: true });
  const wanted = process.argv[2] ?? "flight:";
  await until(`the ${wanted} screen`, async () => ((await emu<string | null>(page, "current()")) ?? "").startsWith(wanted), 120_000);
  await page.waitForTimeout(1500); // let the frame settle
  await page.screenshot({ path: new URL(`emulator.png`, out).pathname });
  console.log(`saved docs/images/emulator.png (${wanted})`);
} finally {
  await browser.close();
  await s.app.close();
  await stopDb(t);
}
