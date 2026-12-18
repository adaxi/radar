import { z } from "zod";

// Device ↔ service messages (arch §6). JSON text frames; screen bitmaps follow a
// `screen.put` as one binary frame holding every layer's bytes, in layer order.

// ---- Device → service -------------------------------------------------------

export const Hello = z.object({
  type: z.literal("hello"),
  hw_id: z.string().regex(/^[0-9a-f]{12}$/, "12 lowercase hex chars (MAC)"),
  fw: z.string().min(1).max(32),
  caps: z.array(z.string().max(32)).max(32).default([]),
  /** Set once after the bootloader went back to the previous firmware (008 R2.3). */
  rolled_back_from: z.string().max(32).optional(),
});

export const Ack = z.object({
  type: z.literal("ack"),
  id: z.string().max(64),
  ok: z.boolean(),
  err: z.string().max(500).optional(),
});

export const Status = z.object({
  type: z.literal("status"),
  fw: z.string().max(32),
  uptime_s: z.number().int().nonnegative(),
  rssi: z.number().int().optional(),
  ssid: z.string().max(32).optional(),
  heap_free: z.number().int().nonnegative().optional(),
  psram_free: z.number().int().nonnegative().optional(),
  reset_reason: z.string().max(32).optional(),
  screen: z.string().max(128).optional(),
});

export const LogEntry = z.object({ t: z.number().int(), lvl: z.enum(["e", "w", "i", "d"]), msg: z.string().max(500) });
export type LogEntry = z.infer<typeof LogEntry>;

export const Log = z.object({
  type: z.literal("log"),
  entries: z.array(LogEntry).max(100),
  /** Live log lines (011 R2.2): passed to open live log pages, never stored (R2.4). */
  live: z.boolean().optional(),
  /** Live lines the device dropped since its last batch, over 50 a second (011 R2.7). */
  dropped: z.number().int().nonnegative().optional(),
});

/** Firmware download/install progress (008 R1.5). */
export const OtaProgress = z.object({
  type: z.literal("ota.progress"),
  version: z.string().max(32),
  pct: z.number().int().min(0).max(100),
});

export const DeviceMessage = z.discriminatedUnion("type", [Hello, Ack, Status, Log, OtaProgress]);
export type DeviceMessage = z.infer<typeof DeviceMessage>;

// ---- Service → device -------------------------------------------------------

export type ScreenClass = "normal" | "priority" | "event";

export type LayerMeta = {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Byte length of this layer's zlib-compressed RGB565 data in the following binary frame. */
  bytes: number;
  scroll?: { px_per_s: number };
};

export type ScreenMeta = {
  id: string;
  class: ScreenClass;
  with_priority: boolean;
  duration_ms: number;
  /** Unix ms. */
  expires_at: number;
  stale_style: boolean;
  max_brightness?: number;
  layers: LayerMeta[];
};

export type ServiceMessage =
  | { type: "hello.ok"; device_id: string; server_time: number }
  | { type: "auth.invalid" }
  | { type: "pair.code"; code: string; expires_at: number }
  | { type: "pair.ok"; device_id: string; token: string }
  | { type: "config"; version: number; doc: Record<string, unknown> }
  | { type: "screen.put"; screen: ScreenMeta }
  | { type: "screen.del"; id: string }
  | { type: "playlist"; ids: string[] }
  | { type: "cmd"; id: string; name: string; args?: Record<string, unknown> }
  /** Stream the log as live `log` batches for `for_s` seconds (≤ 60, 0 stops), renewed while watched (011 R2.2, R2.3). */
  | { type: "log.live"; for_s: number };

export type ParseResult = { ok: true; msg: DeviceMessage } | { ok: false; error: string };

export function parseDeviceMessage(raw: string): ParseResult {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: "invalid JSON" };
  }
  const r = DeviceMessage.safeParse(json);
  return r.success ? { ok: true, msg: r.data } : { ok: false, error: r.error.issues[0]?.message ?? "invalid" };
}
