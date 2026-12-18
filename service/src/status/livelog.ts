import type { DeviceGateway } from "../gateway/gateway.js";
import type { LogEntry } from "../protocol/messages.js";

/** What an open live log page receives (011 R2.2, R2.6, R2.7). */
export type LiveEvent = { kind: "state"; online: boolean } | { kind: "lines"; entries: LogEntry[]; dropped: number };
export type LiveListener = (e: LiveEvent) => void;

export type LiveLogOptions = {
  /** How often the request to stream is renewed while someone watches (011 design: 10 s). */
  renewMs?: number;
  /** How long each request lasts on the device: it stops this long after the last renewal (R2.3). */
  forS?: number;
};

type Gateway = Pick<DeviceGateway, "send" | "isOnline" | "onDeviceReady" | "onDeviceGone" | "onMessage">;

/**
 * Live device logs (011 R2): while at least one page listens to a device, asks it to
 * stream and renews the request; passes its live lines to every listener and keeps none
 * of them (R2.4).
 */
export class LiveLog {
  private readonly listeners = new Map<string, Set<LiveListener>>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly renewMs: number;
  private readonly forS: number;

  constructor(
    private readonly gateway: Gateway,
    opts: LiveLogOptions = {},
  ) {
    this.renewMs = opts.renewMs ?? 10_000;
    this.forS = opts.forS ?? 30;
    gateway.onDeviceReady((d) => {
      if (!this.listeners.has(d.deviceId)) return;
      this.ask(d.deviceId); // back after a disconnect: carry on without a reload (R2.6)
      this.emit(d.deviceId, { kind: "state", online: true });
    });
    gateway.onDeviceGone((deviceId) => this.emit(deviceId, { kind: "state", online: false }));
    gateway.onMessage((deviceId, msg) => {
      if (msg.type !== "log" || !msg.live) return;
      this.emit(deviceId, { kind: "lines", entries: msg.entries, dropped: msg.dropped ?? 0 });
    });
  }

  /** Starts listening; the first event says whether the device is online. Returns the unsubscribe. */
  subscribe(deviceId: string, fn: LiveListener): () => void {
    let set = this.listeners.get(deviceId);
    if (!set) {
      set = new Set();
      this.listeners.set(deviceId, set);
      this.ask(deviceId);
      this.timers.set(
        deviceId,
        setInterval(() => this.ask(deviceId), this.renewMs),
      );
    }
    set.add(fn);
    fn({ kind: "state", online: this.gateway.isOnline(deviceId) });
    return () => {
      const s = this.listeners.get(deviceId);
      if (!s?.delete(fn) || s.size) return;
      // Nobody left: stop renewing; the device stops by itself `forS` later (R2.3).
      this.listeners.delete(deviceId);
      clearInterval(this.timers.get(deviceId));
      this.timers.delete(deviceId);
    };
  }

  viewers(deviceId: string): number {
    return this.listeners.get(deviceId)?.size ?? 0;
  }

  stop(): void {
    this.timers.forEach(clearInterval);
    this.timers.clear();
    this.listeners.clear();
  }

  private ask(deviceId: string): void {
    this.gateway.send(deviceId, { type: "log.live", for_s: this.forS });
  }

  private emit(deviceId: string, e: LiveEvent): void {
    for (const fn of this.listeners.get(deviceId) ?? []) fn(e);
  }
}
