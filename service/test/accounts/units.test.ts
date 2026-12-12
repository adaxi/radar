import { describe, expect, it } from "vitest";
import { normaliseEmail } from "../../src/accounts/email.js";

// 010 R1.11
describe("normaliseEmail", () => {
  it("R1.11: trims spaces and lower-cases the whole address", () => {
    expect(normaliseEmail("  Alice.Smith+Radar@Example.COM \n")).toBe("alice.smith+radar@example.com");
    expect(normaliseEmail("BOB@sub.example.org")).toBe("bob@sub.example.org");
  });

  it("R1.11: keeps dots and +tags (no provider-specific rewriting)", () => {
    expect(normaliseEmail("a.b+c@gmail.com")).toBe("a.b+c@gmail.com");
  });

  it.each([
    "",
    "   ",
    "alice",
    "alice@",
    "@example.com",
    "alice@example",
    "alice@@example.com",
    "alice@exa@mple.com",
    "ali ce@example.com",
    "alice@exam ple.com",
    "alice@.example.com",
    "alice@example.com.",
    "alice@example..com",
    "alice\u0000@example.com",
    "alice@example.com\u0007x",
  ])("R1.11: rejects the invalid address %j", (input) => {
    expect(normaliseEmail(input)).toBeNull();
  });

  it("R1.11: accepts 254 characters and rejects 255", () => {
    const domain = "@example.com"; // 12 chars
    const ok = "a".repeat(254 - domain.length) + domain;
    expect(ok).toHaveLength(254);
    expect(normaliseEmail(ok)).toBe(ok);
    expect(normaliseEmail(`  ${ok.toUpperCase()}  `)).toBe(ok); // surrounding spaces don't count
    expect(normaliseEmail("a" + ok)).toBeNull();
  });
});
