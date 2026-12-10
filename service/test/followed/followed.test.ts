import { describe, expect, it } from "vitest";
import { splitFlightNumber, type Tracked } from "../../src/followed/tracker.js";
import { createProviders, type LogoSource } from "../../src/providers/index.js";
import { followedScreen, progress, renderFollowed } from "../../src/screens/followed.js";
import { GeneralSettings } from "../../src/settings/schema.js";
import { fakeFetch, fixture, screenContext, type Route } from "../context.js";
import { expectGolden } from "../golden.js";

// 006 R1–R6 with recorded adsbdb answers and a scripted adsb.fi timeline.
const H = 3600_000;
const DAY = Date.UTC(2026, 11, 20); // 2026-12-20 00:00 UTC = 01:00 Brussels
const noSleep = async () => undefined;
const logos: LogoSource = {
  image: async (_k, key, _u, w, h) =>
    key === "BEL" ? { width: w, height: h, data: new Uint8Array(w * h * 4).map((_, i) => [0, 60, 160, 255][i % 4]!) } : undefined,
};

type Pos = { lat: number; lon: number; alt: number | "ground"; gs: number } | null;

/** adsb.fi answers from a script the test moves along. */
function world() {
  let now = DAY;
  let pos: Pos = null;
  const routes: Route[] = [
    { match: /adsbdb\.com\/v0\/airline\/SN/, body: fixture("followed/adsbdb-airline-SN.json") },
    { match: /adsbdb\.com\/v0\/callsign\/BEL2093/, body: fixture("flights/adsbdb-callsign-BEL2093.json") },
    { match: /adsbdb\.com\/v0\/callsign\//, body: fixture("flights/adsbdb-callsign-unknown.json") },
    { match: /adsbdb\.com\/v0\/airline\//, body: { response: [] } },
    {
      match: /adsb\.fi\/api\/v2\/callsign\/BEL2093/,
      body: () => ({ ac: pos ? [{ hex: "44cdc5", flight: "BEL2093 ", alt_baro: pos.alt, gs: pos.gs, lat: pos.lat, lon: pos.lon, seen_pos: 0 }] : [] }),
    },
  ];
  const f = fakeFetch(routes);
  const providers = { ...createProviders({ fetch: f.fetch, now: () => now, sleep: noSleep }), logos };
  const general = GeneralSettings.parse({ timezone: "Europe/Brussels" });
  const settings = followedScreen.settings.parse({ flights: [{ flight_no: "SN2093", date: "2026-12-20" }] });
  const build = () => followedScreen.build(screenContext(settings, { providers, general, now, deviceId: "dev_x" }));
  return {
    calls: f.calls,
    providers,
    general,
    settings,
    build,
    at: (t: number, p: Pos) => {
      now = t;
      pos = p;
    },
  };
}

describe("flight numbers (R1.1)", () => {
  it("splits IATA and ICAO style numbers", () => {
    expect(splitFlightNumber("sn2093")).toEqual({ airline: "SN", number: "2093", icao: false });
    expect(splitFlightNumber("BEL2093")).toEqual({ airline: "BEL", number: "2093", icao: true });
    expect(splitFlightNumber("U21234")).toEqual({ airline: "U2", number: "1234", icao: false });
    expect(splitFlightNumber("hello")).toBeUndefined();
  });

  it("resolves SN2093 to BEL2093 by trying each ICAO code for SN", async () => {
    const w = world();
    const r = await w.providers.followed.resolve("SN2093");
    expect(r?.callsign).toBe("BEL2093");
    expect(r?.route?.destination?.iata).toBe("LHR");
  });

  it("falls back to the built-in airline table when adsbdb doesn't know the code", async () => {
    const w = world();
    const r = await w.providers.followed.resolve("KL1234");
    expect(r).toEqual({ callsign: "KLM1234", route: null });
  });

  it("allows at most 3 flights (R1.3)", () => {
    const four = Array.from({ length: 4 }, (_, i) => ({ flight_no: `SN20${i}0`, date: "2026-12-20" }));
    expect(followedScreen.settings.safeParse({ flights: four }).success).toBe(false);
  });
});

describe("following SN2093 Brussels → London (R2–R6)", () => {
  it("shows nothing before its day, then the flight; takeoff and landing each give one event", async () => {
    const w = world();
    w.at(DAY - 2 * H, null); // 23:00 the day before, Brussels time
    expect(await w.build()).toEqual([]);

    w.at(DAY + 6 * H, null);
    let screens = await w.build();
    expect(screens.map((s) => s.id)).toEqual(["followed:SN2093:2026-12-20"]);
    expect(screens[0]).toMatchObject({ withPriority: true, staleStyle: true });

    w.at(DAY + 7 * H, { lat: 50.95, lon: 4.3, alt: 3000, gs: 250 });
    screens = await w.build();
    expect(screens.map((s) => s.id)).toEqual(["followed:SN2093:2026-12-20", "followed-event:SN2093:2026-12-20:takeoff"]);
    expect(screens[1]).toMatchObject({ class: "event", durationMs: 30_000 });

    // Polled every 30 s while airborne; the takeoff event is kept 5 minutes, then gone.
    w.at(DAY + 7 * H + 6 * 60_000, { lat: 51.2, lon: 2.0, alt: 35000, gs: 430 });
    screens = await w.build();
    expect(screens.map((s) => s.id)).toEqual(["followed:SN2093:2026-12-20"]);

    w.at(DAY + 8 * H, { lat: 51.47, lon: -0.46, alt: "ground", gs: 20 });
    screens = await w.build();
    expect(screens.map((s) => s.id)).toContain("followed-event:SN2093:2026-12-20:landed");
    expect(w.calls.filter((u) => u.includes("adsb.fi")).length).toBeGreaterThanOrEqual(3);
  });

  it("tells the planes-overhead screen which callsigns are followed (R3.3)", async () => {
    const w = world();
    w.at(DAY + 6 * H, null);
    await w.build();
    expect(w.providers.followed.callsigns("dev_x")).toEqual(["BEL2093"]);
  });

  it("matches the approved images", async () => {
    const w = world();
    const ctx = screenContext(w.settings, { providers: w.providers, general: w.general, now: DAY + 7.5 * H });
    const r = await w.providers.followed.resolve("SN2093");
    const t = (phase: Tracked["state"]["phase"], seenAt: number | undefined, landedAt?: number): Tracked => ({
      key: "SN2093:2026-12-20",
      entry: { flight_no: "SN2093", date: "2026-12-20" },
      callsign: "BEL2093",
      route: r!.route,
      schedule: null,
      state: {
        phase,
        lastSeen: seenAt === undefined ? undefined : { at: seenAt, lat: 51.2, lon: 2.0, altFt: 35000, onGround: false, gsKt: 430 },
        takeoffAt: DAY + 7 * H,
        landedAt,
        events: [],
      },
    });
    expect(progress(t("airborne", DAY + 7.5 * H))).toBeCloseTo(0.5, 1); // over the Channel coast: about halfway
    expectGolden("followed-not-departed", await renderFollowed(ctx, t("active", undefined)));
    expectGolden("followed-airborne", await renderFollowed(ctx, t("airborne", DAY + 7.5 * H)));
    expectGolden("followed-stale", await renderFollowed(ctx, t("airborne", DAY + 7 * H)));
    expectGolden("followed-landed", await renderFollowed(ctx, t("landed", DAY + 7.5 * H, DAY + 8 * H)));
    expectGolden("followed-took-off", await renderFollowed(ctx, t("airborne", DAY + 7.5 * H), "TOOK OFF"));
  });
});
