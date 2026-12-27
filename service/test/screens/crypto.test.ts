import { describe, expect, it } from "vitest";
import { CoinGecko } from "../../src/providers/coingecko.js";
import { Http } from "../../src/providers/http.js";
import { createProviders, type LogoSource } from "../../src/providers/index.js";
import { createCryptoScreen, formatChange, formatPrice } from "../../src/screens/crypto.js";
import { fakeFetch, fixture, screenContext } from "../context.js";
import { expectGolden } from "../golden.js";

type Row = { id: string; symbol: string; name: string; current_price: number; price_change_percentage_24h: number | null; image: string };
const markets = fixture("crypto/coingecko-markets-eur.json") as Row[];
const more: Row[] = [
  { id: "cardano", symbol: "ada", name: "Cardano", current_price: 0.4123, price_change_percentage_24h: -3.21, image: "https://img/ada.png" },
  { id: "dogecoin", symbol: "doge", name: "Dogecoin", current_price: 0.08121, price_change_percentage_24h: 0, image: "https://img/doge.png" },
  { id: "ripple", symbol: "xrp", name: "XRP", current_price: 0.5, price_change_percentage_24h: null, image: "https://img/xrp.png" },
  { id: "polkadot", symbol: "dot", name: "Polkadot", current_price: 5.4, price_change_percentage_24h: -0.04, image: "https://img/dot.png" },
];
const ALL = [...markets, ...more];

/** Solid square logos for coins whose id starts with a–m; none for the others (fallback tile). */
const logos: LogoSource = {
  image: async (_kind, key, _urls, w, h) =>
    key < "n" ? { width: w, height: h, data: new Uint8Array(w * h * 4).fill(0).map((_, i) => (i % 4 === 3 ? 255 : i % 4 === 0 ? 240 : 140)) } : undefined,
};

const crypto = createCryptoScreen({ isKnown: (id) => ALL.some((r) => r.id === id) });

const build = async (ids: string[], fiat = "eur", now = Date.now()) => {
  const f = fakeFetch([{ match: /coins\/markets/, body: ALL }]);
  const providers = { ...createProviders({ fetch: f.fetch, now: () => now }), logos };
  const settings = crypto.settings.parse({ coins: ids.map((id) => ({ id })), fiat });
  return { screens: await crypto.build(screenContext(settings, { providers, now })), calls: f.calls };
};

describe("price formatting (004 NFR1)", () => {
  it.each([
    [123456, "eur", "€123k"],
    [84213, "eur", "€84213"],
    [50049.6, "eur", "€50050"], // up to 5 digits, no "50k"
    [99999.4, "eur", "€99999"],
    [99999.6, "eur", "€100k"],
    [3105.4, "usd", "$3105"],
    [182.4, "gbp", "£182.40"],
    [0.12345, "eur", "€0.1235"],
    [2_500_000, "jpy", "¥2.5M"],
    [12.5, "chf", "12.50"],
  ])("%s %s → %s", (v, fiat, out) => {
    expect(formatPrice(v, fiat)).toBe(out);
    expect(out.length).toBeLessThanOrEqual(7);
  });

  it("formats the 24 h change with a sign", () => {
    expect(formatChange(2.14)).toBe("+2.1%");
    expect(formatChange(-0.83)).toBe("-0.8%");
    expect(formatChange(0.01)).toBe("0.0%");
    expect(formatChange(null)).toBe("");
  });
});

describe("CoinGecko provider (004 R4.1, 007 R7.4)", () => {
  it("asks once for the coins of every device together", async () => {
    const f = fakeFetch([{ match: /coins\/markets/, body: ALL }]);
    const cg = new CoinGecko(new Http(f.fetch));
    await Promise.all([cg.markets("eur", ["bitcoin", "ethereum"], 60_000), cg.markets("eur", ["solana"], 60_000)]);
    await cg.markets("eur", ["bitcoin", "solana"], 60_000);
    expect(f.calls.length).toBeLessThanOrEqual(2);
    expect(f.calls.at(-1)).toMatch(/ids=bitcoin,ethereum,solana/);
  });

  it("sends the demo key when one is configured", async () => {
    let header: string | null = null;
    const http = new Http((async (_url: string, init?: RequestInit) => {
      header = new Headers(init?.headers).get("x-cg-demo-api-key");
      return new Response("[]");
    }) as typeof fetch);
    await new CoinGecko(http, Date.now, "demo-123").markets("eur", ["bitcoin"], 1);
    expect(header).toBe("demo-123");
  });
});

describe("crypto screen (004 R1–R4)", () => {
  it("validates coin ids against the coin list (R2.2)", () => {
    expect(crypto.settings.safeParse({ coins: [{ id: "Bitcoin " }] }).success).toBe(true);
    const bad = crypto.settings.safeParse({ coins: [{ id: "notacoin" }] });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toMatch(/Unknown coin/);
  });

  it("splits 7 coins over 3 screens in the configured order (R1.4, R1.5, R2.1)", async () => {
    const { screens } = await build(["solana", "bitcoin", "ethereum", "cardano", "dogecoin", "ripple", "polkadot"]);
    expect(screens.map((s) => s.id)).toEqual(["crypto:0", "crypto:1", "crypto:2"]);
  });

  it("drops the screens once prices are 30 minutes old (R4.2)", async () => {
    const f = fakeFetch([{ match: /coins\/markets/, body: ALL }]);
    const providers = { ...createProviders({ fetch: f.fetch, now: () => 0 }), logos };
    const settings = crypto.settings.parse({});
    expect(await crypto.build(screenContext(settings, { providers, now: 30 * 60_000 + 1 }))).toEqual([]);
  });

  it("matches the approved images", async () => {
    const three = await build(["bitcoin", "ethereum", "solana"]);
    expectGolden("crypto-3-rows", three.screens[0]!.layers[0]!.canvas);
    const two = await build(["cardano", "ripple"], "usd");
    expectGolden("crypto-2-rows-fallback-logo", two.screens[0]!.layers[0]!.canvas);
    const one = await build(["polkadot"], "gbp");
    expectGolden("crypto-1-row", one.screens[0]!.layers[0]!.canvas);
  });
});
