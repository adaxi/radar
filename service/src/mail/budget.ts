import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import type { Db } from "../store/db.js";

/** `YYYY-MM` in UTC (R10.1). */
export function utcMonth(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

/**
 * Monthly count of sign-in emails and its cap (010 R10.1, R10.2, R10.5).
 * The count lives in `mail_counts`, so it survives restarts and is shared by every
 * process using the same database.
 */
export class MailBudget {
  /** Month for which the "paused" warning was already logged by this process. */
  private warnedFor: string | undefined;

  constructor(
    private readonly db: Db,
    readonly cap: number,
    private readonly log: Pick<FastifyBaseLogger, "warn">,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Takes one slot of this month's budget; false when the cap is reached (paused).
   * A slot is kept even if sending then fails (R10.1).
   *
   * The row is created first, then a guarded increment: `sent < cap` is checked and
   * bumped in one locking UPDATE, so two requests can't both take the last slot. (A
   * single `INSERT … ON DUPLICATE KEY UPDATE` can't tell "inserted" from "unchanged":
   * mysql2 connects with CLIENT_FOUND_ROWS, so both report 1 affected row.)
   */
  async reserve(): Promise<boolean> {
    const month = utcMonth(this.now());
    await sql`INSERT INTO mail_counts (month, sent) VALUES (${month}, 0)
              ON DUPLICATE KEY UPDATE month = month`.execute(this.db);
    const r = await this.db
      .updateTable("mail_counts")
      .set({ sent: sql<number>`sent + 1` })
      .where("month", "=", month)
      .where("sent", "<", this.cap)
      .executeTakeFirst();
    const ok = r.numUpdatedRows === 1n;
    if (!ok) this.warnPaused(month, await this.count(month));
    else if (this.warnedFor !== month) {
      const sent = await this.count(month);
      if (sent >= this.cap) this.warnPaused(month, sent);
    }
    return ok;
  }

  /** True while this month's count has reached the cap (R10.3). */
  async paused(): Promise<boolean> {
    return (await this.sentThisMonth()) >= this.cap;
  }

  /** Sign-in emails counted this month (R10.6). */
  async sentThisMonth(): Promise<number> {
    return this.count(utcMonth(this.now()));
  }

  private async count(month: string): Promise<number> {
    const row = await this.db.selectFrom("mail_counts").select("sent").where("month", "=", month).executeTakeFirst();
    return row?.sent ?? 0;
  }

  private warnPaused(month: string, sent: number): void {
    if (this.warnedFor === month) return;
    this.warnedFor = month;
    this.log.warn({ month, sent, cap: this.cap }, `sign-in emails paused: ${sent} of ${this.cap} this month`);
  }
}
