import type { ScreenMeta, ServiceMessage } from "../protocol/messages.js";
import { LiveStream, type LiveLevel } from "../shared/livelog.js";
import { extendForScroll } from "../shared/rotation.js";

// The emulator's stand-in for the firmware `net` task (009 R1, R3.3): speaks the device
// protocol (arch §6) from the browser and keeps the received screens and configuration.

export type StoredScreen = { meta: ScreenMeta; layers: Uint16Array[] };

export type DeviceConfig = {
  timezone?: string;
  brightness?: number;
  night?: { enabled: boolean; start: string; end: string; brightness: number; off: boolean };
  rotation?: { duration_s: number; flight_priority: boolean; order: string[] };
  // `panel` (011 R1) is ignored: a browser has no panel timing.
};

export type Connection = "connecting" | "pairing" | "online" | "offline";

const HW_KEY = "radar-emulator-hw-id";
const TOKEN_KEY = "radar-emulator-token";
const FW_KEY = "radar-emulator-fw";

function store(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined; // private mode etc.: the emulator still works, just forgets on reload
  }
}

async function inflate(data: Uint8Array): Promise<Uint16Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint16Array(await new Response(stream).arrayBuffer()); // little-endian, as sent
}

export class EmulatorClient {
  connection: Connection = "connecting";
  deviceId: string | undefined;
  pairCode: { code: string; expiresAt: number } | undefined;
  readonly screens = new Map<string, StoredScreen>();
  playlist: string[] = [];
  config: DeviceConfig = {};
  configVersion: number | undefined;
  readonly log: string[] = [];
  onChange: () => void = () => {};
  /** Screen on the panel, for status reports. */
  currentScreen: () => string | null = () => null;
  /** Runs a remote command (007 R6); the result is sent back as the ack. */
  onCommand: (
    name: string,
    args: Record<string, unknown>,
  ) => { ok: boolean; err?: string } | Promise<{ ok: boolean; err?: string }> = () => ({
    ok: false,
    err: "not supported by the emulator",
  });

  private ws: WebSocket | undefined;
  private pendingPut: ScreenMeta | undefined;
  private backoffMs = 1000;
  private timer: number | undefined;
  private manualOffline = false;
  private readonly startedAt = Date.now();
  /** Live log (011 R2): log lines mirrored while a live log page is open. */
  private readonly live = new LiveStream();
  private liveTimer: number | undefined;
  private memoryHwId: string | undefined;
  private memoryToken: string | undefined;

  constructor(
    private readonly url: string,
    private readonly builtFw: string,
  ) {}

  /** Firmware version reported: the page's, or one "installed" by a pretend update (008). */
  get fw(): string {
    return store()?.getItem(FW_KEY) ?? this.builtFw;
  }

  /** Pretend an update installed: report this version from the next connection. */
  installFirmware(version: string): void {
    store()?.setItem(FW_KEY, `emulator-${version}`);
  }

  /** Authorization for device-only downloads (firmware, 008 R1.3). */
  authHeader(): Record<string, string> {
    return this.token ? { authorization: `Bearer ${this.token}` } : {};
  }

  /** Reports update progress like a device (008 R1.5). */
  otaProgress(version: string, pct: number): void {
    this.send({ type: "ota.progress", version, pct });
  }

