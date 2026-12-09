import { describe, expect, it } from "vitest";
import { createProviders } from "../../src/providers/index.js";
import { rgb } from "../../src/render/canvas.js";
import { temperatureColour, weatherScreen } from "../../src/screens/weather.js";
import { GeneralSettings } from "../../src/settings/schema.js";
import { fakeFetch, fixture, screenContext } from "../context.js";
import { expectGolden } from "../golden.js";

const reply = (tempC: number) => {
  const body = structuredClone(fixture("weather/open-meteo-current.json")) as { current: { temperature_2m: number } };
  body.current.temperature_2m = tempC;
  return body;
};

const build = async (tempC: number, opts: { units?: "metric" | "imperial"; label?: string; place?: string } = {}) => {
  const providers = createProviders({ fetch: fakeFetch([{ match: /open-meteo/, body: reply(tempC) }]).fetch });
  const general = GeneralSettings.parse({ units: opts.units ?? "metric", location: { label: opts.place ?? "" } });
  return weatherScreen.build(screenContext({ refresh_min: 15, label: opts.label ?? "" }, { providers, general }));
};

describe("Open-Meteo provider (003 R2)", () => {
  it("rounds coordinates to 0.01° so nearby devices share one request", async () => {
    const f = fakeFetch([{ match: /open-meteo/, body: reply(9.5) }]);
    const p = createProviders({ fetch: f.fetch });
    await Promise.all([p.weather.current(50.8512, 4.3519, 60_000), p.weather.current(50.8549, 4.3501, 60_000)]);
    expect(f.calls).toEqual(["https://api.open-meteo.com/v1/forecast?latitude=50.85&longitude=4.35&current=temperature_2m"]);
  });

  it("refetches after the refresh interval", async () => {
    let now = 0;
    const f = fakeFetch([{ match: /open-meteo/, body: reply(9.5) }]);
    const p = createProviders({ fetch: f.fetch, now: () => now });
    await p.weather.current(50.85, 4.35, 15 * 60_000);
    now = 14 * 60_000;
    await p.weather.current(50.85, 4.35, 15 * 60_000);
    now = 16 * 60_000;
    await p.weather.current(50.85, 4.35, 15 * 60_000);
    expect(f.calls).toHaveLength(2);
  });
});

describe("weather screen (003 R1, NFR1)", () => {
  it("lasts an hour from the fetch, then is dropped (R2.2)", async () => {
    const [s] = await build(9.5);
    expect(s!.ttlMs).toBeGreaterThan(59 * 60_000);
    expect(s!.ttlMs).toBeLessThanOrEqual(3600_000 + 1000);
    const providers = createProviders({ fetch: fakeFetch([{ match: /open-meteo/, body: reply(9.5) }]).fetch, now: () => 0 });
    const stale = await weatherScreen.build(screenContext({ refresh_min: 15, label: "" }, { providers, now: 3600_001 }));
    expect(stale).toEqual([]);
  });

  it("colours by temperature", () => {
    expect(temperatureColour(-3)).toBe(rgb(110, 170, 255));
    expect(temperatureColour(18)).toBe(rgb(255, 255, 255));
    expect(temperatureColour(31)).toBe(rgb(255, 150, 40));
  });

  it("matches the approved images", async () => {
    expectGolden("weather-minus3", (await build(-3.2))[0]!.layers[0]!.canvas);
    expectGolden("weather-18-label", (await build(18.4, { place: "Brussels" }))[0]!.layers[0]!.canvas);
    expectGolden("weather-31", (await build(31))[0]!.layers[0]!.canvas);
    expectGolden("weather-fahrenheit", (await build(9.5, { units: "imperial", label: "Home" }))[0]!.layers[0]!.canvas);
  });

  it("the temperature is the tallest thing on the screen (NFR1)", async () => {
    const c = (await build(18.4, { place: "Brussels" }))[0]!.layers[0]!.canvas;
    const rowsWith = (colour: number) =>
      [...Array(64).keys()].filter((y) => [...Array(128).keys()].some((x) => c.get(x, y) === colour)).length;
    expect(rowsWith(rgb(255, 255, 255))).toBe(28);
    expect(rowsWith(rgb(150, 150, 150))).toBe(7);
  });
});
