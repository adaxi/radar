import { newId } from "../crypto.js";
import type { Db } from "./db.js";
import type { DeviceRow } from "./schema.js";

export class DeviceRepo {
  constructor(private readonly db: Db) {}

  list(): Promise<DeviceRow[]> {
    return this.db.selectFrom("devices").selectAll().orderBy("name").execute();
  }

  get(id: string): Promise<DeviceRow | undefined> {
    return this.db.selectFrom("devices").selectAll().where("id", "=", id).executeTakeFirst();
  }

  findByTokenHash(tokenHash: string): Promise<DeviceRow | undefined> {
    return this.db.selectFrom("devices").selectAll().where("token_hash", "=", tokenHash).executeTakeFirst();
  }

  /**
   * Links hardware to the service. Re-pairing the same hardware (e.g. after a revoke)
   * keeps its id — and so its configuration and history — and only replaces the token.
   */
  async link(hwId: string, name: string, tokenHash: string): Promise<string> {
    const existing = await this.db
      .selectFrom("devices")
      .select("id")
      .where("hw_id", "=", hwId)
      .executeTakeFirst();
    if (existing) {
      await this.db.updateTable("devices").set({ name, token_hash: tokenHash }).where("id", "=", existing.id).execute();
      return existing.id;
    }
    const id = newId("dev");
    await this.db.insertInto("devices").values({ id, name, hw_id: hwId, token_hash: tokenHash }).execute();
    return id;
  }

  async touch(id: string, fw: string, at: Date): Promise<void> {
    await this.db.updateTable("devices").set({ fw_current: fw, last_seen: at }).where("id", "=", id).execute();
  }

  async revoke(id: string): Promise<void> {
    await this.db.updateTable("devices").set({ token_hash: null }).where("id", "=", id).execute();
  }

  /**
   * Deletes the device (007 R3.7). Its config versions, status, logs, commands, shares,
   * events and followed-flight state go with it (ON DELETE CASCADE).
   */
  async remove(id: string): Promise<void> {
    await this.db.deleteFrom("devices").where("id", "=", id).execute();
  }
}
