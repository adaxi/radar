import type { StoredScreen } from "./client.js";

// Draws the virtual 128×64 panel (009 R2): composites layers, scrolls, slides between
// screens, applies brightness and draws an LED-dot look on a large canvas.

export const W = 128;
export const H = 64;
const SLIDE_MS = 300; // same as the firmware (001 design)

export type GlyphFont = { ascent: number; advance: number; glyphs: Record<string, number[]> };

/** What the device shows right now. `key` changes → slide transition. */
export type Frame =
  | { kind: "screen"; key: string; screen: StoredScreen; elapsedMs: number; stale: boolean }
  | { kind: "pairing"; key: string; code: string }
  | { kind: "status"; key: string; lines: string[] }
  | { kind: "blank"; key: string }
  | { kind: "pattern"; key: string }
  // Screens the firmware draws itself (firmware/lib/devscreens): same layouts.
  | { kind: "setup"; key: string; apName: string; password: string; qr: boolean[][] | null }
  | { kind: "countdown"; key: string; seconds: number }
  | { kind: "updating"; key: string; version: string; pct: number };

export type FrameExtras = { brightness: number; offline: "none" | "service" | "internet" };

export const rgb565 = (r: number, g: number, b: number) => ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
const ORANGE = rgb565(255, 170, 0);
const GREY = rgb565(160, 160, 160);
const WHITE = rgb565(255, 255, 255);
const DARK = rgb565(50, 50, 50);
const QR_LIGHT = rgb565(170, 170, 170); // dimmer than white: power (001 NFR1)
const RIGHT = 67; // text column next to the QR

export class Panel {
  /** Pixels currently on the panel, before brightness: tests read these (009 test strategy). */
  readonly pixels = new Uint16Array(W * H);
  private readonly next = new Uint16Array(W * H);
  private readonly prev = new Uint16Array(W * H);
  private readonly small: HTMLCanvasElement;
  private readonly image: ImageData;
  private readonly mask: CanvasPattern | null;
  private key = "";
  private slideStart = -Infinity;

  constructor(
    private readonly big: HTMLCanvasElement,
    private readonly font: GlyphFont,
    private readonly scale = 6,
  ) {
    big.width = W * scale;
    big.height = H * scale;
    this.small = document.createElement("canvas");
    this.small.width = W;
    this.small.height = H;
    this.image = new ImageData(W, H);
    this.mask = this.ledMask();
  }

  render(frame: Frame, extras: FrameExtras, now: number): void {
    this.next.fill(0);
    this.compose(frame);
    if (frame.key !== this.key) {
      this.prev.set(this.pixels);
      this.key = frame.key;
      this.slideStart = now;
    }
    const t = (now - this.slideStart) / SLIDE_MS;
    if (t >= 1) {
      this.pixels.set(this.next);
    } else {
      // Vertical slide, ease-out: the old screen moves up, the new one comes in below.
      const d = Math.round((1 - (1 - t) ** 3) * H);
      this.pixels.set(this.prev.subarray(d * W), 0);
      this.pixels.set(this.next.subarray(0, d * W), (H - d) * W);
    }
    if (extras.offline !== "none") {
      // 2×2 dot top-right: amber = service unreachable, red = no internet (005 R5.4).
      const c = extras.offline === "service" ? ORANGE : rgb565(255, 0, 0);
      for (const [x, y] of [[126, 0], [127, 0], [126, 1], [127, 1]] as const) this.pixels[y * W + x] = c;
    }
    this.paint(extras.brightness);
  }

