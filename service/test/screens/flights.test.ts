import { describe, expect, it } from "vitest";
import { AdsbClient, parseAircraft, type Aircraft } from "../../src/providers/adsb.js";
import { untilMidnight } from "../../src/providers/adsbdb.js";
import { Http } from "../../src/providers/http.js";
import { createProviders, type LogoSource } from "../../src/providers/index.js";
import { airlineLogoUrls, altitudeText, flightsScreen, overhead, plain, renderFlight, speedText, typeName } from "../../src/screens/flights.js";
import { composeLayers } from "../../src/render/compose.js";
import type { Route as FlightRoute } from "../../src/providers/adsbdb.js";
import { GeneralSettings } from "../../src/settings/schema.js";
import { fakeFetch, fixture, screenContext, type Route } from "../context.js";
import { expectGolden } from "../golden.js";

// Brussels Airport area, matching the recorded fixtures.
const HOME = { lat: 50.9, lon: 4.48 };
const feed = fixture("flights/adsbfi-v3-point.json") as { ac: Parameters<typeof parseAircraft>[0][] };
const aircraft = feed.ac.map(parseAircraft).filter((a): a is Aircraft => !!a);
const settings = flightsScreen.settings.parse({});
const noSleep = async () => undefined;

/** A blue square "logo" for Brussels Airlines (BEL), nothing for others. */
const logos: LogoSource = {
  image: async (_k, key, _u, w, h) =>
    key === "BEL" ? { width: w, height: h, data: new Uint8Array(w * h * 4).map((_, i) => [0, 60, 160, 255][i % 4]!) } : undefined,
};

const ctxWith = (routes: Route[], opts: { units?: "metric" | "imperial"; now?: number } = {}) => {
  const providers = { ...createProviders({ fetch: fakeFetch(routes).fetch, sleep: noSleep, ...(opts.now ? { now: () => opts.now! } : {}) }), logos };
  const general = GeneralSettings.parse({ units: opts.units ?? "metric", location: { lat: HOME.lat, lon: HOME.lon } });
  return screenContext(settings, { providers, general, ...(opts.now ? { now: opts.now } : {}) });
};

describe("which planes count as overhead (002 R1.3–R1.5)", () => {
  it("drops planes on the ground and outside the altitude band, nearest first", () => {
    const shown = overhead(aircraft, HOME.lat, HOME.lon, settings);
    expect(shown.every((s) => !s.aircraft.onGround)).toBe(true);
    expect(shown.map((s) => s.aircraft.callsign)).not.toContain("BEL4GV"); // on the ground
    expect(shown.map((s) => s.aircraft.callsign)).not.toContain("FIN08PL"); // outside the 10 km radius
    const d = shown.map((s) => s.distanceKm);
    expect(d).toEqual([...d].sort((a, b) => a - b));
    const low = overhead(aircraft, HOME.lat, HOME.lon, { ...settings, min_alt_m: 1000 });
    expect(low.every((s) => s.aircraft.altFt! / 3.28084 >= 1000)).toBe(true);
  });
});

describe("text helpers (002 R2.4, R2.5)", () => {
  it("names aircraft types and formats units", () => {
    expect(typeName("A20N")).toBe("A320neo");
    expect(typeName("B38M")).toBe("737 MAX 8");
    expect(typeName("ZZZZ")).toBe("ZZZZ");
    expect(altitudeText(36000, false)).toBe("10 973 m");
    expect(altitudeText(36000, true)).toBe("36 000 ft");
    expect(speedText(450, false)).toBe("833 km/h");
    expect(speedText(450, true)).toBe("450 kt");
  });

  it("uses the chosen logo collection, custom folder first (002 R6, sources.md)", () => {
    expect(airlineLogoUrls("BEL")[0]).toBe("https://raw.githubusercontent.com/Jxck-S/airline-logos/main/custom_logos/BEL.png");
    expect(airlineLogoUrls("BEL")).toHaveLength(3);
  });

  it("caches routes until midnight UTC (002 R4.1)", () => {
    expect(untilMidnight(Date.UTC(2026, 11, 9, 23, 0))).toBe(3600_000);
  });
});

