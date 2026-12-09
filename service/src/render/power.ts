import { toRgb888, type Canvas } from "./canvas.js";
import { composeLayers, type PlacedLayer } from "./compose.js";

// Power cap (001 NFR1, 001 design "Brightness and night"): the service knows every pixel,
// so it estimates each screen's current draw and tells the device the highest brightness
// that stays within the supply's rating.
//
// HUB75 LEDs are driven by PWM, so current grows roughly linearly with the sum of channel
// values. Both constants are datasheet-level guesses for a 128×64 P2.5 panel and must be
// measured on the real panel (001/T5 hardware check) and adjusted here.
export const FULL_WHITE_AMPS = 8; // every LED of every pixel at 100 %
export const IDLE_AMPS = 0.4; // ESP32 + panel drivers with all LEDs off

/** Average lit share of all LED channels, 0–1. */
export function duty(canvas: Canvas): number {
  let sum = 0;
  for (const p of canvas.pixels) {
    const [r, g, b] = toRgb888(p);
    sum += r + g + b;
  }
  return sum / (canvas.pixels.length * 3 * 255);
}

/** Estimated draw in amps at `brightnessPct`. */
export function estimateAmps(canvas: Canvas, brightnessPct: number): number {
  return IDLE_AMPS + FULL_WHITE_AMPS * duty(canvas) * (brightnessPct / 100);
}

/** Highest brightness (1–100 %) that keeps this screen within `maxAmps`. */
export function maxBrightness(layers: PlacedLayer[], maxAmps: number): number {
  const d = duty(composeLayers(layers));
  if (d === 0) return 100;
  const pct = Math.floor(((maxAmps - IDLE_AMPS) / (FULL_WHITE_AMPS * d)) * 100);
  return Math.max(1, Math.min(100, pct));
}
