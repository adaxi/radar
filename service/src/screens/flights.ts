import { z } from "zod";
import { distanceKm, type Aircraft } from "../providers/adsb.js";
import type { Route } from "../providers/adsbdb.js";
import { Canvas, centerX, measureText, rgb } from "../render/canvas.js";
import { FONT_5X7, loadFont } from "../render/font.js";
import type { DeviceContext, Layer, Screen, ScreenType } from "./types.js";

// Planes overhead (002): one priority screen per aircraft in the watch area, nearest first.

const settings = z.object({
  radius_km: z.number().min(1).max(100).default(10).meta({ title: "Watch radius (km)" }),
  min_alt_m: z.number().int().min(0).max(15_000).default(0).meta({ title: "Lowest altitude (m)" }),
  max_alt_m: z.number().int().min(0).max(15_000).default(12_000).meta({ title: "Highest altitude (m)" }),
  poll_s: z.number().int().min(5).max(60).default(10).meta({ title: "Check every (seconds)" }),
});
type Settings = z.infer<typeof settings>;

const FRESH_FOR_MS = 30_000; // 002 R3.1
const FT_PER_M = 3.28084;
const KMH_PER_KT = 1.852;

/** ICAO type designators → names people recognise; unknown codes are shown as they are. */
const TYPE_NAMES: Record<string, string> = {
  A19N: "A319neo", A20N: "A320neo", A21N: "A321neo", A319: "A319", A320: "A320", A321: "A321",
  A332: "A330-200", A333: "A330-300", A339: "A330-900", A359: "A350-900", A35K: "A350-1000", A388: "A380",
  BCS1: "A220-100", BCS3: "A220-300",
  B38M: "737 MAX 8", B39M: "737 MAX 9", B737: "737-700", B738: "737-800", B739: "737-900",
  B744: "747-400", B748: "747-8", B752: "757-200", B763: "767-300", B772: "777-200", B77W: "777-300ER",
  B788: "787-8", B789: "787-9", B78X: "787-10",
  E190: "E190", E195: "E195", E290: "E190-E2", E295: "E195-E2", CRJ9: "CRJ-900", AT76: "ATR 72-600", DH8D: "Dash 8-400",
};

export function typeName(code: string | undefined): string | undefined {
  return code ? (TYPE_NAMES[code] ?? code) : undefined;
}

/** The airline-logo collection chosen by the owner (specs/sources.md): first hit wins. */
export function airlineLogoUrls(icao: string): string[] {
  const base = "https://raw.githubusercontent.com/Jxck-S/airline-logos/main";
  return ["custom_logos", "flightaware_logos", "radarbox_logos"].map((dir) => `${base}/${dir}/${icao}.png`);
}

export type Shown = { aircraft: Aircraft; distanceKm: number };

/** Aircraft that count as "overhead": airborne, inside the altitude band, nearest first (002 R1.3–R1.5). */
export function overhead(aircraft: Aircraft[], lat: number, lon: number, s: Settings): Shown[] {
  return aircraft
    .filter((a) => !a.onGround && a.altFt !== undefined)
    .filter((a) => {
      const m = a.altFt! / FT_PER_M;
      return m >= s.min_alt_m && m <= s.max_alt_m;
    })
    .map((a) => ({ aircraft: a, distanceKm: distanceKm(lat, lon, a.lat, a.lon) }))
    .filter((x) => x.distanceKm <= s.radius_km)
    .sort((x, y) => x.distanceKm - y.distanceKm);
}

const group = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

export function altitudeText(altFt: number, imperial: boolean): string {
  return imperial ? `${group(altFt)} ft` : `${group(altFt / FT_PER_M)} m`;
}

export function speedText(gsKt: number, imperial: boolean): string {
  return imperial ? `${Math.round(gsKt)} kt` : `${Math.round(gsKt * KMH_PER_KT)} km/h`;
}

// "Sunset" colours (002 design "Screen layout").
const WHITE = rgb(255, 255, 255);
const ORANGE = rgb(255, 130, 60);
const CREAM = rgb(255, 225, 190);
const WARM_GREY = rgb(170, 140, 120);
const RED = rgb(240, 70, 45);

