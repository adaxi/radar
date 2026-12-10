import { describe, expect, it } from "vitest";
import type { Tracked } from "../../src/followed/tracker.js";
import { pickLeg, refreshEveryMs } from "../../src/providers/aerodatabox.js";
import { createProviders, type LogoSource } from "../../src/providers/index.js";
import { followedScreen, renderFollowed } from "../../src/screens/followed.js";
import { GeneralSettings } from "../../src/settings/schema.js";
import { fakeFetch, fixture, screenContext, type Route } from "../context.js";
import { expectGolden } from "../golden.js";
import { testConfig } from "../helpers.js";

// 006/T6: optional schedule times from AeroDataBox (006 R2.4, R4.1, NFR1). The scenario
// fixture is shaped after aerodatabox-SN2093-recorded.json, a real answer of 2026-12-10.
const H = 3600_000;
const DAY = Date.UTC(2026, 11, 20); // 2026-12-20 00:00 UTC
const DEPARTS = DAY + 6 * H + 50 * 60_000; // 06:50Z = 07:50 Brussels
const SCHEDULE = fixture("followed/aerodatabox-SN2093.json") as Record<string, unknown>[];
const noSleep = async () => undefined;
const noLogos: LogoSource = { image: async () => undefined };

type Pos = { lat: number; lon: number; alt: number | "ground"; gs: number } | null;

function world(opts: { key?: string; schedule?: () => { status?: number; body: unknown }; adsbdbKnows?: boolean } = {}) {
  let now = DAY;
  let pos: Pos = null;
  const answer: () => { status?: number; body: unknown } = opts.schedule ?? (() => ({ body: SCHEDULE }));
  let last = answer();
  const routes: Route[] = [
    { match: /adsbdb\.com\/v0\/airline\/SN/, body: fixture("followed/adsbdb-airline-SN.json") },
    ...(opts.adsbdbKnows === false ? [] : [{ match: /adsbdb\.com\/v0\/callsign\/BEL2093/, body: fixture("flights/adsbdb-callsign-BEL2093.json") }]),
    { match: /adsbdb\.com\/v0\/callsign\//, body: fixture("flights/adsbdb-callsign-unknown.json") },
    {
      match: /adsb\.fi\/api\/v2\/callsign\/BEL2093/,
      body: () => ({ ac: pos ? [{ hex: "44cdc5", flight: "BEL2093 ", alt_baro: pos.alt, gs: pos.gs, lat: pos.lat, lon: pos.lon, seen_pos: 0 }] : [] }),
    },
  ];
  const f = fakeFetch(routes);
  // The fake fetch can't vary status per call, so AeroDataBox gets its own wrapper.
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes("aerodatabox")) return f.fetch(input, init);
    f.calls.push(url);
    last = answer();
    const status = last.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(last.body), { status });
  }) as typeof fetch;
  const config = testConfig({ aerodataboxKey: opts.key });
  const providers = { ...createProviders({ config, fetch: fetchImpl, now: () => now, sleep: noSleep }), logos: noLogos };
  const general = GeneralSettings.parse({ timezone: "Europe/Brussels" });
  const settings = followedScreen.settings.parse({ flights: [{ flight_no: "SN2093", date: "2026-12-20" }] });
  return {
    providers,
    general,
    settings,
    calls: () => f.calls,
    scheduleCalls: () => f.calls.filter((u) => u.includes("aerodatabox")),
    build: () => followedScreen.build(screenContext(settings, { providers, general, now, deviceId: "dev_x" })),
    track: async () => (await providers.followed.update("dev_x", settings.flights, "Europe/Brussels", H, 3 * H))[0]!,
    at: (t: number, p: Pos = null) => {
      now = t;
      pos = p;
    },
  };
}

describe("AeroDataBox answers (006 R2.4)", () => {
  it("reads scheduled and expected times of the leg departing on the date", () => {
    const other = { ...SCHEDULE[0], departure: { scheduledTime: { utc: "2026-12-19 18:00Z", local: "2026-12-19 19:00+01:00" } } };
    const s = pickLeg([other, SCHEDULE[0]!] as never, "2026-12-20")!;
    expect(s.status).toBe("Expected");
    expect(s.departure.scheduled).toBe(DEPARTS);
    expect(s.departure.airport).toMatchObject({ iata: "BRU", icao: "EBBR" });
    expect(s.arrival.scheduled).toBe(DAY + 7 * H + 55 * 60_000);
    expect(s.arrival.expected).toBe(DAY + 7 * H + 58 * 60_000); // predicted, no revised
    expect(pickLeg([], "2026-12-20")).toBeNull();
  });

  it("reads a real recorded answer: times, delay and the radio callsign", () => {
    const real = fixture("followed/aerodatabox-SN2093-recorded.json") as never[];
    const s = pickLeg(real, "2026-12-10")!;
    expect(s.status).toBe("Arrived");
    expect(s.callsign).toBe("BEL2AH"); // not BEL2093
    expect(s.departure.scheduled).toBe(Date.UTC(2026, 11, 10, 8, 45));
    expect(s.departure.expected).toBe(Date.UTC(2026, 11, 10, 9, 15)); // runway time
    expect(s.arrival.expected).toBe(Date.UTC(2026, 11, 10, 10, 10));
    expect(s.arrival.airport).toMatchObject({ iata: "LHR", lat: 51.4706 });
  });

  it("refreshes every 12 h while the flight is days away, 6 h within a day, hourly from 4 h before (quota)", () => {
    expect(refreshEveryMs(DAY - 3 * 24 * H, DEPARTS)).toBe(12 * H);
    expect(refreshEveryMs(DAY - 12 * H, DEPARTS)).toBe(6 * H);
    expect(refreshEveryMs(DAY + 3 * H, DEPARTS)).toBe(H);
    expect(refreshEveryMs(DAY, undefined)).toBe(12 * H);
  });
});

