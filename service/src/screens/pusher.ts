import { createHash } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { ConnectedDevice, DeviceGateway } from "../gateway/gateway.js";
import type { LayerMeta, ScreenMeta } from "../protocol/messages.js";
import { createProviders, type Providers } from "../providers/index.js";
import { GeneralSettings, type ConfigDoc } from "../settings/schema.js";
import { encodeLayer } from "../render/encode.js";
import { maxBrightness } from "../render/power.js";
import type { ScreenTypeRegistry } from "./registry.js";
import { blockedReason } from "./gating.js";
import type { Screen, ScreenType } from "./types.js";

/** Where per-device settings come from (the config documents, 007/T5). */
export type DeviceSettingsSource = {
  name(deviceId: string): Promise<string>;
  /** Enabled type ids, in rotation order. */
  enabledTypes(deviceId: string, registry: ScreenTypeRegistry): Promise<string[]>;
  settings(deviceId: string, typeId: string): Promise<unknown>;
  durationMs(deviceId: string, typeId: string): Promise<number>;
  general(deviceId: string): Promise<ConfigDoc["general"]>;
};

export const defaultSettingsSource = (lookupName: (id: string) => Promise<string>): DeviceSettingsSource => ({
  name: lookupName,
  enabledTypes: async (_id, registry) => [...registry.values()].filter((t) => t.defaultEnabled).map((t) => t.id),
  settings: async () => ({}),
  durationMs: async () => 10_000,
  general: async () => GeneralSettings.parse({}),
});

export type PusherOptions = {
  gateway: DeviceGateway;
  registry: ScreenTypeRegistry;
  log: FastifyBaseLogger;
  providers?: Providers;
  source?: DeviceSettingsSource;
  now?: () => number;
};

type Encoded = { meta: ScreenMeta; binary: Buffer; hash: string };

type DeviceState = {
  device: ConnectedDevice;
  /** Screen ids each type produced last time, and the hash last sent per screen id. */
  byType: Map<string, string[]>;
  sent: Map<string, { hash: string; expiresAt: number; ttlMs: number }>;
  /** The screens as last sent, kept for the live preview (007 R5.3). */
  rendered: Map<string, Screen>;
  timers: NodeJS.Timeout[];
  playlistSent: boolean;
  /** Enabled type ids in rotation order, from the last full rebuild. */
  order: string[];
};

/**
 * Builds every enabled screen type for each connected device and pushes only what changed
 * (007 R7.1–R7.3). A reconnect gets a full sync (arch §6).
 */
export class ScreenPusher {
  private readonly devices = new Map<string, DeviceState>();
  private readonly providers: Providers;
  private readonly now: () => number;
  private source: DeviceSettingsSource;

  constructor(private readonly opts: PusherOptions) {
    this.providers = opts.providers ?? createProviders({});
    this.now = opts.now ?? Date.now;
    this.source = opts.source ?? defaultSettingsSource(async (id) => id);
    // Not awaited by anyone: a failure (e.g. the database going away) is logged, not left unhandled.
    opts.gateway.onDeviceReady((d) => void this.start(d).catch((err: unknown) => opts.log.warn({ err, deviceId: d.deviceId }, "screen push failed")));
    opts.gateway.onDeviceGone((id) => this.forget(id));
  }

  setSource(source: DeviceSettingsSource): void {
    this.source = source;
  }

  /** Rebuilds all screens of a device now (e.g. after a config change, 007 R4.4). */
  async refresh(deviceId: string): Promise<void> {
    const state = this.devices.get(deviceId);
    if (state) await this.buildAll(state);
  }

  /** A screen as last sent to an online device, for the preview (007 R5.3). */
  screen(deviceId: string, screenId: string): Screen | undefined {
    return this.devices.get(deviceId)?.rendered.get(screenId);
  }

  /** Ids of the screens an online device has, in rotation order (for "show screen", 007 R6.1). */
  screenIds(deviceId: string): string[] {
    const state = this.devices.get(deviceId);
    if (!state) return [];
    const priority = [...state.rendered.values()].filter((s) => s.class === "priority").map((s) => s.id);
    return [...priority, ...this.playlist(state)];
  }

  stop(): void {
    for (const id of [...this.devices.keys()]) this.forget(id);
  }

  private async start(device: ConnectedDevice): Promise<void> {
    this.forget(device.deviceId);
    const state: DeviceState = {
      device,
      byType: new Map(),
      sent: new Map(),
      rendered: new Map(),
      timers: [],
      playlistSent: false,
      order: [],
    };
    this.devices.set(device.deviceId, state);
    await this.buildAll(state);
    for (const type of this.opts.registry.values()) {
      state.timers.push(
        setInterval(
          () => void this.buildType(state, type).catch((err: unknown) => this.opts.log.warn({ err, deviceId: device.deviceId, type: type.id }, "screen build failed")),
          type.refreshMs,
        ),
      );
    }
  }

  private forget(deviceId: string): void {
    const state = this.devices.get(deviceId);
    if (!state) return;
    state.timers.forEach(clearInterval);
    this.devices.delete(deviceId);
  }

