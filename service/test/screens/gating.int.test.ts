import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { blockedReason, versionAtLeast } from "../../src/screens/gating.js";
import { helloScreen } from "../../src/screens/hello.js";
import { createRegistry } from "../../src/screens/registry.js";
import type { ScreenType } from "../../src/screens/types.js";
import { helloOn } from "../context.js";
import { ADMIN_SECRET, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 008 R4.1–R4.4: screen types are service-side; the firmware gates only what it can't show.
const future: ScreenType = { ...(helloScreen as ScreenType), id: "future", title: "Future screen", minFirmware: "9.0.0" };
const fancy: ScreenType = { ...(helloScreen as ScreenType), id: "fancy", title: "Fancy screen", requiresCaps: ["fade"] };
const broken: ScreenType = {
  ...(helloScreen as ScreenType),
  id: "broken",
  title: "Broken",
  build: async () => {
    throw new Error("data source down");
  },
};

describe("versions", () => {
  it("compares firmware versions, ignoring prefixes", () => {
    expect(versionAtLeast("0.1.0", "0.1.0")).toBe(true);
    expect(versionAtLeast("emulator-0.2.1", "0.2.0")).toBe(true);
    expect(versionAtLeast("0.9.9", "1.0.0")).toBe(false);
    expect(blockedReason(future, "0.1.0")).toMatch(/Needs firmware 9\.0\.0/);
    expect(blockedReason(fancy, "0.1.0", ["scroll"])).toMatch(/fade/);
    expect(blockedReason(fancy, "0.1.0", ["fade"])).toBeUndefined();
  });
});

describe("screen-type gating (008 R4)", () => {
  let t: TestDb;
  let s: Running;
  let admin: string;
  const origin = "http://localhost:80";

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { registry: createRegistry([helloOn, future, fancy, broken]) });
    const res = await s.app.inject({
      method: "POST",
      url: "/signin",
      payload: new URLSearchParams({ secret: ADMIN_SECRET, name: "Owner" }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
    });
    admin = `radar_session=${res.cookies.find((c) => c.name === "radar_session")!.value}`;
  });
  afterAll(async () => {
    await s?.app.close();
    await stopDb(t);
  });

  it("never sends a type the firmware can't show; a failing type doesn't affect others", async () => {
    const d = new FakeDevice(s.wsUrl, "600000000001", "0.1.0");
    await d.connect();
    d.hello(["scroll"]);
    const id = (await s.gateway.claim((await d.waitFor("pair.code")).code, "Old firmware"))!;
    const playlist = await d.waitFor("playlist");
    expect(playlist.ids).toEqual(["hello"]);
    expect(d.messages.filter((m) => m.type === "screen.put").map((m) => m.screen.id)).toEqual(["hello"]);

    const page = await s.app.inject({ url: `/d/${id}/settings`, headers: { cookie: admin } });
    expect(page.body).toContain("<h2>Future screen</h2>");
    expect(page.body).toContain("Needs firmware 9.0.0 or newer (this device runs 0.1.0).");
    expect(page.body).toContain("can&#39;t do: fade");
    d.close();
  });
});
