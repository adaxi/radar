import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const valid = {
  RADAR_DB_URL: "mysql://radar:pw@mysql:3306/radar",
  RADAR_PUBLIC_URL: "https://radar.example.com/",
  RADAR_ADMIN_SECRET: "x".repeat(32),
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

  it("rejects a short admin secret with a readable message", () => {
    expect(() => loadConfig({ ...valid, RADAR_ADMIN_SECRET: "short" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...valid, RADAR_ADMIN_SECRET: "short" })).toThrow(/RADAR_ADMIN_SECRET/);
  });

  it("rejects a non-mysql database URL", () => {
    expect(() => loadConfig({ ...valid, RADAR_DB_URL: "postgres://x@y/z" })).toThrow(/RADAR_DB_URL/);
  });

  it("lists every missing variable", () => {
    expect(() => loadConfig({})).toThrow(/RADAR_DB_URL[\s\S]*RADAR_PUBLIC_URL[\s\S]*RADAR_ADMIN_SECRET/);
  });
});
