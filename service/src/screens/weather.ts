import { z } from "zod";
import { Canvas, centerX, measureText, rgb, type Rgb565 } from "../render/canvas.js";
import { FONT_5X7, loadFont } from "../render/font.js";
import type { ScreenType } from "./types.js";

// Current outdoor temperature, as large as the panel allows (003).

const settings = z.object({
  refresh_min: z.number().int().min(5).max(60).default(15).meta({ title: "Refresh every (minutes)" }),
  label: z
    .string()
    .max(21)
    .default("")
    .meta({ title: "Label", description: "Shown small under the temperature; empty = the location's place name" }),
});

const STALE_AFTER_MS = 3600_000; // 003 R2.2
const BIG = 4; // 5×7 font at ×4: 28 px tall digits

/** Blue when freezing, white in between, orange when hot (003 design). */
export function temperatureColour(tempC: number): Rgb565 {
  if (tempC <= 0) return rgb(110, 170, 255);
  if (tempC >= 25) return rgb(255, 150, 40);
  return rgb(255, 255, 255);
}

/** A small ring for "°", since the bitmap font is ASCII only. */
function degree(c: Canvas, x: number, y: number, size: number, colour: Rgb565): void {
  for (let i = 0; i < size; i++) {
    c.fillRect(x + 1 + i, y, 1, 1, colour);
    c.fillRect(x + 1 + i, y + size + 1, 1, 1, colour);
    c.fillRect(x, y + 1 + i, 1, 1, colour);
    c.fillRect(x + size + 1, y + 1 + i, 1, 1, colour);
  }
}

export const weatherScreen: ScreenType<typeof settings> = {
  id: "weather",
  title: "Weather",
  minFirmware: "0.1.0",
  settings,
  refreshMs: 60_000, // cheap: the provider cache decides when to call the API
  defaultEnabled: true,
  async build(ctx) {
    const { lat, lon, label: placeName } = ctx.general.location;
    const data = await ctx.providers.weather.current(lat, lon, ctx.settings.refresh_min * 60_000);
    const ttlMs = data.fetchedAt + STALE_AFTER_MS - ctx.now;
    if (ttlMs <= 0) return []; // too old: skipped by the rotation (003 R2.2)

    const imperial = ctx.general.units === "imperial";
    const value = Math.round(imperial ? (data.tempC * 9) / 5 + 32 : data.tempC);
    const colour = temperatureColour(data.tempC);
    const font = loadFont(FONT_5X7);
    const c = new Canvas();

    const number = String(value);
    const unit = imperial ? "F" : "C";
    const numberW = measureText(font, number, BIG) - BIG; // no trailing gap after the last digit
    const unitW = measureText(font, unit, 3) - 3;
    const width = numberW + 3 + 6 + 1 + unitW;
    const x = centerX(width);
    const label = ctx.settings.label || placeName;
    const top = label ? 8 : 18;
    c.text(font, number, x, top, { color: colour, scale: BIG });
    degree(c, x + numberW + 3, top, 4, colour);
    c.text(font, unit, x + numberW + 3 + 7, top, { color: colour, scale: 3 });
    if (label) c.text(font, label, centerX(measureText(font, label) - 1), 48, { color: rgb(150, 150, 150) });

    return [{ id: "weather", ttlMs, layers: [{ x: 0, y: 0, canvas: c }] }];
  },
};
