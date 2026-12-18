import { describe, expect, it } from "vitest";
import { airborneWindow, candidates, expectedPosition, MAX_LOOKUPS, routeEnds, sameEnds } from "../../src/followed/search.js";
import { distanceKm, parseAircraft, type Aircraft } from "../../src/providers/adsb.js";
import { pickLeg } from "../../src/providers/aerodatabox.js";
import { createProviders, type LogoSource } from "../../src/providers/index.js";
import { flightsScreen } from "../../src/screens/flights.js";
import { followedScreen } from "../../src/screens/followed.js";
import { GeneralSettings } from "../../src/settings/schema.js";
import { fakeFetch, fixture, screenContext, type Route } from "../context.js";
import { testConfig } from "../helpers.js";

// 006 R7 / NFR2 (006/T7), from the real case of 2026-12-18: easyJet U27618 Nice → Lisbon
// was looked for as EZY7618 (adsb.fi: no aircraft) while it flew as EJU94WL (hex 440db0)
// at 42.58 N 4.98 E, track 250°, FL350 around 22:30Z. The area answer holds it plus
// decoys with other routes seen near it that night (NCE→PMI, MAD→LIS, MXP→LIS).
const H = 3600_000;
const MIN = 60_000;
const T = Date.UTC(2026, 11, 18, 22, 30); // 22:30Z
const SCHEDULE = fixture("followed/aerodatabox-U27618.json") as Record<string, unknown>[];
const AREA = fixture("followed/adsbfi-v3-area-U27618.json") as { ac: Record<string, unknown>[] };
const HEX = fixture("followed/adsbfi-v2-hex-440db0-recorded.json");
const noSleep = async () => undefined;
const noLogos: LogoSource = { image: async () => undefined };
const DECOYS = ["EJU79BC", "EJU37XD", "EJU94YB"];

type Opts = {
  /** AeroDataBox answer; default the recorded-shape fixture. */
  schedule?: unknown;
  /** adsbdb knows EZY7618's route (default yes). */
  routeKnown?: boolean;
  /** The area answer; default the real case. */
  area?: () => { ac: Record<string, unknown>[] };
};

