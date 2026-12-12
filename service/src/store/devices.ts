import { newId } from "../crypto.js";
import type { Db } from "./db.js";
import type { DeviceRow } from "./schema.js";

export class DeviceRepo {
  constructor(private readonly db: Db) {}

  list(): Promise<DeviceRow[]> {
    return this.db.selectFrom("devices").selectAll().orderBy("name").execute();
  }

  /** Devices the account owns (010 R4.1), for "My devices". */
  listOwned(accountId: string): Promise<DeviceRow[]> {
    return this.db.selectFrom("devices").selectAll().where("owner_id", "=", accountId).orderBy("name").execute();
  }

  /** Devices shared with this (normalised) address (010 R9), for "Shared with me". */
  listSharedWith(email: string): Promise<DeviceRow[]> {
    return this.db
      .selectFrom("devices")
      .innerJoin("device_shares", "device_shares.device_id", "devices.id")
      .selectAll("devices")
      .where("device_shares.email", "=", email)
      .orderBy("devices.name")
      .execute();
  }

  /** Addresses the device is shared with (010 R9). */
  async sharedWith(id: string): Promise<string[]> {
    const rows = await this.db.selectFrom("device_shares").select("email").where("device_id", "=", id).execute();
    return rows.map((r) => r.email);
  }

  get(id: string): Promise<DeviceRow | undefined> {
    return this.db.selectFrom("devices").selectAll().where("id", "=", id).executeTakeFirst();
  }

  findByHwId(hwId: string): Promise<DeviceRow | undefined> {
    return this.db.selectFrom("devices").selectAll().where("hw_id", "=", hwId).executeTakeFirst();
  }

  findByTokenHash(tokenHash: string): Promise<DeviceRow | undefined> {
    return this.db.selectFrom("devices").selectAll().where("token_hash", "=", tokenHash).executeTakeFirst();
  }

  /**
   * Links hardware to the service. Re-pairing the same hardware (e.g. after a revoke)
   * keeps its id — and so its configuration and history — and only replaces the token.
   * `ownerId` owns a new device (010 R4.2); an existing one keeps its owner, or gets
   * `ownerId` if it had none (only devices from before accounts, R8.2).
   */
  async link(hwId: string, name: string, tokenHash: string, ownerId: string | null = null): Promise<string> {
    const existing = await this.db
      .selectFrom("devices")
      .select("id")
      .where("hw_id", "=", hwId)
      .executeTakeFirst();
    if (existing) {
      await this.db
        .updateTable("devices")
        .set((eb) => ({ name, token_hash: tokenHash, owner_id: eb.fn.coalesce("owner_id", eb.val(ownerId)) }))
        .where("id", "=", existing.id)
        .execute();
      return existing.id;
    }
    const id = newId("dev");
    await this.db.insertInto("devices").values({ id, name, hw_id: hwId, token_hash: tokenHash, owner_id: ownerId }).execute();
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
