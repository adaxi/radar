import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { MailBudget, utcMonth } from "../../src/mail/budget.js";
import { startDb, stopDb, testConfig, type TestDb } from "../helpers.js";

class Warnings {
  readonly lines: string[] = [];
  warn = (_obj: unknown, msg?: string): void => {
    this.lines.push(msg ?? "");
  };
}

const DEC = Date.UTC(2026, 11, 31, 23, 59, 0); // last minute of December 2026, UTC
const JAN = Date.UTC(2027, 0, 1, 0, 0, 30);

// 010 T4: the monthly email budget (R10.1, R10.2, R10.5).
describe("MailBudget", () => {
  let t: TestDb;
  let clock = DEC;
  const now = () => clock;

  beforeAll(async () => {
    t = await startDb();
  });
  afterAll(async () => {
    await stopDb(t);
  });
  beforeEach(async () => {
    clock = DEC;
    await t.db.deleteFrom("mail_counts").execute();
  });

  it("counts per UTC month and refuses once the cap is reached (R10.1)", async () => {
    const log = new Warnings();
    const b = new MailBudget(t.db, 2, log as never, now);
    expect(await b.paused()).toBe(false);
    expect(await b.reserve()).toBe(true);
    expect(await b.reserve()).toBe(true);
    expect(await b.reserve()).toBe(false);
    expect(await b.reserve()).toBe(false);
    expect(await b.paused()).toBe(true);
    expect(await b.sentThisMonth()).toBe(2);
    expect(await t.db.selectFrom("mail_counts").selectAll().execute()).toEqual([{ month: "2026-12", sent: 2 }]);
    // One warning when the cap is reached, not one per refused attempt.
    expect(log.lines).toEqual(["sign-in emails paused: 2 of 2 this month"]);
  });

  it("lets exactly cap reserves through when they race (R10.1)", async () => {
    const b = new MailBudget(t.db, 3, new Warnings() as never, now);
    const results = await Promise.all(Array.from({ length: 10 }, () => b.reserve()));
    expect(results.filter(Boolean)).toHaveLength(3);
    expect(await b.sentThisMonth()).toBe(3);
  });

  it("refuses the very first email with a cap of 0 (R10.2)", async () => {
    const b = new MailBudget(t.db, 0, new Warnings() as never, now);
    expect(await b.paused()).toBe(true);
    expect(await b.reserve()).toBe(false);
    expect(await b.sentThisMonth()).toBe(0);
  });

  it("keeps the count across a restart (R10.5)", async () => {
    const first = new MailBudget(t.db, 2, new Warnings() as never, now);
    expect(await first.reserve()).toBe(true);
    const second = new MailBudget(t.db, 2, new Warnings() as never, now);
    expect(await second.sentThisMonth()).toBe(1);
    expect(await second.reserve()).toBe(true);
    expect(await second.reserve()).toBe(false);
    // A raised cap after a restart resumes sending in the same month (design).
    const raised = new MailBudget(t.db, 3, new Warnings() as never, now);
    expect(await raised.paused()).toBe(false);
    expect(await raised.reserve()).toBe(true);
  });

  it("starts again when the next UTC month begins (R10.1)", async () => {
    const log = new Warnings();
    const b = new MailBudget(t.db, 1, log as never, now);
    expect(await b.reserve()).toBe(true);
    expect(await b.reserve()).toBe(false);
    clock = JAN;
    expect(utcMonth(clock)).toBe("2027-01");
    expect(await b.paused()).toBe(false);
    expect(await b.sentThisMonth()).toBe(0);
    expect(await b.reserve()).toBe(true);
    expect(await b.reserve()).toBe(false);
    expect(log.lines).toHaveLength(2); // once per month
  });

  it("uses the UTC month, not local time (R10.1)", () => {
    expect(utcMonth(Date.UTC(2026, 11, 31, 23, 59, 59))).toBe("2026-12");
    expect(utcMonth(Date.UTC(2027, 0, 1))).toBe("2027-01");
  });

  it("defaults the cap to 200 and reads RADAR_MAIL_MONTHLY_CAP (R10.2)", () => {
    const env = {
      RADAR_DB_URL: "mysql://radar:pw@mysql:3306/radar",
      RADAR_PUBLIC_URL: "https://radar.example.com/",
      RADAR_ADMIN_EMAILS: "owner@example.com",
      RADAR_MAIL: "log",
      RADAR_CAPTCHA: "off",
    };
    expect(loadConfig(env).mailMonthlyCap).toBe(200);
    expect(loadConfig({ ...env, RADAR_MAIL_MONTHLY_CAP: "50" }).mailMonthlyCap).toBe(50);
    expect(testConfig().mailMonthlyCap).toBe(200);
  });
});
