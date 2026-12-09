import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { ADMIN_SECRET, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 R4.11, R4.12 in a real browser: edit the coin list in place, save once.
describe("settings: in-place list editing", () => {
  let t: TestDb;
  let s: Running;
  let browser: Browser;
  let deviceId: string;
  let device: FakeDevice;

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db);
    browser = await chromium.launch();
    device = new FakeDevice(s.wsUrl, "800000000001");
    await device.connect();
    device.hello();
    deviceId = (await s.gateway.claim((await device.waitFor("pair.code")).code, "Lists"))!;
  });
  afterAll(async () => {
    device?.close();
    await browser?.close();
    await s?.app.close();
    await stopDb(t);
  });

  it("adds, reorders and removes coins, then saves them all at once", async () => {
    const ctx = await browser.newContext({ baseURL: s.baseUrl, viewport: { width: 390, height: 844 } });
    await ctx.route("https://tile.openstreetmap.org/**", (r) => r.abort());
    const page = await ctx.newPage();
    await page.goto(`/signin?next=/d/${deviceId}/settings`);
    await page.getByLabel("Secret").fill(ADMIN_SECRET);
    await page.getByLabel("Your name").fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(`**/d/${deviceId}/settings`);

    const coins = page.locator('[data-list="screens.crypto.settings.coins"]');
    const values = async () => {
      const inputs = coins.locator(".list-row input");
      return Promise.all((await inputs.all()).map((i) => i.inputValue()));
    };
    expect(await values()).toEqual(["bitcoin", "ethereum", "solana"]); // no blank row once the script runs
    expect(await coins.getByText("Remove", { exact: true }).count()).toBe(0);

    // The coin list is offered as suggestions (R4.12).
    expect(await page.locator("#dl-coins option").count()).toBeGreaterThan(0);

    await coins.getByRole("button", { name: "+ Add coin" }).click();
    await page.keyboard.type("cardano");
    expect(await values()).toEqual(["bitcoin", "ethereum", "solana", "cardano"]);

    await coins.locator(".list-row").nth(3).getByRole("button", { name: "Move up" }).click();
    await coins.locator(".list-row").nth(2).getByRole("button", { name: "Move up" }).click();
    await coins.locator(".list-row").nth(0).getByRole("button", { name: "Remove" }).click();
    expect(await values()).toEqual(["cardano", "ethereum", "solana"]);
    // Names follow the order on screen.
    expect(await coins.locator(".list-row input").nth(1).getAttribute("name")).toBe("screens.crypto.settings.coins.1.id");

    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL("**saved=1");
    const saved = (await s.settings.current(deviceId)).doc.screens.crypto?.settings as { coins: { id: string }[] };
    expect(saved.coins.map((c) => c.id)).toEqual(["cardano", "ethereum", "solana"]);
    await ctx.close();
  });

  it("orders screens by drag and drop or ↑ ↓, switches them in or out, one Save (R4.13)", async () => {
    const ctx = await browser.newContext({ baseURL: s.baseUrl, viewport: { width: 390, height: 844 } });
    await ctx.route("https://tile.openstreetmap.org/**", (r) => r.abort());
    const page = await ctx.newPage();
    await page.goto(`/signin?next=/d/${deviceId}/settings`);
    await page.getByLabel("Secret").fill(ADMIN_SECRET);
    await page.getByLabel("Your name").fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(`**/d/${deviceId}/settings`);

    const order = page.locator('[data-order="screens"]');
    const ids = () => order.locator(".order-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-id")));
    expect(await ids()).toEqual(["flights", "followed", "weather", "crypto", "hello"]);

    // Drag weather (3rd) above flights (1st) by its handle.
    await order.evaluate((el) => el.scrollIntoView({ block: "center" })); // all rows on screen
    const handle = (await order.locator('[data-id="weather"] .drag-handle').boundingBox())!;
    const target = (await order.locator('[data-id="flights"]').boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, target.y + 2, { steps: 12 });
    await page.mouse.up();
    expect(await ids()).toEqual(["weather", "flights", "followed", "crypto", "hello"]);

    // Keyboard alternative: move hello up once; switch crypto off.
    await page.getByRole("button", { name: "Move Hello (test screen) up" }).click();
    await page.getByLabel("Crypto prices", { exact: true }).uncheck();
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL("**saved=1");

    const doc = (await s.settings.current(deviceId)).doc;
    const byPosition = Object.entries(doc.screens).sort((a, b) => a[1].position - b[1].position).map(([id]) => id);
    expect(byPosition).toEqual(["weather", "flights", "followed", "hello", "crypto"]);
    expect(doc.screens.crypto?.enabled).toBe(false);
    expect(doc.screens.weather?.enabled).toBe(true);
    await ctx.close();
  });
});