/** The panel font has no accented letters: `Zürich` → `Zurich` (002 R2.11). */
export function plain(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

const SCROLL_PX_PER_S = 20;
const SCROLL_GAP = 24; // blank after a scrolling name, so the loop reads cleanly

/**
 * Renders one aircraft (002 design "Screen layout"): logo, flight number (×2) and type on
 * top; one line per airport, code and city; the airline; altitude and speed. Unknown
 * fields are left out (R2.6); a flight number too wide for ×2 is drawn at ×1 (R2.7). A
 * city or airline name wider than its line gets its own scrolling layer (R2.10).
 */
export async function renderFlight(ctx: DeviceContext<Settings>, a: Aircraft, route: Route | null): Promise<Layer[]> {
  const font = loadFont(FONT_5X7);
  const c = new Canvas();
  const layers: Layer[] = [{ x: 0, y: 0, canvas: c }];
  const imperial = ctx.general.units === "imperial";

  /** Draws `text` at (x, y) if it fits in `width`; otherwise adds a scrolling layer for it. */
  const line = (text: string, x: number, y: number, width: number, color: number) => {
    const s = plain(text);
    const w = measureText(font, s);
    if (w - 1 <= width) return void c.text(font, s, x, y, { color });
    const strip = new Canvas(w + SCROLL_GAP, 8);
    strip.text(font, s, 0, 0, { color });
    layers.push({ x, y, canvas: strip, scroll: { px_per_s: SCROLL_PX_PER_S } });
  };

  const icao = route?.airline?.icao ?? a.callsign?.match(/^([A-Z]{3})\d/)?.[1];
  const logo = icao ? await ctx.providers.logos.image("airline_logo", icao, airlineLogoUrls(icao), 24, 24) : undefined;
  if (logo) c.drawImage(logo, 2, 2);
  else if (icao) {
    // No logo: the airline code in a tile (002 R6.2).
    c.fillRect(2, 2, 24, 24, rgb(50, 50, 50));
    c.text(font, icao, 2 + centerX(measureText(font, icao) - 1, 24), 10, { color: WHITE });
  }
  const textX = icao ? 30 : 2;

  const flight = route?.callsignIata ?? a.callsign ?? a.hex.toUpperCase();
  const big = measureText(font, flight, 2) - 2 <= 128 - textX;
  c.text(font, flight, textX, big ? 2 : 6, { color: WHITE, scale: big ? 2 : 1 });

  const type = typeName(a.type);
  if (type) c.text(font, type, textX, 18, { color: WARM_GREY });

  // One line per airport: code, then city (R2.2, R2.8).
  [route?.origin, route?.destination].forEach((ap, i) => {
    const code = ap?.iata ?? ap?.icao;
    if (!code) return;
    const y = 29 + i * 9;
    c.text(font, code, 2, y, { color: ORANGE });
    if (ap?.city) line(ap.city, 26, y, 128 - 26, CREAM);
  });

  if (route?.airline?.name) line(route.airline.name, 2, 47, 128 - 2, WARM_GREY); // R2.9

  const parts = [a.altFt !== undefined ? altitudeText(a.altFt, imperial) : undefined, a.gsKt !== undefined ? speedText(a.gsKt, imperial) : undefined]
    .filter((p): p is string => !!p);
  if (parts.length) c.text(font, parts.join("  "), 2, 56, { color: RED });
  return layers;
}

export const flightsScreen: ScreenType<typeof settings> = {
  id: "flights",
  title: "Planes overhead",
  minFirmware: "0.1.0",
  settings,
  refreshMs: 5_000, // the provider decides how often to really poll (poll_s)
  defaultEnabled: true,
  async build(ctx) {
    const { lat, lon } = ctx.general.location;
    const { at, aircraft } = await ctx.providers.adsb.near(lat, lon, ctx.settings.radius_km, ctx.settings.poll_s * 1000);
    // A followed flight overhead is shown once, as the followed screen (006 R3.3).
    // Also by transponder address when it was found under another callsign (006 R7.3).
    const followed = new Set(ctx.providers.followed.callsigns(ctx.deviceId));
    const followedHex = new Set(ctx.providers.followed.hexes(ctx.deviceId));
    const shown = overhead(aircraft, lat, lon, ctx.settings).filter(
      (s) => !followedHex.has(s.aircraft.hex) && (!s.aircraft.callsign || !followed.has(s.aircraft.callsign)),
    );
    const screens: Screen[] = [];
    for (const { aircraft: a } of shown) {
      const ttlMs = at - a.seenS * 1000 + FRESH_FOR_MS - ctx.now;
      if (ttlMs <= 0) continue;
      // A failed route lookup still shows the flight with what we have (002 R4.2).
      const route = a.callsign ? await ctx.providers.routes.route(a.callsign).catch(() => null) : null;
      screens.push({
        id: `flight:${a.hex}`,
        class: "priority",
        ttlMs,
        layers: await renderFlight(ctx, a, route),
      });
    }
    return screens;
  },
};
