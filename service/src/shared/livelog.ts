// The device side of the live log (011 R2.2, R2.3, R2.7), for the browser emulator. The
// firmware has the same logic in C++ (firmware/lib/livelog); keep the two alike.

export type LiveLevel = "e" | "w" | "i" | "d";
export type LiveEntry = { t: number; lvl: LiveLevel; msg: string };

export const MAX_PER_SECOND = 50; // R2.7
export const MAX_FOR_S = 60;
export const MAX_QUEUED = 100;
export const MAX_BATCH = 50;

export class LiveStream {
  private until = 0;
  private queue: LiveEntry[] = [];
  private dropped = 0;
  private windowStart = 0;
  private inWindow = 0;

  /** `log.live {for_s}`: stream until `now + for_s` (at most 60 s); 0 stops. */
  request(forS: number, now: number): void {
    const s = Math.max(0, Math.min(MAX_FOR_S, Math.floor(forS)));
    if (!this.active(now)) {
      this.queue = [];
      this.dropped = 0;
      this.inWindow = 0;
    }
    this.until = s > 0 ? now + s * 1000 : 0;
  }

  /** False once 30 s (the last `for_s`) have passed without a renewal (R2.3). */
  active(now: number): boolean {
    return now < this.until;
  }

  /** A line just written: queued while active, beyond 50 a second or a full queue it counts as dropped (R2.7). */
  add(now: number, entry: LiveEntry): void {
    if (!this.active(now)) return;
    if (now - this.windowStart >= 1000) {
      this.windowStart = now;
      this.inWindow = 0;
    }
    if (this.inWindow >= MAX_PER_SECOND || this.queue.length >= MAX_QUEUED) {
      this.dropped++;
      return;
    }
    this.inWindow++;
    this.queue.push(entry);
  }

  /** Up to `max` queued lines and the lines dropped since the last take; undefined when there's nothing to send. */
  take(max = MAX_BATCH): { entries: LiveEntry[]; dropped: number } | undefined {
    if (!this.queue.length && !this.dropped) return undefined;
    const entries = this.queue.splice(0, max);
    const dropped = this.dropped;
    this.dropped = 0;
    return { entries, dropped };
  }
}
