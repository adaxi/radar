import { Canvas, centerX, measureText, PANEL_H, PANEL_W, rgb } from "./canvas.js";
import { FONT_5X7, loadFont } from "./font.js";

export type PlacedLayer = { x: number; y: number; canvas: Canvas };

/** Flattens a screen's layers the way the panel shows them at the start of a turn (no scroll). */
export function composeLayers(layers: PlacedLayer[]): Canvas {
  const out = new Canvas(PANEL_W, PANEL_H);
  for (const l of layers) {
    for (let y = 0; y < Math.min(l.canvas.height, PANEL_H - l.y); y++) {
      for (let x = 0; x < Math.min(l.canvas.width, PANEL_W - l.x); x++) out.set(l.x + x, l.y + y, l.canvas.get(x, y));
    }
  }
  return out;
}

/** Stand-in image when there's no screen to preview (status screen, device offline, …). */
export function placeholder(lines: string[]): Canvas {
  const font = loadFont(FONT_5X7);
  const c = new Canvas();
  const top = Math.floor((PANEL_H - lines.length * 12) / 2);
  lines.forEach((line, i) => {
    c.text(font, line, centerX(measureText(font, line)), top + i * 12, { color: rgb(150, 150, 150) });
  });
  return c;
}
