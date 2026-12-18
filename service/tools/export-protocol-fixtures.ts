// Writes testdata/protocol/: real service → device messages and the pixels the panel
// must show for them. The firmware's native tests decode these files, so the service's
// encoding and the firmware's decoding can't drift apart (arch §4, §6).
//
//   npx tsx tools/export-protocol-fixtures.ts
import { mkdirSync, writeFileSync } from "node:fs";
import type { LayerMeta, ScreenMeta, ServiceMessage } from "../src/protocol/messages.js";
import { Canvas, rgb } from "../src/render/canvas.js";
import { encodeLayer } from "../src/render/encode.js";
import { FONT_5X7, loadFont } from "../src/render/font.js";
import { helloScreen } from "../src/screens/hello.js";
import { createRegistry } from "../src/screens/registry.js";
import { defaultConfig, deviceConfig, GeneralSettings } from "../src/settings/schema.js";
import { createProviders } from "../src/providers/index.js";

const OUT = new URL("../../testdata/protocol/", import.meta.url);
mkdirSync(OUT, { recursive: true });

type Layer = { x: number; y: number; canvas: Canvas; scroll?: { px_per_s: number } };

/** Same encoding as the pusher: one JSON text frame + one binary frame of all layers. */
function screenPut(id: string, layers: Layer[], extra: Partial<ScreenMeta> = {}) {
  const payloads = layers.map((l) => encodeLayer(l.canvas));
  const metaLayers: LayerMeta[] = layers.map((l, i) => ({
    x: l.x,
    y: l.y,
    w: l.canvas.width,
    h: l.canvas.height,
    bytes: payloads[i]!.length,
    ...(l.scroll ? { scroll: l.scroll } : {}),
  }));
  const meta: ScreenMeta = {
    id,
    class: "normal",
    with_priority: false,
    duration_ms: 10_000,
    expires_at: 2_000_000_000_000,
    stale_style: false,
    layers: metaLayers,
    ...extra,
  };
  return { text: JSON.stringify({ type: "screen.put", screen: meta } satisfies ServiceMessage), binary: Buffer.concat(payloads) };
}

/** The panel at `elapsedMs` into the screen's turn: layers composited, scrolling ones shifted. */
function compose(layers: Layer[], elapsedMs: number): Buffer {
  const out = new Uint16Array(128 * 64);
  for (const l of layers) {
    const boxW = Math.min(128 - l.x, l.canvas.width);
    const shift = l.scroll && l.canvas.width > boxW ? Math.floor((elapsedMs * l.scroll.px_per_s) / 1000) % l.canvas.width : 0;
    for (let y = 0; y < Math.min(l.canvas.height, 64 - l.y); y++) {
      for (let x = 0; x < boxW; x++) out[(l.y + y) * 128 + l.x + x] = l.canvas.get((x + shift) % l.canvas.width, y);
    }
  }
  const buf = Buffer.alloc(out.length * 2);
  out.forEach((p, i) => buf.writeUInt16LE(p, i * 2));
  return buf;
}

// 1. The hello screen exactly as the service renders it.
const [hello] = await helloScreen.build({
  deviceId: "dev_fixture",
  name: "Living room",
  fw: "0.1.0",
  caps: [],
  settings: {},
  general: GeneralSettings.parse({}),
  now: 0,
  providers: createProviders({}),
});
const helloLayers = hello!.layers as Layer[];
const h = screenPut("hello", helloLayers);
writeFileSync(new URL("hello.json", OUT), h.text);
writeFileSync(new URL("hello.bin", OUT), h.binary);
writeFileSync(new URL("hello.expected.rgb565", OUT), compose(helloLayers, 0));

// 2. Two layers: a static header and a 300 px wide scrolling line, 40 px/s.
const font = loadFont(FONT_5X7);
const header = new Canvas(128, 16);
header.fillRect(0, 0, 128, 16, rgb(0, 0, 80));
header.text(font, "SCROLL TEST", 2, 4, { color: rgb(255, 255, 255) });
const ticker = new Canvas(300, 8);
ticker.text(font, "This line is wider than the panel, so it scrolls -> ", 0, 0, { color: rgb(255, 170, 0) });
const scrollLayers: Layer[] = [
  { x: 0, y: 0, canvas: header },
  { x: 0, y: 30, canvas: ticker, scroll: { px_per_s: 40 } },
];
const sc = screenPut("scroll", scrollLayers, { class: "priority", duration_ms: 8000 });
writeFileSync(new URL("scroll.json", OUT), sc.text);
writeFileSync(new URL("scroll.bin", OUT), sc.binary);
writeFileSync(new URL("scroll.expected-0ms.rgb565", OUT), compose(scrollLayers, 0));
writeFileSync(new URL("scroll.expected-2500ms.rgb565", OUT), compose(scrollLayers, 2500));

function sampleConfig() {
  const registry = createRegistry();
  const doc = defaultConfig(registry);
  doc.general.night = { ...doc.general.night, enabled: true };
  doc.wifi = [{ ssid: "home", psk: "supersecret" }];
  doc.panel = { clock_mhz: 10, latch_blanking: 3, clock_phase: "inverted" }; // 011 R1.1
  return deviceConfig(doc, registry);
}

// 3. One sample of every other service → device message (arch §6).
const samples: ServiceMessage[] = [
  { type: "hello.ok", device_id: "dev_fixture", server_time: 1_796_000_000_000 },
  { type: "auth.invalid" },
  { type: "pair.code", code: "K7MQ3X", expires_at: 1_796_000_900_000 },
  { type: "pair.ok", device_id: "dev_fixture", token: "tok_abc-DEF_123" },
  // The real device config, built the way the service builds it (deviceConfig).
  { type: "config", version: 3, doc: sampleConfig() },
  { type: "screen.del", id: "weather" },
  { type: "playlist", ids: ["weather", "crypto:0"] },
  { type: "cmd", id: "cmd_1", name: "show_screen", args: { screen: "weather" } },
  { type: "log.live", for_s: 30 }, // 011 R2.2
];
writeFileSync(new URL("messages.jsonl", OUT), samples.map((m) => JSON.stringify(m)).join("\n") + "\n");
console.log(`wrote ${new URL(".", OUT).pathname}`);
