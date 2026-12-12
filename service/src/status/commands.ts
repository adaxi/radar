import type { FastifyBaseLogger } from "fastify";
import { newId } from "../crypto.js";
import type { DeviceGateway } from "../gateway/gateway.js";
import type { Db } from "../store/db.js";
import { authorId, authorName, type Author, type CommandRow, type CommandState } from "../store/schema.js";

/** Commands a user can send (007 R6.1, R6.2); `status_now` is the preview's refresh (R5.3). */
export const COMMANDS = ["reboot", "test_pattern", "show_screen", "setup_mode", "status_now"] as const;
export type CommandName = (typeof COMMANDS)[number];

export type CommandOptions = {
  /** A command for an offline device waits this long for it to come back (007 design: 10 min). */
  queueMs?: number;
  /** A sent command with no ack after this is marked failed. */
  ackTimeoutMs?: number;
  now?: () => number;
};

/** Remote commands with a visible lifecycle: queued → sent → done/failed (007 R6.3). */
export class Commands {
  private readonly ackTimers = new Map<string, NodeJS.Timeout>();
  private readonly queueMs: number;
  private readonly ackTimeoutMs: number;
  private readonly now: () => number;

  constructor(
    private readonly db: Db,
    private readonly gateway: DeviceGateway,
    private readonly log: FastifyBaseLogger,
    opts: CommandOptions = {},
  ) {
    this.queueMs = opts.queueMs ?? 10 * 60_000;
    this.ackTimeoutMs = opts.ackTimeoutMs ?? 30_000;
    this.now = opts.now ?? Date.now;
    gateway.onDeviceReady((d) => void this.flush(d.deviceId).catch((err: unknown) => this.log.error({ err }, "flushing commands failed")));
    gateway.onMessage((deviceId, msg) => {
      if (msg.type === "ack") void this.ack(deviceId, msg.id, msg.ok, msg.err);
    });
  }

  async send(deviceId: string, name: CommandName, args: Record<string, unknown>, by: Author): Promise<string> {
    const id = newId("cmd");
    await this.db
      .insertInto("commands")
      .values({ id, device_id: deviceId, name, args: JSON.stringify(args), created_by: authorName(by), author_id: authorId(by), state: "queued" })
      .execute();
    await this.deliver({ id, deviceId, name, args });
    return id;
  }

  list(deviceId: string, limit = 10): Promise<CommandRow[]> {
    return this.db
      .selectFrom("commands")
      .selectAll()
      .where("device_id", "=", deviceId)
      .where("name", "!=", "status_now")
      .orderBy("created_at", "desc")
      .limit(limit)
      .execute();
  }

  get(id: string): Promise<CommandRow | undefined> {
    return this.db.selectFrom("commands").selectAll().where("id", "=", id).executeTakeFirst();
  }

  stop(): void {
    this.ackTimers.forEach(clearTimeout);
    this.ackTimers.clear();
  }

  private async deliver(c: { id: string; deviceId: string; name: string; args: Record<string, unknown> }): Promise<void> {
    if (!this.gateway.isOnline(c.deviceId)) return;
    // Marked sent before sending, so a fast ack can't be overwritten by this update.
    await this.setState(c.id, "sent", null, "queued");
    if (!this.gateway.send(c.deviceId, { type: "cmd", id: c.id, name: c.name, args: c.args })) {
      await this.setState(c.id, "queued", null, "sent");
      return;
    }
    this.ackTimers.set(
      c.id,
      setTimeout(() => void this.setState(c.id, "failed", "The device didn't answer.", "sent"), this.ackTimeoutMs),
    );
  }

  /** Queued commands go out when the device reconnects, unless they waited too long. */
  private async flush(deviceId: string): Promise<void> {
    const queued = await this.db
      .selectFrom("commands")
      .selectAll()
      .where("device_id", "=", deviceId)
      .where("state", "=", "queued")
      .orderBy("created_at")
      .execute();
    for (const c of queued) {
      if (this.now() - c.created_at.getTime() > this.queueMs) {
        await this.setState(c.id, "failed", "The device stayed offline too long.");
        continue;
      }
      const args = (typeof c.args === "string" ? JSON.parse(c.args) : c.args) as Record<string, unknown>;
      await this.deliver({ id: c.id, deviceId, name: c.name, args });
    }
  }

  private async ack(deviceId: string, id: string, ok: boolean, err?: string): Promise<void> {
    clearTimeout(this.ackTimers.get(id));
    this.ackTimers.delete(id);
    await this.db
      .updateTable("commands")
      .set({ state: ok ? "done" : "failed", result: ok ? null : (err ?? "failed").slice(0, 500), updated_at: new Date(this.now()) })
      .where("id", "=", id)
      .where("device_id", "=", deviceId)
      .execute();
  }

  private async setState(id: string, state: CommandState, result: string | null, onlyFrom?: CommandState): Promise<void> {
    let q = this.db.updateTable("commands").set({ state, result, updated_at: new Date(this.now()) }).where("id", "=", id);
    if (onlyFrom) q = q.where("state", "=", onlyFrom);
    await q.execute();
  }
}
