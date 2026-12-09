import type { Db } from "../store/db.js";

type Entry = { value: unknown; expiresAt: number };

/**
 * Shared cache in front of every data provider (007 R7.4): an in-memory map, an optional
 * MySQL copy that survives restarts, and de-duplication of concurrent fetches so two
 * devices asking for the same thing cause one upstream call.
 */
export class ProviderCache {
  private readonly memory = new Map<string, Entry>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly db?: Db,
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 5000,
  ) {}

  async get<T>(provider: string, key: string, ttlMs: number, fetch: () => Promise<T>): Promise<T> {
    const k = `${provider}\u0000${key}`;
    const hit = this.memory.get(k);
    if (hit && hit.expiresAt > this.now()) return hit.value as T;

    const pending = this.inFlight.get(k);
    if (pending) return pending as Promise<T>;

    const p = (async () => {
      const stored = await this.readDb(provider, key);
      if (stored) {
        this.remember(k, stored);
        return stored.value as T;
      }
      const value = await fetch();
      const entry = { value, expiresAt: this.now() + ttlMs };
      this.remember(k, entry);
      await this.writeDb(provider, key, entry);
      return value;
    })();
    this.inFlight.set(k, p);
    try {
      return await p;
    } finally {
      this.inFlight.delete(k);
    }
  }

  private remember(k: string, e: Entry): void {
    if (this.memory.size >= this.maxEntries) {
      const oldest = this.memory.keys().next().value;
      if (oldest !== undefined) this.memory.delete(oldest);
    }
    this.memory.set(k, e);
  }

  private async readDb(provider: string, key: string): Promise<Entry | undefined> {
    if (!this.db) return undefined;
    const row = await this.db
      .selectFrom("cache")
      .select(["value", "expires_at"])
      .where("provider", "=", provider)
      .where("cache_key", "=", key)
      .executeTakeFirst();
    if (!row || row.expires_at.getTime() <= this.now()) return undefined;
    const value = typeof row.value === "string" ? JSON.parse(row.value) : row.value;
    return { value, expiresAt: row.expires_at.getTime() };
  }

  private async writeDb(provider: string, key: string, e: Entry): Promise<void> {
    if (!this.db) return;
    const value = JSON.stringify(e.value);
    const expires_at = new Date(e.expiresAt);
    await this.db
      .insertInto("cache")
      .values({ provider, cache_key: key, value, expires_at })
      .onDuplicateKeyUpdate({ value, expires_at })
      .execute();
  }
}
