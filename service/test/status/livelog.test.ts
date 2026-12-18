import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectedDevice } from "../../src/gateway/gateway.js";
import type { DeviceMessage, ServiceMessage } from "../../src/protocol/messages.js";
import { LiveLog, type LiveEvent } from "../../src/status/livelog.js";

/** Just enough of the gateway for the live log hub. */
class FakeGateway {
  sent: { deviceId: string; msg: ServiceMessage }[] = [];
  online = new Set<string>();
  private ready: ((d: ConnectedDevice) => void)[] = [];
  private gone: ((id: string) => void)[] = [];
  private messages: ((id: string, m: DeviceMessage) => void)[] = [];
  send(deviceId: string, msg: ServiceMessage) {
    if (!this.online.has(deviceId)) return false;
    this.sent.push({ deviceId, msg });
    return true;
  }
  isOnline(id: string) {
    return this.online.has(id);
  }
  onDeviceReady(fn: (d: ConnectedDevice) => void) {
    this.ready.push(fn);
  }
  onDeviceGone(fn: (id: string) => void) {
    this.gone.push(fn);
  }
  onMessage(fn: (id: string, m: DeviceMessage) => void) {
    this.messages.push(fn);
  }
  connect(id: string) {
    this.online.add(id);
    for (const fn of this.ready) fn({ deviceId: id, hwId: "", fw: "", caps: [], connectedAt: 0, rolledBackFrom: undefined });
  }
  disconnect(id: string) {
    this.online.delete(id);
    for (const fn of this.gone) fn(id);
  }
  deliver(id: string, m: DeviceMessage) {
    for (const fn of this.messages) fn(id, m);
  }
  asks(id = "d1") {
    return this.sent.filter((s) => s.deviceId === id && s.msg.type === "log.live").length;
  }
}

// 011 T2: the live log hub (R2.2, R2.3, R2.4, R2.6).
describe("LiveLog", () => {
  let gw: FakeGateway;
  let live: LiveLog;
  beforeEach(() => {
    vi.useFakeTimers();
    gw = new FakeGateway();
    gw.online.add("d1");
    live = new LiveLog(gw);
  });
  afterEach(() => {
    live.stop();
    vi.useRealTimers();
  });

  it("asks the device to stream for 30 s when the first page opens, and renews every 10 s (R2.2, R2.3)", () => {
    const events: LiveEvent[] = [];
    live.subscribe("d1", (e) => events.push(e));
    expect(events).toEqual([{ kind: "state", online: true }]);
    expect(gw.sent).toEqual([{ deviceId: "d1", msg: { type: "log.live", for_s: 30 } }]);
    live.subscribe("d1", () => {}); // a second page: no extra request
    expect(gw.asks()).toBe(1);
    vi.advanceTimersByTime(10_000);
    expect(gw.asks()).toBe(2);
    vi.advanceTimersByTime(20_000);
    expect(gw.asks()).toBe(4);
  });

  it("stops renewing once the last page has closed, so the device stops 30 s later (R2.3)", () => {
    const a = live.subscribe("d1", () => {});
    const b = live.subscribe("d1", () => {});
    a();
    vi.advanceTimersByTime(10_000);
    expect(gw.asks()).toBe(2); // b still open
    b();
    b(); // closing twice is harmless
    vi.advanceTimersByTime(60_000);
    expect(gw.asks()).toBe(2);
    expect(live.viewers("d1")).toBe(0);
  });

  it("passes live lines with the dropped count to every page, and ignores stored logs (R2.2, R2.4, R2.7)", () => {
    const a: LiveEvent[] = [];
    const b: LiveEvent[] = [];
    live.subscribe("d1", (e) => a.push(e));
    live.subscribe("d1", (e) => b.push(e));
    const other: LiveEvent[] = [];
    gw.online.add("d2");
    live.subscribe("d2", (e) => other.push(e));
    const entries = [{ t: 1766073600000, lvl: "i" as const, msg: "playlist: 3 screens" }];
    gw.deliver("d1", { type: "log", live: true, dropped: 4, entries });
    gw.deliver("d1", { type: "log", entries: [{ t: 1, lvl: "w", msg: "stored, not live" }] });
    expect(a.slice(1)).toEqual([{ kind: "lines", entries, dropped: 4 }]);
    expect(b.slice(1)).toEqual(a.slice(1));
    expect(other).toEqual([{ kind: "state", online: true }]);
  });

  it("says when the device goes offline and asks again as soon as it is back (R2.6)", () => {
    gw.online.delete("d1");
    const events: LiveEvent[] = [];
    live.subscribe("d1", (e) => events.push(e));
    expect(events).toEqual([{ kind: "state", online: false }]);
    expect(gw.asks()).toBe(0);
    gw.connect("d1");
    expect(gw.asks()).toBe(1);
    gw.disconnect("d1");
    gw.connect("d1");
    expect(events).toEqual([
      { kind: "state", online: false },
      { kind: "state", online: true },
      { kind: "state", online: false },
      { kind: "state", online: true },
    ]);
    expect(gw.asks()).toBe(2);
  });

  it("doesn't ask a device nobody watches when it connects", () => {
    gw.connect("d3");
    expect(gw.asks("d3")).toBe(0);
  });
});
