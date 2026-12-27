// Accounts (010 design "Accounts and roles"): one per normalised email address (R2.3),
// created on the first sign-in link used for that address (R2.1). The role comes from
// RADAR_ADMIN_EMAILS at creation only (R3.2).

import { sql, type Transaction } from "kysely";
import { newId } from "../crypto.js";
import type { Db } from "../store/db.js";
import type { AccountRow, Database, Role } from "../store/schema.js";
import { DeviceEvents, type Actor } from "./events.js";

export const MAX_DISPLAY_NAME = 64;

/** R3.3, shown when a role change or removal would leave no admin. */
export const LAST_ADMIN = "radar needs at least one admin.";

/** A role change or removal: done, or why not. */
export type AccountChange = { ok: true } | { ok: false; reason: "missing" | "last-admin" };

/** One row of the admin's account list (R6.1). */
export type AccountSummary = AccountRow & { owned: number; shared: number };

export type MoveResult = { ok: true; to: string } | { ok: false; error: string };

export class AccountStore {
  constructor(
    private readonly db: Db,
    private readonly adminEmails: readonly string[],
    private readonly now: () => number = Date.now,
  ) {}

  get(id: string): Promise<AccountRow | undefined> {
    return this.db.selectFrom("accounts").selectAll().where("id", "=", id).executeTakeFirst();
  }

  findByEmail(email: string): Promise<AccountRow | undefined> {
    return this.db.selectFrom("accounts").selectAll().where("email", "=", email).executeTakeFirst();
  }

  /** Display names of the accounts with these (normalised) addresses; addresses without an account are left out. */
  namesByEmail(emails: readonly string[]): Promise<{ email: string; display_name: string | null }[]> {
    if (emails.length === 0) return Promise.resolve([]);
    return this.db.selectFrom("accounts").select(["email", "display_name"]).where("email", "in", emails).execute();
  }

  /**
   * The account for a used sign-in link: found, or created as `admin` when the address
   * is in RADAR_ADMIN_EMAILS and `user` otherwise (R2.1, R3.2). `email` is normalised.
   * Records the sign-in time.
   */
  async signIn(email: string): Promise<{ account: AccountRow; created: boolean }> {
    const at = new Date(this.now());
    let created = false;
    if (!(await this.findByEmail(email))) {
      try {
        await this.create(email);
        created = true;
      } catch (err) {
        // Another request created it at the same moment (accounts.email is unique, R2.3).
        if ((err as { code?: string }).code !== "ER_DUP_ENTRY") throw err;
      }
    }
    await this.db.updateTable("accounts").set({ last_sign_in_at: at }).where("email", "=", email).execute();
    return { account: (await this.findByEmail(email))!, created };
  }

  /**
   * Creating an admin also adopts the devices that have no owner, in the same
   * transaction. Only migration 0011 leaves owner-less devices, so in practice this hands
   * owner-less devices to the first admin (R8.2).
   */
  private async create(email: string): Promise<string> {
    const role: Role = this.adminEmails.includes(email) ? "admin" : "user";
    const id = newId("acc");
    await this.db.transaction().execute(async (tx) => {
      await tx.insertInto("accounts").values({ id, email, role }).execute();
      if (role === "admin") await tx.updateTable("devices").set({ owner_id: id }).where("owner_id", "is", null).execute();
    });
    return id;
  }

  /** 1–64 characters after trimming (R2.2); null when the name isn't acceptable. */
  static cleanName(input: string): string | null {
    const name = input.trim().replace(/\s+/g, " ");
    return name.length >= 1 && name.length <= MAX_DISPLAY_NAME ? name : null;
  }

  async setDisplayName(id: string, name: string): Promise<void> {
    await this.db.updateTable("accounts").set({ display_name: name }).where("id", "=", id).execute();
  }

  /** Every account with its device counts, for the admin list (R6.1): last sign-in first, never signed in last. */
  list(): Promise<AccountSummary[]> {
    return this.db
      .selectFrom("accounts")
      .selectAll("accounts")
      .select((eb) => [
        eb.selectFrom("devices").select(eb.fn.countAll<number>().as("n")).whereRef("devices.owner_id", "=", "accounts.id").as("owned"),
        eb.selectFrom("device_shares").select(eb.fn.countAll<number>().as("n")).whereRef("device_shares.email", "=", "accounts.email").as("shared"),
      ])
      .orderBy(sql`last_sign_in_at IS NULL`)
      .orderBy("last_sign_in_at", "desc")
      .orderBy("created_at", "desc")
      .execute()
      .then((rows) => rows.map((r) => ({ ...r, owned: Number(r.owned ?? 0), shared: Number(r.shared ?? 0) })));
  }

  /**
   * Makes the account an admin or a user (R6.3). Refused when it would leave no admin
   * (R3.3): the admin rows are locked first, so two demotions at once run one after the
   * other and the second sees the first's result.
   */
  setRole(id: string, role: Role): Promise<AccountChange> {
    return this.db.transaction().execute(async (tx) => {
      const admins = await lockAdmins(tx);
      const account = await tx.selectFrom("accounts").select("role").where("id", "=", id).forUpdate().executeTakeFirst();
      if (!account) return { ok: false, reason: "missing" };
      if (account.role === role) return { ok: true };
      if (role === "user" && admins.length === 1 && admins[0] === id) return { ok: false, reason: "last-admin" };
      await tx.updateTable("accounts").set({ role }).where("id", "=", id).execute();
      return { ok: true };
    });
  }

