import { newToken, sha256 } from "../crypto.js";
import type { Db } from "../store/db.js";

export const SESSION_TTL_MS = 30 * 24 * 3600_000; // 007 R2.6
const SLIDE_AFTER_MS = 24 * 3600_000;

export type Session = {
  scope: "admin" | `device:${string}`;
  displayName: string;
  secretVersion: number;
  expiresAt: Date;
};

export class SessionStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns the cookie value; only its hash is stored. */
  async create(scope: Session["scope"], displayName: string, secretVersion = 0): Promise<string> {
    const token = newToken();
    await this.db
      .insertInto("sessions")
      .values({
        id_hash: sha256(token),
        scope,
        display_name: displayName,
        secret_version: secretVersion,
        expires_at: new Date(this.now() + SESSION_TTL_MS),
      })
      .execute();
    return token;
  }

  /** Valid session for a cookie, extending it (sliding expiry) at most once a day. */
  async lookup(token: string): Promise<Session | undefined> {
    const idHash = sha256(token);
    const row = await this.db.selectFrom("sessions").selectAll().where("id_hash", "=", idHash).executeTakeFirst();
    if (!row || row.expires_at.getTime() <= this.now()) return undefined;
    let expiresAt = row.expires_at;
    if (expiresAt.getTime() - this.now() < SESSION_TTL_MS - SLIDE_AFTER_MS) {
      expiresAt = new Date(this.now() + SESSION_TTL_MS);
      await this.db.updateTable("sessions").set({ expires_at: expiresAt }).where("id_hash", "=", idHash).execute();
    }
    return {
      scope: row.scope as Session["scope"],
      displayName: row.display_name,
      secretVersion: row.secret_version,
      expiresAt,
    };
  }

  async destroy(token: string): Promise<void> {
    await this.db.deleteFrom("sessions").where("id_hash", "=", sha256(token)).execute();
  }
}