describe("ADS-B client (002 R1.2, R5.1, NFR3)", () => {
  it("queries adsb.fi with the radius in nautical miles", async () => {
    const f = fakeFetch([{ match: /adsb\.fi/, body: feed }]);
    await new AdsbClient(new Http(f.fetch), { sleep: noSleep }).near(HOME.lat, HOME.lon, 10, 10_000);
    expect(f.calls).toEqual(["https://opendata.adsb.fi/api/v3/lat/50.9000/lon/4.4800/dist/5.4"]);
  });

  it("spaces adsb.fi requests at least 1.1 s apart", async () => {
    const waits: number[] = [];
    const f = fakeFetch([{ match: /adsb\.fi/, body: feed }]);
    const c = new AdsbClient(new Http(f.fetch), { now: () => 0, sleep: async (ms) => void waits.push(ms) });
    await c.near(50, 4, 5, 0);
    await c.near(51, 5, 5, 0);
    expect(waits).toEqual([1100]);
  });

  it("shares one request between devices with the same or a nested watch area", async () => {
    const f = fakeFetch([{ match: /adsb\.fi/, body: feed }]);
    const c = new AdsbClient(new Http(f.fetch), { sleep: noSleep });
    const big = await c.near(HOME.lat, HOME.lon, 30, 10_000);
    const small = await c.near(HOME.lat + 0.01, HOME.lon, 5, 10_000);
    expect(f.calls).toHaveLength(1);
    expect(small.aircraft.length).toBeLessThan(big.aircraft.length);
  });

  it("after 3 failures uses adsb.lol, polling it only every 3 minutes", async () => {
    let now = 0;
    const f = fakeFetch([
      { match: /adsb\.fi/, status: 503, body: "down" },
      { match: /adsb\.lol/, body: fixture("flights/adsblol-v2-point.json") },
    ]);
    const c = new AdsbClient(new Http(f.fetch), { now: () => now, sleep: noSleep });
    for (let i = 0; i < 2; i++) await expect(c.near(HOME.lat, HOME.lon, 10, 10_000)).rejects.toThrow(/503/);
    const r = await c.near(HOME.lat, HOME.lon, 10, 10_000);
    expect(r.aircraft.length).toBeGreaterThan(0);
    expect(c.onFallback).toBe(true);
    now += 60_000;
    await c.near(HOME.lat, HOME.lon, 10, 10_000);
    expect(f.calls.filter((u) => u.includes("adsb.lol"))).toHaveLength(1);
    now += 130_000;
    await c.near(HOME.lat, HOME.lon, 10, 10_000);
    expect(f.calls.filter((u) => u.includes("adsb.lol"))).toHaveLength(2);
  });
});

