import { z } from "zod";
import type { ScreenTypeRegistry } from "../screens/registry.js";
import { posixTz } from "./tz.js";

// The device configuration document (arch D7, 007 R4.1). One JSON document per device,
// assembled from general settings + each screen type's own schema (007 R4.2).

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, e.g. 23:00");

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const GeneralSettings = z
  .object({
    location: z
      .object({
        lat: z.number().min(-90).max(90).default(50.85).meta({ title: "Latitude" }),
        lon: z.number().min(-180).max(180).default(4.35).meta({ title: "Longitude" }),
        label: z.string().max(32).default("Brussels").meta({ title: "Place name", description: "Optional, shown small on screens" }),
      })
      .prefault({})
      .meta({ title: "Location", widget: "map" }),
    timezone: z
      .string()
      .refine(isTimeZone, "Unknown time zone")
      .default("Europe/Brussels")
      .meta({ title: "Time zone", widget: "timezone" }),
    units: z
      .enum(["metric", "imperial"])
      .default("metric")
      .meta({ title: "Units", description: "metric: m, km/h, °C · imperial: ft, kt, °F" }),
    brightness: z.number().int().min(0).max(100).default(60).meta({ title: "Brightness (%)", widget: "range" }),
    max_current_a: z
      .number()
      .min(1)
      .max(20)
      .default(4)
      .meta({ title: "Power supply limit (A)", description: "Brightness is capped so the panel never draws more than this" }),
    night: z
      .object({
        enabled: z.boolean().default(false).meta({ title: "Use a night schedule" }),
        start: time.default("23:00").meta({ title: "Night starts" }),
        end: time.default("07:00").meta({ title: "Night ends" }),
        brightness: z.number().int().min(0).max(100).default(10).meta({ title: "Night brightness (%)", widget: "range" }),
        off: z.boolean().default(false).meta({ title: "Turn the display off at night" }),
      })
      .prefault({})
      .meta({ title: "Night" }),
    updates: z
      .object({
        window_start: time.default("03:00").meta({ title: "Install updates from" }),
        window_end: time.default("05:00").meta({ title: "Until", description: "Firmware updates install in this window, unless you choose \"Install now\"" }), // 008 R1.6
      })
      .prefault({})
      .meta({ title: "Update window" }),
    rotation: z
      .object({
        duration_s: z.number().int().min(3).max(120).default(10).meta({ title: "Seconds per screen" }),
        flight_priority: z.boolean().default(true).meta({ title: "Planes overhead interrupt the rotation" }),
      })
      .prefault({})
      .meta({ title: "Timing" }),
  })
  .prefault({});

export const WifiNetwork = z.object({
  ssid: z.string().min(1).max(32).meta({ title: "Network name" }),
  psk: z
    .string()
    .max(63)
    .refine((v) => v === "" || v.length >= 8, "WPA passwords are 8–63 characters (leave empty for an open network)")
    .default("")
    .meta({ title: "Password", writeOnly: true }),
});

/**
 * How the device drives its HUB75 panel (011 R1.1). Admins only (R1.2): the form leaves
 * `adminOnly` sections out for everyone else, and their saves keep the current values.
 */
export const PanelSettings = z
  .object({
    clock_mhz: z
      .literal([8, 10, 16, 20])
      .default(8)
      .meta({ title: "Clock speed (MHz)", description: "Lower is more forgiving of long wires; 8 is the default" }),
    latch_blanking: z
      .number()
      .int()
      .min(1)
      .max(8)
      .optional()
      .meta({ title: "Blanking around each row switch (clock cycles)", description: "1–8. Empty = the driver's own for the chosen speed" }),
    clock_phase: z
      .enum(["normal", "inverted"])
      .default("normal")
      .meta({ title: "Clock phase" }),
  })
  .prefault({});

function screenEntry(typeSettings: z.ZodType, enabled: boolean, position: number) {
  return z
    .object({
      enabled: z.boolean().default(enabled).meta({ title: "Show this screen" }),
      position: z.number().int().min(1).max(99).default(position).meta({ title: "Position in rotation" }),
      duration_s: z
        .number()
        .int()
        .min(3)
        .max(120)
        .optional()
        .meta({ title: "Seconds on screen", description: "Empty = the rotation default" }),
      settings: typeSettings.prefault({}).meta({ title: "Options", flatten: true }),
    })
    .prefault({});
}

export function buildConfigSchema(registry: ScreenTypeRegistry) {
  const screens: Record<string, ReturnType<typeof screenEntry>> = {};
  [...registry.values()].forEach((t, i) => {
    screens[t.id] = screenEntry(t.settings, t.defaultEnabled, i + 1).meta({ title: t.title });
  });
  return z.object({
    general: GeneralSettings.meta({ title: "General" }),
    screens: z.object(screens).prefault({}).meta({ title: "Screens", widget: "screen-order" }),
    wifi: z
      .array(WifiNetwork)
      .max(8)
      .default([])
      .meta({ title: "Wi-Fi networks", description: "The device tries these, strongest first", addLabel: "Add network" }),
    panel: PanelSettings.meta({
      title: "Panel timing",
      description:
        "Admins only. How the device drives the LED panel: change these to fix flicker, ghosting or corruption. The panel may go dark for up to 2 seconds while it switches. If the device then crashes 3 times within 5 minutes, it goes back to the previous timing.",
      adminOnly: true,
    }),
  });
}

export type ConfigSchema = ReturnType<typeof buildConfigSchema>;
export type ConfigDoc = {
  general: z.infer<typeof GeneralSettings>;
  screens: Record<string, { enabled: boolean; position: number; duration_s?: number | undefined; settings: unknown }>;
  wifi: z.infer<typeof WifiNetwork>[];
  panel: z.infer<typeof PanelSettings>;
};

export function defaultConfig(registry: ScreenTypeRegistry): ConfigDoc {
  return buildConfigSchema(registry).parse({}) as ConfigDoc;
}

/** Enabled screen type ids in rotation order. */
export function enabledTypes(doc: ConfigDoc, registry: ScreenTypeRegistry): string[] {
  return [...registry.keys()]
    .filter((id) => doc.screens[id]?.enabled)
    .sort((a, b) => (doc.screens[a]?.position ?? 99) - (doc.screens[b]?.position ?? 99));
}

/** The part of the configuration the firmware needs (arch §6 `config`). */
export function deviceConfig(doc: ConfigDoc, registry: ScreenTypeRegistry) {
  const g = doc.general;
  return {
    timezone: g.timezone,
    // The firmware's C library wants a POSIX rule, not a zone name (005 R6.2).
    tz_posix: posixTz(g.timezone),
    brightness: g.brightness,
    max_current_a: g.max_current_a,
    night: g.night,
    rotation: { ...g.rotation, order: enabledTypes(doc, registry) },
    update_window: { start: g.updates.window_start, end: g.updates.window_end },
    wifi: doc.wifi,
    // 011 R1.1; 0 = the driver's own blanking for the chosen speed.
    panel: { clock_mhz: doc.panel.clock_mhz, latch_blanking: doc.panel.latch_blanking ?? 0, clock_phase: doc.panel.clock_phase },
  };
}
