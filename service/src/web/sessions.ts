import { newToken, sha256 } from "../crypto.js";
import type { Db } from "../store/db.js";
import type { Role } from "../store/schema.js";

export const SESSION_TTL_MS = 30 * 24 * 3600_000; // 010 R1.8 (as 007 R2.6)
const SLIDE_AFTER_MS = 24 * 3600_000;

/** A signed-in browser. Role, name and address are read from the account on every request (010 R3.4). */
export type Session = {
  accountId: string;
  email: string;
  role: Role;
  /** Null until the welcome page asked for it (R2.2). */
  displayName: string | null;
  expiresAt: Date;
};

export class SessionStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns the cookie value; only its hash is stored. */
  async create(accountId: string): Promise<string> {
    const token = newToken();
    await this.db
      .insertInto("sessions")
      .values({ id_hash: sha256(token), account_id: accountId, expires_at: new Date(this.now() + SESSION_TTL_MS) })
      .execute();
    return token;
  }

  /** Valid session for a cookie, extending it (sliding expiry) at most once a day. */
  async lookup(token: string): Promise<Session | undefined> {
    const idHash = sha256(token);
    const row = await this.db
      .selectFrom("sessions")
      .innerJoin("accounts", "accounts.id", "sessions.account_id")
      .select(["sessions.expires_at", "accounts.id", "accounts.email", "accounts.role", "accounts.display_name"])
      .where("sessions.id_hash", "=", idHash)
      .executeTakeFirst();
    if (!row || row.expires_at.getTime() <= this.now()) return undefined;
    let expiresAt = row.expires_at;
    if (expiresAt.getTime() - this.now() < SESSION_TTL_MS - SLIDE_AFTER_MS) {
      expiresAt = new Date(this.now() + SESSION_TTL_MS);
      await this.db.updateTable("sessions").set({ expires_at: expiresAt }).where("id_hash", "=", idHash).execute();
    }
    return { accountId: row.id, email: row.email, role: row.role, displayName: row.display_name, expiresAt };
  }

  /** Ends this browser's session only (R1.9). */
  async destroy(token: string): Promise<void> {
    await this.db.deleteFrom("sessions").where("id_hash", "=", sha256(token)).execute();
  }

  /** Deletes expired sessions (hourly job). */
  async purge(): Promise<number> {
    const r = await this.db.deleteFrom("sessions").where("expires_at", "<=", new Date(this.now())).executeTakeFirst();
    return Number(r.numDeletedRows);
  }
}
