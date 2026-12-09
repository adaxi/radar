import type { Http } from "./http.js";

// CoinGecko prices for every coin any device follows, in one request per currency
// (004 R4.1, 007 R7.4). Works without a key; a free demo key gives steadier limits.

export type Market = { id: string; symbol: string; name: string; price: number; change24h: number | null; image: string | null };
export type CoinInfo = { id: string; symbol: string; name: string };

type Snapshot = { at: number; markets: Map<string, Market>; ids: Set<string> };

const INDEX_MAX_AGE_MS = 24 * 3600_000;

export class CoinGecko {
  private readonly wanted = new Map<string, Set<string>>();
  private readonly snapshots = new Map<string, Snapshot>();
  private readonly inFlight = new Map<string, Promise<Snapshot>>();
  private index: { at: number; coins: Map<string, CoinInfo> } | undefined;
  private top: { at: number; coins: CoinInfo[] } | undefined;

  constructor(
    private readonly http: Http,
    private readonly now: () => number = Date.now,
    private readonly apiKey?: string,
    private readonly baseUrl = "https://api.coingecko.com",
  ) {}

  private get headers(): Record<string, string> {
    return this.apiKey ? { "x-cg-demo-api-key": this.apiKey } : {};
  }

  /**
   * Markets for `ids`, no older than `maxAgeMs`. All coins wanted by any device for this
   * currency are fetched together, so N devices cost one call.
   */
  async markets(fiat: string, ids: string[], maxAgeMs: number): Promise<{ at: number; markets: Map<string, Market> }> {
    const set = this.wanted.get(fiat) ?? new Set<string>();
    ids.forEach((id) => set.add(id));
    this.wanted.set(fiat, set);
    const snap = this.snapshots.get(fiat);
    const fresh = snap && this.now() - snap.at < maxAgeMs && ids.every((id) => snap.ids.has(id));
    if (fresh) return snap;
    let p = this.inFlight.get(fiat);
    if (!p) {
      p = this.fetchMarkets(fiat, [...set]).finally(() => this.inFlight.delete(fiat));
      this.inFlight.set(fiat, p);
    }
    const result = await p;
    // Ids added while that request was running: one more round.
    return ids.every((id) => result.ids.has(id)) ? result : this.markets(fiat, ids, maxAgeMs);
  }

  /** Known coin ids, for validating settings (004 R2.2). Undefined until loaded once. */
  isKnown(id: string): boolean | undefined {
    return this.index ? this.index.coins.has(id) : undefined;
  }

  /** Loads /coins/list (≈20 000 coins) at most once a day. */
  async loadIndex(): Promise<void> {
    if (this.index && this.now() - this.index.at < INDEX_MAX_AGE_MS) return;
    const list = await this.http.json<CoinInfo[]>(`${this.baseUrl}/api/v3/coins/list`, this.headers);
    this.index = { at: this.now(), coins: new Map(list.map((c) => [c.id, c])) };
  }

  /** The 250 largest coins, for the settings form's suggestions; [] until loaded. */
  suggestions(): CoinInfo[] {
    return this.top?.coins ?? [];
  }

  async loadSuggestions(fiat = "eur"): Promise<void> {
    if (this.top && this.now() - this.top.at < INDEX_MAX_AGE_MS) return;
    const rows = await this.http.json<RawMarket[]>(
      `${this.baseUrl}/api/v3/coins/markets?vs_currency=${fiat}&order=market_cap_desc&per_page=250&page=1`,
      this.headers,
    );
    this.top = { at: this.now(), coins: rows.map((r) => ({ id: r.id, symbol: r.symbol, name: r.name })) };
  }

  private async fetchMarkets(fiat: string, ids: string[]): Promise<Snapshot> {
    const url = `${this.baseUrl}/api/v3/coins/markets?vs_currency=${encodeURIComponent(fiat)}&ids=${ids.map(encodeURIComponent).join(",")}&per_page=250`;
    const rows = await this.http.json<RawMarket[]>(url, this.headers);
    const markets = new Map<string, Market>();
    for (const r of rows) {
      if (typeof r.current_price !== "number") continue;
      markets.set(r.id, {
        id: r.id,
        symbol: r.symbol,
        name: r.name,
        price: r.current_price,
        change24h: typeof r.price_change_percentage_24h === "number" ? r.price_change_percentage_24h : null,
        image: r.image ?? null,
      });
    }
    const snap = { at: this.now(), markets, ids: new Set(ids) };
    this.snapshots.set(fiat, snap);
    return snap;
  }
}

type RawMarket = {
  id: string;
  symbol: string;
  name: string;
  current_price?: number | null;
  price_change_percentage_24h?: number | null;
  image?: string | null;
};
