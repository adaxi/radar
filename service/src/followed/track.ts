import { distanceKm } from "../providers/adsb.js";

// The life of a followed flight (006 R4, R6, design state diagram), as a pure function of
// what has been seen so far and the clock. No I/O: the tracker feeds it and stores it.

export type Phase = "waiting" | "active" | "airborne" | "landed" | "expired";

export type Sighting = { at: number; lat: number; lon: number; altFt: number | undefined; onGround: boolean; gsKt: number | undefined };

export type TrackEvent = { kind: "takeoff" | "landed"; at: number };

export type TrackState = {
  phase: Phase;
  lastSeen: Sighting | undefined;
  takeoffAt: number | undefined;
  landedAt: number | undefined;
  events: TrackEvent[];
  /**
   * Transponder address of the aircraft found by the area search (006 R7.3), polled
   * instead of the callsign from then on; kept with the state so a restart keeps it.
   */
  hex?: string | undefined;
};

export const newTrack = (): TrackState => ({ phase: "waiting", lastSeen: undefined, takeoffAt: undefined, landedAt: undefined, events: [] });

export type TrackInput = {
  now: number;
  /** When the flight becomes active: lead time before departure, or 00:00 local on its date (006 R4.1). */
  windowStart: number;
  /** End of the day after its date: never seen by then → expired (006 R4.3). */
  windowEnd: number;
  /** How long a landed flight stays on screen (006 R4.2). */
  lingerMs: number;
  destination: { lat: number; lon: number } | undefined;
  /** Latest poll: a sighting, null = polled and not in the air data, undefined = not polled now. */
  sighting: Sighting | null | undefined;
};

const FT_PER_M = 3.28084;
const LOST_AFTER_MS = 10 * 60_000;
const GIVE_UP_AIRBORNE_MS = 24 * 3600_000;

/** Landed heuristics from the 006 design: on the ground, very low near the destination, or lost low near it. */
function hasLanded(s: TrackState, i: TrackInput): boolean {
  const seen = i.sighting;
  if (seen?.onGround) return true;
  const dest = i.destination;
  if (!dest) return false;
  if (seen && seen.altFt !== undefined && seen.altFt / FT_PER_M < 300 && distanceKm(seen.lat, seen.lon, dest.lat, dest.lon) <= 15) {
    return true;
  }
  const last = s.lastSeen;
  return (
    seen === null &&
    !!last &&
    i.now - last.at >= LOST_AFTER_MS &&
    (last.onGround || (last.altFt ?? Infinity) / FT_PER_M < 1500) &&
    distanceKm(last.lat, last.lon, dest.lat, dest.lon) <= 30
  );
}

export function advance(state: TrackState, i: TrackInput): TrackState {
  let s: TrackState = { ...state, events: [...state.events] };
  if (s.phase === "expired") return s;
  if (i.sighting) s.lastSeen = i.sighting;

  if (s.phase === "waiting" && i.now >= i.windowStart) s.phase = "active";

  if (s.phase === "active") {
    if (i.sighting && !i.sighting.onGround) {
      s = { ...s, phase: "airborne", takeoffAt: i.now, events: [...s.events, { kind: "takeoff", at: i.now }] };
    } else if (i.now >= i.windowEnd) {
      s.phase = "expired"; // never took off within its window (006 R4.3)
    }
  }

  if (s.phase === "airborne") {
    if (hasLanded(state, i)) {
      s = { ...s, phase: "landed", landedAt: i.now, events: [...s.events, { kind: "landed", at: i.now }] };
    } else if (s.lastSeen && i.now - s.lastSeen.at > GIVE_UP_AIRBORNE_MS) {
      s.phase = "expired"; // lost for a whole day: stop following
    }
  }

  if (s.phase === "landed" && s.landedAt !== undefined && i.now >= s.landedAt + i.lingerMs) s.phase = "expired";
  return s;
}

/** How often to look for the flight in this phase (006 R5.1, R5.2); undefined = don't. */
export function pollEveryMs(phase: Phase): number | undefined {
  if (phase === "airborne") return 30_000;
  if (phase === "active") return 5 * 60_000;
  return undefined;
}

/** Epoch ms of 00:00 on `date` (YYYY-MM-DD) in `timeZone`. */
export function localMidnight(date: string, timeZone: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  const offsetAt = (t: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(t);
    const n = (k: string) => Number(parts.find((p) => p.type === k)?.value);
    return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - t;
  };
  // Two passes handle a DST change between UTC midnight and local midnight.
  const first = guess - offsetAt(guess);
  return guess - offsetAt(first);
}
