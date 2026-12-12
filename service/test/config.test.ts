import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const valid = {
  RADAR_DB_URL: "mysql://radar:pw@mysql:3306/radar",
  RADAR_PUBLIC_URL: "https://radar.example.com/",
  RADAR_ADMIN_EMAILS: "owner@example.com",
  RADAR_SCW_SECRET_KEY: "scw-secret",
  RADAR_SCW_PROJECT_ID: "11111111-2222-3333-4444-555555555555",
  RADAR_MAIL_FROM: "radar <radar@example.com>",
  RADAR_TURNSTILE_SITE_KEY: "site-key",
  RADAR_TURNSTILE_SECRET: "turnstile-secret",
};

// 007 R1.2 — configured through environment variables.
describe("loadConfig", () => {
  it("applies defaults and normalises the public URL", () => {
    const c = loadConfig(valid);
    expect(c).toMatchObject({
      publicUrl: "https://radar.example.com",
      dataDir: "/data",
      port: 8080,
      logLevel: "info",
      coingeckoKey: undefined,
    });
  });

  // 010 R3.2, R8.5: admins are named by address; the admin secret is gone.
  it("reads RADAR_ADMIN_EMAILS, normalised, and refuses an invalid or empty list (R3.2)", () => {
    expect(loadConfig({ ...valid, RADAR_ADMIN_EMAILS: " Owner@Example.com , second@example.org,owner@example.com" }).adminEmails).toEqual([
      "owner@example.com",
      "second@example.org",
    ]);
    expect(() => loadConfig({ ...valid, RADAR_ADMIN_EMAILS: "owner@example.com, not-an-address" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...valid, RADAR_ADMIN_EMAILS: "owner@example.com, not-an-address" })).toThrow(/RADAR_ADMIN_EMAILS/);
    expect(() => loadConfig({ ...valid, RADAR_ADMIN_EMAILS: " , " })).toThrow(/RADAR_ADMIN_EMAILS/);
    expect(() => loadConfig({ ...valid, RADAR_ADMIN_EMAILS: undefined })).toThrow(/RADAR_ADMIN_EMAILS/);
  });

  it("no longer reads RADAR_ADMIN_SECRET; an old .env still starts (R8.5)", () => {
    const c = loadConfig({ ...valid, RADAR_ADMIN_SECRET: "x".repeat(32) });
    expect(c).not.toHaveProperty("adminSecret");
  });

  it("rejects a non-mysql database URL", () => {
    expect(() => loadConfig({ ...valid, RADAR_DB_URL: "postgres://x@y/z" })).toThrow(/RADAR_DB_URL/);
  });

  it("lists every missing variable", () => {
    expect(() => loadConfig({})).toThrow(/RADAR_DB_URL[\s\S]*RADAR_PUBLIC_URL[\s\S]*RADAR_ADMIN_EMAILS/);
  });

  // 010 T3, T4, T5: sign-in email and human check settings.
  it("reads Scaleway, the monthly cap and Turnstile, with defaults (arch D10, D11, R10.2)", () => {
    const c = loadConfig(valid);
    expect(c.mail).toEqual({
      kind: "scaleway",
      secretKey: "scw-secret",
      projectId: "11111111-2222-3333-4444-555555555555",
      region: "fr-par",
      from: "radar <radar@example.com>",
    });
    expect(c.mailMonthlyCap).toBe(200);
    expect(c.captcha).toEqual({ kind: "turnstile", siteKey: "site-key", secret: "turnstile-secret" });
    expect(loadConfig({ ...valid, RADAR_MAIL_MONTHLY_CAP: "50" }).mailMonthlyCap).toBe(50);
  });

  it("refuses a missing Scaleway key unless RADAR_MAIL=log (T3)", () => {
    expect(() => loadConfig({ ...valid, RADAR_SCW_SECRET_KEY: "" })).toThrow(/RADAR_SCW_SECRET_KEY/);
    const noMail = { ...valid, RADAR_SCW_SECRET_KEY: "", RADAR_SCW_PROJECT_ID: "", RADAR_MAIL_FROM: "" };
    expect(loadConfig({ ...noMail, RADAR_MAIL: "log" }).mail).toEqual({ kind: "log" });
  });

  it("refuses a missing Turnstile secret, and RADAR_CAPTCHA=off without RADAR_MAIL=log (T5, R1.12)", () => {
    expect(() => loadConfig({ ...valid, RADAR_TURNSTILE_SECRET: "" })).toThrow(/RADAR_TURNSTILE_SECRET/);
    expect(() => loadConfig({ ...valid, RADAR_CAPTCHA: "off" })).toThrow(/RADAR_CAPTCHA/);
    expect(loadConfig({ ...valid, RADAR_CAPTCHA: "off", RADAR_MAIL: "log" }).captcha).toEqual({ kind: "off" });
  });
});
