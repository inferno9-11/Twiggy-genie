export interface LlmToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
  extra_content?: unknown;
}

export type LlmMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: LlmToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface LlmCompletionResult {
  content: string;
  toolCalls: LlmToolCall[];
  retryCount?: number;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
}

export interface LlmProvider {
  readonly modelName: string;
  complete(params: {
    messages: LlmMessage[];
    tools: LlmToolDefinition[];
    onToken?: (delta: string) => void;
  }): Promise<LlmCompletionResult>;
}

export class MissingLlmKeyError extends Error {
  constructor() {
    super(
      "No LLM API key is configured. Set GEMINI_API_KEY (recommended: Gemini 2.5 Flash) or OPENAI_API_KEY in .env to enable live AI chat and model evaluation."
    );
    this.name = "MissingLlmKeyError";
  }
}

export function resolveLlmConfig(env: Record<string, string | undefined> = process.env): {
  apiKey: string;
  baseUrl: string;
  model: string;
} {
  if (env.GEMINI_API_KEY) {
    return {
      apiKey: env.GEMINI_API_KEY,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      model: env.GEMINI_MODEL ?? "gemini-3.5-flash-lite"
    };
  }
  if (env.OPENAI_API_KEY) {
    return {
      apiKey: env.OPENAI_API_KEY,
      baseUrl: (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
      model: env.OPENAI_MODEL ?? "gpt-4o-mini"
    };
  }
  throw new MissingLlmKeyError();
}

export class OpenAiCompatibleProvider implements LlmProvider {
  public readonly modelName: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: { apiKey: string; baseUrl: string; model: string }) {
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl;
    this.modelName = config.model;
  }

  async complete({
    messages,
    tools,
    onToken
  }: {
    messages: LlmMessage[];
    tools: LlmToolDefinition[];
    onToken?: (delta: string) => void;
  }): Promise<LlmCompletionResult> {
    let res: Response | null = null;
    let retryCount = 0;
    const maxRetries = 4;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`
        },
        body: JSON.stringify({
          model: this.modelName,
          messages,
          tools,
          tool_choice: "auto",
          temperature: 0.2,
          stream: true,
          stream_options: { include_usage: true }
        })
      });

      if (res.status !== 429 || attempt === maxRetries) {
        break;
      }

      retryCount += 1;
      const retryAfterHeader = res.headers.get("retry-after");
      const errBodyText = await res.text().catch(() => "");
      const bodyRetryMatch = errBodyText.match(/"retryDelay"\s*:\s*"(\d+)s"/);
      const headerSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const parsedDelaySec = bodyRetryMatch
        ? Number(bodyRetryMatch[1])
        : Number.isFinite(headerSeconds)
          ? headerSeconds
          : 0;

      const expBackoffMs = Math.min(60000, 5000 * Math.pow(2, attempt));
      const jitterMs = Math.floor(Math.random() * 2000);
      const waitMs = Math.max(parsedDelaySec * 1000 + 1000, expBackoffMs) + jitterMs;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    if (!res || !res.ok || !res.body) {
      const errText = res ? await res.text().catch(() => "") : "No response";
      throw new Error(`LLM provider error (${res?.status ?? 500}): ${errText || res?.statusText}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    const toolCallMap = new Map<number, LlmToolCall>();
    let usage: LlmCompletionResult["usage"];

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data: ")) continue;
        const dataStr = trimmed.slice("data: ".length);
        if (dataStr === "[DONE]") continue;

        const chunk = JSON.parse(dataStr) as {
          choices?: Array<{
            delta?: {
              content?: string;
              tool_calls?: Array<{
                index: number;
                id?: string;
                function?: { name?: string; arguments?: string };
                extra_content?: unknown;
              }>;
            };
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };

        if (chunk.usage) {
          const pt = chunk.usage.prompt_tokens ?? 0;
          const ct = chunk.usage.completion_tokens ?? 0;
          const tt = chunk.usage.total_tokens ?? pt + ct;
          usage = {
            promptTokens: pt,
            completionTokens: ct,
            totalTokens: tt,
            // Approximate gpt-4o-mini blended rate ($0.15/1M input, $0.60/1M output)
            estimatedCostUsd: Number(((pt * 0.15 + ct * 0.6) / 1_000_000).toFixed(6))
          };
        }

        const delta = chunk.choices?.[0]?.delta;
        if (!delta) continue;

        if (delta.content) {
          content += delta.content;
          onToken?.(delta.content);
        }

        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const existing = toolCallMap.get(tc.index) ?? {
              id: tc.id ?? `tc_${tc.index}`,
              type: "function" as const,
              function: { name: "", arguments: "" }
            };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.function.name += tc.function.name;
            if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
            if (tc.extra_content !== undefined) existing.extra_content = tc.extra_content;
            toolCallMap.set(tc.index, existing);
          }
        }
      }
    }

    return {
      content,
      toolCalls: [...toolCallMap.entries()].sort((a, b) => a[0] - b[0]).map(([, tc]) => tc),
      retryCount,
      usage
    };
  }
}
