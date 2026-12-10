import { chromium, devices, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { ADMIN_SECRET, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R2.7: usable on a phone browser — the owner's and recipient's main flows at 390 px.
describe("phone browser smoke test", () => {
  let t: TestDb;
  let s: Running;
  let browser: Browser;

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db);
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
    await s?.app.close();
    await stopDb(t);
  });

  it("signs in, adds a device, changes a setting, and hands a secret to the recipient", async () => {
    const owner = await browser.newContext({ ...devices["iPhone 13"], baseURL: s.baseUrl });
    const page = await owner.newPage();
    // Runs in the browser; written as a string so the Node-only tsconfig needn't include DOM types.
    const noHorizontalScroll = () =>
      page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth");

    await page.goto("/");
    await page.getByLabel("Secret").fill(ADMIN_SECRET);
    await page.getByLabel("Your name").fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Devices");
    expect(await noHorizontalScroll()).toBe(true);

    const device = new FakeDevice(s.wsUrl, "300000000001");
    await device.connect();
    device.hello();
    const { code } = await device.waitFor("pair.code");

    await page.getByRole("link", { name: "Add device" }).click();
    await page.getByLabel("Pairing code").fill(code);
    await page.getByLabel("Name").fill("Living room");
    await page.getByRole("button", { name: "Link device" }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Living room");

    await page.getByRole("link", { name: "Settings", exact: true }).click();
    expect(await noHorizontalScroll()).toBe(true);
    await page.getByLabel("Brightness (%)").first().fill("40");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => page.locator(".banner[role=status]").textContent()).toContain("Saved and sent to the device.");
    expect((await device.waitFor("config", (m) => m.version === 1)).doc).toMatchObject({ brightness: 40 });

    await page.getByRole("link", { name: "← Living room" }).click();
    await page.getByRole("button", { name: "Create secret" }).click();
    const secret = (await page.locator(".secret code").textContent())!;
    expect(secret).toMatch(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){5}$/);

    // The recipient, on their own phone.
    const recipient = await browser.newContext({ ...devices["Pixel 7"], baseURL: s.baseUrl });
    const theirs = await recipient.newPage();
    await theirs.goto("/signin");
    await theirs.getByLabel("Secret").fill(secret);
    await theirs.getByLabel("Your name").fill("Sam");
    await theirs.getByRole("button", { name: "Sign in" }).click();
    await expect.poll(() => theirs.locator("h1").textContent()).toBe("Living room");
    expect(await theirs.getByRole("link", { name: "← Devices" }).count()).toBe(0);

    await owner.close();
    await recipient.close();
    device.close();
  });
});
