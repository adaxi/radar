// Sign-in brute-force protection (007 NFR3, arch §8): 5 failures per minute per key,
// then a lockout that doubles each time (1 min, 2 min, … capped at 1 h).

type Entry = { failures: number[]; lockedUntil: number; lockouts: number };

export class FailureLimiter {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxFailures = 5,
    private readonly windowMs = 60_000,
    private readonly maxLockMs = 3600_000,
    private readonly maxEntries = 10_000,
  ) {}

  /** Forgets keys that are neither locked nor failing recently, so memory stays bounded. */
  private prune(now: number): void {
    for (const [k, e] of this.entries) {
      if (e.lockedUntil <= now && e.failures.every((t) => now - t >= this.windowMs)) this.entries.delete(k);
    }
    // Still full (a flood of distinct addresses): drop the oldest unlocked entries, so a
    // flood can't free a locked-out address.
    for (const [k, e] of this.entries) {
      if (this.entries.size < this.maxEntries) break;
      if (e.lockedUntil <= now) this.entries.delete(k);
    }
  }

  /** Milliseconds until `key` may try again; 0 when allowed. */
  retryAfter(key: string): number {
    const e = this.entries.get(key);
    return e ? Math.max(0, e.lockedUntil - this.now()) : 0;
  }

  fail(key: string): void {
    const now = this.now();
    if (this.entries.size >= this.maxEntries) this.prune(now);
    const e = this.entries.get(key) ?? { failures: [], lockedUntil: 0, lockouts: 0 };
    e.failures = e.failures.filter((t) => now - t < this.windowMs);
    e.failures.push(now);
    if (e.failures.length >= this.maxFailures) {
      e.lockedUntil = now + Math.min(this.windowMs * 2 ** e.lockouts, this.maxLockMs);
      e.lockouts++;
      e.failures = [];
    }
    this.entries.set(key, e);
  }

  succeed(key: string): void {
    this.entries.delete(key);
  }
}

// Sign-in link requests (010 NFR2): at most `limit` hits per sliding window (1 h) per key,
// e.g. 5 per address and 20 per client IP.
export class WindowLimiter {
  private readonly entries = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly now: () => number = Date.now,
    private readonly windowMs = 3600_000,
    private readonly maxEntries = 10_000,
  ) {}

  private recent(key: string, now: number): number[] {
    return (this.entries.get(key) ?? []).filter((t) => now - t < this.windowMs);
  }

  /** Forgets keys with no hits in the window, so memory stays bounded. */
  private prune(now: number): void {
    for (const [k, hits] of this.entries) {
      if (hits.every((t) => now - t >= this.windowMs)) this.entries.delete(k);
    }
    // Still full (a flood of distinct keys): drop the oldest keys that aren't at their
    // limit first, so a flood can't free a limited key; then the oldest of any.
    for (const [k, hits] of this.entries) {
      if (this.entries.size < this.maxEntries) return;
      if (hits.filter((t) => now - t < this.windowMs).length < this.limit) this.entries.delete(k);
    }
    for (const k of this.entries.keys()) {
      if (this.entries.size < this.maxEntries) return;
      this.entries.delete(k);
    }
  }

  /** Milliseconds until `key` may make another request; 0 when allowed now. */
  retryAfter(key: string): number {
    const now = this.now();
    const hits = this.recent(key, now);
    if (hits.length < this.limit) return 0;
    // The oldest of the newest `limit` hits must leave the window first.
    const oldest = hits[hits.length - this.limit] ?? now;
    return oldest + this.windowMs - now;
  }

  /** Records a request by `key`, allowed or not. */
  hit(key: string): void {
    const now = this.now();
    const hits = this.recent(key, now);
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) this.prune(now);
    hits.push(now);
    // Only the newest `limit` hits matter for the decision.
    this.entries.set(key, hits.slice(-this.limit));
  }

  /** Records the request and returns true when it's within the limit; false (nothing recorded) when over. */
  take(key: string): boolean {
    if (this.retryAfter(key) > 0) return false;
    this.hit(key);
    return true;
  }
}
