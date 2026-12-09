// IANA time zone → POSIX TZ rule for the firmware's C library (005 R6.2, 005 design "Time").
// Derived from the zone's actual transitions this year via Intl, so it follows the same
// tz data as the rest of the service. Names use the numeric <+01> form: always valid.

const cache = new Map<string, string>();

function offsetMinutes(fmt: Intl.DateTimeFormat, t: number): number {
  const p = fmt.formatToParts(t);
  const n = (k: string) => Number(p.find((x) => x.type === k)?.value);
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute"), n("second"));
  return Math.round((local - Math.floor(t / 1000) * 1000) / 60_000);
}

/** "+0530"-style name and POSIX offset ("-5:30": POSIX counts west as positive). */
function names(min: number): { name: string; posix: string } {
  const sign = min >= 0 ? "+" : "-";
  const a = Math.abs(min);
  const h = Math.floor(a / 60);
  const m = a % 60 ? String(a % 60).padStart(2, "0") : "";
  const posix = `${min > 0 ? "-" : ""}${h}${m ? `:${m}` : ""}`;
  return { name: `<${sign}${String(h).padStart(2, "0")}${m}>`, posix };
}

/** "Mm.w.d/h[:mm]" for a transition at UTC instant `t`, in the local time that applied before it. */
function rule(t: number, offsetBefore: number): string {
  const local = new Date(t + offsetBefore * 60_000);
  const day = local.getUTCDate();
  const month = local.getUTCMonth() + 1;
  const daysInMonth = new Date(Date.UTC(local.getUTCFullYear(), month, 0)).getUTCDate();
  const week = day + 7 > daysInMonth ? 5 : Math.ceil(day / 7);
  const h = local.getUTCHours();
  const m = local.getUTCMinutes();
  return `M${month}.${week}.${local.getUTCDay()}/${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

/** Finds the exact minute of an offset change between `a` (offset x) and `b` (offset ≠ x). */
function bisect(fmt: Intl.DateTimeFormat, a: number, b: number): number {
  const at = offsetMinutes(fmt, a);
  while (b - a > 60_000) {
    const mid = a + Math.floor((b - a) / 2 / 60_000) * 60_000;
    if (offsetMinutes(fmt, mid) === at) a = mid;
    else b = mid;
  }
  return b;
}

export function posixTz(timeZone: string, year = new Date().getUTCFullYear()): string {
  const key = `${timeZone}|${year}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  // Daily samples find the days with a change; bisection finds the minute.
  const start = Date.UTC(year, 0, 1);
  const transitions: { t: number; before: number; after: number }[] = [];
  let prev = offsetMinutes(fmt, start);
  for (let t = start + 86_400_000; t <= Date.UTC(year + 1, 0, 1); t += 86_400_000) {
    const off = offsetMinutes(fmt, t);
    if (off !== prev) {
      const exact = bisect(fmt, t - 86_400_000, t);
      transitions.push({ t: exact, before: prev, after: off });
      prev = off;
    }
  }
  let result: string;
  const toDst = transitions.find((x) => x.after > x.before);
  const toStd = transitions.find((x) => x.after < x.before);
  if (transitions.length === 2 && toDst && toStd) {
    const std = names(toDst.before);
    const dst = names(toDst.after);
    // POSIX: a DST offset of exactly one hour more than standard can be left out.
    const dstOffset = toDst.after - toDst.before === 60 ? "" : names(toDst.after).posix;
    result = `${std.name}${std.posix}${dst.name}${dstOffset},${rule(toDst.t, toDst.before)},${rule(toStd.t, toStd.before)}`;
  } else {
    // No (regular) DST: a fixed offset, the one in force at the end of the year.
    const n = names(prev);
    result = `${n.name}${n.posix}`;
  }
  cache.set(key, result);
  return result;
}
