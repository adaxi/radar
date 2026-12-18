import { describe, expect, it } from "vitest";
import { z } from "zod";
import { helloScreen } from "../../src/screens/hello.js";
import { createRegistry } from "../../src/screens/registry.js";
import type { ScreenType } from "../../src/screens/types.js";
import { fieldErrors, fieldLabel, keepAdminOnly, parseForm, renderForm, toJsonSchema, withoutAdminOnly } from "../../src/settings/form.js";
import { buildConfigSchema, defaultConfig, deviceConfig, enabledTypes } from "../../src/settings/schema.js";

const weatherLike: ScreenType = {
  ...(helloScreen as ScreenType),
  id: "demo",
  title: "Demo screen",
  defaultEnabled: false,
  settings: z.object({
    refresh_min: z.number().int().min(5).max(60).default(15).meta({ title: "Refresh (minutes)" }),
    label: z.string().max(20).default("").meta({ title: "Label" }),
  }),
};
const registry = createRegistry([helloScreen as ScreenType, weatherLike]);
const schema = buildConfigSchema(registry);
const json = toJsonSchema(schema);

describe("config schema (007 R4.1)", () => {
  it("has sensible defaults for a new device (007 R4.14)", () => {
    const doc = defaultConfig(registry);
    expect(doc.general).toMatchObject({ timezone: "Europe/Brussels", brightness: 60, units: "metric" });
    expect(doc.general.location).toEqual({ lat: 50.85, lon: 4.35, label: "Brussels" });
    expect(doc.general.night).toMatchObject({ enabled: false, start: "23:00", end: "07:00" });
    expect(doc.screens.hello).toMatchObject({ enabled: false, position: 1 }); // test screen: off
    expect(doc.screens.demo).toMatchObject({ enabled: false, position: 2, settings: { refresh_min: 15 } });
    expect(doc.wifi).toEqual([]);
  });

  it("orders enabled screens by position and exposes only device-relevant fields", () => {
    const doc = defaultConfig(registry);
    doc.screens.demo = { ...doc.screens.demo!, enabled: true, position: 0 + 1 };
    doc.screens.hello = { ...doc.screens.hello!, enabled: true, position: 5 };
    expect(enabledTypes(doc, registry)).toEqual(["demo", "hello"]);
    const dc = deviceConfig(doc, registry);
    expect(Object.keys(dc).sort()).toEqual(["brightness", "max_current_a", "night", "panel", "rotation", "timezone", "tz_posix", "update_window", "wifi"]);
    expect(dc.rotation.order).toEqual(["demo", "hello"]);
  });

  it("rejects bad values with paths for field-level messages (007 R4.3)", () => {
    const doc = structuredClone(defaultConfig(registry)) as unknown as {
      general: { brightness: unknown; timezone: unknown; night: { start: unknown } };
      wifi: unknown;
    };
    doc.general.brightness = 150;
    doc.general.timezone = "Mars/Olympus";
    doc.general.night.start = "25:00";
    doc.wifi = [{ ssid: "home", psk: "short" }];
    const r = schema.safeParse(doc);
    expect(r.success).toBe(false);
    expect(Object.keys(fieldErrors(r.error!)).sort()).toEqual(
      ["general.brightness", "general.night.start", "general.timezone", "wifi.0.psk"].sort(),
    );
  });
});

