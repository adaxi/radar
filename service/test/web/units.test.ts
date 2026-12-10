import { describe, expect, it } from "vitest";
import { html, raw } from "../../src/web/html.js";
import { FailureLimiter } from "../../src/web/rateLimit.js";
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

describe("localTime", () => {
  it("shows times in the device's time zone, summer and winter (007 design)", () => {
    expect(localTime(new Date("2026-12-10T19:44:38Z"), "Europe/Brussels")).toBe("2026-12-10 20:44:38");
    expect(localTime(new Date("2026-07-01T10:00:00Z"), "Europe/Brussels", false)).toBe("2026-07-01 12:00");
    expect(localTime(new Date("2026-12-10T19:44:38Z"), "America/New_York")).toBe("2026-12-10 14:44:38");
  });
});
