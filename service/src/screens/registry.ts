import type { Providers } from "../providers/index.js";
import { createCryptoScreen } from "./crypto.js";
import { flightsScreen } from "./flights.js";
import { followedScreen } from "./followed.js";
import { helloScreen } from "./hello.js";
import { weatherScreen } from "./weather.js";
import type { ScreenType } from "./types.js";

export type ScreenTypeRegistry = ReadonlyMap<string, ScreenType>;

/** The built-in screen types, in default rotation order. */
export function defaultTypes(providers?: Pick<Providers, "crypto">): ScreenType[] {
  return [flightsScreen as ScreenType, followedScreen as ScreenType, weatherScreen as ScreenType, createCryptoScreen(providers?.crypto), helloScreen as ScreenType];
}

/** All screen types the service knows. A new type = one import here (008 R4.1). */
export function createRegistry(types: ScreenType[] = defaultTypes()): ScreenTypeRegistry {
  const map = new Map<string, ScreenType>();
  for (const t of types) {
    if (map.has(t.id)) throw new Error(`duplicate screen type ${t.id}`);
    map.set(t.id, t);
  }
  return map;
}
