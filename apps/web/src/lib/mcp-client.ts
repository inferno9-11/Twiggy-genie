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
  init: { method: string; headers: Record<string, string>; body: string }
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export class RemoteMcpClient {
  private readonly endpointUrl: string;
  private readonly bearerToken: string;
  private readonly fetchFn: McpFetchLike;

  constructor(
    endpointUrl: string,
    bearerToken: string,
    fetchFn: McpFetchLike = fetch as unknown as McpFetchLike
  ) {
    this.endpointUrl = endpointUrl;
    this.bearerToken = bearerToken;
    this.fetchFn = fetchFn;
  }

  private async rpc<T>(method: string, params?: Record<string, unknown>): Promise<T> {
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
      })
    });

    const raw = await res.text();
    let payload: { result?: T; error?: { message?: string; code?: number } };

    if (raw.trim().startsWith("{")) {
      payload = JSON.parse(raw) as typeof payload;
    } else {
      const dataLines = raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice("data: ".length));
      payload = JSON.parse(dataLines[dataLines.length - 1] ?? "{}") as typeof payload;
    }

    if (!res.ok || payload.error) {
      throw new Error(
        payload.error?.message ?? `MCP request ${method} failed with status ${res.status}`
      );
    }

    return payload.result as T;
  }

  async initialize(): Promise<void> {
    await this.rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "twiggy-genie-web", version: "0.1.0" }
    });
  }

  async listTools(): Promise<McpToolDefinition[]> {
    const res = await this.rpc<{ tools: McpToolDefinition[] }>("tools/list");
    return res.tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult> {
    const res = await this.rpc<{
      isError?: boolean;
      content?: Array<{ type: string; text?: string }>;
    }>("tools/call", {
      name,
      arguments: args
    });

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
