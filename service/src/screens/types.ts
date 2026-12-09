import type { z } from "zod";
import type { Providers } from "../providers/index.js";
import type { ConfigDoc } from "../settings/schema.js";
import type { Canvas } from "../render/canvas.js";
import type { ScreenClass } from "../protocol/messages.js";

export type DeviceContext<S = unknown> = {
  deviceId: string;
  name: string;
  fw: string;
  caps: string[];
  settings: S;
  /** Location, units, time zone… shared by all screen types. */
  general: ConfigDoc["general"];
  now: number;
  providers: Providers;
};

export type Layer = {
  x: number;
  y: number;
  canvas: Canvas;
  scroll?: { px_per_s: number };
};

/** A finished screen, before encoding (arch §4). */
export type Screen = {
  id: string;
  class?: ScreenClass;
  withPriority?: boolean;
  durationMs?: number;
  /** Lifetime from build time; the device drops the screen after it (001 R2.3). */
  ttlMs: number;
  staleStyle?: boolean;
  layers: Layer[];
};

/** A kind of screen, implemented entirely in the service (arch §3, 008 R4.1). */
export interface ScreenType<S extends z.ZodType = z.ZodType> {
  id: string;
  /** Name shown in the settings page. */
  title: string;
  /** Minimum firmware version that can show it (008 R4.3). */
  minFirmware: string;
  /** Device capabilities it needs, as announced in `hello.caps` (008 design). */
  requiresCaps?: string[];
  /** Settings schema; drives the generated form (007 R4.2). */
  settings: S;
  /** How often to rebuild. */
  refreshMs: number;
  /** Enabled for new devices unless configured otherwise. */
  defaultEnabled: boolean;
  build(ctx: DeviceContext<z.infer<S>>): Promise<Screen[]>;
}
