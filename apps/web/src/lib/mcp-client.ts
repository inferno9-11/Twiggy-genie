export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolCallResult {
  isError: boolean;
  text: string;
  parsed?: unknown;
}

export type McpFetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export interface RemoteMcpClientOptions {
  timeoutMs?: number;
}

export function normalizeMcpServerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "http://localhost:4001/mcp";
  }
  return /\/mcp$/i.test(trimmed) ? trimmed : `${trimmed}/mcp`;
}

export class RemoteMcpClient {
  private readonly endpointUrl: string;
  private readonly bearerToken: string;
  private readonly fetchFn: McpFetchLike;
  private readonly timeoutMs: number;

  constructor(
    endpointUrl: string,
    bearerToken: string,
    fetchFn: McpFetchLike = fetch as unknown as McpFetchLike,
    options: RemoteMcpClientOptions = {}
  ) {
    this.endpointUrl = normalizeMcpServerUrl(endpointUrl);
    this.bearerToken = bearerToken;
    this.fetchFn = fetchFn;
    this.timeoutMs = options.timeoutMs ?? 25_000;
  }

  private async rpc<T>(
    method: string,
    params?: Record<string, unknown>,
    outerSignal?: AbortSignal
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`MCP request ${method} timed out after ${this.timeoutMs}ms`));
    }, this.timeoutMs);

    const onOuterAbort = () => {
      controller.abort(outerSignal?.reason ?? new Error(`MCP request ${method} aborted`));
    };
    if (outerSignal) {
      if (outerSignal.aborted) {
        onOuterAbort();
      } else {
        outerSignal.addEventListener("abort", onOuterAbort, { once: true });
      }
    }

    try {
      const res = await this.fetchFn(this.endpointUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${this.bearerToken}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Math.floor(Math.random() * 1_000_000),
          method,
          ...(params !== undefined ? { params } : {})
        }),
        signal: controller.signal
      });

      const raw = await res.text();
      let payload: { result?: T; error?: { message?: string; code?: number } };

      try {
        if (raw.trim().startsWith("{")) {
          payload = JSON.parse(raw) as typeof payload;
        } else {
          const dataLines = raw
            .split(/\r?\n/)
            .filter((l) => l.startsWith("data: "))
            .map((l) => l.slice("data: ".length));
          if (dataLines.length === 0) {
            throw new Error(`Unexpected non-JSON MCP response (status ${res.status})`);
          }
          payload = JSON.parse(dataLines[dataLines.length - 1] ?? "{}") as typeof payload;
        }
      } catch (parseErr) {
        const reason = parseErr instanceof Error ? parseErr.message : "Invalid JSON";
        throw new Error(`MCP ${method} failed (status ${res.status}): ${reason}`);
      }

      if (!res.ok || payload.error) {
        throw new Error(
          payload.error?.message ?? `MCP request ${method} failed with status ${res.status}`
        );
      }

      return payload.result as T;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`MCP request ${method} timed out after ${this.timeoutMs}ms`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (outerSignal) {
        outerSignal.removeEventListener("abort", onOuterAbort);
      }
    }
  }

  async initialize(signal?: AbortSignal): Promise<void> {
    await this.rpc(
      "initialize",
      {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "twiggy-genie-web", version: "0.1.0" }
      },
      signal
    );
  }

  async listTools(signal?: AbortSignal): Promise<McpToolDefinition[]> {
    const res = await this.rpc<{ tools: McpToolDefinition[] }>("tools/list", undefined, signal);
    return res.tools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<McpToolCallResult> {
    const res = await this.rpc<{
      isError?: boolean;
      content?: Array<{ type: string; text?: string }>;
    }>(
      "tools/call",
      {
        name,
        arguments: args
      },
      signal
    );

    const text = res.content?.map((c) => c.text ?? "").join("\n") ?? "";
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }

    return {
      isError: Boolean(res.isError),
      text,
      parsed
    };
  }
}
