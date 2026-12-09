import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { Canvas, rgb } from "../../src/render/canvas.js";
import { helloScreen } from "../../src/screens/hello.js";
import { createRegistry } from "../../src/screens/registry.js";
import type { ScreenType } from "../../src/screens/types.js";
import { startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R7.1–R7.4 and 005 R4.6: the service builds screens and pushes only what changed.

let upstreamCalls = 0;
let colour = rgb(0, 0, 255);
let cacheKey = "answer";

/** Test type: one data fetch through the shared cache, two screens. */
const counter: ScreenType = {
  id: "counter",
  title: "Counter",
  minFirmware: "0.1.0",
  settings: z.object({}),
  refreshMs: 3600_000,
  defaultEnabled: true,
  async build(ctx) {
    const value = await ctx.providers.cache.get("test-upstream", cacheKey, 60_000, async () => {
      upstreamCalls++;
      await new Promise((r) => setTimeout(r, 50));
      return 42;
    });
    const a = new Canvas();
    a.fillRect(0, 0, value, 4, colour);
    return [
      { id: "counter:0", ttlMs: 60_000, layers: [{ x: 0, y: 0, canvas: a }] },
      { id: "counter:1", ttlMs: 60_000, layers: [{ x: 0, y: 0, canvas: new Canvas() }] },
    ];
  },
};

const disabled: ScreenType = { ...counter, id: "disabled", defaultEnabled: false };

describe("screen push", () => {
  let t: TestDb;
  let s: Running;

  const pair = async (hwId: string) => {
    const d = new FakeDevice(s.wsUrl, hwId);
    await d.connect();
    d.hello();
    await s.gateway.claim((await d.waitFor("pair.code")).code, `Device ${hwId}`);
    await d.waitFor("hello.ok");
    return d;
  };

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { registry: createRegistry([helloScreen as ScreenType, counter, disabled]) });
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("pushes every enabled screen with its bitmap after the device comes online", async () => {
    const d = await pair("1000000000aa");
    await d.waitFor("playlist", (m) => m.ids.length === 3);
    expect(d.playlist).toEqual(["hello", "counter:0", "counter:1"]);
    expect(d.messages.filter((m) => m.type === "playlist")).toHaveLength(1); // one full sync
    const hello = await d.waitFor("screen.put", (m) => m.screen.id === "hello");
    expect(hello.screen).toMatchObject({ class: "normal", duration_ms: 10_000, layers: [{ w: 128, h: 64 }] });
    expect(hello.screen.expires_at).toBeGreaterThan(Date.now());
    // Pixels survive the trip: the counter bar is 42 px of blue on row 0.
    await d.waitFor("screen.put", (m) => m.screen.id === "counter:0");
    const px = d.pixels("counter:0");
    expect(px[41]).toBe(rgb(0, 0, 255));
    expect(px[42]).toBe(0);
    // Disabled types are never sent (R7.2).
    expect(d.messages.some((m) => m.type === "screen.put" && m.screen.id === "disabled:0")).toBe(false);
    d.close();
  });

  it("does not resend unchanged screens, but sends the ones that changed (R7.3)", async () => {
    const d = await pair("1000000000bb");
    await d.waitFor("playlist", (m) => m.ids.length === 3);
    const puts = () => d.messages.filter((m) => m.type === "screen.put").map((m) => m.screen.id);
    const before = puts().length;

    await s.pusher.refresh(deviceIdOf(d));
    expect(puts().length).toBe(before);

    colour = rgb(255, 0, 0);
    await s.pusher.refresh(deviceIdOf(d));
    await d.waitFor("screen.put", (m) => m.screen.id === "counter:0" && puts().filter((i) => i === "counter:0").length === 2);
    expect(puts().slice(before)).toEqual(["counter:0"]);
    expect(d.pixels("counter:0")[0]).toBe(rgb(255, 0, 0));
    d.close();
  });

  it("shares one upstream call between devices (R7.4)", async () => {
    upstreamCalls = 0;
    cacheKey = "fresh-key"; // nothing cached yet: both devices build at the same moment
    const a = new FakeDevice(s.wsUrl, "1000000000cc");
    const b = new FakeDevice(s.wsUrl, "1000000000dd");
    await Promise.all([a.connect(), b.connect()]);
    a.hello();
    b.hello();
    const [ca, cb] = await Promise.all([a.waitFor("pair.code"), b.waitFor("pair.code")]);
    await Promise.all([s.gateway.claim(ca.code, "A"), s.gateway.claim(cb.code, "B")]);
    await Promise.all([a.waitFor("playlist"), b.waitFor("playlist")]);
    expect(upstreamCalls).toBe(1);
    a.close();
    b.close();
  });
});

function deviceIdOf(d: FakeDevice): string {
  const ok = d.messages.find((m) => m.type === "hello.ok");
  if (!ok || ok.type !== "hello.ok") throw new Error("device not online");
  return ok.device_id;
}
