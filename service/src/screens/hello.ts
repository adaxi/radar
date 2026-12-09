import { z } from "zod";
import { Canvas, centerX, measureText, rgb } from "../render/canvas.js";
import { FONT_5X7, loadFont } from "../render/font.js";
import type { ScreenType } from "./types.js";

const settings = z.object({});

/** Test screen proving the service → device pipeline end to end (plan M1). */
export const helloScreen: ScreenType<typeof settings> = {
  id: "hello",
  title: "Hello (test screen)",
  minFirmware: "0.1.0",
  settings,
  refreshMs: 60 * 60_000,
  defaultEnabled: false, // test screen: off unless switched on (007 R4.14)
  async build(ctx) {
    const font = loadFont(FONT_5X7);
    const c = new Canvas();
    const title = "radar";
    c.text(font, title, centerX(measureText(font, title, 2)), 12, { color: rgb(255, 170, 0), scale: 2 });
    const line = "linked";
    c.text(font, line, centerX(measureText(font, line)), 34, { color: rgb(46, 200, 90) });
    const name = ctx.name.length > 21 ? `${ctx.name.slice(0, 18)}...` : ctx.name; // font is ASCII only
    c.text(font, name, centerX(measureText(font, name)), 46, { color: rgb(160, 160, 160) });
    return [{ id: "hello", ttlMs: 24 * 3600_000, layers: [{ x: 0, y: 0, canvas: c }] }];
  },
};
