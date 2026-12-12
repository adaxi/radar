// Sign-in links (010 design "Sign-in links"): a 256-bit random token goes out in the
// email and only its SHA-256 is stored (NFR1). A link works once, for 15 minutes
// (R1.4), and a newer link for the same address replaces the older ones (R1.5).

import { newToken, sha256 } from "../crypto.js";
import type { Db } from "../store/db.js";

export const LINK_TTL_MS = 15 * 60_000;
/** Used and expired links are kept a day, then purged with the hourly job. */
export const LINK_KEEP_MS = 24 * 3600_000;

export type LinkTarget = { email: string; next: string };

export class SignInLinks {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  /** Replaces the address's earlier links with a new one; returns its token (never stored). */
  async issue(email: string, next: string): Promise<string> {
    const token = newToken();
    await this.db.transaction().execute(async (tx) => {
      await tx.deleteFrom("sign_in_links").where("email", "=", email).execute();
      await tx
        .insertInto("sign_in_links")
        .values({ token_hash: sha256(token), email, next, expires_at: new Date(this.now() + LINK_TTL_MS) })
        .execute();
    });
    return token;
  }

  /** Forgets a link whose email couldn't be sent (R1.10). */
  async revoke(token: string): Promise<void> {
    await this.db.deleteFrom("sign_in_links").where("token_hash", "=", sha256(token)).execute();
  }

  /** The link's address and target if it can still be used; consumes nothing (NFR3). */
  async peek(token: string): Promise<LinkTarget | undefined> {
    return this.db
      .selectFrom("sign_in_links")
      .select(["email", "next"])
      .where("token_hash", "=", sha256(token))
      .where("used_at", "is", null)
      .where("expires_at", ">", new Date(this.now()))
      .executeTakeFirst();
  }

  /** The address a known link was sent to, used or not (to prefill the form, R1.6). */
  async addressOf(token: string): Promise<string | undefined> {
    const row = await this.db.selectFrom("sign_in_links").select("email").where("token_hash", "=", sha256(token)).executeTakeFirst();
    return row?.email;
  }

  /**
   * Uses the link up: one guarded UPDATE, so two requests can't both use it (R1.4).
   * Undefined when it's unknown, used or expired (R1.6).
   */
  async consume(token: string): Promise<LinkTarget | undefined> {
    const hash = sha256(token);
    const at = new Date(this.now());
    const r = await this.db
      .updateTable("sign_in_links")
      .set({ used_at: at })
      .where("token_hash", "=", hash)
      .where("used_at", "is", null)
      .where("expires_at", ">", at)
      .executeTakeFirst();
    if (r.numUpdatedRows !== 1n) return undefined;
    return this.db.selectFrom("sign_in_links").select(["email", "next"]).where("token_hash", "=", hash).executeTakeFirst();
  }

  /** Deletes links that expired more than a day ago (used ones expire too). */
  async purge(): Promise<number> {
    const r = await this.db
      .deleteFrom("sign_in_links")
      .where("expires_at", "<", new Date(this.now() - LINK_KEEP_MS))
      .executeTakeFirst();
    return Number(r.numDeletedRows);
  }
}
