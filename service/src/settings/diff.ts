// What changed between two configuration versions (007 R4.6, R4.7), as readable lines.

export type Change = { path: string; before: string; after: string };

const SECRET_KEYS = new Set(["psk"]); // write-only values never appear in a diff (007 NFR4)

function flatten(value: unknown, path: string, out: Map<string, string>): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => flatten(v, `${path}.${i}`, out));
    if (value.length === 0) out.set(path, "(none)");
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) flatten(v, path ? `${path}.${k}` : k, out);
  } else if (value !== undefined) {
    const key = path.slice(path.lastIndexOf(".") + 1);
    out.set(path, SECRET_KEYS.has(key) ? (value === "" ? "(empty)" : "•••") : String(value));
  }
}

export function diffConfig(before: unknown, after: unknown): Change[] {
  const a = new Map<string, string>();
  const b = new Map<string, string>();
  flatten(before, "", a);
  flatten(after, "", b);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
  const changes: Change[] = [];
  for (const path of paths) {
    const x = a.get(path) ?? "—";
    const y = b.get(path) ?? "—";
    // A changed password shows as a change even though both sides read "•••".
    if (x !== y || (path.endsWith(".psk") && JSON.stringify(pick(before, path)) !== JSON.stringify(pick(after, path)))) {
      changes.push({ path, before: x, after: y });
    }
  }
  return changes;
}

function pick(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}
