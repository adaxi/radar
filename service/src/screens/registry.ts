import { helloScreen } from "./hello.js";
import type { ScreenType } from "./types.js";

export type ScreenTypeRegistry = ReadonlyMap<string, ScreenType>;

/** All screen types the service knows. A new type = one import here (008 R4.1). */
export function createRegistry(types: ScreenType[] = [helloScreen as ScreenType]): ScreenTypeRegistry {
  const map = new Map<string, ScreenType>();
  for (const t of types) {
    if (map.has(t.id)) throw new Error(`duplicate screen type ${t.id}`);
    map.set(t.id, t);
  }
  return map;
}
