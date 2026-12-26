import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runGenieAgent } from "../../../lib/genie-agent";
import {
  MissingLlmKeyError,
  OpenAiCompatibleProvider,
  resolveLlmConfig
} from "../../../lib/llm-provider";
import { normalizeMcpServerUrl, RemoteMcpClient } from "../../../lib/mcp-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHAT_TIMEOUT_MS = 90_000;

const chatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string()
      })
    )
    .min(1),
  userProfile: z.object({
    diet: z.string(),
    allergens: z.array(z.string()),
    city: z.string(),
    defaultBudget: z.number().nullable().optional()
  }),
  recentRestaurants: z
    .array(
      z.object({
        id: z.string(),
        name: z.string()
      })
    )
    .optional()
});

function formatSse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = `chat_${Date.now().toString(36)}`;
  const startMs = Date.now();

  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Missing Authorization Bearer token" } },
      { status: 401 }
    );
  }

  const token = authHeader.slice("Bearer ".length).trim();
  const body = await req.json().catch(() => null);
  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid chat request payload" } },
      { status: 400 }
    );
  }

  let llmConfig;
  try {
    llmConfig = resolveLlmConfig();
  } catch (error) {
    if (error instanceof MissingLlmKeyError) {
      return NextResponse.json(
        { error: { code: "LLM_KEY_MISSING", message: error.message } },
        { status: 503 }
      );
    }
    throw error;
  }

  const llm = new OpenAiCompatibleProvider({
    ...llmConfig,
    timeoutMs: 35_000,
    maxRetries: 1,
    maxRetryWaitMs: 8_000
  });

  const mcpUrl = normalizeMcpServerUrl(process.env.MCP_SERVER_URL ?? "http://localhost:4001/mcp");
  const mcp = new RemoteMcpClient(mcpUrl, token, undefined, { timeoutMs: 25_000 });

  console.info(
    JSON.stringify({
      event: "chat_start",
      requestId,
      model: llmConfig.model,
      mcpEndpoint: mcpUrl,
      messageCount: parsed.data.messages.length,
      city: parsed.data.userProfile.city,
      diet: parsed.data.userProfile.diet
    })
  );

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(formatSse(event, data)));
      };

      const abortController = new AbortController();
      const overallTimer = setTimeout(() => {
        abortController.abort(new Error(`Chat execution timed out after ${CHAT_TIMEOUT_MS}ms`));
      }, CHAT_TIMEOUT_MS);

      try {
        const result = await runGenieAgent({
          llm,
          mcp,
          userMessages: parsed.data.messages,
          userProfile: parsed.data.userProfile,
          recentRestaurants: parsed.data.recentRestaurants,
          signal: abortController.signal,
          onStage: (stage, meta) => {
            console.info(
              JSON.stringify({
                event: "chat_stage",
                requestId,
                stage,
                elapsedMs: Date.now() - startMs,
                ...(meta ?? {})
              })
            );
          },
          callbacks: {
            onToken: (text) => send("token", { text }),
            onToolStart: (ev) => send("tool_start", ev),
            onToolResult: (ev) => send("tool_result", ev),
            onRestaurantsDisplayed: (restaurants) =>
              send("restaurants_displayed", { restaurants }),
            onCartUpdated: (cart) => send("cart_updated", { cart }),
            onConfirmationRequired: (conf) => send("confirmation_required", conf),
            onOrderPlaced: (order) => send("order_placed", { order })
          }
        });
        console.info(
          JSON.stringify({
            event: "chat_done",
            requestId,
            elapsedMs: Date.now() - startMs,
            toolCallCount: result.toolCallCount
          })
        );
        send("done", {});
      } catch (error) {
        const message = error instanceof Error ? error.message : "Genie assistant error";
        console.error(
          JSON.stringify({
            event: "chat_error",
            requestId,
            elapsedMs: Date.now() - startMs,
            message
          })
        );
        send("error", { message });
      } finally {
        clearTimeout(overallTimer);
        controller.close();
      }
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive"
    }
  });
}
