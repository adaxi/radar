// Accounts (010 design "Accounts and roles"): one per normalised email address (R2.3),
// created on the first sign-in link used for that address (R2.1). The role comes from
// RADAR_ADMIN_EMAILS at creation only (R3.2).

import { newId } from "../crypto.js";
import type { Db } from "../store/db.js";
import type { AccountRow, Role } from "../store/schema.js";

export const MAX_DISPLAY_NAME = 64;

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
   * the devices from before accounts to the first admin (R8.2).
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
}