describe("flights screen (002 R2, R3, R4, R6)", () => {
  const routes: Route[] = [
    { match: /adsb\.fi/, body: feed },
    { match: /adsbdb\.com\/v0\/callsign\/BEL2UE/, body: fixture("flights/adsbdb-callsign-BEL2093.json") },
    { match: /adsbdb\.com\/v0\/callsign\//, body: fixture("flights/adsbdb-callsign-unknown.json") },
  ];

  it("makes one priority screen per plane overhead, alive 30 s from its last message", async () => {
    const screens = await flightsScreen.build(ctxWith(routes));
    expect(screens.length).toBe(overhead(aircraft, HOME.lat, HOME.lon, settings).length);
    expect(screens.every((s) => s.class === "priority" && s.id.startsWith("flight:"))).toBe(true);
    expect(screens.every((s) => s.ttlMs > 0 && s.ttlMs <= 30_000)).toBe(true);
  });

  it("still shows a plane when the route lookup fails (R4.2)", async () => {
    const screens = await flightsScreen.build(ctxWith([routes[0]!, { match: /adsbdb/, status: 500, body: "x" }]));
    expect(screens.length).toBeGreaterThan(0);
  });

  it("matches the approved images", async () => {
    const ctx = ctxWith(routes);
    const bel = aircraft.find((a) => a.callsign === "BEL2UE")!;
    const route = await ctx.providers.routes.route("BEL2UE");
    expectGolden("flight-full", composeLayers(await renderFlight(ctx, bel, route)));
    const sas = aircraft.find((a) => a.callsign === "SAS35D")!;
    expectGolden("flight-no-route-no-logo", composeLayers(await renderFlight(ctx, sas, null)));
    const imperial = ctxWith(routes, { units: "imperial" });
    expectGolden("flight-imperial", composeLayers(await renderFlight(imperial, bel, route)));
    const odd: Aircraft = { ...bel, callsign: "N123456", type: undefined, gsKt: undefined };
    expectGolden("flight-private-minimal", composeLayers(await renderFlight(ctx, odd, null)));
  });

  // 002 T6: layout A, city and airline names.
  it("shows each airport's code and city, the airline and the type (R2.2, R2.8, R2.9)", async () => {
    const ctx = ctxWith(routes);
    const bel = aircraft.find((a) => a.callsign === "BEL2UE")!;
    const route = (await ctx.providers.routes.route("BEL2UE"))!;
    expect([route.origin?.city, route.destination?.city, route.airline?.name]).toEqual(["Brussels", "London", "Brussels Airlines"]);
    const layers = await renderFlight(ctx, bel, route);
    expect(layers).toHaveLength(1); // everything fits: nothing scrolls
  });

  const long: FlightRoute = {
    callsignIata: "LX2350",
    airline: { name: "Swiss International Air Lines", icao: "SWR", iata: "LX" },
    origin: { iata: "ZRH", icao: "LSZH", name: "Zurich Airport", city: "Zürich", lat: 47.46, lon: 8.55 },
    destination: { iata: "SCQ", icao: "LEST", name: "Santiago Airport", city: "Santiago de Compostela", lat: 42.9, lon: -8.41 },
  };

  it("scrolls a city or airline name too long for its line, at most 4 layers (R2.10, arch §4)", async () => {
    const ctx = ctxWith(routes);
    const bel = aircraft.find((a) => a.callsign === "BEL2UE")!;
    const layers = await renderFlight(ctx, bel, long);
    const scrolling = layers.filter((l) => l.scroll);
    // Santiago de Compostela (destination line) and the airline; Zurich fits.
    expect(scrolling.map((l) => [l.x, l.y])).toEqual([[26, 38], [2, 47]]);
    expect(scrolling.every((l) => l.canvas.height === 8 && l.canvas.width > 128 - l.x)).toBe(true);
    expect(layers.length).toBeLessThanOrEqual(4);
    // The base layer leaves those lines empty, so nothing is drawn twice.
    const base = layers[0]!.canvas;
    for (const l of scrolling) for (let x = l.x; x < 128; x++) for (let y = l.y; y < l.y + 7; y++) expect(base.get(x, y)).toBe(0);
    expectGolden("flight-long-names", composeLayers(layers));
  });

  it("drops accents the font can't draw (R2.11)", () => {
    expect(plain("Zürich")).toBe("Zurich");
    expect(plain("Málaga")).toBe("Malaga");
    expect(plain("São Paulo")).toBe("Sao Paulo");
  });

  it("shows only the codes when the route has no cities (R2.6)", async () => {
    const ctx = ctxWith(routes);
    const bel = aircraft.find((a) => a.callsign === "BEL2UE")!;
    const noCities: FlightRoute = { ...long, origin: { ...long.origin!, city: undefined }, destination: { ...long.destination!, city: undefined } };
    const layers = await renderFlight(ctx, bel, noCities);
    expect(layers.filter((l) => l.scroll).map((l) => l.y)).toEqual([47]); // only the airline scrolls
  });
});
