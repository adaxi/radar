import type { ProviderCache } from "./cache.js";
import type { Http } from "./http.js";

// Scheduled and revised times of a followed flight, from AeroDataBox's free plan on
// RapidAPI (006 design "Schedule times", specs/sources.md). Optional: no key, no calls.

export type ScheduleAirport = { iata: string | undefined; icao: string | undefined; name: string | undefined; lat: number | undefined; lon: number | undefined };
export type Movement = {
  airport: ScheduleAirport;
  scheduled: number | undefined;
  /** Best current estimate: runway, else revised, else predicted. */
  expected: number | undefined;
};
export type Schedule = {
  status: string;
  /** The callsign the flight really uses on the radio (SN2093 flies as BEL2AH), when known. */
  callsign: string | undefined;
  departure: Movement;
  arrival: Movement;
};

type RawTime = { utc?: string; local?: string } | null | undefined;
type RawMovement = {
  airport?: { iata?: string; icao?: string; name?: string; location?: { lat?: number; lon?: number } };
  scheduledTime?: RawTime;
  revisedTime?: RawTime;
  predictedTime?: RawTime;
  runwayTime?: RawTime;
};
type RawFlight = { status?: string; callSign?: string; departure?: RawMovement; arrival?: RawMovement };

const HOUR = 3600_000;
/** A refused key or used-up quota stops lookups this long. */
const BACK_OFF_MS = 6 * HOUR;

/** "2026-12-20 10:30Z" and ISO 8601 alike. */
function time(t: RawTime): number | undefined {
  if (!t?.utc) return undefined;
  const ms = Date.parse(t.utc.replace(" ", "T"));
  return Number.isNaN(ms) ? undefined : ms;
}

function movement(m: RawMovement | undefined): Movement {
  const a = m?.airport;
  return {
    airport: { iata: a?.iata, icao: a?.icao, name: a?.name, lat: a?.location?.lat, lon: a?.location?.lon },
    scheduled: time(m?.scheduledTime),
    expected: time(m?.runwayTime) ?? time(m?.revisedTime) ?? time(m?.predictedTime),
  };
}

/** The leg departing on `date` (local), else the first: one flight number can fly several legs a day. */
export function pickLeg(flights: RawFlight[], date: string): Schedule | null {
  const leg = flights.find((f) => f.departure?.scheduledTime?.local?.startsWith(date)) ?? flights[0];
  if (!leg) return null;
  const callsign = leg.callSign?.replace(/\s+/g, "").toUpperCase() || undefined;
  return { status: leg.status ?? "Unknown", callsign, departure: movement(leg.departure), arrival: movement(leg.arrival) };
}

/** How long a lookup is good for: rarely while the flight is far off, hourly from 4 h before it (call budget). */
export function refreshEveryMs(now: number, departure: number | undefined): number {
  if (departure === undefined || departure - now > 24 * HOUR) return 12 * HOUR;
  return departure - now > 4 * HOUR ? 6 * HOUR : HOUR;
}

export class AeroDataBox {
  private pausedUntil = 0;

  constructor(
    private readonly http: Http,
    private readonly cache: ProviderCache,
    private readonly key: string | undefined,
    private readonly now: () => number = Date.now,
    private readonly baseUrl = "https://aerodatabox.p.rapidapi.com",
  ) {}

  get enabled(): boolean {
    return !!this.key;
  }

  /**
   * Schedule of `flightNo` departing on `date`; null when unknown, undefined when not
   * looked up (no key, paused, or the provider failed). `departure` is the last known
   * departure time and picks the refresh interval.
   */
  async flight(flightNo: string, date: string, departure: number | undefined): Promise<Schedule | null | undefined> {
    if (!this.key || this.now() < this.pausedUntil) return undefined;
    const every = refreshEveryMs(this.now(), departure);
    // One call per flight per time bucket, shared by every device (006 design "Quota").
    const bucket = Math.floor(this.now() / every);
    return this.cache
      .get("aerodatabox", `${flightNo}:${date}:${every}:${bucket}`, every, async () => {
        const url = `${this.baseUrl}/flights/number/${encodeURIComponent(flightNo)}/${date}?withAircraftImage=false&withLocation=false`;
        const body = await this.http.json<RawFlight[] | null>(url, {
          "x-rapidapi-key": this.key!,
          "x-rapidapi-host": new URL(this.baseUrl).host,
        }).catch((err: SyntaxError) => {
          if (err instanceof SyntaxError) return null; // 204 No Content: unknown flight
          throw err;
        });
        return Array.isArray(body) ? pickLeg(body, date) : null;
      })
      .catch((err: { status?: number }) => {
        if (err.status === 401 || err.status === 403 || err.status === 429) this.pausedUntil = this.now() + BACK_OFF_MS;
        return undefined;
      });
  }
}
