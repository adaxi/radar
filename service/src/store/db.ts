import { Kysely, MysqlDialect, sql } from "kysely";
import { createPool } from "mysql2";
import type { Database } from "./schema.js";

export type Db = Kysely<Database>;

export function createDb(url: string): Db {
  const pool = createPool({ uri: url, connectionLimit: 10, timezone: "Z", dateStrings: false });
  return new Kysely<Database>({ dialect: new MysqlDialect({ pool }) });
}

export async function ping(db: Db): Promise<boolean> {
  try {
    await sql`select 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}

/** Waits until the database answers, for at most `timeoutMs` (design: retry 60 s, then exit). */
export async function waitForDb(db: Db, timeoutMs = 60_000, intervalMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await ping(db))) {
    if (Date.now() >= deadline) throw new Error(`database not reachable after ${timeoutMs / 1000} s`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
