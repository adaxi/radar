import { z } from "zod";
import type { Market } from "../providers/coingecko.js";
import { Canvas, measureText, PANEL_W, rgb, type Rgb565 } from "../render/canvas.js";
import { FONT_5X7, loadFont } from "../render/font.js";
import type { ScreenType } from "./types.js";

// Prices of the coins the household follows, 2–3 per screen with small logos (004).

const STALE_AFTER_MS = 30 * 60_000; // 004 R4.2
const PER_SCREEN = 3; // 004 R1.4
const FIATS = ["eur", "usd", "gbp", "chf", "jpy", "cad", "aud"] as const;
const SYMBOLS: Record<string, string> = { eur: "€", usd: "$", gbp: "£", jpy: "¥" };

export type CoinIndex = { isKnown(id: string): boolean | undefined };

/** Fits a price into ~7 characters (004 NFR1). */
export function formatPrice(value: number, fiat: string): string {
  const sign = SYMBOLS[fiat] ?? "";
  const n =
    value >= 1e6
      ? `${(value / 1e6).toFixed(1)}M`
      : value >= 1e5
        ? `${Math.round(value / 1e3)}k`
        : value >= 1e4
          ? `${(value / 1e3).toFixed(1)}k`
          : value >= 1000
            ? `${Math.round(value)}`
            : value >= 1
              ? value.toFixed(2)
              : value.toPrecision(4);
  return `${sign}${n}`;
}

export function formatChange(pct: number | null): string {
  if (pct === null) return "";
  const r = Math.round(pct * 10) / 10;
  return `${r > 0 ? "+" : r < 0 ? "-" : ""}${Math.abs(r).toFixed(1)}%`;
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const GREEN = rgb(60, 220, 90);
const RED = rgb(255, 70, 60);
const GREY = rgb(150, 150, 150);

export function createCryptoScreen(index?: CoinIndex): ScreenType {
  const settings = z.object({
    coins: z
      .array(
        z.object({
          id: z
            .string()
            .trim()
            .toLowerCase()
            .min(1)
            .refine((id) => index?.isKnown(id) !== false, "Unknown coin — use its CoinGecko id, e.g. bitcoin")
            .meta({ title: "Coin", suggest: "coins" }),
        }),
      )
      .max(30)
      .default([{ id: "bitcoin" }, { id: "ethereum" }, { id: "solana" }])
      .meta({ title: "Coins", description: "In this order, 3 per screen", addLabel: "Add coin" }),
    fiat: z.enum(FIATS).default("eur").meta({ title: "Currency" }),
    refresh_min: z.number().int().min(2).max(60).default(5).meta({ title: "Refresh every (minutes)" }),
  });

  const type: ScreenType<typeof settings> = {
    id: "crypto",
    title: "Crypto prices",
    minFirmware: "0.1.0",
    settings,
    refreshMs: 60_000,
    defaultEnabled: true,
    async build(ctx) {
      const ids = ctx.settings.coins.map((c) => c.id);
      if (ids.length === 0) return [];
      const { fiat } = ctx.settings;
      const { at, markets } = await ctx.providers.crypto.markets(fiat, ids, ctx.settings.refresh_min * 60_000);
      const ttlMs = at + STALE_AFTER_MS - ctx.now;
      if (ttlMs <= 0) return [];
      const rows = ids.map((id) => markets.get(id)).filter((m): m is Market => !!m);
      const logos = await Promise.all(
        rows.map((m) => ctx.providers.logos.image("coin_logo", m.id, m.image ? [m.image] : [], 16, 16)),
      );
      const font = loadFont(FONT_5X7);
      return chunk(
        rows.map((m, i) => ({ m, logo: logos[i] })),
        PER_SCREEN,
      ).map((page, n) => {
        const c = new Canvas();
        const pitch = page.length === PER_SCREEN ? 21 : 32; // 2 coins get more room (004 R1.4)
        const top = page.length === PER_SCREEN ? 1 : 0;
        page.forEach(({ m, logo }, i) => {
          const y = top + i * pitch;
          if (logo) c.drawImage(logo, 1, y + 2);
          else {
            // No logo: the symbol's first letter in a grey tile (004 R3.2).
            c.fillRect(1, y + 2, 16, 16, rgb(60, 60, 60));
            c.text(font, m.symbol.slice(0, 1).toUpperCase(), 7, y + 6, { color: rgb(220, 220, 220) });
          }
          const symbol = m.symbol.toUpperCase().slice(0, 6);
          c.text(font, symbol, 21, y + 2, { color: rgb(255, 255, 255) });
          const change = formatChange(m.change24h);
          // Coloured by what's shown, so "0.0%" stays grey (004 R1.2).
          const colour: Rgb565 = change.startsWith("+") ? GREEN : change.startsWith("-") ? RED : GREY;
          c.text(font, change, 21, y + 11, { color: colour });
          const price = formatPrice(m.price, fiat);
          // Right-aligned with a 1 px margin (measureText includes the last glyph's 1 px gap).
          c.text(font, price, PANEL_W - measureText(font, price), y + 2, { color: rgb(255, 255, 255) });
        });
        return { id: `crypto:${n}`, ttlMs, layers: [{ x: 0, y: 0, canvas: c }] };
      });
    },
  };
  return type as unknown as ScreenType;
}