  private async buildAll(state: DeviceState): Promise<void> {
    // Compare against the playlist as it was before this rebuild changes the order.
    const before = this.playlist(state).join();
    // Types the firmware can't show are never sent (008 R4.3).
    state.order = (await this.source.enabledTypes(state.device.deviceId, this.opts.registry)).filter((id) => {
      const type = this.opts.registry.get(id);
      return type && !blockedReason(type, state.device.fw, state.device.caps);
    });
    const enabled = new Set(state.order);
    // Types that got disabled: delete their screens (007 R7.2).
    for (const [typeId, ids] of state.byType) {
      if (enabled.has(typeId)) continue;
      ids.forEach((id) => this.del(state, id));
      state.byType.delete(typeId);
    }
    for (const id of state.order) {
      const type = this.opts.registry.get(id);
      if (type) await this.buildType(state, type, false);
    }
    // One playlist for the whole rebuild; always on a fresh connection (full sync).
    if (!state.playlistSent || this.playlist(state).join() !== before) {
      this.sendPlaylist(state);
    }
  }

  private async buildType(state: DeviceState, type: ScreenType, sendPlaylist = true): Promise<void> {
    if (this.devices.get(state.device.deviceId) !== state) return;
    const deviceId = state.device.deviceId;
    if (!(await this.source.enabledTypes(deviceId, this.opts.registry)).includes(type.id)) return;
    if (blockedReason(type, state.device.fw, state.device.caps)) return;
    let screens: Screen[];
    let durationMs: number;
    let maxAmps: number;
    try {
      durationMs = await this.source.durationMs(deviceId, type.id);
      const general = await this.source.general(deviceId);
      maxAmps = general.max_current_a;
      const settings = type.settings.parse(await this.source.settings(deviceId, type.id));
      screens = await type.build({
        deviceId,
        name: await this.source.name(deviceId),
        fw: state.device.fw,
        caps: state.device.caps,
        settings,
        general,
        now: this.now(),
        providers: this.providers,
      });
    } catch (err) {
      // A failing type is left out without touching other screens (008 R4.4).
      this.opts.log.warn({ err, deviceId, type: type.id }, "screen build failed");
      return;
    }
    const ids = screens.map((s) => s.id);
    for (const old of state.byType.get(type.id) ?? []) if (!ids.includes(old)) this.del(state, old);
    const playlistChanged = (state.byType.get(type.id) ?? []).join() !== ids.join();
    state.byType.set(type.id, ids);
    for (const s of screens) {
      const enc = this.encode({ durationMs, ...s }, maxAmps);
      const last = state.sent.get(s.id);
      // Unchanged content isn't resent (007 R7.3) — unless the copy on the device is past
      // half its lifetime, so fresh-but-identical data doesn't expire there.
      if (last?.hash === enc.hash && last.expiresAt - this.now() > last.ttlMs / 2) continue;
      if (this.opts.gateway.send(deviceId, { type: "screen.put", screen: enc.meta }, enc.binary)) {
        state.sent.set(s.id, { hash: enc.hash, expiresAt: enc.meta.expires_at, ttlMs: s.ttlMs });
        state.rendered.set(s.id, s);
      }
    }
    if (playlistChanged && sendPlaylist) this.sendPlaylist(state);
  }

  private del(state: DeviceState, id: string): void {
    state.sent.delete(id);
    state.rendered.delete(id);
    this.opts.gateway.send(state.device.deviceId, { type: "screen.del", id });
  }

  private sendPlaylist(state: DeviceState): void {
    const ids = this.playlist(state);
    state.playlistSent = this.opts.gateway.send(state.device.deviceId, { type: "playlist", ids });
  }

  private playlist(state: DeviceState): string[] {
    return state.order.flatMap((t) => state.byType.get(t) ?? []);
  }

  private encode(s: Screen, maxAmps: number): Encoded {
    const payloads = s.layers.map((l) => encodeLayer(l.canvas));
    const layers: LayerMeta[] = s.layers.map((l, i) => ({
      x: l.x,
      y: l.y,
      w: l.canvas.width,
      h: l.canvas.height,
      bytes: payloads[i]?.length ?? 0,
      ...(l.scroll ? { scroll: l.scroll } : {}),
    }));
    const binary = Buffer.concat(payloads);
    // Highest brightness that keeps this screen within the power supply (001 NFR1).
    const cap = maxBrightness(s.layers, maxAmps);
    const stable = { id: s.id, class: s.class, wp: s.withPriority, d: s.durationMs, st: s.staleStyle, cap, layers };
    // Hash content, not expiry: a rebuilt identical screen is not resent.
    const hash = createHash("sha1").update(JSON.stringify(stable)).update(binary).digest("hex");
    const meta: ScreenMeta = {
      id: s.id,
      class: s.class ?? "normal",
      with_priority: s.withPriority ?? false,
      duration_ms: s.durationMs ?? 10_000,
      expires_at: this.now() + s.ttlMs,
      stale_style: s.staleStyle ?? false,
      max_brightness: cap,
      layers,
    };
    return { meta, binary, hash };
  }
}
