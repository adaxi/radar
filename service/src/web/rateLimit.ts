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
  ) {}

  /** Milliseconds until `key` may try again; 0 when allowed. */
  retryAfter(key: string): number {
    const e = this.entries.get(key);
    return e ? Math.max(0, e.lockedUntil - this.now()) : 0;
  }

  fail(key: string): void {
    const now = this.now();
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
