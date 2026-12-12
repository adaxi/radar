// Device events (010 design "Device events"): who shared a device, stopped sharing it,
// left it (R9.8) or moved it to another account (R7.4), and when. The history page shows
// them between the configuration versions.

import type { Kysely, Transaction } from "kysely";
import type { Db } from "../store/db.js";
import type { Database, DeviceEventKind } from "../store/schema.js";

/** `email`: the address shared with, stopped or left; `name`: that account's display name then, if it had one. */
export type ShareDetail = { email: string; name: string | null };
/** Display names of the old and new owner (R7.4, T10). */
export type MoveDetail = { from: string; to: string };

export type DeviceEvent =
  | { kind: "shared" | "unshared" | "left"; t: Date; actorName: string; detail: ShareDetail }
  | { kind: "moved"; t: Date; actorName: string; detail: MoveDetail };

/** The account that acted, with its display name at the time (R4.5). */
export type Actor = { id: string; name: string };

type Executor = Kysely<Database> | Transaction<Database>;

export class DeviceEvents {
  constructor(private readonly db: Db) {}

  /** Writes one event; pass the transaction the change itself runs in. */
  static async record(
    db: Executor,
    deviceId: string,
    actor: Actor,
    kind: DeviceEventKind,
    detail: ShareDetail | MoveDetail,
  ): Promise<void> {
    await db
      .insertInto("device_events")
      .values({ device_id: deviceId, actor_id: actor.id, actor_name: actor.name, kind, detail: JSON.stringify(detail) })
      .execute();
  }

  /** The device's newest events first. */
  async list(deviceId: string, limit = 50): Promise<DeviceEvent[]> {
    const rows = await this.db
      .selectFrom("device_events")
      .select(["t", "actor_name", "kind", "detail"])
      .where("device_id", "=", deviceId)
      .orderBy("t", "desc")
      .orderBy("id", "desc")
      .limit(limit)
      .execute();
    // mysql2 parses JSON columns; accept a string too.
    return rows.map((r) => ({
      kind: r.kind,
      t: r.t,
      actorName: r.actor_name,
      detail: typeof r.detail === "string" ? JSON.parse(r.detail) : r.detail,
    })) as DeviceEvent[];
  }
}
