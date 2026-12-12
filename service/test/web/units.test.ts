import { describe, expect, it } from "vitest";
import { html, raw } from "../../src/web/html.js";
import { FailureLimiter, WindowLimiter } from "../../src/web/rateLimit.js";
import { localTime } from "../../src/web/views.js";

describe("html templates", () => {
  it("escapes interpolated values by default", () => {
    const name = `<script>alert("x")</script>`;
    expect(html`<p>${name}</p>`.value).toBe("<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>");
  });

  it("keeps nested templates and raw markup, drops null/false", () => {
    const items = ["a", "<b>"].map((i) => html`<li>${i}</li>`);
    expect(html`<ul>${items}${null}${false}${raw("<hr>")}</ul>`.value).toBe("<ul><li>a</li><li>&lt;b&gt;</li><hr></ul>");
  });
});

// 007 NFR3
describe("FailureLimiter", () => {
  it("keeps memory bounded under a flood of addresses, without freeing a locked one (security review)", () => {
    let now = 0;
    const limiter = new FailureLimiter(() => now, 5, 60_000, 3600_000, 100);
    for (let i = 0; i < 5; i++) limiter.fail("attacker");
    now = 1_000;
    for (let i = 0; i < 1000; i++) limiter.fail(`10.0.${i >> 8}.${i & 255}`);
    expect((limiter as unknown as { entries: Map<string, unknown> }).entries.size).toBeLessThanOrEqual(100);
    expect(limiter.retryAfter("attacker")).toBe(59_000);
  });

  it("locks after 5 failures in a minute, doubling each lockout", () => {
    let now = 0;
    const l = new FailureLimiter(() => now);
    for (let i = 0; i < 4; i++) l.fail("ip");
    expect(l.retryAfter("ip")).toBe(0);
    l.fail("ip");
    expect(l.retryAfter("ip")).toBe(60_000);
    now += 60_000;
    expect(l.retryAfter("ip")).toBe(0);
    for (let i = 0; i < 5; i++) l.fail("ip");
    expect(l.retryAfter("ip")).toBe(120_000);
  });

  it("forgets failures older than a minute and resets on success", () => {
    let now = 0;
    const l = new FailureLimiter(() => now);
    for (let i = 0; i < 4; i++) l.fail("ip");
    now += 61_000;
    l.fail("ip");
    expect(l.retryAfter("ip")).toBe(0);
    l.succeed("ip");
    for (let i = 0; i < 4; i++) l.fail("ip");
    expect(l.retryAfter("ip")).toBe(0);
  });
});

// 010 NFR2
describe("WindowLimiter", () => {
  const HOUR = 3600_000;

  it("NFR2: allows 5 sign-in link requests per address per hour", () => {
    let now = 0;
    const perAddress = new WindowLimiter(5, () => now);
    for (let i = 0; i < 5; i++) {
      expect(perAddress.take("alice@example.com")).toBe(true);
      now += 60_000;
    }
    expect(perAddress.take("alice@example.com")).toBe(false);
    expect(perAddress.retryAfter("alice@example.com")).toBe(HOUR - 5 * 60_000);
    expect(perAddress.take("bob@example.com")).toBe(true); // other keys unaffected
  });

  it("NFR2: allows 20 sign-in link requests per IP per hour", () => {
    let now = 0;
    const perIp = new WindowLimiter(20, () => now);
    for (let i = 0; i < 20; i++) expect(perIp.take("203.0.113.7")).toBe(true);
    expect(perIp.take("203.0.113.7")).toBe(false);
    expect(perIp.retryAfter("203.0.113.7")).toBe(HOUR);
    now = HOUR;
    expect(perIp.take("203.0.113.7")).toBe(true);
  });

  it("NFR2: the window slides: each hit frees up one hour after it was made", () => {
    let now = 0;
    const l = new WindowLimiter(5, () => now);
    const times = [0, 10, 20, 30, 40].map((m) => m * 60_000);
    for (const t of times) {
      now = t;
      expect(l.take("k")).toBe(true);
    }
    now = 50 * 60_000;
    expect(l.take("k")).toBe(false); // refused, not recorded
    expect(l.retryAfter("k")).toBe(10 * 60_000);
    now = HOUR - 1;
    expect(l.take("k")).toBe(false);
    now = HOUR; // the 0-minute hit has left the window
    expect(l.take("k")).toBe(true);
    expect(l.take("k")).toBe(false);
    now = HOUR + 10 * 60_000; // the 10-minute hit has left too
    expect(l.retryAfter("k")).toBe(0);
  });

  it("NFR2: hit() records without asking, so both limits can be checked before either is counted", () => {
    const now = 0;
    const l = new WindowLimiter(2, () => now);
    l.hit("k");
    expect(l.retryAfter("k")).toBe(0);
    l.hit("k");
    expect(l.retryAfter("k")).toBe(HOUR);
  });

  it("NFR2: keeps memory bounded under a flood of keys, without freeing a limited one", () => {
    let now = 0;
    const l = new WindowLimiter(5, () => now, HOUR, 100);
    for (let i = 0; i < 5; i++) l.take("attacker@example.com");
    now = 1_000;
    for (let i = 0; i < 1000; i++) l.take(`10.0.${i >> 8}.${i & 255}`);
    expect((l as unknown as { entries: Map<string, unknown> }).entries.size).toBeLessThanOrEqual(100);
    expect(l.retryAfter("attacker@example.com")).toBe(HOUR - 1_000);
  });

  it("NFR2: forgets keys whose hits have all left the window", () => {
    let now = 0;
    const l = new WindowLimiter(5, () => now, HOUR, 10);
    for (let i = 0; i < 10; i++) l.take(`old${i}`);
    now = HOUR;
    l.take("new");
    const entries = (l as unknown as { entries: Map<string, unknown> }).entries;
    expect([...entries.keys()]).toEqual(["new"]);
  });
});

describe("localTime", () => {
  it("shows times in the device's time zone, summer and winter (007 design)", () => {
    expect(localTime(new Date("2026-12-10T19:44:38Z"), "Europe/Brussels")).toBe("2026-12-10 20:44:38");
    expect(localTime(new Date("2026-07-01T10:00:00Z"), "Europe/Brussels", false)).toBe("2026-07-01 12:00");
    expect(localTime(new Date("2026-12-10T19:44:38Z"), "America/New_York")).toBe("2026-12-10 14:44:38");
  });
});
