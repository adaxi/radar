import type { ScreenType } from "./types.js";

// Screen types a device can't show yet: its firmware is too old or lacks a capability
// (008 R4.3). Firmware versions may carry a prefix, e.g. "emulator-0.1.0".

export function parseVersion(v: string): [number, number, number] | undefined {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

export function versionAtLeast(have: string, need: string): boolean {
  const a = parseVersion(have);
  const b = parseVersion(need);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i]! !== b[i]!) return a[i]! > b[i]!;
  return true;
}

/** Why `type` can't run on this device, or undefined when it can. Unknown firmware = not checked yet. */
export function blockedReason(type: ScreenType, fw: string | null | undefined, caps?: string[]): string | undefined {
  if (!fw) return undefined;
  if (!versionAtLeast(fw, type.minFirmware)) return `Needs firmware ${type.minFirmware} or newer (this device runs ${fw}).`;
  const missing = (type.requiresCaps ?? []).filter((c) => caps && !caps.includes(c));
  if (missing.length) return `This device's firmware can't do: ${missing.join(", ")}.`;
  return undefined;
}
