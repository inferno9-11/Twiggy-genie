export type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export class CommerceApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "CommerceApiError";
    this.status = status;
    this.code = code;
  }
}

export class CommerceClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchFn: FetchLike;

  constructor(baseUrl: string, token: string, fetchFn: FetchLike = fetch as unknown as FetchLike) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token;
    this.fetchFn = fetchFn;
  }

  async request<T>(
    path: string,
    options: { method?: string; body?: unknown } = {}
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      "Content-Type": "application/json"
    };

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`Commerce API request ${path} timed out after 20000ms`));
    }, 20_000);

    try {
      const res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: options.method ?? "GET",
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        signal: controller.signal
      });

      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        const errObj = (data.error ?? {}) as { code?: string; message?: string };
        throw new CommerceApiError(
          res.status,
          errObj.code ?? "COMMERCE_API_ERROR",
          errObj.message ?? `Commerce API request failed with status ${res.status}`
        );
      }

      return data as T;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new CommerceApiError(504, "COMMERCE_TIMEOUT", `Commerce API request ${path} timed out`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
