import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { browseNext, extendForScroll, initialRotation, showNow, skip, tick, type RotConfig, type RotScreen } from "../../src/shared/rotation.js";

// 009 NFR1: the same scenario files are run by the firmware's native tests (001/T3).
const DIR = new URL("../../../testdata/rotation/", import.meta.url);

type Step = {
  at: number;
  put?: (Partial<RotScreen> & { id: string })[];
  del?: string[];
  playlist?: string[];
  /** A "show screen" command for this id, before the tick. */
  show?: string;
  expect: string | null;
};
type Scenario = { name: string; covers: string[]; config?: Partial<RotConfig>; steps: Step[] };

const DEFAULTS: Omit<RotScreen, "id"> = {
  class: "normal",
  with_priority: false,
  duration_ms: 10_000,
  expires_at: 1e12,
  stale_style: false,
};

function run(sc: Scenario): { at: number; expected: string | null; got: string | null }[] {
  const cfg: RotConfig = { flight_priority: true, display_off: false, ...sc.config };
  const screens = new Map<string, RotScreen>();
  let playlist: string[] = [];
  let state = initialRotation();
  return sc.steps.map((step) => {
    for (const p of step.put ?? []) screens.set(p.id, { ...DEFAULTS, ...p });
    for (const id of step.del ?? []) screens.delete(id);
    if (step.playlist) playlist = step.playlist;
    if (step.show) state = showNow(state, screens.get(step.show)!, step.at);
    state = tick(state, step.at, [...screens.values()], playlist, cfg);
    return { at: step.at, expected: step.expect, got: state.current };
  });
}

const files = readdirSync(DIR).filter((f) => f.endsWith(".json"));

describe("rotation scenarios (testdata/rotation)", () => {
  it("has scenarios", () => expect(files.length).toBeGreaterThanOrEqual(8));

  for (const file of files) {
    const sc = JSON.parse(readFileSync(new URL(file, DIR), "utf8")) as Scenario;
    it(`${file}: ${sc.name}`, () => {
      const results = run(sc);
      expect(results.map((r) => `${r.at}: ${r.got}`)).toEqual(results.map((r) => `${r.at}: ${r.expected}`));
    });
  }
});

describe("rotation helpers", () => {
  it("browseNext() visits every screen, planes first, even while planes take priority (emulator Next)", () => {
    const screens: RotScreen[] = [
      { ...DEFAULTS, id: "p1", class: "priority" },
      { ...DEFAULTS, id: "w" },
      { ...DEFAULTS, id: "c" },
      { ...DEFAULTS, id: "old", expires_at: 5 },
      { ...DEFAULTS, id: "ev", class: "event" },
    ];
    const order: string[] = [];
    let cur: string | null = "p1";
    for (let i = 0; i < 4; i++) order.push((cur = browseNext(cur, 10, screens, ["w", "old", "c"])!.id));
    expect(order).toEqual(["w", "c", "p1", "w"]);
    expect(browseNext(null, 10, [], [])).toBeUndefined();
  });

  it("skip() moves to the next screen on the next tick (emulator Next button)", () => {
    const screens: RotScreen[] = ["a", "b"].map((id) => ({ ...DEFAULTS, id }));
    const cfg = { flight_priority: true, display_off: false };
    let s = tick(initialRotation(), 0, screens, ["a", "b"], cfg);
    expect(s.current).toBe("a");
    s = tick(skip(s), 1, screens, ["a", "b"], cfg);
    expect(s.current).toBe("b");
  });
});

describe("scroll loops finish before the turn ends (001 R4.2)", () => {
  it("extends a turn to the end of the loop in progress, same numbers as firmware/test/test_scroll", () => {
    const wide = { x: 0, w: 256, scroll: { px_per_s: 32 } }; // one loop = 8 s
    expect(extendForScroll(10_000, [wide])).toBe(16_000);
    expect(extendForScroll(16_000, [wide])).toBe(16_000);
    expect(extendForScroll(10_000, [{ x: 0, w: 120, scroll: { px_per_s: 32 } }])).toBe(10_000); // fits: no scroll
    expect(extendForScroll(10_000, [{ x: 0, w: 256 }])).toBe(10_000); // static
    expect(extendForScroll(10_000, [{ x: 30, w: 100, scroll: { px_per_s: 20 } }])).toBe(10_000); // 98 px visible, 5 s loop
  });
});
