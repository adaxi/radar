import { describe, expect, it } from "vitest";
import { Canvas, rgb } from "../../src/render/canvas.js";
import { duty, estimateAmps, FULL_WHITE_AMPS, IDLE_AMPS, maxBrightness } from "../../src/render/power.js";

// 001 NFR1: brightness is capped per screen so the panel stays within the supply.
describe("power cap", () => {
  const white = new Canvas(128, 64, rgb(255, 255, 255));
  const black = new Canvas();

  it("estimates draw from the lit share of LED channels", () => {
    expect(duty(white)).toBe(1);
    expect(duty(black)).toBe(0);
    expect(estimateAmps(white, 100)).toBeCloseTo(IDLE_AMPS + FULL_WHITE_AMPS);
    const half = new Canvas();
    half.fillRect(0, 0, 64, 64, rgb(255, 255, 255));
    expect(duty(half)).toBeCloseTo(0.5, 2);
  });

  it("caps a full-white screen to fit the supply, leaves dark screens at 100 %", () => {
    const cap = maxBrightness([{ x: 0, y: 0, canvas: white }], 4);
    expect(cap).toBe(Math.floor(((4 - IDLE_AMPS) / FULL_WHITE_AMPS) * 100));
    expect(estimateAmps(white, cap)).toBeLessThanOrEqual(4);
    expect(maxBrightness([{ x: 0, y: 0, canvas: black }], 4)).toBe(100);
    const text = new Canvas();
    text.fillRect(0, 0, 128, 8, rgb(255, 170, 0)); // a line of orange text, roughly
    expect(maxBrightness([{ x: 0, y: 0, canvas: text }], 4)).toBe(100);
  });

  it("never goes below 1 %", () => {
    expect(maxBrightness([{ x: 0, y: 0, canvas: white }], 0.1)).toBe(1);
  });
});
