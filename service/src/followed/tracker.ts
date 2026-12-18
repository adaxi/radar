import type { AdsbClient, Aircraft } from "../providers/adsb.js";
import type { AdsbDb, Route } from "../providers/adsbdb.js";
import type { AeroDataBox, Schedule } from "../providers/aerodatabox.js";
import type { ProviderCache } from "../providers/cache.js";
import type { Db } from "../store/db.js";
import { airborneWindow, expectedPosition, routeEnds, searchByRoute } from "./search.js";
import { advance, localMidnight, newTrack, pollEveryMs, type Sighting, type TrackState } from "./track.js";

// Follows the flights people entered (006): resolves flight numbers to callsigns, polls
// ADS-B on the schedule of each flight's phase, keeps the state across restarts, and
// reports flights that are done so they can be removed from the settings (006 R4.4).

export type FollowEntry = { flight_no: string; date: string };
export type Tracked = {
  key: string;
  entry: FollowEntry;
  callsign: string | undefined;
  route: Route | null;
  /** Scheduled and expected times, when a schedule key is set (006 R2.4). */
  schedule: Schedule | null;
  state: TrackState;
  /** Transponder address of the aircraft found by route (006 R7.3), when it flies under another callsign. */
  hex?: string | undefined;
};
export type Resolved = { callsign: string; route: Route | null };

/** Used when adsbdb doesn't know an airline code (006 design: built-in fallback). */
const IATA_TO_ICAO: Record<string, string> = {
  SN: "BEL", KL: "KLM", LH: "DLH", AF: "AFR", BA: "BAW", FR: "RYR", U2: "EZY", LX: "SWR", OS: "AUA", TK: "THY",
  EK: "UAE", QR: "QTR", DL: "DAL", UA: "UAL", AA: "AAL", IB: "IBE", VY: "VLG", TB: "JAF", HV: "TRA", W6: "WZZ",
  SK: "SAS", AY: "FIN", LO: "LOT", TP: "TAP", AZ: "ITY", EI: "EIN", EW: "EWG", A3: "AEE", LG: "LGL", BT: "BTI",
};

/** How often the area search may run per followed flight while it isn't found (006 R7.4, NFR2). */
export const SEARCH_EVERY_MS = 5 * 60_000;

export const flightKey = (e: FollowEntry) => `${e.flight_no}:${e.date}`;

/** "SN2093" → airline "SN" + number "2093"; ICAO-style "BEL2093" is accepted too. */
export function splitFlightNumber(flightNo: string): { airline: string; number: string; icao: boolean } | undefined {
  const fn = flightNo.trim().toUpperCase();
  const icao = /^([A-Z]{3})(\d{1,4}[A-Z]{0,2})$/.exec(fn);
  if (icao) return { airline: icao[1]!, number: icao[2]!, icao: true };
  const iata = /^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(fn);
  return iata ? { airline: iata[1]!, number: iata[2]!, icao: false } : undefined;
}

function sighting(a: Aircraft, at: number): Sighting {
  return { at: at - a.seenS * 1000, lat: a.lat, lon: a.lon, altFt: a.altFt, onGround: a.onGround, gsKt: a.gsKt };
}

type Entry = { state: TrackState; callsign: string | undefined; route: Route | null; schedule: Schedule | null; lastPoll: number };

/** Best known departure time: expected (revised) else scheduled. */
export const departureAt = (s: Schedule | null): number | undefined => s?.departure.expected ?? s?.departure.scheduled;

/** adsbdb has no route: the schedule's airports stand in when it gives their positions. */
function routeFrom(s: Schedule): Route | null {
  const ap = (m: Schedule["departure"]) =>
    m.airport.icao && m.airport.lat !== undefined && m.airport.lon !== undefined
      ? { iata: m.airport.iata, icao: m.airport.icao, name: m.airport.name ?? m.airport.icao, city: undefined, lat: m.airport.lat, lon: m.airport.lon }
      : undefined;
  const origin = ap(s.departure);
  const destination = ap(s.arrival);
  return origin || destination ? { callsignIata: undefined, airline: undefined, origin, destination } : null;
}

export class FollowedTracker {
  private readonly entries = new Map<string, Entry>();
  private readonly resolving = new Map<string, Promise<Resolved | null>>();
  /** Called once when a flight is done; the server removes it from the device's settings. */
  onExpired: (deviceId: string, entry: FollowEntry) => Promise<void> = async () => {};
  /** Diagnostic lines (e.g. which aircraft the area search matched); the server logs them. */
  onLog: (msg: string) => void = () => {};

