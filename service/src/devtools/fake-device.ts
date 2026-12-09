import { inflateSync } from "node:zlib";
import WebSocket from "ws";
import type { ScreenMeta, ServiceMessage } from "../protocol/messages.js";

export type ReceivedScreen = { meta: ScreenMeta; layers: Buffer[] };

/**
 * A stand-in for the firmware's `net` task (007 design, "Gateway" tests): speaks the
 * device protocol, keeps a screen store, and lets tests wait for messages.
 */
export class FakeDevice {
  readonly messages: ServiceMessage[] = [];
  readonly screens = new Map<string, ReceivedScreen>();
  playlist: string[] = [];
  token: string | undefined;
  closed: { code: number; reason: string } | undefined;
  private socket: WebSocket | undefined;
  private pendingPut: ScreenMeta | undefined;
  private waiters: (() => void)[] = [];

  constructor(
    readonly url: string,
    readonly hwId = "aabbccddeeff",
    readonly fw = "0.1.0",
  ) {}

  async connect(token = this.token): Promise<void> {
    this.closed = undefined;
    const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
    const socket = new WebSocket(this.url, { headers });
    this.socket = socket;
    socket.on("message", (data, isBinary) => this.receive(data as Buffer, isBinary));
    socket.on("close", (code, reason) => {
      this.closed = { code, reason: reason.toString() };
      this.notify();
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
  }

  hello(caps: string[] = []): void {
    this.sendRaw(JSON.stringify({ type: "hello", hw_id: this.hwId, fw: this.fw, caps }));
  }

  sendRaw(data: string | Buffer): void {
    this.socket?.send(data);
  }

  close(): void {
    this.socket?.close();
  }

  /** Resolves with the first received message matching `pred` (including earlier ones). */
  async waitFor<T extends ServiceMessage["type"]>(
    type: T,
    pred: (m: Extract<ServiceMessage, { type: T }>) => boolean = () => true,
    timeoutMs = 5000,
  ): Promise<Extract<ServiceMessage, { type: T }>> {
    const find = () =>
      this.messages.find((m): m is Extract<ServiceMessage, { type: T }> => m.type === type && pred(m as never));
    return this.until(find, `${type} message`, timeoutMs);
  }

  async waitForClose(timeoutMs = 5000): Promise<{ code: number; reason: string }> {
    return this.until(() => this.closed, "close", timeoutMs);
  }

  /** Decoded RGB565 pixels of a received layer. */
  pixels(screenId: string, layer = 0): Uint16Array {
    const s = this.screens.get(screenId);
    const data = s?.layers[layer];
    if (!data) throw new Error(`no layer ${layer} for ${screenId}`);
    const raw = inflateSync(data);
    return new Uint16Array(raw.buffer, raw.byteOffset, raw.length / 2);
  }

  private async until<T>(get: () => T | undefined, what: string, timeoutMs: number): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const v = get();
      if (v !== undefined) return v;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timed out waiting for ${what}`);
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, left);
        this.waiters.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }

  private receive(data: Buffer, isBinary: boolean): void {
    if (isBinary) {
      const meta = this.pendingPut;
      this.pendingPut = undefined;
      if (meta) {
        const layers: Buffer[] = [];
        let offset = 0;
        for (const l of meta.layers) {
          layers.push(data.subarray(offset, offset + l.bytes));
          offset += l.bytes;
        }
        this.screens.set(meta.id, { meta, layers });
      }
      return this.notify();
    }
    const msg = JSON.parse(data.toString()) as ServiceMessage;
    this.messages.push(msg);
    if (msg.type === "pair.ok") this.token = msg.token;
    if (msg.type === "auth.invalid") this.token = undefined;
    if (msg.type === "screen.put") this.pendingPut = msg.screen;
    if (msg.type === "screen.del") this.screens.delete(msg.id);
    if (msg.type === "playlist") this.playlist = msg.ids;
    this.notify();
  }

  private notify(): void {
    const w = this.waiters;
    this.waiters = [];
    w.forEach((fn) => fn());
  }
}
