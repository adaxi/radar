import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ProviderCache } from "../../src/providers/cache.js";
import { BLACK, Canvas, measureText, rgb, WHITE } from "../../src/render/canvas.js";
import { encodeLayer, encodePng } from "../../src/render/encode.js";
import { FONT_5X7, loadFont } from "../../src/render/font.js";
import { helloScreen } from "../../src/screens/hello.js";

const GOLDEN = new URL("./__golden__/", import.meta.url);

/** Compares with an approved PNG; `UPDATE_GOLDEN=1` rewrites it. */
function expectGolden(name: string, canvas: Canvas) {
  const png = encodePng(canvas, 4);
  const file = new URL(`${name}.png`, GOLDEN);
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) {
    mkdirSync(GOLDEN, { recursive: true });
    writeFileSync(file, png);
  }
  expect(png.equals(readFileSync(file)), `${name}.png differs (UPDATE_GOLDEN=1 to accept)`).toBe(true);
}

describe("bitmap font", () => {
  const font = loadFont(FONT_5X7);

  it("has printable ASCII with a 6 px advance", () => {
    expect(font.glyphs.size).toBe(95);
    expect(measureText(font, "radar")).toBe(30);
    expect(measureText(font, "radar", 2)).toBe(60);
  });

  it("draws glyphs 7 px tall with only the two given colours — no anti-aliasing (001 NFR4)", () => {
    const c = new Canvas(12, 8);
    c.text(font, "H", 0, 0, { color: WHITE });
    const colours = new Set(c.pixels);
    expect(colours).toEqual(new Set([BLACK, WHITE]));
    const litRows = [...Array(8).keys()].filter((y) => [...Array(12).keys()].some((x) => c.get(x, y) === WHITE));
    expect(litRows).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("falls back to '?' for characters it doesn't have", () => {
    const a = new Canvas(6, 8);
    const b = new Canvas(6, 8);
    a.text(font, "é", 0, 0, { color: WHITE });
    b.text(font, "?", 0, 0, { color: WHITE });
    expect(a.pixels).toEqual(b.pixels);
  });
});

describe("encoding", () => {
  it("layers are zlib'd little-endian RGB565 that round-trip", () => {
    const c = new Canvas(4, 2);
    c.set(1, 0, rgb(255, 0, 0));
    const raw = inflateSync(encodeLayer(c));
    expect(raw.length).toBe(16);
    expect(raw.readUInt16LE(2)).toBe(0xf800);
  });

  it("a full panel compresses to a few KB (arch §4)", async () => {
    const [screen] = await helloScreen.build({
      deviceId: "dev_x",
      name: "Living room",
      fw: "0.1.0",
      caps: [],
      settings: {},
      now: 0,
      cache: new ProviderCache(),
    });
    expect(encodeLayer(screen!.layers[0]!.canvas).length).toBeLessThan(6 * 1024);
  });
});

describe("hello screen", () => {
  it("matches the approved image", async () => {
    const [screen] = await helloScreen.build({
      deviceId: "dev_x",
      name: "Living room",
      fw: "0.1.0",
      caps: [],
      settings: {},
      now: 0,
      cache: new ProviderCache(),
    });
    expectGolden("hello", screen!.layers[0]!.canvas);
  });
});
