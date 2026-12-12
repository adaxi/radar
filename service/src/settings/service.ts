import type { FastifyBaseLogger } from "fastify";
import type { DeviceGateway } from "../gateway/gateway.js";
import type { DeviceSettingsSource, ScreenPusher } from "../screens/pusher.js";
import type { ScreenTypeRegistry } from "../screens/registry.js";
import type { DeviceRepo } from "../store/devices.js";
import type { Author } from "../store/schema.js";
import { deviceConfig, enabledTypes, type ConfigDoc } from "./schema.js";
import type { ConfigStore, CurrentConfig, SaveResult, VersionInfo } from "./store.js";

/**
 * Connects saved configuration to devices: the pusher reads settings from it, and a save
 * reaches an online device straight away or an offline one on reconnect (007 R4.4, R4.5).
 */
export class SettingsService {
  private readonly cache = new Map<string, CurrentConfig>();

  constructor(
    private readonly store: ConfigStore,
    private readonly registry: ScreenTypeRegistry,
    private readonly gateway: DeviceGateway,
    private readonly pusher: ScreenPusher,
    private readonly devices: DeviceRepo,
    log?: Pick<FastifyBaseLogger, "warn">,
  ) {
    pusher.setSource(this.source());
    // Full sync on (re)connect includes the configuration (arch §6).
    gateway.onDeviceReady((d) => void this.sendConfig(d.deviceId).catch((err: unknown) => log?.warn({ err, deviceId: d.deviceId }, "sending config failed")));
  }

  async current(deviceId: string): Promise<CurrentConfig> {
    let c = this.cache.get(deviceId);
    if (!c) {
      c = await this.store.current(deviceId);
      this.cache.set(deviceId, c);
    }
    return c;
  }

  history(deviceId: string): Promise<VersionInfo[]> {
    return this.store.history(deviceId);
  }

  version(deviceId: string, version: number): Promise<ConfigDoc | undefined> {
    return this.store.get(deviceId, version);
  }

  async save(deviceId: string, doc: ConfigDoc, author: Author, baseVersion: number): Promise<SaveResult> {
    const result = await this.store.save(deviceId, doc, author, baseVersion);
    this.cache.delete(deviceId);
    if (result.ok) {
      await this.sendConfig(deviceId);
      await this.pusher.refresh(deviceId);
    }
    return result;
  }

  /** Drops a followed flight that's over from the settings (006 R4.4), as a new version. */
  async removeFollowed(deviceId: string, entry: { flight_no: string; date: string }): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { version, doc } = await this.current(deviceId);
      const screen = doc.screens.followed;
      const settings = screen?.settings as { flights?: { flight_no: string; date: string }[] } | undefined;
      const flights = settings?.flights ?? [];
      const kept = flights.filter((f) => !(f.flight_no === entry.flight_no && f.date === entry.date));
      if (!screen || kept.length === flights.length) return;
      const next: ConfigDoc = { ...doc, screens: { ...doc.screens, followed: { ...screen, settings: { ...settings, flights: kept } } } };
      if ((await this.save(deviceId, next, `radar (${entry.flight_no} is over)`, version)).ok) return;
    }
  }

  private async sendConfig(deviceId: string): Promise<void> {
    const { version, doc } = await this.current(deviceId);
    this.gateway.send(deviceId, { type: "config", version, doc: deviceConfig(doc, this.registry) });
  }

  private source(): DeviceSettingsSource {
    return {
      name: async (id) => (await this.devices.get(id))?.name ?? id,
      enabledTypes: async (id) => enabledTypes((await this.current(id)).doc, this.registry),
      settings: async (id, typeId) => (await this.current(id)).doc.screens[typeId]?.settings ?? {},
      general: async (id) => (await this.current(id)).doc.general,
      durationMs: async (id, typeId) => {
        const { doc } = await this.current(id);
        return (doc.screens[typeId]?.duration_s ?? doc.general.rotation.duration_s) * 1000;
      },
    };
  }
}
