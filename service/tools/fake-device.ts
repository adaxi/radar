// Pretends to be a panel, for trying the service without hardware.
//   npx tsx tools/fake-device.ts [ws-url] [hw-id] [token]
// Prints the pairing code, then every screen it receives (saved as PNGs in ./fake-device-out).
import { mkdirSync, writeFileSync } from "node:fs";
import { FakeDevice } from "../src/devtools/fake-device.js";
import { Canvas } from "../src/render/canvas.js";
import { encodePng } from "../src/render/encode.js";

const [url = "ws://localhost:8080/device/ws", hwId = "fa1ce0000001", token] = process.argv.slice(2);
const out = new URL("../fake-device-out/", import.meta.url);
mkdirSync(out, { recursive: true });

const device = new FakeDevice(url, hwId);
await device.connect(token);
device.hello(["scroll"]);

let seen = 0;
for (;;) {
  await device.waitFor("pair.code", () => true, 3600_000).catch(() => undefined);
  for (const m of device.messages.slice(seen)) {
    if (m.type === "pair.code") console.log(`pairing code: ${m.code}  (expires ${new Date(m.expires_at).toLocaleTimeString()})`);
    if (m.type === "pair.ok") console.log(`paired as ${m.device_id}; token for reconnecting: ${m.token}`);
    if (m.type === "hello.ok") console.log(`online as ${m.device_id}`);
    if (m.type === "playlist") console.log(`playlist: ${m.ids.join(", ")}`);
  }
  seen = device.messages.length;
  for (const [id, s] of device.screens) {
    const layer = s.meta.layers[0];
    if (!layer) continue;
    const c = new Canvas(layer.w, layer.h);
    c.pixels.set(device.pixels(id));
    const file = new URL(`${id.replace(/[^a-z0-9_-]/gi, "_")}.png`, out);
    writeFileSync(file, encodePng(c, 4));
  }
  if (device.closed) {
    console.log(`closed: ${device.closed.code} ${device.closed.reason}`);
    break;
  }
  await new Promise((r) => setTimeout(r, 1000));
}
