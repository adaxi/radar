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

  findBySecretHash(secretHash: string): Promise<DeviceRow | undefined> {
    return this.db.selectFrom("devices").selectAll().where("secret_hash", "=", secretHash).executeTakeFirst();
  }

  /** Stores a new device secret; bumping the version ends every session made with the old one (007 R2.5). */
  async setSecret(id: string, secretHash: string): Promise<void> {
    await this.db
      .updateTable("devices")
      .set((eb) => ({ secret_hash: secretHash, secret_version: eb("secret_version", "+", 1) }))
      .where("id", "=", id)
      .execute();
  }

  async touch(id: string, fw: string, at: Date): Promise<void> {
    await this.db.updateTable("devices").set({ fw_current: fw, last_seen: at }).where("id", "=", id).execute();
  }

  async revoke(id: string): Promise<void> {
    await this.db.updateTable("devices").set({ token_hash: null }).where("id", "=", id).execute();
  }

  /**
   * Deletes the device (007 R3.7). Its config versions, status, logs, commands and
   * followed-flight state go with it (ON DELETE CASCADE); its household sessions are
   * deleted here, since sessions name the device only in their scope.
   */
  async remove(id: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await tx.deleteFrom("sessions").where("scope", "=", `device:${id}`).execute();
      await tx.deleteFrom("devices").where("id", "=", id).execute();
    });
  }
}
