import { z } from "zod";
import { departureAt, type Tracked } from "../followed/tracker.js";
import { distanceKm } from "../providers/adsb.js";
import { Canvas, measureText, rgb } from "../render/canvas.js";
import { FONT_5X7, loadFont } from "../render/font.js";
import { airlineLogoUrls, altitudeText, speedText } from "./flights.js";
import type { DeviceContext, Screen, ScreenType } from "./types.js";

// A flight someone is taking, wherever it is (006). Normal screen that also joins the
// planes-overhead cycle; takeoff and landing get a one-off event screen.

const settings = z.object({
  flights: z
    .array(
      z.object({
        flight_no: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9]{2,3}\d{1,4}[A-Z]{0,2}$/, "Use the flight number, e.g. SN2093")
          .meta({ title: "Flight number" }),
        date: z.iso.date("Pick the departure date").meta({ title: "Departure date" }),
      }),
    )
    .max(3, "At most 3 flights at a time") // 006 R1.3
    .default([])
    .meta({ title: "Flights to follow", description: "Removed automatically an hour after landing", addLabel: "Add flight" }),
  lead_h: z
    .number()
    .int()
    .min(1)
    .max(24)
    .default(3)
    .meta({ title: "Show from (hours before departure)", description: "Flight times by AeroDataBox, when its key is set; without them, from midnight on the date" }), // 006 R4.1
  linger_after_landing_min: z.number().int().min(10).max(600).default(60).meta({ title: "Keep showing after landing (minutes)" }),
  event_s: z.number().int().min(5).max(120).default(30).meta({ title: "Takeoff/landing message (seconds)" }),
});
type Settings = z.infer<typeof settings>;

const STALE_AFTER_MS = 5 * 60_000; // 006 R5.3
const EVENT_KEPT_MS = 5 * 60_000;
const KMH_PER_KT = 1.852;

const MAGENTA = rgb(255, 80, 220);
const AMBER = rgb(255, 180, 40);
const GREY = rgb(150, 150, 150);
const CYAN = rgb(90, 210, 255);
const GREEN = rgb(60, 220, 90);
const WHITE = rgb(255, 255, 255);
const RED = rgb(255, 70, 60);
const DELAY_SHOWN_MS = 15 * 60_000;

