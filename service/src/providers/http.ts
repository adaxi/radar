// Small JSON-over-HTTP client shared by all data providers. `fetch` is injectable so
// tests run against recorded fixtures and never call the real APIs.

export type Fetch = typeof fetch;

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** From a 429 `Retry-After` header, in ms. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export class Http {
  constructor(
    private readonly fetchImpl: Fetch = fetch,
    private readonly userAgent = "radar (+https://github.com/adaxi/radar)",
    private readonly timeoutMs = 10_000,
  ) {}

  async json<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
    const res = await this.get(url, headers);
    return (await res.json()) as T;
  }

  async bytes(url: string): Promise<Buffer> {
    const res = await this.get(url, {});
    return Buffer.from(await res.arrayBuffer());
  }

  private async get(url: string, headers: Record<string, string>): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { "user-agent": this.userAgent, accept: "application/json, image/*", ...headers },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new ProviderError(`request failed: ${(err as Error).message}`);
    }
    if (!res.ok) {
      const retry = Number(res.headers.get("retry-after"));
      throw new ProviderError(`HTTP ${res.status} from ${new URL(url).host}`, res.status, retry > 0 ? retry * 1000 : undefined);
    }
    return res;
  }
}
