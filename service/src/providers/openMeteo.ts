import type { ProviderCache } from "./cache.js";
import type { Http } from "./http.js";

export type CurrentWeather = { tempC: number; fetchedAt: number };

/** Current temperature from Open-Meteo: free, no key (003, specs/sources.md). */
export class OpenMeteo {
  constructor(
    private readonly http: Http,
    private readonly cache: ProviderCache,
    private readonly now: () => number = Date.now,
    private readonly baseUrl = "https://api.open-meteo.com",
  ) {}

  /** Coordinates are rounded to 0.01° (~1 km) so nearby devices share one request (003 design). */
  current(lat: number, lon: number, maxAgeMs: number): Promise<CurrentWeather> {
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    return this.cache.get("open-meteo", key, maxAgeMs, async () => {
      const url = `${this.baseUrl}/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m`;
      const body = await this.http.json<{ current?: { temperature_2m?: number } }>(url);
      const tempC = body.current?.temperature_2m;
      if (typeof tempC !== "number") throw new Error("Open-Meteo answered without a temperature");
      return { tempC, fetchedAt: this.now() };
    });
  }
}
