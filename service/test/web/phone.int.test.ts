import { chromium, devices, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { CapturingMailer } from "../../src/mail/mailer.js";
import { ADMIN_EMAIL, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R2.7: usable on a phone browser — the owner's main flow at 390 px, signing in with
// the emailed link (010 R1). Sharing on a phone is added with 010 T8/T11.
describe("phone browser smoke test", () => {
  let t: TestDb;
  let s: Running;
  let browser: Browser;
  const mailer = new CapturingMailer();

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { mailer });
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
    await s?.app.close();
    await stopDb(t);
  });

  it("signs in with the emailed link, names the account, adds a device and changes a setting", async () => {
    const owner = await browser.newContext({ ...devices["iPhone 13"], baseURL: s.baseUrl });
    const page = await owner.newPage();
    // Runs in the browser; written as a string so the Node-only tsconfig needn't include DOM types.
    const noHorizontalScroll = () =>
      page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth");

    await page.goto("/");
    await page.getByLabel("Email address").fill(ADMIN_EMAIL);
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Check your email");
    expect(await noHorizontalScroll()).toBe(true);
    const link = /https?:\/\/\S+\/signin\/link\?t=\S+/.exec(mailer.last()!.text)![0].replace(/^https?:\/\/[^/]+/, "");
    await page.goto(link);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByLabel("Your name").fill("Owner");
    await page.getByRole("button", { name: "Continue" }).click();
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

    await owner.close();
    device.close();
  });
});
