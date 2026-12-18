import { distanceKm, type AdsbClient, type Aircraft } from "../providers/adsb.js";
import type { AdsbDb, Airport, Route } from "../providers/adsbdb.js";
import type { Schedule } from "../providers/aerodatabox.js";

// Finding a followed flight that flies under another callsign (006 R7, design "Flights
// that use another callsign"): where it should be by now, one area query there, and the
// first nearby aircraft whose own route has the same two ends.

const KM_PER_NM = 1.852;
/** The area query's radius: adsb.fi's largest (006 NFR2). */
export const SEARCH_RADIUS_KM = 250 * KM_PER_NM;
/** Average speed of a jet en route, for estimates (design). */
export const CRUISE_KMH = 800;
/** A candidate's track must point within this of the bearing to the destination. */
export const MAX_TRACK_OFF_DEG = 30;
/** Route lookups per search, nearest candidates first. */
export const MAX_LOOKUPS = 15;
/** Airways stray from the great circle; further than this isn't the flight. */
export const MAX_OFF_ROUTE_KM = 150;
/** Taxi and climb before the plane is really on its way, when estimating from the departure. */
const TAXI_MS = 15 * 60_000;

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Initial great-circle bearing from one point to another, 0–360°. */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** The point a fraction `f` (0–1) of the way along the great circle between two points. */
export function alongGreatCircle(lat1: number, lon1: number, lat2: number, lon2: number, f: number): { lat: number; lon: number } {
  const d = distanceKm(lat1, lon1, lat2, lon2) / 6371;
  if (d < 1e-9) return { lat: lat1, lon: lon1 };
  const a = Math.sin((1 - f) * d) / Math.sin(d);
  const b = Math.sin(f * d) / Math.sin(d);
  const x = a * Math.cos(rad(lat1)) * Math.cos(rad(lon1)) + b * Math.cos(rad(lat2)) * Math.cos(rad(lon2));
  const y = a * Math.cos(rad(lat1)) * Math.sin(rad(lon1)) + b * Math.cos(rad(lat2)) * Math.sin(rad(lon2));
  const z = a * Math.sin(rad(lat1)) + b * Math.sin(rad(lat2));
  return { lat: deg(Math.atan2(z, Math.hypot(x, y))), lon: deg(Math.atan2(y, x)) };
}

const angleBetween = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

export type Ends = { origin: Airport; destination: Airport };

/** Both ends of a route, when known (R7.5). */
export function routeEnds(route: Route | null): Ends | undefined {
  return route?.origin && route.destination ? { origin: route.origin, destination: route.destination } : undefined;
}

/** When the flight should be in the air (R7.1): from its expected (else scheduled) departure to its expected (else scheduled) arrival. */
export function airborneWindow(s: Schedule | null, ends: Ends): { from: number; to: number } | undefined {
  const from = s?.departure.expected ?? s?.departure.scheduled;
  if (from === undefined) return undefined;
  const arr = s?.arrival.expected ?? s?.arrival.scheduled;
  const km = distanceKm(ends.origin.lat, ends.origin.lon, ends.destination.lat, ends.destination.lon);
  // No arrival time: as long as an average jet needs, plus an hour of slack.
  const to = arr !== undefined && arr > from ? arr : from + TAXI_MS + (km / CRUISE_KMH) * 3600_000 + 3600_000;
  return { from, to };
}

/**
 * Where the flight should be now, on the great circle origin → destination. Counted back
 * from the arrival when one is known, since a revised arrival tracks a delay better than a
 * stale departure time (U27618 on 2026-12-18: scheduled 20:10Z, really off around 22:05Z,
 * arrival revised to 23:50Z); else forward from the departure. Clamped to the route.
 */
