import { crc32, deflateSync } from "node:zlib";
import { toRgb888, type Canvas } from "./canvas.js";

/** Layer payload sent to the device: RGB565 little-endian, zlib (arch §4). */
export function encodeLayer(canvas: Canvas): Buffer {
  const raw = Buffer.alloc(canvas.pixels.length * 2);
  canvas.pixels.forEach((p, i) => raw.writeUInt16LE(p, i * 2));
  return deflateSync(raw, { level: 9 });
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Deterministic PNG of a canvas, enlarged `scale`× — for previews and golden tests. */
export function encodePng(canvas: Canvas, scale = 1): Buffer {
  const w = canvas.width * scale;
  const h = canvas.height * scale;
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (w * 3 + 1);
    rows[rowStart] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const [r, g, b] = toRgb888(canvas.get(Math.floor(x / scale), Math.floor(y / scale)));
      rows.writeUInt8(r, rowStart + 1 + x * 3);
      rows.writeUInt8(g, rowStart + 2 + x * 3);
      rows.writeUInt8(b, rowStart + 3 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(2, 9); // colour type: truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