  constructor(
    private readonly adsb: AdsbClient,
    private readonly routes: AdsbDb,
    private readonly schedules: AeroDataBox,
    private readonly cache: ProviderCache,
    private readonly db?: Db,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Flight number → callsign (+ route when adsbdb knows it). IATA codes can map to several
   * ICAO codes (`SN` → BEL, DAT): the first with a known route wins (specs/sources.md).
   */
  resolve(flightNo: string): Promise<Resolved | null> {
    const fn = flightNo.trim().toUpperCase();
    let p = this.resolving.get(fn);
    if (!p) {
      // Keep a good answer an hour; retry sooner when the route was missing (adsbdb may be down).
      p = this.doResolve(fn);
      void p.then((r) => setTimeout(() => this.resolving.delete(fn), r?.route ? 3600_000 : 5 * 60_000).unref());
      this.resolving.set(fn, p);
    }
    return p;
  }

  private async doResolve(fn: string): Promise<Resolved | null> {
    const parts = splitFlightNumber(fn);
    if (!parts) return null;
    let icaos: string[];
    if (parts.icao) icaos = [parts.airline];
    else {
      const known = await this.routes.airlines(parts.airline).catch(() => []);
      icaos = [...new Set([...known.map((a) => a.icao), ...(IATA_TO_ICAO[parts.airline] ? [IATA_TO_ICAO[parts.airline]!] : [])])];
    }
    if (icaos.length === 0) return null;
    for (const icao of icaos) {
      const route = await this.routes.route(`${icao}${parts.number}`).catch(() => null);
      if (route) return { callsign: `${icao}${parts.number}`, route };
    }
    return { callsign: `${icaos[0]}${parts.number}`, route: null };
  }

  /** Callsigns being followed on a device, so "planes overhead" doesn't show them twice (006 R3.3). */
  callsigns(deviceId: string): string[] {
    const out: string[] = [];
    for (const [k, e] of this.entries) if (k.startsWith(`${deviceId}|`) && e.callsign) out.push(e.callsign);
    return out;
  }

  /** Transponder addresses matched by the area search on a device, also skipped by "planes overhead" (006 R3.3, R7.3). */
  hexes(deviceId: string): string[] {
    const out: string[] = [];
    for (const [k, e] of this.entries) if (k.startsWith(`${deviceId}|`) && e.state.hex) out.push(e.state.hex);
    return out;
  }

  /** Advances every followed flight of a device; polls those whose turn it is. */
  async update(deviceId: string, follows: FollowEntry[], timeZone: string, lingerMs: number, leadMs = 3 * 3600_000): Promise<Tracked[]> {
    const out: Tracked[] = [];
    const keys = new Set(follows.map(flightKey));
    for (const k of [...this.entries.keys()]) if (k.startsWith(`${deviceId}|`) && !keys.has(k.slice(deviceId.length + 1))) this.entries.delete(k);

    for (const entry of follows) {
      const key = flightKey(entry);
      const e = await this.load(deviceId, key);
      if (!e.callsign || !e.route) {
        const r = await this.resolve(entry.flight_no);
        e.callsign = r?.callsign ?? e.callsign;
        e.route = r?.route ?? null;
      }
      if (e.state.phase !== "landed") {
        const sched = await this.schedules.flight(entry.flight_no, entry.date, departureAt(e.schedule));
        if (sched !== undefined) e.schedule = sched;
      }
      if (!e.route && e.schedule) e.route = routeFrom(e.schedule);
      // Airlines often fly under a callsign unrelated to the flight number: trust the schedule's.
      if (e.schedule?.callsign) e.callsign = e.schedule.callsign;
      const start = localMidnight(entry.date, timeZone);
      const departs = departureAt(e.schedule);
      const input = {
        now: this.now(),
        // From `lead` before departure when the schedule is known, else from midnight (006 R4.1).
        windowStart: departs !== undefined ? departs - leadMs : start,
        windowEnd: start + 2 * 24 * 3600_000,
        lingerMs,
        destination: e.route?.destination ? { lat: e.route.destination.lat, lon: e.route.destination.lon } : undefined,
      };
      const before = JSON.stringify(e.state);
      e.state = advance(e.state, { ...input, sighting: undefined });
      const every = pollEveryMs(e.state.phase);
      if (every !== undefined && (e.state.hex || e.callsign) && this.now() - e.lastPoll >= every) {
        e.lastPoll = this.now();
        // Found by route before (006 R7.3): follow that aircraft, whatever its callsign.
        let seen = e.state.hex
          ? await this.pollHex(e.state.hex).catch(() => undefined)
          : await this.poll(e.callsign!).catch(() => undefined);
        if (seen === null && !e.state.hex && e.state.phase === "active") {
          // Not under its callsign: maybe under another one (006 R7.1, R7.2).
          const found = await this.search(key, e);
          if (found) {
            this.onLog(`followed ${entry.flight_no} found by route as ${found.callsign ?? "?"} (hex ${found.hex})`);
            e.state = { ...e.state, hex: found.hex };
            seen = found.sighting;
          }
        }
        // Only a sighting moves the flight on: never departed on the schedule alone (R7.4).
        if (seen !== undefined) e.state = advance(e.state, { ...input, sighting: seen });
      }
      if (JSON.stringify(e.state) !== before) await this.save(deviceId, key, e);
      if (e.state.phase === "expired") {
        this.entries.delete(`${deviceId}|${key}`);
        await this.onExpired(deviceId, entry);
        continue;
      }
      out.push({ key, entry, callsign: e.callsign, route: e.route, schedule: e.schedule, state: e.state, hex: e.state.hex });
    }
    return out;
  }

  /** One shared lookup per callsign every 25 s, whichever devices follow it. */
  private poll(callsign: string): Promise<Sighting | null> {
    return this.cache.get("followed-position", callsign, 25_000, async () => {
      const a = await this.adsb.byCallsign(callsign);
      return a ? sighting(a, this.now()) : null;
    });
  }

  /** Same per transponder address (006 R7.3). */
  private pollHex(hex: string): Promise<Sighting | null> {
    return this.cache.get("followed-position", `hex:${hex}`, 25_000, async () => {
      const a = await this.adsb.byHex(hex);
      return a ? sighting(a, this.now()) : null;
    });
  }

  /**
   * The area search of 006 R7: only while the flight should be in the air (R7.1) and its
   * two ends are known (R7.5); at most once per 5 minutes per flight, whichever devices
   * follow it (R7.4, NFR2). A failed search counts as "not found" until the next one.
   */
  private async search(key: string, e: Entry): Promise<{ hex: string; callsign: string | undefined; sighting: Sighting } | null> {
    const ends = routeEnds(e.route);
    if (!ends) return null;
    const now = this.now();
    const win = airborneWindow(e.schedule, ends);
    if (!win || now < win.from || now >= win.to) return null;
    const at = expectedPosition(now, e.schedule, ends);
    if (!at) return null;
    return this.cache.get("followed-search", key, SEARCH_EVERY_MS, async () => {
      const found = await searchByRoute(this.adsb, this.routes, at, ends).catch(() => null);
      return found ? { hex: found.aircraft.hex, callsign: found.aircraft.callsign, sighting: sighting(found.aircraft, found.at) } : null;
    });
  }

  private async load(deviceId: string, key: string): Promise<Entry> {
    const k = `${deviceId}|${key}`;
    let e = this.entries.get(k);
    if (e) return e;
    const row = this.db
      ? await this.db.selectFrom("followed_state").selectAll().where("device_id", "=", deviceId).where("flight_key", "=", key).executeTakeFirst()
      : undefined;
    const stored = row ? ((typeof row.state === "string" ? JSON.parse(row.state) : row.state) as TrackState) : undefined;
    e = { state: stored ?? newTrack(), callsign: row?.callsign ?? undefined, route: null, schedule: null, lastPoll: 0 };
    if (e.callsign) e.route = (await this.resolve(key.split(":")[0]!))?.route ?? null;
    this.entries.set(k, e);
    return e;
  }

  private async save(deviceId: string, key: string, e: Entry): Promise<void> {
    if (!this.db) return;
    const state = JSON.stringify(e.state);
    const updated_at = new Date(this.now());
    await this.db
      .insertInto("followed_state")
      .values({ device_id: deviceId, flight_key: key, callsign: e.callsign ?? null, state, updated_at })
      .onDuplicateKeyUpdate({ callsign: e.callsign ?? null, state, updated_at })
      .execute();
  }
}
