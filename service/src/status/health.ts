import type { FastifyBaseLogger } from "fastify";
import type { DeviceGateway } from "../gateway/gateway.js";
import type { DeviceMessage } from "../protocol/messages.js";
import type { Db } from "../store/db.js";
import type { LogRow } from "../store/schema.js";

export type DeviceStatus = Omit<Extract<DeviceMessage, { type: "status" }>, "type">;
export type LogLevel = "e" | "w" | "i" | "d";

export const LOG_RETENTION_MS = 7 * 24 * 3600_000; // 007 design: purged after 7 days
const PURGE_EVERY_MS = 3600_000;
/** Device clocks before NTP sync report times near 1970: use the arrival time instead. */
const PLAUSIBLE_SINCE = Date.UTC(2025, 0, 1);

/** Stores what devices report about themselves: status and logs (007 R5.1, R5.2). */
export class DeviceHealth {
  private readonly waiters = new Map<string, ((s: DeviceStatus) => void)[]>();
  private purgeTimer: NodeJS.Timeout | undefined;
  /** Other hourly clean-ups run with the log purge (e.g. used sign-in links, 010 design). */
  private readonly purgeJobs: (() => Promise<unknown>)[] = [];

  constructor(
    private readonly db: Db,
    gateway: DeviceGateway,
    private readonly log: FastifyBaseLogger,
    private readonly now: () => number = Date.now,
  ) {
    gateway.onMessage((deviceId, msg) => void this.receive(deviceId, msg).catch((err: unknown) => this.log.error({ err }, "storing device report failed")));
    // "Last seen" for an offline device = when it went away (R5.4).
    gateway.onDeviceGone((deviceId) => void this.seen(deviceId).catch((err: unknown) => this.log.warn({ err }, "recording last seen failed")));
  }

  start(): void {
    this.purgeTimer = setInterval(() => {
      void this.purge().catch((err: unknown) => this.log.warn({ err }, "purging device logs failed"));
      for (const job of this.purgeJobs) void job().catch((err: unknown) => this.log.warn({ err }, "hourly purge failed"));
    }, PURGE_EVERY_MS);
  }

  /** Adds a clean-up to the hourly purge. */
  alsoPurge(job: () => Promise<unknown>): void {
    this.purgeJobs.push(job);
  }

  stop(): void {
    clearInterval(this.purgeTimer);
  }

  async status(deviceId: string): Promise<{ status: DeviceStatus; updatedAt: Date } | undefined> {
    const row = await this.db.selectFrom("device_status").selectAll().where("device_id", "=", deviceId).executeTakeFirst();
    if (!row) return undefined;
    const status = (typeof row.status === "string" ? JSON.parse(row.status) : row.status) as DeviceStatus;
    return { status, updatedAt: row.updated_at };
  }

  /** Newest first; at most `limit`, optionally only one level and up (e = errors only). */
  logs(deviceId: string, level?: LogLevel, limit = 200): Promise<LogRow[]> {
    const order: LogLevel[] = ["e", "w", "i", "d"];
    const levels = level ? order.slice(0, order.indexOf(level) + 1) : order;
    return this.db
      .selectFrom("device_logs")
      .selectAll()
      .where("device_id", "=", deviceId)
      .where("level", "in", levels)
      .orderBy("t", "desc")
      .orderBy("id", "desc")
      .limit(limit)
      .execute();
  }

  /** Resolves with the next status report, or undefined after `timeoutMs` (used by the preview, R5.3). */
  nextStatus(deviceId: string, timeoutMs: number): Promise<DeviceStatus | undefined> {
    return new Promise((resolve) => {
      const done = (s?: DeviceStatus) => {
        clearTimeout(timer);
        this.waiters.set(deviceId, (this.waiters.get(deviceId) ?? []).filter((w) => w !== done));
        resolve(s);
      };
      const timer = setTimeout(() => done(), timeoutMs);
      this.waiters.set(deviceId, [...(this.waiters.get(deviceId) ?? []), done]);
    });
  }

  async purge(): Promise<number> {
    const res = await this.db.deleteFrom("device_logs").where("t", "<", new Date(this.now() - LOG_RETENTION_MS)).executeTakeFirst();
    return Number(res.numDeletedRows);
  }

  private async seen(deviceId: string): Promise<void> {
    await this.db.updateTable("devices").set({ last_seen: new Date(this.now()) }).where("id", "=", deviceId).execute();
  }

  private async receive(deviceId: string, msg: DeviceMessage): Promise<void> {
    const at = new Date(this.now());
    if (msg.type === "status") {
      const status: DeviceStatus = { ...msg };
      delete (status as { type?: string }).type;
      const json = JSON.stringify(status);
      await this.db
        .insertInto("device_status")
        .values({ device_id: deviceId, status: json, updated_at: at })
        .onDuplicateKeyUpdate({ status: json, updated_at: at })
        .execute();
      await this.db.updateTable("devices").set({ last_seen: at, fw_current: status.fw }).where("id", "=", deviceId).execute();
      for (const w of this.waiters.get(deviceId) ?? []) w(status);
    } else if (msg.type === "log" && !msg.live && msg.entries.length) {
      // Live lines only go to open live log pages (011 R2.4).
      await this.db
        .insertInto("device_logs")
        .values(
          msg.entries.map((e) => ({
            device_id: deviceId,
            t: new Date(e.t >= PLAUSIBLE_SINCE ? e.t : at.getTime()),
            level: e.lvl,
            msg: e.msg,
          })),
        )
        .execute();
    }
  }
}
