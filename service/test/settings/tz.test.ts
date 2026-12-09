import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { posixTz } from "../../src/settings/tz.js";

// 005 R6.2: the POSIX rule sent to the firmware must give the same local time as the
// IANA zone. glibc's `date` reads POSIX TZ rules like newlib on the ESP32 does.
const ZONES = ["Europe/Brussels", "America/New_York", "Australia/Sydney", "Asia/Kolkata", "America/St_Johns", "Australia/Lord_Howe", "Asia/Tokyo", "UTC"];

function intlLocal(zone: string, t: number): string {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(t);
  const v = (k: string) => p.find((x) => x.type === k)!.value;
  return `${v("year")}-${v("month")}-${v("day")}T${v("hour")}:${v("minute")}`;
}

describe("POSIX time zone rules", () => {
  it("produces the expected rules", () => {
    expect(posixTz("Europe/Brussels", 2026)).toBe("<+01>-1<+02>,M3.5.0/2,M10.5.0/3");
    expect(posixTz("America/New_York", 2026)).toBe("<-05>5<-04>,M3.2.0/2,M11.1.0/2");
    expect(posixTz("Asia/Kolkata", 2026)).toBe("<+0530>-5:30");
  });

  it.each(ZONES)("%s: same local time as Intl all year, around every transition (C library check)", (zone) => {
    const rule = posixTz(zone, 2026);
    const instants: number[] = [];
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 6 * 3600_000 + 17 * 60_000) instants.push(t);
    const out = execFileSync("date", ["-f", "-", "+%Y-%m-%dT%H:%M"], {
      input: instants.map((t) => `@${Math.floor(t / 1000)}`).join("\n"),
      env: { ...process.env, TZ: rule },
    })
      .toString()
      .trim()
      .split("\n");
    const mismatches = instants.filter((t, i) => out[i] !== intlLocal(zone, t)).map((t, i) => `${new Date(t).toISOString()} posix=${out[i]} intl=${intlLocal(zone, t)}`);
    expect(mismatches).toEqual([]);
    expect(instants.length).toBeGreaterThan(1300);
  });
});