function world(opts: Opts = {}) {
  let now = T;
  const areaAt: number[] = [];
  const routes: Route[] = [
    { match: /aerodatabox/, body: () => opts.schedule ?? SCHEDULE },
    { match: /adsbdb\.com\/v0\/airline\/U2/, body: fixture("followed/adsbdb-airline-U2.json") },
    ...(opts.routeKnown === false ? [] : [{ match: /adsbdb\.com\/v0\/callsign\/EZY7618$/, body: fixture("followed/adsbdb-callsign-EZY7618.json") }]),
    ...["EJU94WL", ...DECOYS].map((cs) => ({ match: new RegExp(`adsbdb\\.com/v0/callsign/${cs}$`), body: fixture(`followed/adsbdb-callsign-${cs}.json`) })),
    { match: /adsbdb\.com\/v0\/callsign\//, body: fixture("flights/adsbdb-callsign-unknown.json") },
    { match: /adsb\.fi\/api\/v2\/callsign\//, body: { ac: [], msg: "No error", total: 0 } }, // EZY7618: nothing
    { match: /adsb\.fi\/api\/v2\/hex\/440db0$/, body: HEX },
    {
      match: /adsb\.fi\/api\/v3\/lat\//,
      body: () => {
        areaAt.push(now);
        return opts.area ? opts.area() : AREA;
      },
    },
  ];
  const f = fakeFetch(routes);
  const providers = { ...createProviders({ config: testConfig({ aerodataboxKey: "k" }), fetch: f.fetch, now: () => now, sleep: noSleep }), logos: noLogos };
  const general = GeneralSettings.parse({ timezone: "Europe/Brussels", location: { lat: 42.58, lon: 4.98 } });
  const settings = followedScreen.settings.parse({ flights: [{ flight_no: "U27618", date: "2026-12-18" }] });
  return {
    providers,
    calls: f.calls,
    areaAt,
    lookups: () => f.calls.filter((u) => /adsbdb\.com\/v0\/callsign\/(?!EZY7618)/.test(u)).map((u) => u.split("/").pop()),
    track: async (device = "dev_x") => (await providers.followed.update(device, settings.flights, "Europe/Brussels", H, 3 * H))[0]!,
    build: () => followedScreen.build(screenContext(settings, { providers, general, now, deviceId: "dev_x" })),
    flights: () =>
      flightsScreen.build(screenContext(flightsScreen.settings.parse({}), { providers, general, now, deviceId: "dev_x" })),
    at: (t: number) => {
      now = t;
    },
  };
}

const schedule = pickLeg(SCHEDULE as never, "2026-12-18");
const route = (o: string, d: string) => ({
  callsignIata: undefined,
  airline: undefined,
  origin: { iata: o, icao: `X${o}`, name: o, city: undefined, lat: 0, lon: 0 },
  destination: { iata: d, icao: `X${d}`, name: d, city: undefined, lat: 0, lon: 0 },
});

describe("where U27618 should be (006 R7.1)", () => {
  const ends = { origin: { iata: "NCE", icao: "LFMN", name: "Nice", city: undefined, lat: 43.6584, lon: 7.21587 }, destination: { iata: "LIS", icao: "LPPT", name: "Lisbon", city: undefined, lat: 38.7813, lon: -9.13592 } };

  it("R7.1: is expected in the air from its departure until its revised arrival", () => {
    expect(airborneWindow(schedule, ends)).toEqual({ from: Date.UTC(2026, 11, 18, 20, 10), to: Date.UTC(2026, 11, 18, 23, 50) });
    expect(airborneWindow(null, ends)).toBeUndefined();
  });

  it("R7.1: estimates the position within the search radius of where the plane really was", () => {
    const at = expectedPosition(T, schedule, ends)!;
    expect(distanceKm(at.lat, at.lon, 42.58, 4.98)).toBeLessThan(250 * 1.852);
    // Clamped to the route ends.
    const start = expectedPosition(T - 6 * H, schedule, ends)!;
    expect(start.lat).toBeCloseTo(43.6584, 6);
    expect(start.lon).toBeCloseTo(7.21587, 6);
  });

  it("R7.1: keeps airborne aircraft heading for the destination along the route, closest to the route first", () => {
    const all = AREA.ac.map((r) => parseAircraft(r as never)).filter((a): a is Aircraft => !!a);
    const at = expectedPosition(T, schedule, ends)!;
    const kept = candidates(all, at, ends).map((a) => a.callsign);
    expect(kept).toEqual(["EJU94YB", "EJU94WL", "EJU37XD"]); // not EJU79BC (heading for Palma), nor the one heading away, on the ground or without callsign
  });

  it("R7.1: in crowded airspace, puts the flight on the route within the lookups (recorded 2026-12-18 23:00Z)", () => {
    // 148 aircraft within 250 NM of the estimate over Spain, 58 roughly heading for Lisbon;
    // EJU94WL (U27618) was 30th by distance to the estimate, so the first version never looked it up.
    const crowded = fixture("followed/adsbfi-v3-area-U27618-crowded.json") as { ac: unknown[] };
    const all = crowded.ac.map((r) => parseAircraft(r as never)).filter((a): a is Aircraft => !!a);
    const at = expectedPosition(Date.UTC(2026, 11, 18, 23, 0, 44), schedule, ends)!;
    const kept = candidates(all, at, ends).map((a) => a.callsign);
    expect(kept.slice(0, MAX_LOOKUPS)).toContain("EJU94WL");
    expect(kept.length).toBeLessThanOrEqual(MAX_LOOKUPS); // 58 heading roughly that way, 10 or so along the route
  });

  it("R7.2: matches both ends, by ICAO code, else IATA", () => {
    const want = routeEnds(route("NCE", "LIS"))!;
    expect(sameEnds(route("NCE", "LIS"), want)).toBe(true);
    expect(sameEnds(route("NCE", "PMI"), want)).toBe(false);
    expect(sameEnds(route("MAD", "LIS"), want)).toBe(false);
    const noIcao = { ...route("NCE", "LIS"), origin: { ...route("NCE", "LIS").origin, icao: "" }, destination: { ...route("NCE", "LIS").destination, icao: "" } };
    expect(sameEnds(noIcao, { origin: { ...want.origin, icao: "" }, destination: { ...want.destination, icao: "" } })).toBe(true);
    expect(sameEnds(null, want)).toBe(false);
  });
});

describe("following U27618 when it flies as EJU94WL (006 R7)", () => {
  it("R7.1–R7.3: finds EJU94WL by route, rejecting the decoys, then polls it by hex", async () => {
    const w = world();
    const t = await w.track();
    expect(w.calls.some((u) => u.endsWith("/v2/callsign/EZY7618"))).toBe(true);
    expect(w.areaAt).toEqual([T]);
    expect(w.calls.find((u) => u.includes("/v3/lat/"))).toMatch(/\/dist\/250$/); // NFR2: ≤ 250 NM
    expect(t.hex).toBe("440db0");
    expect(t.callsign).toBe("EZY7618"); // the screen still shows U27618 and its route
    expect(w.lookups()).toEqual(["EJU94YB", "EJU94WL"]); // the MXP→LIS decoy looked up and rejected first
    expect(w.lookups()).not.toContain("DLH1846");

    w.at(T + 30_000);
    const next = await w.track();
    expect(w.calls.at(-1)).toMatch(/opendata\.adsb\.fi\/api\/v2\/hex\/440db0$/);
    expect(next.state.lastSeen?.lat).toBeCloseTo(42.266, 2); // from the recorded hex answer
    expect(w.areaAt).toHaveLength(1);
  });

  it("R7.3: shows it airborne with one takeoff event", async () => {
    const w = world();
    const screens = await w.build();
    expect(screens.map((s) => s.id)).toEqual(["followed:U27618:2026-12-18", "followed-event:U27618:2026-12-18:takeoff"]);
    const t = await w.track();
    expect(t.state.phase).toBe("airborne");
    expect(t.state.events.map((e) => e.kind)).toEqual(["takeoff"]);
  });

  it("R7.3, 006 R3.3: planes overhead skips the matched aircraft by its hex", async () => {
    const w = world();
    expect((await w.flights()).map((s) => s.id)).toEqual(["flight:440db0"]); // before it is matched
    await w.build();
    expect(w.providers.followed.hexes("dev_x")).toEqual(["440db0"]);
    expect(await w.flights()).toEqual([]);
  });

  it("R7.4: nothing matches → stays not departed; no departure on the schedule alone", async () => {
    const decoysOnly = () => ({ ac: AREA.ac.filter((a) => a.flight !== "EJU94WL ") });
    const w = world({ area: decoysOnly });
    for (let t = T; t < T + 30 * MIN; t += MIN) {
      w.at(t);
      await w.build();
    }
    const t = await w.track();
    expect(t.state.phase).toBe("active");
    expect(t.state.events).toEqual([]);
    expect(t.hex).toBeUndefined();
  });

  it("R7.4, NFR2: at most one area query per 5 minutes, shared by two devices", async () => {
    const w = world({ area: () => ({ ac: AREA.ac.filter((a) => a.flight !== "EJU94WL ") }) });
    for (let t = T; t < T + 30 * MIN; t += MIN) {
      w.at(t);
      await w.track("dev_a");
      w.at(t + 2 * MIN);
      await w.track("dev_b");
    }
    expect(w.areaAt.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < w.areaAt.length; i++) expect(w.areaAt[i]! - w.areaAt[i - 1]!).toBeGreaterThanOrEqual(5 * MIN);
    // Route lookups are cached per day: each decoy once, however many searches.
    expect(w.lookups().filter((cs) => cs === "EJU37XD")).toHaveLength(1);
  });

  it("R7.2: looks up at most 15 candidates per search", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...AREA.ac[1], hex: `4400${String(i).padStart(2, "0")}`, flight: `EJU${10 + i}ZZ`, lat: 42.2 + i * 0.01 }));
    const w = world({ area: () => ({ ac: many }) });
    await w.track();
    expect(w.lookups()).toHaveLength(15);
  });

  it("R7.5: no area search when the route isn't known", async () => {
    const bare = [{ ...SCHEDULE[0], departure: { scheduledTime: { utc: "2026-12-18 20:10Z" } }, arrival: { revisedTime: { utc: "2026-12-18 23:50Z" } } }];
    const w = world({ routeKnown: false, schedule: bare });
    const t = await w.track();
    expect(t.route).toBeNull();
    expect(w.areaAt).toEqual([]);
    expect(t.state.phase).toBe("active");
  });

  it("R7.1: no area search before the expected departure", async () => {
    // Scheduled 20:10Z but expected off at 22:00Z: at 21:30 it isn't searched for yet.
    const late = [{ ...SCHEDULE[0], departure: { ...(SCHEDULE[0]!.departure as object), revisedTime: { utc: "2026-12-18 22:00Z" } } }];
    const w = world({ schedule: late });
    w.at(T - H);
    await w.track();
    expect(w.calls.some((u) => u.endsWith("/v2/callsign/EZY7618"))).toBe(true);
    expect(w.areaAt).toEqual([]);
    w.at(T);
    expect((await w.track()).hex).toBe("440db0");
  });

  it("R7.1: no area search after the expected arrival", async () => {
    const w = world();
    w.at(Date.UTC(2026, 11, 18, 23, 55));
    await w.track();
    expect(w.areaAt).toEqual([]);
  });
});
