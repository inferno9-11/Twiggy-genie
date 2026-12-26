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

export function normalizeCommerceApiUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/api$/i, "");
}

export class CommerceClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchFn: FetchLike;
  private readonly timeoutMs: number;

  constructor(
    baseUrl: string,
    token: string,
    fetchFn: FetchLike = fetch as unknown as FetchLike,
    timeoutMs = 25_000
  ) {
    this.baseUrl = normalizeCommerceApiUrl(baseUrl);
    this.token = token;
    this.fetchFn = fetchFn;
    this.timeoutMs = timeoutMs;
  }

  async request<T>(
    path: string,
    options: { method?: string; body?: unknown } = {}
  ): Promise<T> {
    const method = options.method ?? "GET";
    const startMs = Date.now();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      "Content-Type": "application/json"
    };

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`Commerce API request ${path} timed out after ${this.timeoutMs}ms`));
    }, this.timeoutMs);

    try {
      const res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        signal: controller.signal
      });

      const data = (await res.json()) as Record<string, unknown>;
      const elapsedMs = Date.now() - startMs;

      if (!res.ok) {
        const errObj = (data.error ?? {}) as { code?: string; message?: string };
        const code = errObj.code ?? "COMMERCE_API_ERROR";
        const message = errObj.message ?? `Commerce API request failed with status ${res.status}`;
        console.error(
          JSON.stringify({
            event: "commerce_request_error",
            method,
            path,
            status: res.status,
            code,
            elapsedMs,
            message
          })
        );
        throw new CommerceApiError(res.status, code, message);
      }

      console.info(
        JSON.stringify({
          event: "commerce_request_ok",
          method,
          path,
          status: res.status,
          elapsedMs
        })
      );

      return data as T;
    } catch (error) {
      const elapsedMs = Date.now() - startMs;
      if (error instanceof CommerceApiError) {
        throw error;
      }
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        const msg = `Commerce API request ${path} timed out after ${this.timeoutMs}ms`;
        console.error(
          JSON.stringify({
            event: "commerce_request_timeout",
            method,
            path,
            status: 504,
            elapsedMs,
            message: msg
          })
        );
        throw new CommerceApiError(504, "COMMERCE_TIMEOUT", msg);
      }
      const msg = error instanceof Error ? error.message : "Commerce API network error";
      console.error(
        JSON.stringify({
          event: "commerce_request_failed",
          method,
          path,
          elapsedMs,
          message: msg
        })
      );
      throw new CommerceApiError(502, "COMMERCE_NETWORK_ERROR", msg);
    } finally {
      clearTimeout(timer);
    }
  }
}
