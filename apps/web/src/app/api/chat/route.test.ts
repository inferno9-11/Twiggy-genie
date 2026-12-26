import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route.js";

function parseSseEvents(raw: string): Array<{ event: string; data: Record<string, unknown> }> {
  return raw
    .split("\n\n")
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n");
      const event = lines.find((l) => l.startsWith("event: "))?.slice("event: ".length) ?? "";
      const dataStr = lines.find((l) => l.startsWith("data: "))?.slice("data: ".length) ?? "{}";
      return { event, data: JSON.parse(dataStr) as Record<string, unknown> };
    });
}

function makeChatRequest(body: unknown, token = "valid-jwt-token") {
  return new NextRequest("https://twiggy-genie00.vercel.app/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(body)
  });
}

describe("POST /api/chat", () => {
  const origGemini = process.env.GEMINI_API_KEY;
  const origMcp = process.env.MCP_SERVER_URL;

  afterEach(() => {
    process.env.GEMINI_API_KEY = origGemini;
    process.env.MCP_SERVER_URL = origMcp;
    vi.restoreAllMocks();
  });

  it("streams error SSE event when MCP server connection fails", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.MCP_SERVER_URL = "https://twiggy-mcp-server-hq3f.onrender.com";

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED mcp-server"))
    );

    const req = makeChatRequest({
      messages: [{ role: "user", content: "Find veg restaurants in Pune" }],
      userProfile: { diet: "veg", allergens: [], city: "Pune" }
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const events = parseSseEvents(await res.text());
    expect(events.some((e) => e.event === "error" && String(e.data.message).includes("ECONNREFUSED"))).toBe(
      true
    );
  });

  it("streams error SSE event when Gemini API times out", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.MCP_SERVER_URL = "https://twiggy-mcp-server-hq3f.onrender.com/mcp";

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/mcp")) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              protocolVersion: "2025-03-26",
              tools: [
                {
                  name: "search_restaurants",
                  description: "Search restaurants",
                  inputSchema: { type: "object", properties: { city: { type: "string" } } }
                }
              ]
            }
          }),
          { status: 200 }
        );
      }
      const abortErr = new Error("LLM request timed out");
      abortErr.name = "AbortError";
      throw abortErr;
    });
    vi.stubGlobal("fetch", fetchMock);

    const req = makeChatRequest({
      messages: [{ role: "user", content: "Find veg restaurants in Pune" }],
      userProfile: { diet: "veg", allergens: [], city: "Pune" }
    });

    const res = await POST(req);
    const events = parseSseEvents(await res.text());
    expect(events.some((e) => e.event === "error" && String(e.data.message).includes("timed out"))).toBe(
      true
    );
  });

  it("streams error SSE event when MCP tool execution times out", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.MCP_SERVER_URL = "https://twiggy-mcp-server-hq3f.onrender.com/mcp";

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/mcp")) {
        const rpcBody = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
        if (rpcBody.method === "initialize") {
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 });
        }
        if (rpcBody.method === "tools/list") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              result: {
                tools: [
                  {
                    name: "search_restaurants",
                    description: "Search",
                    inputSchema: { type: "object", properties: { city: { type: "string" } } }
                  }
                ]
              }
            }),
            { status: 200 }
          );
        }
        // tools/call times out
        const abortErr = new Error("MCP tool timed out");
        abortErr.name = "AbortError";
        throw abortErr;
      }

      // Gemini returns a tool call for search_restaurants
      const sseStream =
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"search_restaurants","arguments":"{\\"city\\":\\"Pune\\"}"}}]}}]}\n\n' +
        "data: [DONE]\n\n";
      return new Response(sseStream, { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const req = makeChatRequest({
      messages: [{ role: "user", content: "Find veg restaurants in Pune" }],
      userProfile: { diet: "veg", allergens: [], city: "Pune" }
    });

    const res = await POST(req);
    const events = parseSseEvents(await res.text());
    expect(events.some((e) => e.event === "tool_start")).toBe(true);
    expect(events.some((e) => e.event === "error" && String(e.data.message).includes("timed out"))).toBe(
      true
    );
  });

  it("completes a successful restaurant search via Gemini + MCP and streams tool traces + tokens", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.MCP_SERVER_URL = "https://twiggy-mcp-server-hq3f.onrender.com";

    let llmStep = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/mcp")) {
        const rpcBody = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
        if (rpcBody.method === "initialize") {
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 });
        }
        if (rpcBody.method === "tools/list") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              result: {
                tools: [
                  {
                    name: "search_restaurants",
                    description: "Search restaurants",
                    inputSchema: { type: "object", properties: { city: { type: "string" } } }
                  }
                ]
              }
            }),
            { status: 200 }
          );
        }
        if (rpcBody.method === "tools/call") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 3,
              result: {
                isError: false,
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      total: 1,
                      restaurants: [{ id: "R001", name: "Chaat Hub 1", city: "Pune" }]
                    })
                  }
                ]
              }
            }),
            { status: 200 }
          );
        }
      }

      llmStep += 1;
      if (llmStep === 1) {
        const sse1 =
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"search_restaurants","arguments":"{\\"city\\":\\"Pune\\"}"}}]}}]}\n\n' +
          "data: [DONE]\n\n";
        return new Response(sse1, { status: 200 });
      }
      const sse2 =
        'data: {"choices":[{"delta":{"content":"I found Chaat Hub 1 in Pune."}}]}\n\n' +
        "data: [DONE]\n\n";
      return new Response(sse2, { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const req = makeChatRequest({
      messages: [{ role: "user", content: "Find veg restaurants in Pune" }],
      userProfile: { diet: "veg", allergens: [], city: "Pune" }
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const events = parseSseEvents(await res.text());
    expect(events.some((e) => e.event === "tool_start" && e.data.name === "search_restaurants")).toBe(true);
    expect(events.some((e) => e.event === "tool_result" && e.data.status === "completed")).toBe(true);
    expect(events.some((e) => e.event === "token" && String(e.data.text).includes("Chaat Hub 1"))).toBe(true);
    expect(events.some((e) => e.event === "done")).toBe(true);
  });
});
