import type { Font, Glyph } from "./font.js";

export const PANEL_W = 128;
export const PANEL_H = 64;

/** 16-bit 5-6-5 colour, the panel's native format. */
export type Rgb565 = number;

export function rgb(r: number, g: number, b: number): Rgb565 {
  return ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
}

export function toRgb888(c: Rgb565): [number, number, number] {
  const r = (c >> 11) & 0x1f;
  const g = (c >> 5) & 0x3f;
  const b = c & 0x1f;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

export const BLACK = rgb(0, 0, 0);
export const WHITE = rgb(255, 255, 255);

export type TextOptions = { color: Rgb565; scale?: number };

/** RGB565 pixel buffer. Drawing is pixel-exact: no blending, no anti-aliasing (arch D9). */
export class Canvas {
  readonly pixels: Uint16Array;

  constructor(
    readonly width: number = PANEL_W,
    readonly height: number = PANEL_H,
    background: Rgb565 = BLACK,
  ) {
    this.pixels = new Uint16Array(width * height).fill(background);
  }

  set(x: number, y: number, c: Rgb565): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.pixels[y * this.width + x] = c;
  }

  get(x: number, y: number): Rgb565 {
    return this.pixels[y * this.width + x] ?? BLACK;
  }

  fillRect(x: number, y: number, w: number, h: number, c: Rgb565): void {
    for (let yy = Math.max(0, y); yy < Math.min(this.height, y + h); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(this.width, x + w); xx++) this.pixels[yy * this.width + xx] = c;
    }
  }

  /** Draws an RGBA image with alpha blended over what's there (logos on any background). */
  drawImage(img: RgbaImage, x: number, y: number): void {
    for (let iy = 0; iy < img.height; iy++) {
      for (let ix = 0; ix < img.width; ix++) {
        const i = (iy * img.width + ix) * 4;
        const a = (img.data[i + 3] ?? 0) / 255;
        if (a === 0) continue;
        const px = x + ix;
        const py = y + iy;
        if (px < 0 || py < 0 || px >= this.width || py >= this.height) continue;
        const [br, bg, bb] = toRgb888(this.get(px, py));
        const mix = (fg: number, bgc: number) => Math.round(fg * a + bgc * (1 - a));
        this.set(px, py, rgb(mix(img.data[i] ?? 0, br), mix(img.data[i + 1] ?? 0, bg), mix(img.data[i + 2] ?? 0, bb)));
      }
    }
  }

  /** Draws `text` with its top edge at `y` (font ascent below it is the baseline). Returns the advance width. */
  text(font: Font, text: string, x: number, y: number, { color, scale = 1 }: TextOptions): number {
    const baseline = y + font.ascent * scale;
    let cursor = x;
    for (const ch of text) {
      const g = font.glyphs.get(ch.codePointAt(0) ?? 0) ?? font.fallback;
      this.glyph(g, cursor, baseline, color, scale);
      cursor += g.dwidth * scale;
    }
    return cursor - x;
  }

  private glyph(g: Glyph, x: number, baseline: number, color: Rgb565, scale: number): void {
    const top = baseline - (g.yoff + g.h) * scale;
    g.rows.forEach((row, ry) => {
      for (let gx = 0; gx < g.w; gx++) {
        if (((row[gx >> 3] ?? 0) & (0x80 >> (gx & 7))) === 0) continue;
        this.fillRect(x + (g.xoff + gx) * scale, top + ry * scale, scale, scale, color);
      }
    });
  }
}

/** Decoded image, 8-bit RGBA, ready to draw (logos, 008 R5). */
export type RgbaImage = { width: number; height: number; data: Uint8Array };

export function measureText(font: Font, text: string, scale = 1): number {
  let w = 0;
  for (const ch of text) w += (font.glyphs.get(ch.codePointAt(0) ?? 0) ?? font.fallback).dwidth;
  return w * scale;
}

/** Left x that centres an item of `width` within `lineWidth`; never negative. */
export function centerX(width: number, lineWidth: number = PANEL_W): number {
  return Math.max(0, Math.floor((lineWidth - width) / 2));
}