describe("generated form (007 R4.2)", () => {
  it("renders a section per screen type from its schema, without UI code for it", () => {
    const out = renderForm(json, defaultConfig(registry)).value;
    expect(out).toContain("<h2>Demo screen</h2>");
    expect(out).toContain('name="screens.demo.settings.refresh_min"');
    expect(out).toMatch(/name="screens\.demo\.settings\.refresh_min" value="15" step="1" min="5" max="60"/);
    expect(out).toContain('type="time" id="f-general-night-start" name="general.night.start" value="23:00"');
    expect(out).toContain('<select id="f-general-units" name="general.units">');
  });

  it("has one Screens section ordering every screen, and no per-type position fields (R4.13)", () => {
    const doc = defaultConfig(registry);
    doc.screens.demo = { ...doc.screens.demo!, enabled: true, position: 1 };
    doc.screens.hello = { ...doc.screens.hello!, position: 2 };
    const out = renderForm(json, doc).value;
    const rotation = out.slice(out.indexOf("<h2>Screens</h2>"), out.indexOf("<h2>Demo screen</h2>"));
    expect(rotation.indexOf('data-id="demo"')).toBeLessThan(rotation.indexOf('data-id="hello"'));
    expect(rotation).toMatch(/name="screens\.demo\.enabled" value="true" checked> Demo screen/);
    expect(rotation).toMatch(/name="screens\.hello\.enabled" value="true"> Hello/);
    expect(rotation).toContain('name="screens.demo.position" value="1" data-position');
    expect(out.match(/Position in rotation|Show this screen/g)).toBeNull();
  });

  it("offers every IANA time zone in a grouped dropdown, current one selected, all valid (007 R4.8)", () => {
    const out = renderForm(json, defaultConfig(registry)).value;
    expect(out).toContain('<select id="f-general-timezone" name="general.timezone">');
    expect(out).toContain('<optgroup label="Europe">');
    expect(out).toContain('<option value="Europe/Brussels" selected>Europe/Brussels</option>');
    expect(out).toContain('<option value="America/New_York">America/New York</option>');
    const zones = [...out.matchAll(/<option value="([^"]+\/[^"]+|UTC)"/g)].map((m) => m[1]!);
    expect(zones.length).toBeGreaterThan(300);
    const tz = schema.shape.general.unwrap().shape.timezone;
    expect(zones.filter((z) => !tz.safeParse(z).success)).toEqual([]);
  });

  it("marks the location as a map picker, keeping plain inputs (007 R4.9, R4.10)", () => {
    const out = renderForm(json, defaultConfig(registry)).value;
    expect(out).toContain('<div class="map" data-map-for="general.location" hidden></div>');
    expect(out).toContain('name="general.location.lat"');
    expect(out).toContain('name="general.location.lon"');
  });

  it("renders lists as compact rows without numbered titles, plus a template and an add button (R4.11)", () => {
    const doc = { ...defaultConfig(registry), wifi: [{ ssid: "home", psk: "x".repeat(10) }, { ssid: "office", psk: "" }] };
    const out = renderForm(json, doc).value;
    expect(out).toContain('<div class="list" data-list="wifi" data-max="8">');
    expect(out.match(/<li class="list-row">/g)).toHaveLength(2);
    expect(out).toContain('<li class="list-row list-new">'); // blank row for use without JavaScript
    expect(out).toContain('name="wifi.__i__.ssid"'); // template row
    expect(out).toContain("+ Add network");
    expect(out).not.toMatch(/Wi-Fi networks \d|Add another|<legend>Wi-Fi/);
    expect(out).toContain('data-act="up"');
  });

  it("offers allowed values with readable labels (R4.12)", () => {
    const out = renderForm(json, defaultConfig(registry), {}, { coins: [{ value: "bitcoin", label: "Bitcoin (BTC)" }] }).value;
    expect(out).toContain('<datalist id="dl-coins"><option value="bitcoin">Bitcoin (BTC)</option></datalist>');
  });

  it("never renders saved Wi-Fi passwords (007 NFR4)", () => {
    const doc = { ...defaultConfig(registry), wifi: [{ ssid: "home", psk: "supersecret" }] };
    const out = renderForm(json, doc).value;
    expect(out).not.toContain("supersecret");
    expect(out).toContain("(saved — leave empty to keep)");
  });

  it("round-trips: render → submit → same document", () => {
    const doc = { ...defaultConfig(registry), wifi: [{ ssid: "home", psk: "supersecret" }] };
    // A browser submits every field shown; emulate that from the rendered names/values.
    const body: Record<string, string | string[]> = {};
    for (const m of renderForm(json, doc).value.matchAll(/<input type="(\w+)"[^>]*name="([^"]+)" value="([^"]*)"([^>]*)>/g)) {
      const [, type, name, value, rest] = m;
      if (type === "checkbox" && !rest!.includes("checked")) continue;
      body[name!] = body[name!] !== undefined ? [body[name!] as string, value!].flat() : value!;
    }
    body["general.units"] = "metric";
    const parsed = schema.parse(parseForm(json, body, doc));
    expect(parsed).toEqual(doc);
  });

  it("keeps a saved password when left empty, drops removed and blank rows", () => {
    const previous = { wifi: [{ ssid: "home", psk: "supersecret" }, { ssid: "old", psk: "oldoldold" }] };
    const body = {
      "wifi.0.ssid": "home",
      "wifi.0.psk": "",
      "wifi.1.ssid": "old",
      "wifi.1.psk": "",
      "wifi.1._remove": "true",
      "wifi.2.ssid": "",
      "wifi.2.psk": "",
    };
    const out = parseForm(json, body, previous) as { wifi: unknown[] };
    expect(out.wifi).toEqual([{ ssid: "home", psk: "supersecret" }]);
  });

  it("coerces numbers and checkboxes (hidden false + checked true)", () => {
    const body = { "general.brightness": "42", "general.night.enabled": ["false", "true"], "general.night.off": "false" };
    const out = parseForm(json, body, {}) as { general: { brightness: number; night: { enabled: boolean; off: boolean } } };
    expect(out.general.brightness).toBe(42);
    expect(out.general.night.enabled).toBe(true);
    expect(out.general.night.off).toBe(false);
  });

  it("names config paths by their field titles, for the settings history (007 design)", () => {
    const schema = toJsonSchema(buildConfigSchema(createRegistry([weatherLike])));
    expect(fieldLabel(schema, "general.updates.window_end")).toBe("General › Update window › Until");
    expect(fieldLabel(schema, "general.brightness")).toBe("General › Brightness (%)");
    expect(fieldLabel(schema, "wifi.1.ssid")).toBe("Wi-Fi networks #2 › Network name");
    expect(fieldLabel(schema, "general.nope")).toBe("General › Nope");
  });

  it("draws brightness as a slider with its value beside it", () => {
    const schema = toJsonSchema(buildConfigSchema(createRegistry([weatherLike])));
    const out = renderForm(schema, defaultConfig(createRegistry([weatherLike])), {}).value;
    expect(out).toMatch(/<input type="range" id="f-general-brightness" name="general.brightness" value="60" step="1" min="0" max="100"><output for="f-general-brightness">60<\/output>/);
  });
});

