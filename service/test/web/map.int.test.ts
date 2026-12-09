import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { ADMIN_SECRET, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R4.8–R4.10 in a real browser. Map tiles are always blocked here: the tests must not
// depend on openstreetmap.org, and R4.10 says the form works without them anyway.
describe("settings: time zone dropdown and map picker", () => {
  let t: TestDb;
  let s: Running;
  let browser: Browser;
  let deviceId: string;
  let device: FakeDevice;

  const settingsPage = async (blockLeaflet = false): Promise<Page> => {
    const ctx = await browser.newContext({ baseURL: s.baseUrl, viewport: { width: 390, height: 844 } });
    await ctx.route("https://tile.openstreetmap.org/**", (r) => r.abort());
    if (blockLeaflet) await ctx.route("**/static/leaflet.js*", (r) => r.abort());
    const page = await ctx.newPage();
    await page.goto(`/signin?next=/d/${deviceId}/settings`);
    await page.getByLabel("Secret").fill(ADMIN_SECRET);
    await page.getByLabel("Your name").fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(`**/d/${deviceId}/settings`);
    return page;
  };

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db);
    browser = await chromium.launch();
    device = new FakeDevice(s.wsUrl, "400000000001");
    await device.connect();
    device.hello();
    deviceId = (await s.gateway.claim((await device.waitFor("pair.code")).code, "Map test"))!;
  });
  afterAll(async () => {
    device?.close();
    await browser?.close();
    await s?.app.close();
    await stopDb(t);
  });

  it("chooses the time zone from the dropdown and saves it (R4.8)", async () => {
    const page = await settingsPage();
    const tz = page.getByLabel("Time zone");
    expect(await tz.inputValue()).toBe("Europe/Brussels");
    await tz.selectOption("America/New_York");
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL("**saved=1");
    expect((await device.waitFor("config", (m) => m.doc.timezone === "America/New_York")).doc.timezone).toBe(
      "America/New_York",
    );
    await page.context().close();
  });

  it("clicking the map sets latitude/longitude; typing moves the marker (R4.9)", async () => {
    const page = await settingsPage();
    const map = page.locator(".map");
    await expect.poll(() => map.isVisible()).toBe(true);
    const lat = page.getByLabel("Latitude");
    const lon = page.getByLabel("Longitude");
    const before = [await lat.inputValue(), await lon.inputValue()];

    const box = (await map.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.25);
    await expect.poll(async () => [await lat.inputValue(), await lon.inputValue()]).not.toEqual(before);
    expect(Number(await lat.inputValue())).toBeGreaterThan(Number(before[0]));
    expect(Number(await lon.inputValue())).toBeGreaterThan(Number(before[1]));

    const pin = page.locator(".map-pin");
    const pinBefore = (await pin.boundingBox())!;
    await lat.fill("51.2");
    await lat.dispatchEvent("change");
    await expect.poll(async () => (await pin.boundingBox())?.y).not.toBe(pinBefore.y);

    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL("**saved=1");
    expect((await s.settings.current(deviceId)).doc.general.location.lat).toBe(51.2);
    await page.context().close();
  });

  it("still works with plain inputs when the map can't load (R4.10)", async () => {
    const page = await settingsPage(true);
    expect(await page.locator(".map").isVisible()).toBe(false);
    await page.getByLabel("Latitude").fill("50.5");
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL("**saved=1");
    expect((await s.settings.current(deviceId)).doc.general.location.lat).toBe(50.5);
    await page.context().close();
  });
});
