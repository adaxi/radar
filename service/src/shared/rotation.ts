// Which screen to show, and when (arch §5, 001 R2–R3, 006 R3/R6).
//
// Pure and clock-free so the browser emulator (009) and the tests can drive it; the
// firmware implements the same rules in C++ and must pass the same scenarios in
// `testdata/rotation/` (009 NFR1). No Node or DOM imports here.

export type RotScreen = {
  id: string;
  class: "normal" | "priority" | "event";
  with_priority: boolean;
  duration_ms: number;
  /** Unix ms. */
  expires_at: number;
  stale_style: boolean;
};

export type RotConfig = {
  /** Planes overhead interrupt the rotation (001 R3.4). */
  flight_priority: boolean;
  /** Display is off for the night: events are dropped instead of shown (006 R6.4). */
  display_off: boolean;
};

export type RotState = {
  /** Screen on the panel; null = the device-drawn status screen (001 R2.4). */
  current: string | null;
  shownAt: number;
  until: number;
  /** Last normal screen shown, to resume after an interruption (001 R3.3). */
  lastNormal: string | null;
  /** True when `lastNormal` was cut short by a new plane or an event: it is shown again next. */
  interrupted: boolean;
  /** Plane screens already announced; a plane not in here is new and interrupts (001 R3.1). */
  seenPriority: string[];
  /** Event screens already shown or dropped: each plays once (006 R6). */
  eventsDone: string[];
  /** Put on the panel by a "show screen" command: holds for its full turn (007 R6.1). */
  pinned: boolean;
};

export const initialRotation = (): RotState => ({
  current: null,
  shownAt: 0,
  until: 0,
  lastNormal: null,
  interrupted: false,
  seenPriority: [],
  eventsDone: [],
  pinned: false,
});

/** A screen still shown: not expired, or expired but with a stale marker (001 R2.3, 006 R5.3). */
export function isEligible(s: RotScreen, now: number): boolean {
  return now < s.expires_at || s.stale_style;
}

export function isStale(s: RotScreen, now: number): boolean {
  return now >= s.expires_at && s.stale_style;
}

/**
 * The cycle in force at `now` (001 R3.2): planes overhead first (in arrival order), then
 * followed flights (`with_priority`), then the other screens in playlist order. Without
 * planes it is just the playlist. With flight priority off, planes are ordinary entries.
 */
function cycleAt(screens: RotScreen[], playlist: string[], cfg: RotConfig, now: number) {
  const byId = new Map(screens.map((s) => [s.id, s]));
  const ok = (s: RotScreen | undefined): s is RotScreen => !!s && isEligible(s, now);
  const priority = screens.filter((s) => s.class === "priority" && ok(s));
  const normal = playlist.map((id) => byId.get(id)).filter((s): s is RotScreen => ok(s) && s.class === "normal");
  if (!cfg.flight_priority) return { planes: [] as RotScreen[], normal, cycle: [...priority, ...normal] };
  const cycle = priority.length
    ? [...priority, ...normal.filter((s) => s.with_priority), ...normal.filter((s) => !s.with_priority)]
    : normal;
  return { planes: priority, normal, cycle };
}

function after(list: RotScreen[], id: string | null): RotScreen | undefined {
  if (list.length === 0) return undefined;
  const i = id === null ? -1 : list.findIndex((s) => s.id === id);
  return list[(i + 1) % list.length];
}

/**
 * Puts `s` on the panel. Only the normal cycle moves its resume point; showing anything
 * else over a normal screen that still had time left marks it as interrupted.
 */
function show(state: RotState, s: RotScreen | undefined, now: number, normalCycle: boolean): RotState {
  if (!s) return state.current === null ? state : { ...state, current: null, shownAt: now, until: now };
  if (s.id === state.current) return { ...state, until: now + s.duration_ms }; // same screen keeps running
  const next = { ...state, current: s.id, shownAt: now, until: now + s.duration_ms, pinned: false };
  if (normalCycle) return { ...next, lastNormal: s.id, interrupted: false };
  const cutShort = state.current !== null && state.current === state.lastNormal && now < state.until;
  return { ...next, interrupted: state.interrupted || cutShort };
}

/**
 * Advances the rotation to `now`. Call it often (every frame on the device); it changes
 * the screen only when a rule says so. Returns the new state; `state.current` is what to show.
 */
