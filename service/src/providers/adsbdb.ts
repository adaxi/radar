import type { ProviderCache } from "./cache.js";
import type { Http } from "./http.js";

// Callsign → airline and route, from adsbdb (002 R2, R4; specs/sources.md).

export type Airport = { iata: string | undefined; icao: string; name: string; city: string | undefined; lat: number; lon: number };
export type Route = {
  callsignIata: string | undefined;
  airline: { name: string; icao: string; iata: string | undefined } | undefined;
  origin: Airport | undefined;
  destination: Airport | undefined;
};

type RawAirport = { iata_code?: string | null; icao_code: string; name: string; municipality?: string | null; latitude: number; longitude: number };
type RawRoute = {
  callsign_iata?: string | null;
  airline?: { name: string; icao: string; iata?: string | null } | null;
  origin?: RawAirport | null;
  destination?: RawAirport | null;
};

const airport = (a?: RawAirport | null): Airport | undefined =>
  a
    ? { iata: a.iata_code ?? undefined, icao: a.icao_code, name: a.name, city: a.municipality || undefined, lat: a.latitude, lon: a.longitude }
    : undefined;

/** Milliseconds until the next UTC midnight: routes are cached for the rest of the day (002 R4.1). */
export function untilMidnight(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now;
}

export type Airline = { name: string; icao: string; iata: string | undefined };

export class AdsbDb {
  constructor(
    private readonly http: Http,
    private readonly cache: ProviderCache,
    private readonly now: () => number = Date.now,
    private readonly baseUrl = "https://api.adsbdb.com",
  ) {}

  /** Airlines with this IATA or ICAO code; `SN` can map to several ICAO codes (specs/sources.md). */
  airlines(code: string): Promise<Airline[]> {
    const c = code.trim().toUpperCase();
    return this.cache.get("adsbdb-airline", c, 7 * 24 * 3600_000, async () => {
      const body = await this.http
        .json<{ response: { name: string; icao: string; iata?: string | null }[] | string }>(
          `${this.baseUrl}/v0/airline/${encodeURIComponent(c)}`,
        )
        .catch((err: { status?: number }) => {
          if (err.status === 404) return { response: [] };
          throw err;
        });
      return Array.isArray(body.response)
        ? body.response.map((a) => ({ name: a.name, icao: a.icao, iata: a.iata ?? undefined }))
        : [];
    });
  }

  /** Route for a callsign, or null when adsbdb doesn't know it (also cached). */
  route(callsign: string): Promise<Route | null> {
    const cs = callsign.trim().toUpperCase();
    return this.cache.get("adsbdb-route", cs, untilMidnight(this.now()), async () => {
      const body = await this.http.json<{ response: { flightroute?: RawRoute } | string }>(
        `${this.baseUrl}/v0/callsign/${encodeURIComponent(cs)}`,
      ).catch((err: { status?: number }) => {
        if (err.status === 404) return { response: "unknown callsign" };
        throw err;
      });
      const fr = typeof body.response === "object" ? body.response.flightroute : undefined;
      if (!fr) return null;
      return {
        callsignIata: fr.callsign_iata ?? undefined,
        airline: fr.airline ? { name: fr.airline.name, icao: fr.airline.icao, iata: fr.airline.iata ?? undefined } : undefined,
        origin: airport(fr.origin),
        destination: airport(fr.destination),
      };
    });
  }
}
