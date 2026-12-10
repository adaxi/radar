import { AssetStore } from "../assets/store.js";
import type { Config } from "../config.js";
import { FollowedTracker } from "../followed/tracker.js";
import type { RgbaImage } from "../render/canvas.js";
import type { AssetKind } from "../store/schema.js";
import type { Db } from "../store/db.js";
import { AdsbClient } from "./adsb.js";
import { AdsbDb } from "./adsbdb.js";
import { AeroDataBox } from "./aerodatabox.js";
import { ProviderCache } from "./cache.js";
import { CoinGecko } from "./coingecko.js";
import { Http, type Fetch } from "./http.js";
import { OpenMeteo } from "./openMeteo.js";

/** Every external data source, created once and shared by all devices (007 R7.4). */
export type Providers = {
  cache: ProviderCache;
  http: Http;
  weather: OpenMeteo;
  crypto: CoinGecko;
  adsb: AdsbClient;
  routes: AdsbDb;
  schedules: AeroDataBox;
  followed: FollowedTracker;
  logos: LogoSource;
};

/** Where screen types get logos from (008 R5). */
export type LogoSource = {
  image(kind: AssetKind, key: string, urls: string[], w: number, h: number): Promise<RgbaImage | undefined>;
};

const NO_LOGOS: LogoSource = { image: async () => undefined };

export type ProviderDeps = {
  config?: Config;
  db?: Db;
  fetch?: Fetch;
  now?: () => number;
  logos?: LogoSource;
  /** Rate-limit waits; tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
};

export function createProviders({ config, db, fetch: fetchImpl, now = Date.now, logos, sleep }: ProviderDeps): Providers {
  const cache = new ProviderCache(db, now);
  const http = new Http(fetchImpl);
  const adsb = new AdsbClient(http, { now, adsblolKey: config?.adsblolKey, ...(sleep ? { sleep } : {}) });
  const routes = new AdsbDb(http, cache, now);
  const schedules = new AeroDataBox(http, cache, config?.aerodataboxKey, now);
  return {
    cache,
    http,
    weather: new OpenMeteo(http, cache, now),
    crypto: new CoinGecko(http, now, config?.coingeckoKey),
    adsb,
    routes,
    schedules,
    followed: new FollowedTracker(adsb, routes, schedules, cache, db, now),
    logos: logos ?? (db && config ? new AssetStore(db, http, config.dataDir, now) : NO_LOGOS),
  };
}