function clock(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

/** Share of the great-circle route flown, 0–1 (006 R2.3). */
export function progress(t: Tracked): number | undefined {
  const o = t.route?.origin;
  const d = t.route?.destination;
  const p = t.state.lastSeen;
  if (t.state.phase === "landed") return 1;
  if (!o || !d || !p) return undefined;
  const flown = distanceKm(o.lat, o.lon, p.lat, p.lon);
  const left = distanceKm(p.lat, p.lon, d.lat, d.lon);
  return flown + left > 0 ? flown / (flown + left) : undefined;
}

/** Estimated arrival: the schedule's expected time, else remaining distance / ground speed (006 R2.4). */
export function eta(t: Tracked): number | undefined {
  const expected = t.schedule?.arrival.expected;
  if (expected !== undefined) return expected;
  const d = t.route?.destination;
  const p = t.state.lastSeen;
  if (!d || !p?.gsKt || p.gsKt < 50) return undefined;
  const hours = distanceKm(p.lat, p.lon, d.lat, d.lon) / (p.gsKt * KMH_PER_KT);
  return p.at + hours * 3600_000;
}

export async function renderFollowed(ctx: DeviceContext<Settings>, t: Tracked, banner?: string): Promise<Canvas> {
  const font = loadFont(FONT_5X7);
  const c = new Canvas();
  const tz = ctx.general.timezone;
  const imperial = ctx.general.units === "imperial";
  // Magenta edge: tells a followed flight apart from planes overhead at a glance (006 R2.5).
  c.fillRect(0, 0, 2, 64, MAGENTA);

  const icao = t.route?.airline?.icao ?? t.callsign?.slice(0, 3);
  const logo = icao ? await ctx.providers.logos.image("airline_logo", icao, airlineLogoUrls(icao), 24, 24) : undefined;
  if (logo) c.drawImage(logo, 4, 2);
  const x = logo ? 32 : 4;

  const flight = t.entry.flight_no;
  const big = measureText(font, flight, 2) - 2 <= 128 - x;
  c.text(font, flight, x, big ? 2 : 6, { color: MAGENTA, scale: big ? 2 : 1 });

  const from = t.route?.origin?.iata ?? t.route?.origin?.icao;
  const to = t.route?.destination?.iata ?? t.route?.destination?.icao;
  if (from && to) c.text(font, `${from} → ${to}`, x, 19, { color: AMBER });

  const s = t.state;
  const seen = s.lastSeen;
  const stale = seen && ctx.now - seen.at > STALE_AFTER_MS;
  let line: string;
  let colour = GREY;
  if (banner) [line, colour] = [banner, WHITE];
  else if (s.phase === "landed" && s.landedAt) [line, colour] = [`Landed ${clock(s.landedAt, tz)}`, GREEN];
  else if (s.phase === "airborne") {
    const arrive = eta(t);
    line = stale ? `Last seen ${clock(seen!.at, tz)}` : `Airborne${arrive ? `  ETA ${clock(arrive, tz)}` : ""}`; // font has no "·"
    colour = stale ? GREY : CYAN;
  } else if (t.schedule?.status === "Canceled") [line, colour] = ["Cancelled", RED];
  else {
    const dep = t.schedule?.departure;
    const at = departureAt(t.schedule);
    const late = dep?.scheduled !== undefined && at !== undefined ? at - dep.scheduled : 0;
    if (at !== undefined && at > ctx.now) {
      line = late >= DELAY_SHOWN_MS ? `Departs ${clock(at, tz)} +${Math.round(late / 60_000)}m` : `Departs ${clock(at, tz)}`;
      colour = late >= DELAY_SHOWN_MS ? AMBER : GREY;
    } else line = seen ? "At the airport" : "Not departed yet";
  }
  c.text(font, line, 4, 29, { color: colour });

  const share = progress(t);
  if (share !== undefined) {
    c.fillRect(4, 40, 122, 4, rgb(50, 50, 50));
    c.fillRect(4, 40, Math.max(1, Math.round(122 * share)), 4, MAGENTA);
  }

  if (s.phase === "airborne" && seen) {
    const parts = [seen.altFt !== undefined ? altitudeText(seen.altFt, imperial) : undefined, seen.gsKt !== undefined ? speedText(seen.gsKt, imperial) : undefined]
      .filter((p): p is string => !!p);
    if (parts.length) c.text(font, parts.join("  "), 4, 49, { color: CYAN });
  } else if (s.phase !== "landed" && t.schedule?.status !== "Canceled") {
    const arrive = t.schedule?.arrival.expected ?? t.schedule?.arrival.scheduled;
    if (arrive !== undefined) c.text(font, `Arrives ${clock(arrive, tz)}`, 4, 49, { color: GREY });
  }
  return c;
}

export const followedScreen: ScreenType<typeof settings> = {
  id: "followed",
  title: "Followed flights",
  minFirmware: "0.1.0",
  settings,
  refreshMs: 5_000, // the tracker polls on its own schedule (006 R5)
  defaultEnabled: true,
  async build(ctx) {
    const tracked = await ctx.providers.followed.update(
      ctx.deviceId,
      ctx.settings.flights,
      ctx.general.timezone,
      ctx.settings.linger_after_landing_min * 60_000,
      ctx.settings.lead_h * 3600_000,
    );
    const screens: Screen[] = [];
    for (const t of tracked) {
      if (t.state.phase === "waiting") continue; // only around its date (006 R4.1)
      const seen = t.state.lastSeen;
      screens.push({
        id: `followed:${t.key}`,
        withPriority: true, // also in the planes-overhead cycle (006 R3.2)
        staleStyle: true, // old position stays visible, marked (006 R5.3)
        ttlMs: seen ? seen.at + STALE_AFTER_MS - ctx.now : 10 * 60_000,
        layers: [{ x: 0, y: 0, canvas: await renderFollowed(ctx, t) }],
      });
      for (const ev of t.state.events) {
        if (ctx.now - ev.at >= EVENT_KEPT_MS) continue;
        screens.push({
          id: `followed-event:${t.key}:${ev.kind}`,
          class: "event", // interrupts once (006 R6)
          durationMs: ctx.settings.event_s * 1000,
          ttlMs: ev.at + EVENT_KEPT_MS - ctx.now,
          layers: [{ x: 0, y: 0, canvas: await renderFollowed(ctx, t, ev.kind === "takeoff" ? "TOOK OFF" : "LANDED") }],
        });
      }
    }
    return screens;
  },
};
