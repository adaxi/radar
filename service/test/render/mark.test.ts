// The Wave mark in panel pixels (007 design "Look and feel").
import { describe, expect, it } from "vitest";
import { BLACK, Canvas } from "../../src/render/canvas.js";
import { drawMark, MARK_PRIMARY, MARK_SPARK } from "../../src/render/mark.js";

describe("Wave mark", () => {
  it("draws the left half circle above the middle and the right one below, in two colours", () => {
    const c = new Canvas(32, 32);
    drawMark(c, 0, 0);
    expect(c.get(11, 10)).toBe(MARK_PRIMARY); // inside the left, upper half
    expect(c.get(21, 20)).toBe(MARK_SPARK); // inside the right, lower half
    expect(c.get(11, 20)).toBe(BLACK); // the left circle's lower half stays empty
    expect(c.get(21, 10)).toBe(BLACK);
    expect(c.get(1, 1)).toBe(BLACK);
  });

  it("is 26 by 16 pixels at full size and keeps both colours at 16 px", () => {
    const c = new Canvas(32, 32);
    drawMark(c, 0, 0);
    const lit = [...c.pixels.keys()].filter((i) => c.pixels[i] !== BLACK);
    const xs = lit.map((i) => i % 32);
    const ys = lit.map((i) => Math.floor(i / 32));
    expect(Math.max(...xs) - Math.min(...xs) + 1).toBe(26);
    expect(Math.max(...ys) - Math.min(...ys) + 1).toBe(16);
    const small = new Canvas(16, 16);
    drawMark(small, 0, 0, 16);
    expect(new Set(small.pixels)).toEqual(new Set([BLACK, MARK_PRIMARY, MARK_SPARK]));
  });
});
