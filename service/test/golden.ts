import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect } from "vitest";
import type { Canvas } from "../src/render/canvas.js";
import { encodePng } from "../src/render/encode.js";

const DIR = new URL("./__golden__/", import.meta.url);

/** Compares a screen with its approved PNG in test/__golden__; `UPDATE_GOLDEN=1` rewrites it. */
export function expectGolden(name: string, canvas: Canvas): void {
  const png = encodePng(canvas, 4);
  const file = new URL(`${name}.png`, DIR);
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(file, png);
  }
  expect(png.equals(readFileSync(file)), `${name}.png differs (UPDATE_GOLDEN=1 to accept)`).toBe(true);
}
