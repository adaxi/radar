import { chromium, devices, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { CapturingMailer } from "../../src/mail/mailer.js";
import { ADMIN_EMAIL, startDb, startServer, stopDb, type Running, type TestDb } from "../helpers.js";

// 007 NFR6 (was R2.7): usable on a phone browser. The owner's main flow at 375 px, the
// narrowest common phone width, signing in with the emailed link (010 R1.1), sharing a
// device (010 R9), the account page (010 R2.2) and the admin pages (010 R6.1, R7.1).
// Every page is checked for horizontal scroll.

// A long address, like a household member's real one, to catch text that doesn't wrap.
const LONG_EMAIL = "household.member.with.a-long-name@example-household-domain.com";

/** Runs in the browser; a string so the Node-only tsconfig needn't include DOM types. */
async function overflow(page: Page): Promise<string | null> {
  return page.evaluate<string | null>(`(() => {
    const d = document.documentElement;
    if (d.scrollWidth <= d.clientWidth) return null;
    const wide = [...document.querySelectorAll("body *")]
      .filter((e) => e.getBoundingClientRect().right > d.clientWidth + 0.5)
      .filter((e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { if (getComputedStyle(a).overflowX !== "visible") return false; } return true; })
      .map((e) => e.tagName.toLowerCase() + (e.className ? "." + String(e.className).split(" ").join(".") : "") + (e.getAttribute("name") ? "[name=" + e.getAttribute("name") + "]" : "") + (e.getAttribute("type") ? "[type=" + e.getAttribute("type") + "]" : ""));
    return location.pathname + ": scrollWidth " + d.scrollWidth + " > clientWidth " + d.clientWidth + " (" + wide.slice(0, 5).join(", ") + ")";
  })()`);
}

describe("phone browser at 375 px (007 NFR6)", () => {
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

  it("007 NFR6, 010 R1.1: signs in with the emailed link, names the account, adds, changes and shares a device, opens the account and admin pages, none scroll sideways", async () => {
    const owner = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 375, height: 812 }, baseURL: s.baseUrl });
    const page = await owner.newPage();
    const noHorizontalScroll = async () => expect(await overflow(page)).toBeNull();

    // Sign-in page and "check your email" (010 R1.1).
    await page.goto("/");
    expect(await page.evaluate<number>("window.innerWidth")).toBe(375);
    await expect.poll(() => page.locator("h1").textContent()).toBe("Sign in");
    await noHorizontalScroll();
    await page.getByLabel("Email address").fill(ADMIN_EMAIL);
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Check your email");
    await noHorizontalScroll();

    // The link page and the welcome name.
    const link = /https?:\/\/\S+\/signin\/link\?t=\S+/.exec(mailer.last()!.text)![0].replace(/^https?:\/\/[^/]+/, "");
    await page.goto(link);
    await noHorizontalScroll();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect.poll(() => page.getByLabel("Your name").count()).toBe(1);
    await noHorizontalScroll();
    await page.getByLabel("Your name").fill("Owner");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Devices");
    await noHorizontalScroll();

    // Add a device and change a setting.
    const device = new FakeDevice(s.wsUrl, "300000000001");
    await device.connect();
    device.hello();
    const { code } = await device.waitFor("pair.code");

    await page.getByRole("link", { name: "Add device" }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Add device");
    await noHorizontalScroll();
    await page.getByLabel("Pairing code").fill(code);
    await page.getByLabel("Name").fill("Living room");
    await page.getByRole("button", { name: "Link device" }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Living room");
    const devicePath = new URL(page.url()).pathname;

    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Settings");
    await noHorizontalScroll();
    await page.getByLabel("Brightness (%)").first().fill("40");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => page.locator(".banner[role=status]").textContent()).toContain("Saved and sent to the device.");
    expect((await device.waitFor("config", (m) => m.version === 1)).doc).toMatchObject({ brightness: 40 });

    // Share it from the device page's Sharing section (010 R9.1, R9.2).
    await page.goto(devicePath);
    await page.getByLabel("Share with").fill(LONG_EMAIL);
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect.poll(() => page.locator("#sharing .banner[role=status]").textContent()).toContain(`Shared with ${LONG_EMAIL}.`);
    await expect.poll(() => page.locator("#sharing .shares li").count()).toBe(1);
    await noHorizontalScroll();
    await page.goto(`${devicePath}/history`);
    await expect.poll(() => page.locator("h1").textContent()).toBe("History");
    await noHorizontalScroll();

    // The account page (010 R2.2).
    await page.getByRole("link", { name: "Account", exact: true }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Account");
    await noHorizontalScroll();

    // The admin pages (010 R6.1, R6.2, R7.1).
    await page.goto("/admin/accounts");
    await expect.poll(() => page.locator("h1").textContent()).toBe("Accounts");
    await noHorizontalScroll();
    await page.getByRole("link", { name: ADMIN_EMAIL }).click();
    await expect.poll(() => page.locator("h1").textContent()).toBe("Owner");
    await noHorizontalScroll();
    await page.goto("/admin/devices");
    await expect.poll(() => page.locator("h1").textContent()).toBe("All devices");
    await expect.poll(() => page.locator(".admin-device").textContent()).toContain(LONG_EMAIL);
    await noHorizontalScroll();

    await owner.close();
    device.close();
  });
});
