// Sharing a device (010 R9, design "Sharing"). A share is a (device, email) row: the
// account with that address is a member, and a share for an address without an account
// takes effect when that account is created (R9.2). No email is sent (R9.3). Every
// share, stop and leave writes a device event (R9.8).

import type { Db } from "../store/db.js";
import { normaliseEmail } from "./email.js";
import { DeviceEvents, type Actor } from "./events.js";

/** One row of the owner's Sharing section (R9.5). */
export type ShareInfo = {
  email: string;
  /** The account with that address exists: a member. Otherwise a pending share. */
  member: boolean;
  /** The member's display name; null while pending or before the welcome page. */
  name: string | null;
};

export type ShareResult = { ok: true; email: string } | { ok: false; error: string };

export class ShareStore {
  constructor(private readonly db: Db) {}

  /** Members and pending shares, members first, each by address. */
  async list(deviceId: string): Promise<ShareInfo[]> {
    const rows = await this.db
      .selectFrom("device_shares")
      .leftJoin("accounts", "accounts.email", "device_shares.email")
      .select(["device_shares.email", "accounts.id", "accounts.display_name"])
      .where("device_shares.device_id", "=", deviceId)
      .orderBy("device_shares.email")
      .execute();
    const all = rows.map((r) => ({ email: r.email, member: r.id !== null, name: r.display_name ?? null }));
    return [...all.filter((s) => s.member), ...all.filter((s) => !s.member)];
  }

  /** Members and pending shares of every device, by device id, for the admin's device list (R7.1). */
  async all(): Promise<Map<string, ShareInfo[]>> {
    const rows = await this.db
      .selectFrom("device_shares")
      .leftJoin("accounts", "accounts.email", "device_shares.email")
      .select(["device_shares.device_id", "device_shares.email", "accounts.id", "accounts.display_name"])
      .orderBy("device_shares.email")
      .execute();
    const out = new Map<string, ShareInfo[]>();
    for (const r of rows) {
      const list = out.get(r.device_id) ?? [];
      list.push({ email: r.email, member: r.id !== null, name: r.display_name ?? null });
      out.set(r.device_id, list);
    }
    for (const [id, list] of out) out.set(id, [...list.filter((s) => s.member), ...list.filter((s) => !s.member)]);
    return out;
  }

  /**
   * Shares `device` with the typed address (R9.1). Refused, with nothing changed (R9.7):
   * an address that isn't valid, the sharer's own, the owner's (an admin sharing another
   * account's device), and one it's already shared with.
   */
  async add(device: { id: string; owner_id: string | null }, typed: string, by: Actor & { email: string }): Promise<ShareResult> {
    const email = normaliseEmail(typed);
    if (!email) return { ok: false, error: "Please enter a valid email address." };
    if (email === by.email) return { ok: false, error: "That's your own address." };
    const owner = device.owner_id
      ? await this.db.selectFrom("accounts").select("email").where("id", "=", device.owner_id).executeTakeFirst()
      : undefined;
    if (owner?.email === email) return { ok: false, error: `${email} owns this device.` };
    const already = { ok: false, error: `Already shared with ${email}.` } as const;
    if (await this.has(device.id, email)) return already;
    const account = await this.db.selectFrom("accounts").select("display_name").where("email", "=", email).executeTakeFirst();
    try {
      await this.db.transaction().execute(async (tx) => {
        await tx.insertInto("device_shares").values({ device_id: device.id, email, created_by: by.name }).execute();
        await DeviceEvents.record(tx, device.id, by, "shared", { email, name: account?.display_name ?? null });
      });
    } catch (err) {
      // The same share made at the same moment (primary key device_id, email).
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") return already;
      throw err;
    }
    return { ok: true, email };
  }

  /** The owner or an admin stops sharing with `email` (R9.5); false when there was no such share. */
  stop(deviceId: string, email: string, by: Actor): Promise<boolean> {
    return this.end(deviceId, email, by, "unshared");
  }

  /** A member leaves the device (R9.6); `member` is their own account. */
  leave(deviceId: string, member: Actor & { email: string }): Promise<boolean> {
    return this.end(deviceId, member.email, member, "left");
  }

  async has(deviceId: string, email: string): Promise<boolean> {
    const row = await this.db
      .selectFrom("device_shares")
      .select("email")
      .where("device_id", "=", deviceId)
      .where("email", "=", email)
      .executeTakeFirst();
    return row !== undefined;
  }

  private async end(deviceId: string, email: string, by: Actor, kind: "unshared" | "left"): Promise<boolean> {
    const account = await this.db.selectFrom("accounts").select("display_name").where("email", "=", email).executeTakeFirst();
    return this.db.transaction().execute(async (tx) => {
      const r = await tx.deleteFrom("device_shares").where("device_id", "=", deviceId).where("email", "=", email).executeTakeFirst();
      if (Number(r.numDeletedRows) === 0) return false;
      await DeviceEvents.record(tx, deviceId, by, kind, { email, name: account?.display_name ?? null });
      return true;
    });
  }
}