// 011 R1.1, R1.2: panel timing, admins only.
describe("panel timing settings (011 R1)", () => {
  it("defaults to 8 MHz, the driver's own blanking and normal clock phase, and reaches the device (R1.1)", () => {
    const doc = defaultConfig(registry);
    expect(doc.panel).toEqual({ clock_mhz: 8, clock_phase: "normal" });
    expect(deviceConfig(doc, registry).panel).toEqual({ clock_mhz: 8, latch_blanking: 0, clock_phase: "normal" });
    const set = schema.parse({ ...doc, panel: { clock_mhz: 16, latch_blanking: 3, clock_phase: "inverted" } });
    expect(deviceConfig(set as typeof doc, registry).panel).toEqual({ clock_mhz: 16, latch_blanking: 3, clock_phase: "inverted" });
  });

  it("accepts only 8, 10, 16 or 20 MHz and blanking 1–8 (R1.1)", () => {
    const doc = defaultConfig(registry);
    for (const panel of [{ clock_mhz: 12 }, { latch_blanking: 0 }, { latch_blanking: 9 }, { clock_phase: "sideways" }]) {
      const r = schema.safeParse({ ...doc, panel });
      expect(r.success).toBe(false);
      expect(Object.keys(fieldErrors(r.error!))[0]).toMatch(/^panel\./);
    }
  });

  it("renders the clock as a select and parses it back to a number (R1.1)", () => {
    const doc = { ...defaultConfig(registry), panel: { clock_mhz: 10 as const, clock_phase: "normal" as const } };
    const out = renderForm(json, doc).value;
    expect(out).toMatch(/<select id="f-panel-clock_mhz" name="panel.clock_mhz"><option value="8">8<\/option><option value="10" selected>10<\/option>/);
    expect(out).toContain('name="panel.latch_blanking" value=""'); // empty = the driver's own
    const parsed = parseForm(json, { "panel.clock_mhz": "20", "panel.latch_blanking": "", "panel.clock_phase": "inverted" }, doc) as { panel: unknown };
    expect(parsed.panel).toEqual({ clock_mhz: 20, clock_phase: "inverted" });
  });

  it("leaves the section out of the form for anyone who isn't an admin (R1.2)", () => {
    const user = withoutAdminOnly(json);
    expect(Object.keys(user.properties!)).not.toContain("panel");
    expect(renderForm(user, defaultConfig(registry)).value).not.toMatch(/name="panel\.|Panel timing/);
    expect(renderForm(json, defaultConfig(registry)).value).toContain("Panel timing");
  });

  it("keeps the current panel values whatever someone who isn't an admin submits (R1.2)", () => {
    const current = { ...defaultConfig(registry), panel: { clock_mhz: 10 as const, latch_blanking: 2, clock_phase: "normal" as const } };
    const forged = parseForm(withoutAdminOnly(json), { "panel.clock_mhz": "20", "general.brightness": "30" }, current) as Record<string, unknown>;
    expect(forged.panel).toBeUndefined(); // not even parsed
    const kept = schema.parse(keepAdminOnly(json, { ...forged, panel: { clock_mhz: 20 } }, current));
    expect(kept.panel).toEqual(current.panel);
    expect(kept.general.brightness).toBe(30);
  });

  it("labels panel changes for the history (R1.6)", () => {
    expect(fieldLabel(json, "panel.clock_mhz")).toBe("Panel timing › Clock speed (MHz)");
  });
});