describe("following SN2093 with times (006/T6)", () => {
  it("makes no schedule calls without a key, and opens at midnight as before (NFR1)", async () => {
    const w = world();
    w.at(DAY + H);
    expect((await w.build()).map((s) => s.id)).toEqual(["followed:SN2093:2026-12-20"]);
    expect(w.scheduleCalls()).toEqual([]);
  });

  it("sends the key and host headers and asks for the entered date", async () => {
    const w = world({ key: "k" });
    w.at(DAY + H);
    await w.build();
    expect(w.scheduleCalls()[0]).toMatch(/^https:\/\/aerodatabox\.p\.rapidapi\.com\/flights\/number\/SN2093\/2026-12-20\?/);
  });

  it("becomes active lead_h before departure instead of at midnight (R4.1)", async () => {
    const w = world({ key: "k" });
    w.at(DEPARTS - 3 * H - 60_000);
    expect(await w.build()).toEqual([]);
    w.at(DEPARTS - 3 * H + 60_000);
    expect((await w.build()).map((s) => s.id)).toEqual(["followed:SN2093:2026-12-20"]);
  });

  it("stays within the free quota: ~20 calls for a flight entered 3 days ahead (~10 flights a month)", async () => {
    const w = world({ key: "k" });
    for (let t = DAY - 3 * 24 * H; t <= DAY + 10 * H; t += 5 * 60_000) {
      const p: Pos =
        t >= DAY + 7 * H && t < DAY + 8 * H ? { lat: 51.2, lon: 2.0, alt: 35000, gs: 430 } : t >= DAY + 8 * H ? { lat: 51.47, lon: -0.46, alt: "ground", gs: 20 } : null;
      w.at(t, p);
      await w.build();
    }
    const n = w.scheduleCalls().length;
    expect(n).toBeGreaterThan(5);
    expect(n).toBeLessThanOrEqual(20);
  });

  it("pauses lookups for 6 h when the quota is used up", async () => {
    const w = world({ key: "k", schedule: () => ({ status: 429, body: { message: "quota" } }) });
    w.at(DAY + H);
    await w.build();
    w.at(DAY + 3 * H);
    await w.build();
    expect(w.scheduleCalls()).toHaveLength(1);
    w.at(DAY + 7.1 * H);
    await w.build();
    expect(w.scheduleCalls()).toHaveLength(2);
  });

  it("polls ADS-B by the schedule's callsign, since SN2093 flies as BEL2AH", async () => {
    const w = world({ key: "k", schedule: () => ({ body: [{ ...SCHEDULE[0], callSign: "BEL2AH" }] }) });
    w.at(DEPARTS - H);
    const t = await w.track();
    expect(t.callsign).toBe("BEL2AH");
    expect(w.providers.followed.callsigns("dev_x")).toEqual(["BEL2AH"]);
    expect(w.calls().some((u) => u.includes("/callsign/BEL2AH"))).toBe(true);
  });

  it("treats 204 as an unknown flight and falls back to midnight", async () => {
    const w = world({ key: "k", schedule: () => ({ status: 204, body: null }) });
    w.at(DAY + H);
    const t = await w.track();
    expect(t.schedule).toBeNull();
    expect(t.state.phase).toBe("active");
  });

  it("takes the route from the schedule when adsbdb doesn't know it", async () => {
    const w = world({ key: "k", adsbdbKnows: false });
    w.at(DAY + H);
    const t = await w.track();
    expect(t.route?.origin?.iata).toBe("BRU");
    expect(t.route?.destination?.iata).toBe("LHR");
  });

  it("matches the approved images: on time, delayed, cancelled, airborne ETA", async () => {
    const w = world({ key: "k" });
    w.at(DAY + 5 * H);
    const base = await w.track();
    const ctx = screenContext(w.settings, { providers: w.providers, general: w.general, now: DAY + 5 * H });
    const delayed: Tracked = {
      ...base,
      schedule: { ...base.schedule!, status: "Delayed", departure: { ...base.schedule!.departure, expected: DEPARTS + 40 * 60_000 } },
    };
    const cancelled: Tracked = { ...base, schedule: { ...base.schedule!, status: "Canceled" } };
    const airborne: Tracked = {
      ...base,
      state: { ...base.state, phase: "airborne", lastSeen: { at: DAY + 7.5 * H, lat: 51.2, lon: 2.0, altFt: 35000, onGround: false, gsKt: 430 } },
    };
    expectGolden("followed-departs", await renderFollowed(ctx, base));
    expectGolden("followed-delayed", await renderFollowed(ctx, delayed));
    expectGolden("followed-cancelled", await renderFollowed(ctx, cancelled));
    expectGolden("followed-airborne-schedule", await renderFollowed({ ...ctx, now: DAY + 7.5 * H }, airborne));
  });
});