  private compose(frame: Frame): void {
    switch (frame.kind) {
      case "screen":
        frame.screen.meta.layers.forEach((l, i) => {
          const data = frame.screen.layers[i];
          if (!data) return;
          const boxW = Math.min(W - l.x, l.w);
          const shift = l.scroll && l.w > boxW ? Math.floor((frame.elapsedMs * l.scroll.px_per_s) / 1000) % l.w : 0;
          for (let y = 0; y < Math.min(l.h, H - l.y); y++) {
            for (let x = 0; x < boxW; x++) {
              this.next[(l.y + y) * W + l.x + x] = data[y * l.w + ((x + shift) % l.w)] ?? 0;
            }
          }
        });
        if (frame.stale) this.staleMarker();
        break;
      case "pairing":
        this.centered("radar", 8, ORANGE);
        this.centered("pairing code", 22, GREY);
        this.centered(frame.code, 36, WHITE, 2);
        break;
      case "status":
        // Same layout as the firmware's devscreens::status: big line, reason below it.
        frame.lines.forEach((line, i) => this.centered(line, i === 0 ? 14 : 34, i === 0 ? WHITE : GREY, i === 0 ? 2 : 1));
        break;
      case "setup": {
        // devscreens::setupWifi: QR on the left, name and password on the right (005 R1.2).
        if (frame.qr) this.qr(frame.qr);
        else {
          // No QR encoder in the emulator: a marked placeholder where the panel's QR goes.
          this.fill(3, 3, 58, 58, DARK);
          this.text("QR", 26, 28, GREY, 1);
        }
        this.text("Wi-Fi", RIGHT, 3, ORANGE, 1);
        this.text("setup", RIGHT, 12, ORANGE, 1);
        this.text("Network", RIGHT, 26, GREY, 1);
        this.text(frame.apName, RIGHT, 35, WHITE, 1);
        this.text("Password", RIGHT, 47, GREY, 1);
        this.text(frame.password, RIGHT, 56, WHITE, 1);
        break;
      }
      case "countdown":
        // devscreens::bootCountdown (005 R3.5).
        this.centered("Keep holding", 4, GREY);
        this.centered(String(Math.max(0, frame.seconds)), 18, ORANGE, 3);
        this.centered("for Wi-Fi setup", 50, GREY);
        break;
      case "updating": {
        // devscreens::updating (008 R1.5).
        const pct = Math.max(0, Math.min(100, frame.pct));
        this.centered("Updating", 6, WHITE, 2);
        this.centered(`to v${frame.version}`, 26, GREY);
        this.fill(14, 38, 100, 5, DARK);
        this.fill(14, 38, pct, 5, ORANGE);
        this.centered("Don't unplug", 52, GREY);
        break;
      }
      case "blank":
        break;
      case "pattern": {
        // Colour bars + white border: every row and colour channel visible (007 R6.1).
        const bars = [[255, 255, 255], [255, 255, 0], [0, 255, 255], [0, 255, 0], [255, 0, 255], [255, 0, 0], [0, 0, 255], [0, 0, 0]];
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const [r, g, b] = bars[Math.floor(x / (W / bars.length))] ?? [0, 0, 0];
            this.next[y * W + x] = x === 0 || y === 0 || x === W - 1 || y === H - 1 ? WHITE : rgb565(r!, g!, b!);
          }
        break;
      }
    }
  }

  /** Dim diagonal stripes in the top-right corner: data is old (006 R5.3). */
  private staleMarker(): void {
    for (let y = 0; y < 8; y++) for (let x = W - 8 + y; x < W; x++) if ((x + y) % 2 === 0) this.next[y * W + x] = rgb565(90, 90, 90);
  }

  private fill(x: number, y: number, w: number, h: number, color: number): void {
    for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++)
      for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) this.next[yy * W + xx] = color;
  }

  /** QR modules (true = dark) scaled into the left 64×64, like setupui::draw. */
  private qr(modules: boolean[][]): void {
    const size = modules.length;
    const scale = Math.floor((64 - 4) / size);
    if (scale < 1) return;
    const quiet = Math.min(Math.floor((64 - size * scale) / 2), Math.max(2, scale + 1));
    const side = size * scale + 2 * quiet;
    const o = Math.floor((64 - side) / 2);
    this.fill(o, o, side, side, QR_LIGHT);
    modules.forEach((row, my) => row.forEach((dark, mx) => dark && this.fill(o + quiet + mx * scale, o + quiet + my * scale, scale, scale, 0)));
  }

  private centered(text: string, y: number, color: number, scale = 1): void {
    const width = text.length * this.font.advance * scale;
    this.text(text, Math.max(0, Math.floor((W - width) / 2)), y, color, scale);
  }

  private text(text: string, x0: number, y0: number, color: number, scale: number): void {
    let cx = x0;
    for (const ch of text) {
      const rows = this.font.glyphs[ch.codePointAt(0) ?? 63] ?? this.font.glyphs[63] ?? [];
      rows.forEach((bits, ry) => {
        for (let gx = 0; gx < 8; gx++) {
          if (!(bits & (0x80 >> gx))) continue;
          for (let sy = 0; sy < scale; sy++)
            for (let sx = 0; sx < scale; sx++) {
              const px = cx + gx * scale + sx;
              const py = y0 + ry * scale + sy;
              if (px >= 0 && px < W && py >= 0 && py < H) this.next[py * W + px] = color;
            }
        }
      });
      cx += this.font.advance * scale;
    }
  }

  private paint(brightness: number): void {
    const d = this.image.data;
    for (let i = 0; i < this.pixels.length; i++) {
      const p = this.pixels[i] ?? 0;
      const r = (p >> 11) & 0x1f;
      const g = (p >> 5) & 0x3f;
      const b = p & 0x1f;
      d[i * 4] = ((r << 3) | (r >> 2)) * brightness;
      d[i * 4 + 1] = ((g << 2) | (g >> 4)) * brightness;
      d[i * 4 + 2] = ((b << 3) | (b >> 2)) * brightness;
      d[i * 4 + 3] = 255;
    }
    this.small.getContext("2d")!.putImageData(this.image, 0, 0);
    const ctx = this.big.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.small, 0, 0, this.big.width, this.big.height);
    if (this.mask) {
      ctx.fillStyle = this.mask;
      ctx.fillRect(0, 0, this.big.width, this.big.height);
    }
  }

  /** Black everywhere except a round dot per pixel: the LED look (009 R2.1). */
  private ledMask(): CanvasPattern | null {
    const s = this.scale;
    const tile = document.createElement("canvas");
    tile.width = s;
    tile.height = s;
    const t = tile.getContext("2d")!;
    t.fillStyle = "#000";
    t.fillRect(0, 0, s, s);
    t.globalCompositeOperation = "destination-out";
    t.beginPath();
    t.arc(s / 2, s / 2, s * 0.42, 0, Math.PI * 2);
    t.fill();
    return this.big.getContext("2d")!.createPattern(tile, "repeat");
  }
}
