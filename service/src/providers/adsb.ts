import type { Http } from "./http.js";

// Live aircraft positions (002 R1, R5; specs/sources.md): adsb.fi open data first
// (no key, 1 request/s), adsb.lol as a slower fallback while adsb.fi is failing.

export type Aircraft = {
  hex: string;
  callsign: string | undefined;
  type: string | undefined;
  desc: string | undefined;
  /** Feet; undefined when unknown. */
  altFt: number | undefined;
  onGround: boolean;
  /** Knots. */
  gsKt: number | undefined;
  /** Degrees true, direction of travel; undefined when unknown. */
  trackDeg: number | undefined;
  lat: number;
  lon: number;
  /** Seconds since the last message, from the feed. */
  seenS: number;
};

type Raw = {
  hex: string;
  flight?: string;
  t?: string;
  desc?: string;
  alt_baro?: number | "ground";
  gs?: number;
  track?: number;
  lat?: number;
  lon?: number;
  seen?: number;
  seen_pos?: number;
};

export function parseAircraft(raw: Raw): Aircraft | undefined {
  if (typeof raw.lat !== "number" || typeof raw.lon !== "number") return undefined;
  return {
    hex: raw.hex.toLowerCase(),
    callsign: raw.flight?.trim() || undefined,
    type: raw.t?.trim() || undefined,
    desc: raw.desc?.trim() || undefined,
    altFt: typeof raw.alt_baro === "number" ? raw.alt_baro : undefined,
    onGround: raw.alt_baro === "ground",
    gsKt: raw.gs,
    trackDeg: typeof raw.track === "number" ? raw.track : undefined,
    lat: raw.lat,
    lon: raw.lon,
    seenS: raw.seen_pos ?? raw.seen ?? 0,
  };
}

const parseAll = (raw: Raw[]) => raw.map(parseAircraft).filter((a): a is Aircraft => !!a);

const NM_PER_KM = 1 / 1.852;

/** Great-circle distance in km. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export type AdsbOptions = {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** adsb.lol free key: raises its daily quota (specs/sources.md). */
  adsblolKey?: string | undefined;
  primaryUrl?: string;
  fallbackUrl?: string;
};

type Query = { lat: number; lon: number; radiusKm: number; at: number; aircraft: Aircraft[]; fallback: boolean };

export class AdsbClient {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly primaryUrl: string;
  private readonly fallbackUrl: string;
  private nextPrimarySlot = 0;
  private failures = 0;
  private backoffUntil = 0;
  private readonly recent: Query[] = [];
  private readonly inFlight = new Map<string, Promise<Query>>();

  constructor(
    private readonly http: Http,
    private readonly opts: AdsbOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.primaryUrl = opts.primaryUrl ?? "https://opendata.adsb.fi/api";
    this.fallbackUrl = opts.fallbackUrl ?? "https://api.adsb.lol";
  }

  /** While adsb.fi is failing, adsb.lol is polled at most this often (500/day without key). */
  get fallbackIntervalMs(): number {
    return this.opts.adsblolKey ? 90_000 : 180_000;
  }

  /** True while the primary source is backing off (002 R5.1). */
  get onFallback(): boolean {
    return this.now() < this.backoffUntil;
  }

  /**
   * Aircraft within `radiusKm` of a point, no older than `maxAgeMs`. A fresh result for a
   * circle that contains this one is reused and filtered: devices with the same or a
   * nested watch area share one request (002 NFR3).
   */
  async near(lat: number, lon: number, radiusKm: number, maxAgeMs: number): Promise<{ at: number; aircraft: Aircraft[] }> {
    const minAge = this.onFallback ? Math.max(maxAgeMs, this.fallbackIntervalMs) : maxAgeMs;
    const cover = this.covering(lat, lon, radiusKm, minAge, false);
    const q = cover ?? (await this.query(lat, lon, radiusKm));
    return { at: q.at, aircraft: q.aircraft.filter((a) => distanceKm(lat, lon, a.lat, a.lon) <= radiusKm) };
  }

