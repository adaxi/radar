import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistry } from "../../src/screens/registry.js";
import { helloOn } from "../context.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateSigningKey, signImage } from "../../src/firmware/signature.js";
import { signInAs, startDb, startServer, stopDb, testConfig, type Running, type TestDb } from "../helpers.js";

// 009 R1–R4 in a real browser.
// Reads the emulator's test hook (src/emulator/main.ts).
const emu = <T>(page: Page, fn: string) => page.evaluate<T>(`window.__radarEmu.${fn}`);

/** Any lit pixel in the rectangle — i.e. something is drawn there. */
const litIn = (page: Page, x0: number, y0: number, x1: number, y1: number) =>
  page.evaluate<boolean>(
    `(() => { for (let x = ${x0}; x < ${x1}; x++) for (let y = ${y0}; y < ${y1}; y++) if (window.__radarEmu.pixel(x, y)) return true; return false; })()`,
  );

describe("browser emulator", () => {
  let t: TestDb;
  let s: Running;
  let browser: Browser;

  const signedIn = async (): Promise<BrowserContext> => {
    const ctx = await browser.newContext({ baseURL: s.baseUrl });
    await ctx.addCookies([{ name: "radar_session", value: (await signInAs(t.db)).token, url: s.baseUrl }]);
    return ctx;
  };

  const openEmulator = async (ctx: BrowserContext) => {
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/emulator");
    await expect.poll(() => emu<string | undefined>(page, "pairCode()"), { timeout: 10_000 }).toMatch(/^[A-Z0-9]{6}$/);
    return { page, errors };
  };

  beforeAll(async () => {
    t = await startDb();
    // Emulator mechanics only: a single, known screen.
    s = await startServer(t.db, { registry: createRegistry([helloOn]) });
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
    await s?.app.close();
    await stopDb(t);
  });

  it("is admin only (R4.1)", async () => {
    const ctx = await browser.newContext({ baseURL: s.baseUrl });
    const page = await ctx.newPage();
    await page.goto("/emulator");
    expect(page.url()).toContain("/signin");
    await ctx.close();
  });

  it("pairs like a device, draws the hello screen, and comes back as the same device after a reload (R1.1–R1.3, R2)", async () => {
    const ctx = await signedIn();
    const { page, errors } = await openEmulator(ctx);
    const code = (await emu<string>(page, "pairCode()"))!;
    // The pairing code is drawn on the panel itself (R2.5).
    await expect.poll(() => litIn(page, 0, 36, 128, 50)).toBe(true);

    const id = await s.gateway.claim(code, "Emulator");
    expect(id).toMatch(/^dev_/);
    await expect.poll(() => emu<string>(page, "connection()")).toBe("online");
    await expect.poll(() => emu<string | null>(page, "current()")).toBe("hello");
    // The hello screen's "radar" title sits at rows 12–25 (see the golden in test/render).
    await expect.poll(() => litIn(page, 30, 12, 98, 26)).toBe(true);
    expect(s.gateway.connected(id!)?.fw).toMatch(/^emulator-/);

    // Stands alone in its own tab: no site header, no way back to the device list (009).
    expect(await page.locator("header.top").count()).toBe(0);
    expect(await page.getByRole("link", { name: "← Devices" }).count()).toBe(0);

    const hw = await emu<string>(page, "hwId()");
    await page.reload();
    await expect.poll(() => emu<string | undefined>(page, "deviceId()")).toBe(id);
    expect(await emu<string>(page, "hwId()")).toBe(hw);
    expect(errors).toEqual([]);

    // Forget pairing → a new device with a new code (R1.4).
    await page.getByRole("button", { name: "Forget pairing" }).click();
    await expect.poll(() => emu<string>(page, "connection()")).toBe("pairing");
    expect(await emu<string>(page, "hwId()")).not.toBe(hw);
    await ctx.close();
  });

  it("answers remote commands and feeds the live preview (007 R5.3, R6.1)", async () => {
    const ctx = await signedIn();
    const { page } = await openEmulator(ctx);
    const id = (await s.gateway.claim((await emu<string>(page, "pairCode()"))!, "Previewed"))!;
    await expect.poll(() => emu<string | null>(page, "current()")).toBe("hello");

    // A status report arrives right after connecting; "Refresh" asks for a fresh one.
    await expect.poll(async () => (await s.health.status(id))?.status.fw).toMatch(/^emulator-/);
    await s.commands.send(id, "status_now", {}, "Owner");
    await expect.poll(async () => (await s.health.status(id))?.status.screen).toBe("hello");
    const cmd = await s.commands.send(id, "test_pattern", {}, "Owner");
    await expect.poll(async () => (await s.commands.get(cmd))?.state).toBe("done");
    await expect.poll(() => emu<number>(page, "pixel(1, 30)")).toBe(0xffff); // white bar on the left

    await ctx.close();
  });

  it("shows setup mode on command and when BOOT is held (005 R1.2, R3.5)", async () => {
    const ctx = await signedIn();
    const { page } = await openEmulator(ctx);
    const id = (await s.gateway.claim((await emu<string>(page, "pairCode()"))!, "Setup"))!;
    await expect.poll(() => emu<string | null>(page, "current()")).toBe("hello");

    // Setup mode shows what the panel would (005 R1.2); no real access point.
    const setup = await s.commands.send(id, "setup_mode", {}, "Owner");
    await expect.poll(async () => (await s.commands.get(setup))?.state).toBe("done");
    expect(await emu<{ apName: string; password: string }>(page, "setup()")).toMatchObject({
      apName: expect.stringMatching(/^radar-[0-9A-F]{4}$/),
      password: expect.stringMatching(/^\d{8}$/),
    });
    await expect.poll(() => litIn(page, 67, 3, 100, 11)).toBe(true); // "Wi-Fi" in the text column
    // A real QR, laid out like the firmware's: version 3 (29 modules) at 2× with a 3 px lit margin.
    expect(await emu<{ qrSize: number }>(page, "setup()")).toMatchObject({ qrSize: 29 });
    const QR_LIGHT = ((170 & 0xf8) << 8) | ((170 & 0xfc) << 3) | (170 >> 3);
    await expect.poll(() => emu<number>(page, "pixel(2, 2)")).toBe(QR_LIGHT); // margin
    await expect.poll(() => emu<number>(page, "pixel(3, 3)")).toBe(0); // top-left finder pattern, dark
    expect(await emu<number>(page, "pixel(5, 5)")).toBe(QR_LIGHT); // its light ring
    await page.getByRole("button", { name: "Leave setup mode" }).click();
    expect(await emu(page, "setup()")).toBeUndefined();

    // Holding BOOT: countdown after 2 s, setup mode at 5 s (005 R3.5).
    await page.getByRole("button", { name: "Hold BOOT" }).hover();
    await page.mouse.down();
    await page.waitForTimeout(2600);
    await expect.poll(() => litIn(page, 55, 18, 73, 42)).toBe(true); // the big countdown digit
    await page.waitForTimeout(2700);
    await page.mouse.up();
    await expect.poll(() => emu(page, "setup()")).toBeDefined();
    await ctx.close();
  });

  it("installs a firmware update: real download and checksum, progress, reboot into the new version (008 R1.3–R1.5)", async () => {
    const image = Buffer.alloc(80_000, 7);
    const key = generateSigningKey();
    const dataDir = mkdtempSync(join(tmpdir(), "radar-emu-fw-"));
    const fw = await startServer(t.db, {
      config: testConfig({ dataDir, firmwarePublicKey: key.publicKey }),
      registry: createRegistry([helloOn]),
    });
    expect((await fw.firmware.upload({ version: "0.3.0", notes: "", image, signature: signImage(image, key.privatePem), uploadedBy: "Owner" })).ok).toBe(true);
    const ctx = await browser.newContext({ baseURL: fw.baseUrl });
    await ctx.addCookies([{ name: "radar_session", value: (await signInAs(t.db)).token, url: fw.baseUrl }]);
    const page = await ctx.newPage();
    await page.goto("/emulator");
    await expect.poll(() => emu<string | undefined>(page, "pairCode()"), { timeout: 10_000 }).toMatch(/^[A-Z0-9]{6}$/);
    const id = (await fw.gateway.claim((await emu<string>(page, "pairCode()"))!, "Updater"))!;
    await expect.poll(() => emu<string>(page, "connection()")).toBe("online");

    const device = await t.db.selectFrom("devices").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
    expect((await fw.rollout.setTarget(device, "0.3.0", true)).ok).toBe(true);
    await expect
      .poll(async () => (await t.db.selectFrom("devices").select("fw_state").where("id", "=", id).executeTakeFirst())?.fw_state, { timeout: 15_000 })
      .toBe("installed");
    expect(fw.gateway.connected(id)?.fw).toBe("emulator-0.3.0");
    await ctx.close();
    await fw.app.close();
  });

  it("controls: next, go offline / reconnect; two profiles are two devices (R1.5, R3.2)", async () => {
    const a = await signedIn();
    const b = await signedIn();
    const ea = await openEmulator(a);
    const eb = await openEmulator(b);
    expect(await emu<string>(ea.page, "hwId()")).not.toBe(await emu<string>(eb.page, "hwId()"));
    const ida = (await s.gateway.claim((await emu<string>(ea.page, "pairCode()"))!, "A"))!;
    await s.gateway.claim((await emu<string>(eb.page, "pairCode()"))!, "B");
    await expect.poll(() => emu<string>(ea.page, "connection()")).toBe("online");

    await ea.page.getByRole("button", { name: "Go offline" }).click();
    await expect.poll(() => s.gateway.isOnline(ida)).toBe(false);
    await expect.poll(() => emu<number>(ea.page, "pixel(127, 0)")).not.toBe(0); // offline dot (next frame)
    await ea.page.getByRole("button", { name: "Reconnect" }).click();
    await expect.poll(() => s.gateway.isOnline(ida)).toBe(true);

    await ea.page.getByRole("button", { name: "Next screen" }).click();
    expect(await emu<string | null>(ea.page, "current()")).toBe("hello"); // only one screen: stays
    await a.close();
    await b.close();
  });

  it("streams its log to the live log page: lines, Pause/Resume/Clear, dropped lines, offline and back (011 R2.1, R2.5–R2.7)", async () => {
    const ctx = await signedIn();
    const { page: device } = await openEmulator(ctx);
    const id = (await s.gateway.claim((await emu<string>(device, "pairCode()"))!, "Live"))!;
    await expect.poll(() => emu<string>(device, "connection()")).toBe("online");

    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`/d/${id}`);
    await page.getByRole("link", { name: "Live log" }).click(); // R2.1
    await page.waitForURL(`**/d/${id}/log/live`);
    const state = page.locator("#live-state");
    const lines = page.locator("#live-lines li");
    await expect.poll(() => state.textContent()).toBe("Live");

    // A line the device writes shows with its time, level and message within 2 s (R2.2, R2.5).
    await device.evaluate(`window.__radarEmu.note("radar emulator says hi", "w")`);
    const hi = lines.filter({ hasText: "radar emulator says hi" });
    await expect.poll(() => hi.count(), { timeout: 2000 }).toBe(1);
    expect(await hi.locator("b").textContent()).toBe("warning");
    expect(await hi.locator("time").textContent()).toMatch(/^\d\d:\d\d:\d\d\.\d{3}$/);

    // Pause holds new lines, Resume shows them, Clear empties the list (R2.5).
    await page.getByRole("button", { name: "Pause" }).click();
    await device.evaluate(`window.__radarEmu.note("while paused")`);
    await expect.poll(() => page.locator("#live-held").textContent()).toMatch(/[1-9]\d* new lines? waiting/);
    expect(await lines.filter({ hasText: "while paused" }).count()).toBe(0);
    await page.getByRole("button", { name: "Resume" }).click();
    expect(await lines.filter({ hasText: "while paused" }).count()).toBe(1);
    await page.getByRole("button", { name: "Clear" }).click();
    expect(await lines.count()).toBe(0);

    // More than 50 lines in a second: the excess is dropped and counted (R2.7).
    await device.evaluate(`(() => { for (let i = 0; i < 80; i++) window.__radarEmu.note("burst " + i); })()`);
    await expect.poll(() => page.locator("#live-dropped").textContent()).toMatch(/^\d+ lines dropped by the device/);
    expect(await lines.filter({ hasText: "burst" }).count()).toBeLessThanOrEqual(50);
    await page.waitForTimeout(1100); // the next second has room again

    // Offline, then back: the page says so and carries on without a reload (R2.6).
    await device.getByRole("button", { name: "Go offline" }).click();
    await expect.poll(() => state.textContent()).toMatch(/device is offline/);
    await device.getByRole("button", { name: "Reconnect" }).click();
    await expect.poll(() => state.textContent()).toBe("Live");
    await device.evaluate(`window.__radarEmu.note("back again")`);
    await expect.poll(() => lines.filter({ hasText: "back again" }).count()).toBe(1);
    expect(errors).toEqual([]);
    await ctx.close();
  });
});
