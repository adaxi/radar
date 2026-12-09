import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AssetStore } from "../../src/assets/store.js";
import { Http } from "../../src/providers/http.js";
import { fakeFetch } from "../context.js";
import { startDb, stopDb, type TestDb } from "../helpers.js";

// 008 R5.1–R5.3, 002 R6.4–R6.5, 004 R3.3–R3.4.
const png = (w: number, h: number, colour: { r: number; g: number; b: number }) =>
  sharp({ create: { width: w, height: h, channels: 4, background: { ...colour, alpha: 1 } } }).png().toBuffer();

describe("asset store", () => {
  let t: TestDb;
  let now = Date.UTC(2026, 11, 9);
  const clock = () => now;
  const dir = () => mkdtempSync(join(tmpdir(), "radar-assets-"));

  beforeAll(async () => {
    t = await startDb();
  });
  afterAll(async () => stopDb(t));

  it("downloads a logo once, then serves it fitted to the box with its aspect kept", async () => {
    const red = await png(64, 32, { r: 255, g: 0, b: 0 });
    const f = fakeFetch([{ match: /logos\/BEL\.png/, body: red }]);
    const store = new AssetStore(t.db, new Http(f.fetch), dir(), clock);
    const img = await store.image("airline_logo", "BEL", ["https://x/logos/BEL.png"], 24, 24);
    expect(img).toMatchObject({ width: 24, height: 24 });
    // 2:1 image in a square box: transparent bands top and bottom, red in the middle.
    expect(img!.data[3]).toBe(0);
    const mid = (12 * 24 + 12) * 4;
    expect([...img!.data.subarray(mid, mid + 4)]).toEqual([255, 0, 0, 255]);
    await store.image("airline_logo", "BEL", ["https://x/logos/BEL.png"], 16, 16);
    expect(f.calls).toHaveLength(1);
  });

  it("tries the next source, and waits an hour before retrying a logo that failed", async () => {
    const blue = await png(16, 16, { r: 0, g: 0, b: 255 });
    const f = fakeFetch([{ match: /second\/DAT/, body: blue }]);
    const store = new AssetStore(t.db, new Http(f.fetch), dir(), clock);
    expect(await store.image("airline_logo", "DAT", ["https://a/first/DAT.png", "https://a/second/DAT.png"], 16, 16)).toBeDefined();

    const g = fakeFetch([]);
    const failing = new AssetStore(t.db, new Http(g.fetch), dir(), clock);
    expect(await failing.image("coin_logo", "nocoin", ["https://a/nocoin.png"], 16, 16)).toBeUndefined();
    expect(await failing.image("coin_logo", "nocoin", ["https://a/nocoin.png"], 16, 16)).toBeUndefined();
    expect(g.calls).toHaveLength(1);
    now += 3600_001;
    await failing.image("coin_logo", "nocoin", ["https://a/nocoin.png"], 16, 16);
    expect(g.calls).toHaveLength(2);
  });

  it("an upload replaces a fetched logo and is never overwritten by the weekly refresh", async () => {
    const f = fakeFetch([{ match: /KLM/, body: await png(16, 16, { r: 0, g: 0, b: 255 }) }]);
    const store = new AssetStore(t.db, new Http(f.fetch), dir(), clock);
    await store.image("airline_logo", "KLM", ["https://a/KLM.png"], 8, 8);
    expect((await store.upload("airline_logo", "KLM", await png(16, 16, { r: 0, g: 255, b: 0 }), "Owner")).ok).toBe(true);
    const img = await store.image("airline_logo", "KLM", ["https://a/KLM.png"], 8, 8);
    expect([...img!.data.subarray(0, 4)]).toEqual([0, 255, 0, 255]);

    now += 8 * 24 * 3600_000;
    await store.refreshOld();
    expect((await store.get("airline_logo", "KLM"))?.source).toBe("uploaded");
  });

  it("refreshes downloaded logos older than a week", async () => {
    const f = fakeFetch([{ match: /SWR/, body: await png(16, 16, { r: 9, g: 9, b: 9 }) }]);
    const store = new AssetStore(t.db, new Http(f.fetch), dir(), clock);
    await store.image("airline_logo", "SWR", ["https://a/SWR.png"], 8, 8);
    now += 8 * 24 * 3600_000;
    expect(await store.refreshOld()).toBeGreaterThanOrEqual(1);
    expect(f.calls.filter((c) => c.includes("SWR"))).toHaveLength(2);
  });

  it("rejects uploads that aren't images or have bad keys", async () => {
    const store = new AssetStore(t.db, new Http(fakeFetch([]).fetch), dir(), clock);
    expect(await store.upload("icon", "x", Buffer.from("not an image"), "Owner")).toMatchObject({ ok: false });
    expect(await store.upload("icon", "../etc", await png(4, 4, { r: 0, g: 0, b: 0 }), "Owner")).toMatchObject({ ok: false });
  });
});
