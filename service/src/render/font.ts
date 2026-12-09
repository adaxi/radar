import { readFileSync } from "node:fs";

// Bitmap fonts in BDF format (arch D9): pixel-exact, no anti-aliasing.

export type Glyph = {
  /** Bounding box width/height and offset from the origin (x right, y up). */
  w: number;
  h: number;
  xoff: number;
  yoff: number;
  /** Horizontal advance. */
  dwidth: number;
  /** One entry per row, top to bottom; bit 7 of byte 0 is the leftmost pixel. */
  rows: Uint8Array[];
};

export type Font = {
  name: string;
  ascent: number;
  descent: number;
  glyphs: Map<number, Glyph>;
  fallback: Glyph;
};

export function parseBdf(name: string, text: string): Font {
  const glyphs = new Map<number, Glyph>();
  let ascent = 0;
  let descent = 0;
  let encoding = -1;
  let dwidth = 0;
  let bbx = [0, 0, 0, 0];
  let rows: Uint8Array[] | null = null;

  for (const line of text.split(/\r?\n/)) {
    const [key, ...args] = line.trim().split(/\s+/);
    if (rows) {
      if (key === "ENDCHAR") {
        const [w = 0, h = 0, xoff = 0, yoff = 0] = bbx;
        if (encoding >= 0) glyphs.set(encoding, { w, h, xoff, yoff, dwidth, rows });
        rows = null;
      } else if (key) {
        rows.push(Uint8Array.from(key.match(/../g) ?? [], (b) => parseInt(b, 16)));
      }
      continue;
    }
    switch (key) {
      case "FONT_ASCENT":
        ascent = Number(args[0]);
        break;
      case "FONT_DESCENT":
        descent = Number(args[0]);
        break;
      case "ENCODING":
        encoding = Number(args[0]);
        break;
      case "DWIDTH":
        dwidth = Number(args[0]);
        break;
      case "BBX":
        bbx = args.map(Number);
        break;
      case "BITMAP":
        rows = [];
        break;
    }
  }
  const fallback = glyphs.get(0x3f) ?? glyphs.values().next().value;
  if (!fallback) throw new Error(`font ${name} has no glyphs`);
  return { name, ascent, descent, glyphs, fallback };
}

const cache = new Map<string, Font>();

/** Loads `assets/fonts/<name>.bdf` once. */
export function loadFont(name: string): Font {
  let font = cache.get(name);
  if (!font) {
    const text = readFileSync(new URL(`../../assets/fonts/${name}.bdf`, import.meta.url), "utf8");
    font = parseBdf(name, text);
    cache.set(name, font);
  }
  return font;
}

/** The built-in 5×7 font (6 px advance, 8 px line). */
export const FONT_5X7 = "glcd-5x7";