export function expectedPosition(now: number, s: Schedule | null, ends: Ends): { lat: number; lon: number } | undefined {
  const { origin: o, destination: d } = ends;
  const total = distanceKm(o.lat, o.lon, d.lat, d.lon);
  if (total < 1) return { lat: o.lat, lon: o.lon };
  const arr = s?.arrival.expected ?? s?.arrival.scheduled;
  const dep = s?.departure.expected ?? s?.departure.scheduled;
  let flown: number;
  if (arr !== undefined) flown = total - ((arr - now) / 3600_000) * CRUISE_KMH;
  else if (dep !== undefined) flown = ((now - dep - TAXI_MS) / 3600_000) * CRUISE_KMH;
  else return undefined;
  const f = Math.min(1, Math.max(0, flown / total));
  return alongGreatCircle(o.lat, o.lon, d.lat, d.lon, f);
}

/** Distance of a point from the great circle a → b, in km (cross-track distance). */
export function offRouteKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }, p: { lat: number; lon: number }): number {
  const d13 = distanceKm(a.lat, a.lon, p.lat, p.lon) / 6371;
  const t13 = rad(bearingDeg(a.lat, a.lon, p.lat, p.lon));
  const t12 = rad(bearingDeg(a.lat, a.lon, b.lat, b.lon));
  return Math.abs(Math.asin(Math.sin(d13) * Math.sin(t13 - t12))) * 6371;
}

/**
 * Airborne aircraft heading for the destination (track within MAX_TRACK_OFF_DEG) and
 * flying along the route (within MAX_OFF_ROUTE_KM of the great circle), closest to the
 * route first, then to `at` (R7.1). Recorded 2026-12-18 over Spain: 147 aircraft in range,
 * 58 within 60° of Lisbon; EJU94WL (U27618) came 30th by distance to the estimate and
 * flew the airways 80 km off the Nice–Lisbon line. With 30° and 150 km, 10 remain and it
 * is 6th.
 */
export function candidates(aircraft: Aircraft[], at: { lat: number; lon: number }, ends: Ends): Aircraft[] {
  const { origin, destination } = ends;
  return aircraft
    .filter((a) => !a.onGround && a.callsign && a.trackDeg !== undefined)
    .filter((a) => angleBetween(a.trackDeg!, bearingDeg(a.lat, a.lon, destination.lat, destination.lon)) <= MAX_TRACK_OFF_DEG)
    .map((a) => ({ a, off: offRouteKm(origin, destination, a), km: distanceKm(at.lat, at.lon, a.lat, a.lon) }))
    .filter((x) => x.off <= MAX_OFF_ROUTE_KM)
    .sort((x, y) => x.off - y.off || x.km - y.km)
    .map((x) => x.a);
}

/** Same airport: by ICAO code, by IATA when an ICAO code is missing. */
function sameAirport(a: Airport | undefined, b: Airport): boolean {
  if (!a) return false;
  if (a.icao && b.icao) return a.icao.toUpperCase() === b.icao.toUpperCase();
  return !!a.iata && !!b.iata && a.iata.toUpperCase() === b.iata.toUpperCase();
}

/** A candidate is the flight only when its own route has the same origin and destination (R7.2). */
export function sameEnds(route: Route | null, ends: Ends): boolean {
  return sameAirport(route?.origin, ends.origin) && sameAirport(route?.destination, ends.destination);
}

export type Found = { aircraft: Aircraft; at: number };

/**
 * One area query around the expected position, then route lookups (cached per day by
 * adsbdb) for at most MAX_LOOKUPS candidates, closest to the route first; the first with the same ends
 * wins. Null when none matches.
 */
export async function searchByRoute(adsb: AdsbClient, routes: AdsbDb, at: { lat: number; lon: number }, ends: Ends): Promise<Found | null> {
  const area = await adsb.near(at.lat, at.lon, SEARCH_RADIUS_KM, 60_000);
  for (const a of candidates(area.aircraft, at, ends).slice(0, MAX_LOOKUPS)) {
    const route = await routes.route(a.callsign!).catch(() => null);
    if (sameEnds(route, ends)) return { aircraft: a, at: area.at };
  }
  return null;
}