export function tick(
  state: RotState,
  now: number,
  screens: RotScreen[],
  playlist: string[],
  cfg: RotConfig,
): RotState {
  const byId = new Map(screens.map((s) => [s.id, s]));
  const current = state.current === null ? undefined : byId.get(state.current);
  const { planes, normal, cycle } = cycleAt(screens, playlist, cfg, now);
  const normalIds = new Set(normal.map((s) => s.id));

  // 1. Events: each eligible, not-yet-done event preempts everything once (006 R6).
  const event = screens.find((s) => s.class === "event" && isEligible(s, now) && !state.eventsDone.includes(s.id));
  if (event) {
    const eventsDone = [...state.eventsDone, event.id];
    if (cfg.display_off) return { ...state, eventsDone };
    return show({ ...state, eventsDone }, event, now, false);
  }
  // Forget events and planes the service removed, so the lists don't grow forever.
  const eventsDone = state.eventsDone.filter((id) => byId.has(id));
  const seenPriority = state.seenPriority.filter((id) => planes.some((p) => p.id === id));
  if (eventsDone.length !== state.eventsDone.length || seenPriority.length !== state.seenPriority.length) {
    state = { ...state, eventsDone, seenPriority };
  }

  const currentOk = current !== undefined && isEligible(current, now);
  const running = currentOk && now < state.until;

  // 2. An event still playing, or a screen someone asked for, keeps the panel.
  if (running && (current.class === "event" || state.pinned)) return state;

  // 3. A plane that just entered the watch area interrupts at once (001 R3.1); several new
  //    planes are shown one after the other.
  const fresh = planes.find((p) => !state.seenPriority.includes(p.id));
  if (fresh && !(running && current.class === "priority")) {
    return show({ ...state, seenPriority: [...state.seenPriority, fresh.id] }, fresh, now, false);
  }
  if (running) return state;

  // 4. Nothing eligible → status screen (001 R2.4).
  if (cycle.length === 0) return show(state, undefined, now, true);

  // 5. After an interruption, the screen it cut short comes back (001 R3.3).
  const last = state.lastNormal !== null ? normal.find((s) => s.id === state.lastNormal) : undefined;
  const inCycle = currentOk && cycle.some((s) => s.id === current.id);
  if (state.interrupted && last && !(currentOk && normalIds.has(current.id))) return show(state, last, now, true);

  // 6. Otherwise the next screen of the cycle: planes, followed flights, the rest (001 R3.2).
  const next = after(cycle, inCycle ? current.id : (last?.id ?? null));
  return show(state, next, now, !!next && normalIds.has(next.id));
}

/** Shows `screen` now for one full turn, whatever the cycle (remote "show screen", 007 R6.1). */
export function showNow(state: RotState, screen: RotScreen, now: number): RotState {
  return { ...state, current: screen.id, shownAt: now, until: now + screen.duration_ms, pinned: true };
}

/**
 * The screen after `current` when browsing by hand (emulator "Next", 009 R3.2): every
 * eligible screen in turn — planes overhead first, then the playlist — not only the
 * cycle in force. Events are left out; they play by themselves.
 */
export function browseNext(current: string | null, now: number, screens: RotScreen[], playlist: string[]): RotScreen | undefined {
  const byId = new Map(screens.map((s) => [s.id, s]));
  const ok = (s: RotScreen | undefined): s is RotScreen => !!s && s.class !== "event" && isEligible(s, now);
  const priority = screens.filter((s) => s.class === "priority" && ok(s));
  const normal = playlist.map((id) => byId.get(id)).filter((s): s is RotScreen => ok(s) && s.class === "normal");
  const all = [...priority, ...normal];
  if (all.length === 0) return undefined;
  const i = current === null ? -1 : all.findIndex((s) => s.id === current);
  return all[(i + 1) % all.length];
}

/** Skips to the next screen now (emulator "Next" button, 009 R3.2). */
export function skip(state: RotState): RotState {
  return { ...state, until: 0 };
}

/**
 * A screen's turn, made long enough that each scrolling layer finishes the loop it is in,
 * so text never stops mid-word (001 R4.2, design "Transitions and scrolling"). The
 * firmware does the same in `display::extendForScroll`.
 */
export function extendForScroll(durationMs: number, layers: { x: number; w: number; scroll?: { px_per_s: number } }[]): number {
  let out = durationMs;
  for (const l of layers) {
    const pxPerS = l.scroll?.px_per_s ?? 0;
    if (pxPerS <= 0 || l.w <= Math.min(128 - l.x, l.w)) continue;
    const loopMs = (l.w / pxPerS) * 1000;
    out = Math.max(out, Math.ceil(Math.ceil(durationMs / loopMs - 1e-9) * loopMs));
  }
  return out;
}