  /**
   * Removes the account (R5.2, R6.4, design "Account page and removal"), in order:
   * 0. an admin is first made a user under the last-admin guard (R3.3), so a refused
   *    removal changes nothing;
   * 1. each owned device through `devices.remove` (the gateway: revoke, close the socket,
   *    delete; 007 R3.7), one at a time, so a crash midway leaves a smaller account that
   *    can be removed again;
   * 2. in one transaction: its shares on other devices (by email), each with a device
   *    event (R9.8): `left` when the account removes itself, `unshared` by `by` when an
   *    admin removes it; then its sign-in links and the account; sessions go by cascade.
   *    History rows keep their names (R5.3).
   * A device paired in between keeps `devices.owner_id` pointing here (FK restrict), so
   * the owned devices are read again under lock and step 1 repeats for them.
   * Who may remove which account (R5.4) is the caller's check. `by`: the admin removing
   * someone else's account; omitted when the account removes itself.
   */
  async remove(id: string, devices: { remove(deviceId: string): Promise<void> }, by?: Actor): Promise<AccountChange> {
    const first = await this.get(id);
    if (!first) return { ok: false, reason: "missing" };
    if (first.role === "admin") {
      const demoted = await this.setRole(id, "user");
      if (!demoted.ok) return demoted;
    }
    for (let attempt = 0; ; attempt++) {
      const owned = await this.db.selectFrom("devices").select("id").where("owner_id", "=", id).execute();
      for (const d of owned) await devices.remove(d.id);
      const done = await this.db.transaction().execute(async (tx): Promise<AccountChange | undefined> => {
        // Locks the account's index range in `devices`, so no pairing can add one now.
        const left = await tx.selectFrom("devices").select("id").where("owner_id", "=", id).forUpdate().execute();
        if (left.length > 0) return undefined;
        const account = await tx.selectFrom("accounts").selectAll().where("id", "=", id).forUpdate().executeTakeFirst();
        if (!account) return { ok: false, reason: "missing" };
        if (account.role === "admin") {
          // Made an admin again since step 0.
          const admins = await lockAdmins(tx);
          if (admins.length === 1) return { ok: false, reason: "last-admin" };
        }
        const shares = await tx.selectFrom("device_shares").select("device_id").where("email", "=", account.email).forUpdate().execute();
        const self = !by || by.id === id;
        const actor = self ? { id, name: account.display_name ?? "Someone" } : by;
        for (const s of shares) {
          await DeviceEvents.record(tx, s.device_id, actor, self ? "left" : "unshared", { email: account.email, name: account.display_name });
        }
        await tx.deleteFrom("device_shares").where("email", "=", account.email).execute();
        await tx.deleteFrom("sign_in_links").where("email", "=", account.email).execute();
        await tx.deleteFrom("accounts").where("id", "=", id).execute();
        return { ok: true };
      });
      if (done) return done;
      if (attempt >= 2) throw new Error(`account ${id} kept getting new devices while being removed`);
    }
  }

  /**
   * Makes `toId` the owner of the device (R7.2): in one transaction the device row is
   * locked, `owner_id` set, the new owner's share (if they were a member) deleted, and a
   * `moved` event written with both display names (R7.4). Other members keep access;
   * config, status and the device's connection are untouched (R7.3).
   */
  moveDevice(deviceId: string, toId: string, by: Actor): Promise<MoveResult> {
    return this.db.transaction().execute(async (tx): Promise<MoveResult> => {
      const device = await tx.selectFrom("devices").select(["id", "owner_id"]).where("id", "=", deviceId).forUpdate().executeTakeFirst();
      if (!device) return { ok: false, error: "That device no longer exists." };
      // FOR UPDATE, not FOR SHARE: MariaDB doesn't have the latter (arch §7).
      const to = await tx.selectFrom("accounts").select(["id", "email", "display_name"]).where("id", "=", toId).forUpdate().executeTakeFirst();
      if (!to) return { ok: false, error: "That account no longer exists." };
      const toName = to.display_name ?? to.email;
      if (device.owner_id === to.id) return { ok: false, error: `${toName} already owns it.` };
      const from = device.owner_id
        ? await tx.selectFrom("accounts").select("display_name").where("id", "=", device.owner_id).executeTakeFirst()
        : undefined;
      await tx.updateTable("devices").set({ owner_id: to.id }).where("id", "=", deviceId).execute();
      await tx.deleteFrom("device_shares").where("device_id", "=", deviceId).where("email", "=", to.email).execute();
      // Members read the history too: names only, never addresses (NFR4).
      const detail = { from: from?.display_name ?? (device.owner_id ? UNNAMED : "no one"), to: to.display_name ?? UNNAMED };
      await DeviceEvents.record(tx, deviceId, by, "moved", detail);
      return { ok: true, to: toName };
    });
  }
}

/** An account's name in events when it has none yet (before the welcome page). */
const UNNAMED = "an account without a name";

/** Locks the admin rows and returns their ids (R3.3). */
async function lockAdmins(tx: Transaction<Database>): Promise<string[]> {
  const rows = await tx.selectFrom("accounts").select("id").where("role", "=", "admin").forUpdate().execute();
  return rows.map((r) => r.id);
}
