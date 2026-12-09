import { describe, expect, it } from "vitest";
import { advance, localMidnight, newTrack, pollEveryMs, type Sighting, type TrackInput, type TrackState } from "../../src/followed/track.js";

// 006 R4, R5, R6 — the followed-flight state machine with a fake clock.
const H = 3600_000;
const LHR = { lat: 51.4706, lon: -0.46194 };
const base: Omit<TrackInput, "now" | "sighting"> = { windowStart: 0, windowEnd: 48 * H, lingerMs: H, destination: LHR };
const seen = (at: number, lat: number, lon: number, altFt: number | undefined, onGround = false): Sighting => ({
  at,
  lat,
  lon,
  altFt,
  onGround,
  gsKt: onGround ? 10 : 420,
});

function run(steps: [number, Sighting | null | undefined][], input: Partial<TrackInput> = {}): TrackState[] {
  let s = newTrack();
  return steps.map(([now, sighting]) => (s = advance(s, { ...base, ...input, now, sighting })));
}

describe("followed flight state machine", () => {
  it("waits for its day, then takes off once and lands on the ground (R4.1, R6.1, R6.2)", () => {
    const states = run(
      [
        [-1, undefined],
        [0, undefined],
        [1 * H, seen(1 * H, 50.9, 4.48, undefined, true)], // at the gate
        [2 * H, seen(2 * H, 50.95, 4.3, 3000)], // airborne
        [2.5 * H, seen(2.5 * H, 51.2, 2.0, 35000)],
        [3 * H, seen(3 * H, 51.47, -0.46, undefined, true)], // on the ground at LHR
        [3.5 * H, undefined],
        [4 * H, undefined],
      ],
      { windowStart: 0 },
    );
    expect(states.map((s) => s.phase)).toEqual(["waiting", "active", "active", "airborne", "airborne", "landed", "landed", "expired"]);
    expect(states.at(-1)!.events.map((e) => e.kind)).toEqual(["takeoff", "landed"]);
  });

  it("lands when very low near the destination (R6.2)", () => {
    const s = run([
      [0, seen(0, 50.95, 4.3, 3000)],
      [H, seen(H, 51.45, -0.4, 700)], // ~5 km out, 213 m
    ]);
    expect(s.at(-1)!.phase).toBe("landed");
  });

  it("lands when lost low near the destination for 10 minutes, not sooner", () => {
    const s = run([
      [0, seen(0, 50.95, 4.3, 3000)],
      [H, seen(H, 51.5, -0.2, 2500)], // ~19 km out, 760 m
      [H + 5 * 60_000, null],
      [H + 11 * 60_000, null],
    ]);
    expect(s.map((x) => x.phase)).toEqual(["airborne", "airborne", "airborne", "landed"]);
  });

  it("an oceanic gap keeps it airborne (shown as stale, R5.3)", () => {
    const s = run([
      [0, seen(0, 50.95, 4.3, 3000)],
      [H, seen(H, 52, -20, 37000)],
      [3 * H, null],
    ], { destination: { lat: 40.64, lon: -73.78 } });
    expect(s.at(-1)!.phase).toBe("airborne");
    expect(s.at(-1)!.lastSeen!.at).toBe(H);
  });

  it("expires when never seen by the end of the day after its date (R4.3)", () => {
    const s = run([
      [0, null],
      [47 * H, null],
      [48 * H, null],
    ]);
    expect(s.map((x) => x.phase)).toEqual(["active", "active", "expired"]);
  });

  it("polls every 30 s in the air and every 5 min before (R5.1, R5.2)", () => {
    expect(pollEveryMs("airborne")).toBe(30_000);
    expect(pollEveryMs("active")).toBe(300_000);
    expect(pollEveryMs("waiting")).toBeUndefined();
    expect(pollEveryMs("landed")).toBeUndefined();
  });

  it("finds local midnight, including across DST", () => {
    expect(new Date(localMidnight("2026-12-20", "Europe/Brussels")).toISOString()).toBe("2026-12-19T23:00:00.000Z");
    expect(new Date(localMidnight("2026-07-20", "Europe/Brussels")).toISOString()).toBe("2026-07-19T22:00:00.000Z");
    expect(new Date(localMidnight("2026-03-29", "Europe/Brussels")).toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(new Date(localMidnight("2026-12-20", "America/New_York")).toISOString()).toBe("2026-12-20T05:00:00.000Z");
  });
});
