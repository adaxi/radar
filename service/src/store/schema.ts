import type { Generated } from "kysely";

// Table types for Kysely. One entry per table, added by the task that introduces it (arch §7).

export interface CacheTable {
  provider: string;
  cache_key: string;
  value: string;
  expires_at: Date;
  created_at: Generated<Date>;
}

export interface Database {
  cache: CacheTable;
}
