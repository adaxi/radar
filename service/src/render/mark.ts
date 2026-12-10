import { Canvas, rgb, type Rgb565 } from "./canvas.js";

// The "Wave" mark (007 design "Look and feel") drawn in panel pixels: two half circles of
// radius 8 in a 32-unit square, the left one's top half, the right one's bottom half.
// Same shape as assets/static/mark.svg, in the bright dark-mode colours of the palette.

export const MARK_PRIMARY: Rgb565 = rgb(169, 156, 255); // #a99cff
export const MARK_SPARK: Rgb565 = rgb(255, 126, 182); // #ff7eb6

/** Draws the mark with its 32-unit square at (x, y), `size` pixels wide. */
export function drawMark(c: Canvas, x: number, y: number, size = 32): void {
  const k = 32 / size;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) * k;
      const v = (py + 0.5) * k;
      if (v <= 16 && (u - 11) ** 2 + (v - 16) ** 2 <= 64) c.set(x + px, y + py, MARK_PRIMARY);
      else if (v >= 16 && (u - 21) ** 2 + (v - 16) ** 2 <= 64) c.set(x + px, y + py, MARK_SPARK);
    }
  }
}
