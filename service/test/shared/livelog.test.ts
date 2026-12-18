import { describe, expect, it } from "vitest";
import { LiveStream, type LiveEntry } from "../../src/shared/livelog.js";

// 011 R2.2, R2.3, R2.7: the device side of the live log, as the emulator runs it. Same
// cases as firmware/test/test_livelog.
const e = (msg: string, t = 0): LiveEntry => ({ t, lvl: "i", msg });

describe("LiveStream (011 R2)", () => {
  it("keeps nothing until asked, then streams for for_s seconds (R2.2, R2.3)", () => {
    const s = new LiveStream();
    s.add(0, e("before"));
    expect(s.take()).toBeUndefined();
    s.request(30, 1000);
    expect(s.active(1000)).toBe(true);
    s.add(1000, e("one"));
    expect(s.take()).toEqual({ entries: [e("one")], dropped: 0 });
    expect(s.take()).toBeUndefined();
    expect(s.active(30_999)).toBe(true);
    expect(s.active(31_000)).toBe(false); // 30 s without a renewal (R2.3)
    s.add(31_000, e("after"));
    expect(s.take()).toBeUndefined();
  });

  it("renews, caps the length at 60 s and stops on 0", () => {
    const s = new LiveStream();
    s.request(30, 0);
    s.request(30, 20_000);
    expect(s.active(49_000)).toBe(true);
    s.request(600, 0);
    expect(s.active(60_000)).toBe(false);
    s.request(30, 0);
    s.request(0, 1);
    expect(s.active(2)).toBe(false);
  });

  it("drops lines beyond 50 a second and counts them (R2.7)", () => {
    const s = new LiveStream();
    s.request(30, 0);
    for (let i = 0; i < 70; i++) s.add(500, e(`l${i}`));
    const first = s.take()!;
    expect(first.entries).toHaveLength(50);
    expect(first.dropped).toBe(20);
    expect(s.take()).toBeUndefined();
    // The next second has room again.
    s.add(1500, e("next"));
    expect(s.take()).toEqual({ entries: [e("next")], dropped: 0 });
  });

  it("drops lines when the queue is full, and sends at most 50 per batch", () => {
    const s = new LiveStream();
    s.request(60, 0);
    for (let sec = 0; sec < 3; sec++) for (let i = 0; i < 50; i++) s.add(sec * 1000, e(`${sec}.${i}`));
    const a = s.take()!;
    expect(a.entries).toHaveLength(50);
    expect(a.dropped).toBe(50); // queue holds 100
    expect(s.take()!.entries).toHaveLength(50);
    expect(s.take()).toBeUndefined();
  });

  it("starts afresh after it stopped: old lines and counts are gone", () => {
    const s = new LiveStream();
    s.request(1, 0);
    for (let i = 0; i < 60; i++) s.add(0, e(`old${i}`));
    s.request(30, 5000);
    expect(s.take()).toBeUndefined();
  });
});
