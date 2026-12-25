import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runGenieAgent } from "@/lib/genie-agent";
import {
  MissingLlmKeyError,
  OpenAiCompatibleProvider,
  resolveLlmConfig
} from "@/lib/llm-provider";
import { RemoteMcpClient } from "@/lib/mcp-client";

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
  })
});

function formatSse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function POST(req: NextRequest): Promise<Response> {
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

  let llm;
  try {
    llm = new OpenAiCompatibleProvider(resolveLlmConfig());
  } catch (error) {
    if (error instanceof MissingLlmKeyError) {
      return NextResponse.json(
        { error: { code: "LLM_KEY_MISSING", message: error.message } },
        { status: 503 }
      );
    }
    throw error;
  }

  const mcpUrl = process.env.MCP_SERVER_URL ?? "http://localhost:4001/mcp";
  const mcp = new RemoteMcpClient(mcpUrl, token);

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(formatSse(event, data)));
      };

      try {
        await runGenieAgent({
          llm,
          mcp,
          userMessages: parsed.data.messages,
          userProfile: parsed.data.userProfile,
          callbacks: {
            onToken: (text) => send("token", { text }),
            onToolStart: (ev) => send("tool_start", ev),
            onToolResult: (ev) => send("tool_result", ev),
            onCartUpdated: (cart) => send("cart_updated", { cart }),
            onConfirmationRequired: (conf) => send("confirmation_required", conf),
            onOrderPlaced: (order) => send("order_placed", { order })
          }
        });
        send("done", {});
      } catch (error) {
        send("error", {
          message: error instanceof Error ? error.message : "Genie assistant error"
        });
      } finally {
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
