const DEFAULT_BASE_URL = "https://pegcheck.uk/api/v1";

// ─── Types ────────────────────────────────────────────────────────────────────

export type CoinStatus = "Healthy" | "Caution" | "Depeg";
export type WhaleAction = "mint" | "burn" | "large_transfer";
export type WebhookEvent = "depeg" | "caution" | "recovery";

export interface CoinPrice {
  slug: string;
  name: string;
  price: number;
  peg: number;
  deviation_bps: number;
  status: CoinStatus;
  sources: number;
  updated_at: string;
}

export interface HistoryPoint {
  slug: string;
  price: number;
  deviation_bps: number | null;
  created_at: string;
}

export interface WhaleTransfer {
  slug: string;
  amount: number;
  action: WhaleAction;
  tx_hash: string;
  wallet: string;
  created_at: string;
}

export interface AlertsStatus {
  depegged: CoinPrice[];
  caution: CoinPrice[];
  whaleTransfers: WhaleTransfer[];
}

export interface Webhook {
  id: number;
  url: string;
  events: WebhookEvent[];
  active: boolean;
  fail_count: number;
  last_fired: string | null;
  created_at: string;
}

export interface PegCheckError extends Error {
  status?: number;
}

// ─── Client ───────────────────────────────────────────────────────────────────

export class PegCheck {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(apiKey: string, baseUrl: string = DEFAULT_BASE_URL) {
    if (!apiKey || typeof apiKey !== "string") {
      throw new Error("PegCheck: apiKey is required");
    }
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  private async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}${path}`;

    let response: Response;
    try {
      response = await fetch(url, {
        ...options,
        headers: {
          "Authorization": `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          ...options.headers,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw Object.assign(new Error(`PegCheck: network error — ${msg}`), { status: undefined } as Partial<PegCheckError>);
    }

    if (response.status === 401) {
      throw Object.assign(new Error("PegCheck: invalid API key"), { status: 401 } as Partial<PegCheckError>);
    }

    if (response.status === 429) {
      throw Object.assign(new Error("PegCheck: rate limit exceeded — upgrade your plan or wait before retrying"), { status: 429 } as Partial<PegCheckError>);
    }

    if (response.status === 404) {
      throw Object.assign(new Error(`PegCheck: not found — ${path}`), { status: 404 } as Partial<PegCheckError>);
    }

    if (!response.ok) {
      let detail = "";
      try {
        const body = await response.json() as { error?: string };
        detail = body.error ? ` — ${body.error}` : "";
      } catch {
        // ignore parse errors
      }
      throw Object.assign(
        new Error(`PegCheck: request failed with status ${response.status}${detail}`),
        { status: response.status } as Partial<PegCheckError>
      );
    }

    return response.json() as Promise<T>;
  }

  /**
   * Returns live prices, status and deviation for all 19 tracked stablecoins.
   */
  async getAllPrices(): Promise<CoinPrice[]> {
    const data = await this.request<{ coins: CoinPrice[] } | CoinPrice[]>("/coins");
    return Array.isArray(data) ? data : data.coins;
  }

  /**
   * Returns live price, status and deviation for a single coin by slug
   * (e.g. "usdt", "usdc", "eurc").
   */
  async getPrice(slug: string): Promise<CoinPrice> {
    if (!slug) throw new Error("PegCheck: slug is required");
    return this.request<CoinPrice>(`/coins/${slug.toLowerCase()}`);
  }

  /**
   * Returns true if the coin's current status is "Depeg".
   */
  async isDepegged(slug: string): Promise<boolean> {
    const coin = await this.getPrice(slug);
    return coin.status === "Depeg";
  }

  /**
   * Returns all coins currently in Caution status.
   */
  async getCautionCoins(): Promise<CoinPrice[]> {
    const coins = await this.getAllPrices();
    return coins.filter(c => c.status === "Caution");
  }

  /**
   * Returns all coins currently in Depeg status.
   */
  async getDepeggedCoins(): Promise<CoinPrice[]> {
    const coins = await this.getAllPrices();
    return coins.filter(c => c.status === "Depeg");
  }

  /**
   * Returns recent large on-chain transfers (≥$1M) and current alert status.
   */
  async getWhaleActivity(): Promise<AlertsStatus> {
    return this.request<AlertsStatus>("/alerts/status");
  }

  /**
   * Registers a webhook to receive real-time depeg/caution/recovery events.
   * @param url     The HTTPS URL to POST events to.
   * @param events  Array of event types: "depeg", "caution", "recovery".
   */
  async registerWebhook(url: string, events: WebhookEvent[]): Promise<Webhook> {
    if (!url || !url.startsWith("https://")) {
      throw new Error("PegCheck: webhook URL must be a valid HTTPS URL");
    }
    if (!events || events.length === 0) {
      throw new Error("PegCheck: at least one event type is required");
    }
    return this.request<Webhook>("/webhooks", {
      method: "POST",
      body: JSON.stringify({ url, events }),
    });
  }

  /**
   * Returns price history for a coin.
   * @param slug  Coin slug, e.g. "usdt".
   * @param days  Number of days of history to return (default: 7).
   */
  async getHistory(slug: string, days: number = 7): Promise<HistoryPoint[]> {
    if (!slug) throw new Error("PegCheck: slug is required");
    const data = await this.request<{ history: HistoryPoint[] } | HistoryPoint[]>(
      `/coins/${slug.toLowerCase()}/history?days=${days}`
    );
    return Array.isArray(data) ? data : data.history;
  }
}

export default PegCheck;
