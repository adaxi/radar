import { createReadStream } from "node:fs";
import type { FastifyBaseLogger } from "fastify";
import { newToken } from "../crypto.js";
import type { ConnectedDevice, DeviceGateway } from "../gateway/gateway.js";
import { parseVersion } from "../screens/gating.js";
import type { Db } from "../store/db.js";
import type { DeviceRow, FirmwareRow } from "../store/schema.js";
import type { FirmwareReleases } from "./releases.js";

// Firmware updates, service half (008 R1.2–R1.6, R2.3): which version each device should
// run, the `ota` command that tells it, the authenticated download, and what the device
// reports back. The device verifies, installs and rolls back on its own (008 design).

export type OtaArgs = { version: string; url: string; size: number; sha256: string; signature: string; urgent: boolean };

/** "emulator-0.2.0" and "0.2.0" are the same release. */
export function sameVersion(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = a ? parseVersion(a) : undefined;
  const y = b ? parseVersion(b) : undefined;
  return !!x && !!y && x.join(".") === y.join(".");
}

export class FirmwareRollout {
  constructor(
    private readonly db: Db,
    private readonly gateway: DeviceGateway,
    private readonly releases: FirmwareReleases,
    private readonly publicUrl: string,
    private readonly log: FastifyBaseLogger,
  ) {
    gateway.onDeviceReady((d) => void this.onReady(d).catch((err: unknown) => this.log.error({ err }, "firmware check failed")));
    gateway.onMessage((deviceId, msg) => {
      if (msg.type === "ota.progress") void this.progress(deviceId, msg.version, msg.pct);
      if (msg.type === "ack" && msg.id.startsWith("ota:")) void this.result(deviceId, msg.ok, msg.err);
    });
  }

  /** Any user of the device may pick any uploaded version, older ones included (008 R1.2). */
  async setTarget(device: DeviceRow, version: string, urgent: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
    const release = await this.release(version);
    if (!release) return { ok: false, error: `Version ${version} hasn't been uploaded.` };
    if (sameVersion(device.fw_current, version) && device.fw_state !== "pending") {
      return { ok: false, error: `The device already runs ${version}.` };
    }
    await this.update(device.id, { fw_target: version, fw_urgent: urgent, fw_state: "pending", fw_progress: null, fw_message: null });
    this.send(device.id, release, urgent);
    return { ok: true };
  }

  /** The firmware file for an authenticated device (008 R1.3). */
  async download(version: string): Promise<{ release: FirmwareRow; stream: NodeJS.ReadableStream } | undefined> {
    const release = await this.release(version);
    return release ? { release, stream: createReadStream(release.file) } : undefined;
  }

  private release(version: string): Promise<FirmwareRow | undefined> {
    return this.releases.list().then((all) => all.find((r) => r.version === version));
  }

  private send(deviceId: string, r: FirmwareRow, urgent: boolean): void {
    const args: OtaArgs = {
      version: r.version,
      url: `${this.publicUrl}/device/firmware/${encodeURIComponent(r.version)}`,
      size: r.size,
      sha256: r.sha256,
      signature: r.signature,
      urgent,
    };
    this.gateway.send(deviceId, { type: "cmd", id: `ota:${r.version}:${newToken().slice(0, 8)}`, name: "ota", args });
  }

  /** On every (re)connect: report a rollback, notice a finished install, or (re)send a pending update. */
  private async onReady(d: ConnectedDevice): Promise<void> {
    const row = await this.db.selectFrom("devices").selectAll().where("id", "=", d.deviceId).executeTakeFirst();
    if (!row) return;
    if (d.rolledBackFrom) {
      await this.update(d.deviceId, {
        fw_state: "rolled_back",
        fw_target: d.fw, // don't push the broken version again (008 design)
        fw_progress: null,
        fw_message: `${d.rolledBackFrom} didn't start properly, so the device went back to ${d.fw}.`,
      });
      return;
    }
    if (!row.fw_target) return;
    if (sameVersion(d.fw, row.fw_target)) {
      // A rollback notice stays until the owner picks a version (bench: the next reconnect hid it).
      if (row.fw_state !== "installed" && row.fw_state !== "rolled_back") {
        await this.update(d.deviceId, { fw_state: "installed", fw_progress: 100, fw_message: null });
      }
      return;
    }
    if (row.fw_state === "pending" || row.fw_state === "downloading") {
      const release = await this.release(row.fw_target);
      if (release) this.send(d.deviceId, release, Boolean(row.fw_urgent)); // MySQL returns 0/1
    }
  }

  private async progress(deviceId: string, version: string, pct: number): Promise<void> {
    await this.db
      .updateTable("devices")
      .set({ fw_state: "downloading", fw_progress: pct })
      .where("id", "=", deviceId)
      .where("fw_target", "=", version)
      .execute();
  }

  /** `ack ok` = installed and rebooting; the next hello confirms the version. */
  private async result(deviceId: string, ok: boolean, err?: string): Promise<void> {
    // Verified and written; the device restarts into it, and its next hello confirms it.
    if (ok) await this.update(deviceId, { fw_state: "restarting", fw_progress: 100, fw_message: null });
    else await this.update(deviceId, { fw_state: "failed", fw_message: (err ?? "Update failed").slice(0, 200) });
  }

  private async update(id: string, set: Partial<Pick<DeviceRow, "fw_target" | "fw_state" | "fw_progress" | "fw_message" | "fw_urgent">>) {
    await this.db.updateTable("devices").set(set).where("id", "=", id).execute();
  }
}
