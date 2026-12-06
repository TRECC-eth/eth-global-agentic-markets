// A thin client for the TRECC Connect API. Everything that matters happens on TRECC's side: the guardrails check
// each action, and the account's Safe, guard and the swap adapter enforce them again on-chain. This only forwards.

export type Action =
  | { type: "supply"; protocol: string; amount: number }
  | { type: "withdraw"; protocol: string; amount: number | "all" }
  | { type: "move"; from: string; to: string; amount: number | "all" }
  | { type: "swap"; from: string; to: string; amount: number | "all" }
  | { type: "exit"; reason?: string };

export interface ActionResult {
  outcome: "executed" | "blocked" | "error";
  detail: string;
  txHashes: string[];
  account: unknown;
}

export class ConnectError extends Error {}

export class ConnectClient {
  constructor(
    private baseUrl: string,
    private key: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  account(): Promise<unknown> {
    return this.request("GET", "/account");
  }

  limits(): Promise<unknown> {
    return this.request("GET", "/limits");
  }

  /** TRECC's token risk check: what it finds on-chain about a token (a name like "link", or an address) */
  checkToken(token: string): Promise<unknown> {
    return this.request("GET", `/tokens/${encodeURIComponent(token)}`);
  }

  act(action: Action): Promise<ActionResult> {
    return this.request("POST", "/actions", action) as Promise<ActionResult>;
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, "")}/api/connect${path}`, {
        method,
        headers: { authorization: `Bearer ${this.key}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(180_000),
      });
    } catch (err) {
      throw new ConnectError(`Couldn't reach TRECC at ${this.baseUrl}: ${(err as Error).message}`);
    }
    const data = (await res.json().catch(() => ({}))) as { error?: string; details?: string[] };
    if (!res.ok) throw new ConnectError([data.error ?? `TRECC answered ${res.status}`, ...(data.details ?? [])].join(" "));
    return data;
  }
}