  private query(lat: number, lon: number, radiusKm: number): Promise<Query> {
    const key = `${lat.toFixed(3)},${lon.toFixed(3)},${radiusKm}`;
    let p = this.inFlight.get(key);
    if (!p) {
      p = this.fetch(lat, lon, radiusKm).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, p);
    }
    return p;
  }

  private async fetch(lat: number, lon: number, radiusKm: number): Promise<Query> {
    const nm = Math.min(250, Math.ceil(radiusKm * NM_PER_KM * 10) / 10);
    if (!this.onFallback) {
      try {
        const raw = await this.primary(lat, lon, nm);
        this.failures = 0;
        return this.remember({ lat, lon, radiusKm, at: this.now(), aircraft: parseAll(raw), fallback: false });
      } catch (err) {
        // 3 failures in a row → back off 20 s, doubling to 5 min, using the fallback meanwhile.
        this.failures++;
        if (this.failures >= 3) {
          this.backoffUntil = this.now() + Math.min(20_000 * 2 ** (this.failures - 3), 300_000);
        }
        if (!this.onFallback) throw err;
      }
    }
    // Retrying adsb.fi must not make adsb.lol's daily quota run out: reuse a recent fallback answer.
    const recentFallback = this.covering(lat, lon, radiusKm, this.fallbackIntervalMs, true);
    if (recentFallback) return recentFallback;
    const url = `${this.fallbackUrl}/v2/point/${lat.toFixed(4)}/${lon.toFixed(4)}/${nm}`;
    const headers: Record<string, string> = this.opts.adsblolKey ? { "x-api-key": this.opts.adsblolKey } : {};
    const body = await this.http.json<{ ac?: Raw[] }>(url, headers);
    return this.remember({ lat, lon, radiusKm, at: this.now(), aircraft: parseAll(body.ac ?? []), fallback: true });
  }

  /** adsb.fi allows 1 request per second per IP: requests are spaced 1.1 s apart. */
  private async primary(lat: number, lon: number, nm: number): Promise<Raw[]> {
    const slot = Math.max(this.now(), this.nextPrimarySlot);
    this.nextPrimarySlot = slot + 1100;
    const wait = slot - this.now();
    if (wait > 0) await this.sleep(wait);
    const url = `${this.primaryUrl}/v3/lat/${lat.toFixed(4)}/lon/${lon.toFixed(4)}/dist/${nm}`;
    const body = await this.http.json<{ ac?: Raw[]; aircraft?: Raw[] }>(url);
    return body.ac ?? body.aircraft ?? [];
  }

  /**
   * The aircraft flying with this callsign right now, or null when none is (006 R5;
   * per-callsign only, never a worldwide download, 006 NFR2).
   */
  byCallsign(callsign: string): Promise<Aircraft | null> {
    return this.lookup(`callsign/${encodeURIComponent(callsign.trim().toUpperCase())}`);
  }

  /** The aircraft with this transponder address (hex), or null when it isn't in the air data (006 R7.3). */
  byHex(hex: string): Promise<Aircraft | null> {
    return this.lookup(`hex/${encodeURIComponent(hex.trim().toLowerCase())}`);
  }

  /** One aircraft lookup: adsb.fi `/v2/…` spaced like the area queries, adsb.lol `/v2/…` when it fails. */
  private async lookup(path: string): Promise<Aircraft | null> {
    let body: { ac?: Raw[]; aircraft?: Raw[] };
    try {
      const slot = Math.max(this.now(), this.nextPrimarySlot);
      this.nextPrimarySlot = slot + 1100;
      if (slot > this.now()) await this.sleep(slot - this.now());
      body = await this.http.json(`${this.primaryUrl}/v2/${path}`);
    } catch {
      const headers: Record<string, string> = this.opts.adsblolKey ? { "x-api-key": this.opts.adsblolKey } : {};
      body = await this.http.json(`${this.fallbackUrl}/v2/${path}`, headers);
    }
    const all = parseAll(body.ac ?? body.aircraft ?? []);
    return all.sort((a, b) => a.seenS - b.seenS)[0] ?? null;
  }

  /** A recent answer whose circle contains this one. */
  private covering(lat: number, lon: number, radiusKm: number, maxAgeMs: number, fallbackOnly: boolean): Query | undefined {
    return this.recent.find(
      (q) =>
        (!fallbackOnly || q.fallback) &&
        this.now() - q.at < maxAgeMs &&
        distanceKm(q.lat, q.lon, lat, lon) + radiusKm <= q.radiusKm + 0.01,
    );
  }

  private remember(q: Query): Query {
    this.recent.unshift(q);
    this.recent.length = Math.min(this.recent.length, 20);
    return q;
  }
}