  /** Stable per browser profile (009 R1.3). */
  get hwId(): string {
    const s = store();
    let id = s?.getItem(HW_KEY) ?? this.memoryHwId;
    if (!id) {
      const bytes = crypto.getRandomValues(new Uint8Array(5));
      id = `e0${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
      s?.setItem(HW_KEY, id);
      this.memoryHwId = id;
    }
    return id;
  }

  private get token(): string | undefined {
    return store()?.getItem(TOKEN_KEY) ?? this.memoryToken;
  }

  private set token(t: string | undefined) {
    this.memoryToken = t;
    const s = store();
    if (t) s?.setItem(TOKEN_KEY, t);
    else s?.removeItem(TOKEN_KEY);
  }

  connect(): void {
    this.manualOffline = false;
    window.clearTimeout(this.timer);
    this.ws?.close();
    this.connection = "connecting";
    const protocols = ["radar.v1", ...(this.token ? [`token.${this.token}`] : [])];
    const ws = new WebSocket(this.url, protocols);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.backoffMs = 1000;
      this.note("service: connected");
      this.send({ type: "hello", hw_id: this.hwId, fw: this.fw, caps: ["scroll", "slide", "emulator"] });
    };
    ws.onmessage = (ev) => void this.receive(ev.data as string | ArrayBuffer);
    ws.onclose = () => {
      if (this.ws !== ws) return;
      if (this.connection !== "offline") this.note("service: connection lost", "w");
      this.connection = "offline";
      this.changed();
      if (!this.manualOffline) {
        // Shorter cap than the firmware's 5 min: this is a dev tool (009 design).
        this.timer = window.setTimeout(() => this.connect(), this.backoffMs);
        this.backoffMs = Math.min(this.backoffMs * 2, 30_000);
      }
    };
    this.changed();
  }

  /** Simulates going offline (009 R3.2). */
  disconnect(): void {
    this.manualOffline = true;
    window.clearTimeout(this.timer);
    this.ws?.close();
    this.connection = "offline";
    this.changed();
  }

  /** Behave like a brand-new device (009 R1.4). */
  forget(): void {
    this.token = undefined;
    store()?.removeItem(HW_KEY);
    store()?.removeItem(FW_KEY);
    this.memoryHwId = undefined;
    this.deviceId = undefined;
    this.screens.clear();
    this.playlist = [];
    this.config = {};
    this.configVersion = undefined;
    this.connect();
  }

  sendStatus(screen: string | null): void {
    this.send({
      type: "status",
      fw: this.fw,
      uptime_s: Math.floor((Date.now() - this.startedAt) / 1000),
      reset_reason: "emulator",
      ...(screen ? { screen } : {}),
    });
  }

  private send(msg: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** One log line: the inspector shows it, and it goes to an open live log page (011 R2.2). */
  note(line: string, lvl: LiveLevel = "i"): void {
    this.log.unshift(`${new Date().toLocaleTimeString()} ${line}`);
    this.log.length = Math.min(this.log.length, 50);
    const now = Date.now();
    this.live.add(now, { t: now, lvl, msg: line.slice(0, 500) });
  }

  /** Sends queued live lines every 250 ms while streaming; stops by itself 30 s after the last request (R2.3). */
  private streamLive(forS: number): void {
    this.live.request(forS, Date.now());
    if (this.liveTimer !== undefined) return;
    this.liveTimer = window.setInterval(() => {
      const batch = this.live.take();
      if (batch) this.send({ type: "log", live: true, ...batch });
      if (!this.live.active(Date.now()) && !batch) {
        window.clearInterval(this.liveTimer);
        this.liveTimer = undefined;
      }
    }, 250);
  }

  private changed(): void {
    this.onChange();
  }

  private async receive(data: string | ArrayBuffer): Promise<void> {
    if (typeof data !== "string") {
      const meta = this.pendingPut;
      this.pendingPut = undefined;
      if (!meta) return;
      try {
        const bytes = new Uint8Array(data);
        const layers: Uint16Array[] = [];
        let offset = 0;
        for (const l of meta.layers) {
          layers.push(await inflate(bytes.subarray(offset, offset + l.bytes)));
          offset += l.bytes;
        }
        this.screens.set(meta.id, { meta: { ...meta, duration_ms: extendForScroll(meta.duration_ms, meta.layers) }, layers });
        this.note(`screen ${meta.id} received (${data.byteLength} bytes)`);
      } catch {
        this.note(`could not decode ${meta.id}`, "w");
      }
      return this.changed();
    }
    const msg = JSON.parse(data) as ServiceMessage;
    switch (msg.type) {
      case "pair.code":
        this.connection = "pairing";
        this.pairCode = { code: msg.code, expiresAt: msg.expires_at };
        break;
      case "pair.ok":
        this.token = msg.token;
        this.note(`paired as ${msg.device_id}`);
        break;
      case "auth.invalid":
        this.token = undefined;
        this.note("token refused: pairing again");
        break;
      case "hello.ok":
        this.connection = "online";
        this.deviceId = msg.device_id;
        this.pairCode = undefined;
        this.sendStatus(this.currentScreen()); // report right after connecting, like the device (005 R4.3)
        break;
      case "config":
        this.config = msg.doc as DeviceConfig;
        this.configVersion = msg.version;
        this.note(`config v${msg.version}`);
        break;
      case "screen.put":
        this.pendingPut = msg.screen;
        return;
      case "screen.del":
        this.screens.delete(msg.id);
        this.note(`screen ${msg.id} removed`);
        break;
      case "playlist":
        this.playlist = msg.ids;
        this.note(`playlist: ${msg.ids.length} screens`);
        break;
      case "log.live":
        this.streamLive(msg.for_s); // 011 R2.2
        return;
      case "cmd": {
        const result = await Promise.resolve(this.onCommand(msg.name, msg.args ?? {})).catch((err: unknown) => ({
          ok: false,
          err: String(err),
        }));
        this.send({ type: "ack", id: msg.id, ...result });
        this.note(`command ${msg.name}: ${result.ok ? "done" : result.err}`, result.ok ? "i" : "w");
        break;
      }
    }
    this.changed();
  }
}
