import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { createProviders } from "../../src/providers/index.js";
import { fakeFetch, fixture, type Route } from "../context.js";
import { signInAs, DEFAULT_ROUTES, startDb, startServer, stopDb, testConfig, type Running, type TestDb } from "../helpers.js";

// 006 R1.4, R1.5, R4.4 end to end: entered in settings, tracked, removed when over.
const H = 3600_000;
const DAY = Date.UTC(2026, 11, 20);
type Pos = { lat: number; lon: number; alt: number | "ground"; gs: number } | null;

describe("followed flights in the service", () => {
  let t: TestDb;
  let s: Running;
  let admin: string;
  let now = DAY + 6 * H;
  let pos: Pos = null;
  const origin = "http://localhost:80";

  const routes: Route[] = [
    { match: /adsbdb\.com\/v0\/airline\/SN/, body: fixture("followed/adsbdb-airline-SN.json") },
    { match: /adsbdb\.com\/v0\/callsign\/BEL2093/, body: fixture("flights/adsbdb-callsign-BEL2093.json") },
    { match: /adsbdb\.com\/v0\/callsign\//, body: fixture("flights/adsbdb-callsign-unknown.json") },
    { match: /adsbdb\.com\/v0\/airline\//, body: { response: [] } },
    {
      match: /adsb\.fi\/api\/v2\/callsign\/BEL2093/,
      body: () => ({ ac: pos ? [{ hex: "44cdc5", flight: "BEL2093", alt_baro: pos.alt, gs: pos.gs, lat: pos.lat, lon: pos.lon, seen_pos: 0 }] : [] }),
    },
    { match: /adsb\.fi\/api\/v2\/callsign\//, body: { ac: [] } },
    ...DEFAULT_ROUTES,
  ];

  const post = (url: string, data: Record<string, string>) =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: admin },
    });

  /** Settings form as the browser would submit it, from the current document, with changes. */
  const form = async (id: string, changes: Record<string, string>) => {
    const page = await s.app.inject({ url: `/d/${id}/settings`, headers: { cookie: admin } });
    const body: Record<string, string> = { "general.units": "metric", "general.timezone": "Europe/Brussels", "screens.crypto.settings.fiat": "eur" };
    for (const m of page.body.matchAll(/<input type="(\w+)"[^>]*name="([^"]+)" value="([^"]*)"([^>]*)>/g)) {
      const [, type, name, value, rest] = m;
      if (type === "checkbox" && !rest!.includes("checked")) continue;
      body[name!] = value!;
    }
    return { ...body, ...changes };
  };

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { fetch: fakeFetch(routes).fetch, now: () => now });
    admin = (await signInAs(t.db)).cookie;
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("saves a flight that can't be found yet with a warning (R1.4)", async () => {
    const d = new FakeDevice(s.wsUrl, "700000000001");
    await d.connect();
    d.hello();
    const id = (await s.gateway.claim((await d.waitFor("pair.code")).code, "Den"))!;
    const res = await post(`/d/${id}/settings`, await form(id, {
      "screens.followed.settings.flights.0.flight_no": "zz999",
      "screens.followed.settings.flights.0.date": "2026-12-20",
    }));
    expect(res.headers.location).toBe(`/d/${id}/settings?saved=1&notfound=ZZ999`);
    const page = await s.app.inject({ url: res.headers.location as string, headers: { cookie: admin } });
    expect(page.body).toContain("Not found yet: <strong>ZZ999</strong>");
    expect(page.body).toContain('type="date"');
    d.close();
  });

  it("follows a flight through takeoff and landing, then removes it from the settings (R4.4)", async () => {
    const d = new FakeDevice(s.wsUrl, "700000000002");
    await d.connect();
    d.hello();
    const id = (await s.gateway.claim((await d.waitFor("pair.code")).code, "Hall"))!;
    const res = await post(`/d/${id}/settings`, await form(id, {
      "screens.followed.settings.flights.0.flight_no": "SN2093",
      "screens.followed.settings.flights.0.date": "2026-12-20",
    }));
    expect(res.headers.location).toBe(`/d/${id}/settings?saved=1`); // found: no warning
    await d.waitFor("screen.put", (m) => m.screen.id === "followed:SN2093:2026-12-20" && m.screen.with_priority);

    now = DAY + 7 * H;
    pos = { lat: 50.95, lon: 4.3, alt: 3000, gs: 250 };
    await s.pusher.refresh(id);
    await d.waitFor("screen.put", (m) => m.screen.id === "followed-event:SN2093:2026-12-20:takeoff" && m.screen.class === "event");

    now = DAY + 8 * H;
    pos = { lat: 51.47, lon: -0.46, alt: "ground", gs: 15 };
    await s.pusher.refresh(id);
    await d.waitFor("screen.put", (m) => m.screen.id === "followed-event:SN2093:2026-12-20:landed");

    now = DAY + 9 * H + 1;
    await s.pusher.refresh(id);
    await expect
      .poll(async () => {
        const doc = (await s.settings.current(id)).doc;
        return (doc.screens.followed?.settings as { flights: unknown[] }).flights.length;
      })
      .toBe(0);
    const history = await s.app.inject({ url: `/d/${id}/history`, headers: { cookie: admin } });
    expect(history.body).toContain("radar (SN2093 is over)");
    d.close();
  });

  it("006 R7.3: keeps the hex found by route across a restart and polls by it", async () => {
    const d = new FakeDevice(s.wsUrl, "700000000003");
    await d.connect();
    d.hello();
    const id = (await s.gateway.claim((await d.waitFor("pair.code")).code, "Attic"))!;
    // U27618 flew as EJU94WL on 2026-12-18 (see other-callsign.test.ts).
    const T = Date.UTC(2026, 11, 18, 22, 30);
    const f = fakeFetch([
      { match: /aerodatabox/, body: fixture("followed/aerodatabox-U27618.json") },
      { match: /adsbdb\.com\/v0\/airline\/U2/, body: fixture("followed/adsbdb-airline-U2.json") },
      { match: /adsbdb\.com\/v0\/callsign\/EZY7618$/, body: fixture("followed/adsbdb-callsign-EZY7618.json") },
      { match: /adsbdb\.com\/v0\/callsign\/EJU94WL$/, body: fixture("followed/adsbdb-callsign-EJU94WL.json") },
      { match: /adsbdb\.com\/v0\/callsign\//, body: fixture("flights/adsbdb-callsign-unknown.json") },
      { match: /adsb\.fi\/api\/v2\/callsign\//, body: { ac: [] } },
      { match: /adsb\.fi\/api\/v2\/hex\/440db0$/, body: fixture("followed/adsbfi-v2-hex-440db0-recorded.json") },
      { match: /adsb\.fi\/api\/v3\/lat\//, body: fixture("followed/adsbfi-v3-area-U27618.json") },
    ]);
    let at = T;
    const boot = () => createProviders({ config: testConfig({ aerodataboxKey: "k" }), db: t.db, fetch: f.fetch, now: () => at, sleep: async () => undefined });
    const flights = [{ flight_no: "U27618", date: "2026-12-18" }];
    const first = (await boot().followed.update(id, flights, "Europe/Brussels", H))[0]!;
    expect(first.hex).toBe("440db0");

    at = T + 6 * 60_000; // past the shared 5-minute search answer
    const before = f.calls.length;
    const again = (await boot().followed.update(id, flights, "Europe/Brussels", H))[0]!;
    expect(again.hex).toBe("440db0");
    expect(again.state.phase).toBe("airborne");
    const after = f.calls.slice(before);
    expect(after.some((u) => u.endsWith("/v2/hex/440db0"))).toBe(true);
    expect(after.some((u) => u.includes("/v3/lat/"))).toBe(false);
    d.close();
  });
});
