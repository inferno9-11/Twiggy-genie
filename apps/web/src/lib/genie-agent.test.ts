import { describe, expect, it } from "vitest";
import { isExplicitOrderApproval, runGenieAgent } from "./genie-agent.js";
import type { LlmCompletionResult, LlmMessage, LlmProvider } from "./llm-provider.js";
import type { McpToolCallResult, McpToolDefinition, RemoteMcpClient } from "./mcp-client.js";

function createMockMcp(handlers: Record<string, (args: Record<string, unknown>) => McpToolCallResult>): RemoteMcpClient {
  const tools: McpToolDefinition[] = [
    { name: "search_restaurants", description: "search", inputSchema: { type: "object" } },
    { name: "get_menu", description: "menu", inputSchema: { type: "object" } },
    { name: "add_to_cart", description: "add", inputSchema: { type: "object" } },
    { name: "view_cart", description: "view", inputSchema: { type: "object" } },
    { name: "preview_order", description: "preview", inputSchema: { type: "object" } },
    { name: "place_order", description: "place", inputSchema: { type: "object" } },
    { name: "track_order", description: "track", inputSchema: { type: "object" } },
    { name: "cancel_order", description: "cancel", inputSchema: { type: "object" } }
  ];

  return {
    initialize: async () => {},
    listTools: async () => tools,
    callTool: async (name: string, args: Record<string, unknown>) => {
      const handler = handlers[name];
      if (!handler) {
        return { isError: true, text: JSON.stringify({ error: { message: `Unhandled tool ${name}` } }) };
      }
      return handler(args);
    }
  } as unknown as RemoteMcpClient;
}

describe("isExplicitOrderApproval", () => {
  it("accepts explicit confirmation phrases and rejects ambiguous ones", () => {
    expect(isExplicitOrderApproval("Yes, place the order.")).toBe(true);
    expect(isExplicitOrderApproval("Confirm my order")).toBe(true);
    expect(isExplicitOrderApproval("Go ahead")).toBe(true);

    expect(isExplicitOrderApproval("Looks good.")).toBe(false);
    expect(isExplicitOrderApproval("Maybe later.")).toBe(false);
    expect(isExplicitOrderApproval("What is the total?")).toBe(false);
    expect(isExplicitOrderApproval("Show me the cart.")).toBe(false);
  });
});

describe("runGenieAgent", () => {
  it("streams tokens, records tool traces, deduplicates calls, and blocks unapproved place_order", async () => {
    let turn = 0;
    const llm: LlmProvider = {
      modelName: "mock-model",
      complete: async ({ messages }: { messages: LlmMessage[] }): Promise<LlmCompletionResult> => {
        turn += 1;
        if (turn === 1) {
          // Model tries duplicate search_restaurants AND premature place_order
          return {
            content: "",
            toolCalls: [
              { id: "t1", type: "function", function: { name: "search_restaurants", arguments: '{"city":"Pune"}' } },
              { id: "t2", type: "function", function: { name: "search_restaurants", arguments: '{"city":"Pune"}' } },
              { id: "t3", type: "function", function: { name: "place_order", arguments: '{"confirmation_id":"conf_1"}' } }
            ]
          };
        }
        // Verify tool block message was fed back to model
        const blockedToolMsg = messages.find(
          (m) => m.role === "tool" && m.content.includes("EXPLICIT_APPROVAL_REQUIRED")
        );
        expect(blockedToolMsg).toBeDefined();
        return {
          content: "I found restaurants in Pune. Would you like me to preview your order first?",
          toolCalls: []
        };
      }
    };

    const mcp = createMockMcp({
      search_restaurants: () => ({
        isError: false,
        text: JSON.stringify({ total: 1, restaurants: [{ id: "R001", name: "Chaat Hub 1" }] }),
        parsed: { total: 1, restaurants: [{ id: "R001", name: "Chaat Hub 1" }] }
      }),
      place_order: () => {
        throw new Error("place_order should have been blocked before reaching MCP");
      }
    });

    const toolStarts: string[] = [];
    const toolResults: Array<{ name: string; status: string }> = [];

    const result = await runGenieAgent({
      llm,
      mcp,
      userMessages: [{ role: "user", content: "Find vegetarian food in Pune. Looks good." }],
      userProfile: { diet: "veg", allergens: ["peanut"], city: "Pune", defaultBudget: 500 },
      callbacks: {
        onToolStart: (ev) => toolStarts.push(ev.name),
        onToolResult: (ev) => toolResults.push({ name: ev.name, status: ev.status })
      }
    });

    expect(result.toolCallCount).toBe(1);
    expect(toolStarts).toEqual(["search_restaurants", "search_restaurants", "place_order"]);
    expect(toolResults).toEqual([
      { name: "search_restaurants", status: "completed" },
      { name: "search_restaurants", status: "error" },
      { name: "place_order", status: "error" }
    ]);
    expect(result.reply).toContain("preview your order");
  });

  it("allows place_order after explicit approval and fires onOrderPlaced", async () => {
    let turn = 0;
    const llm: LlmProvider = {
      modelName: "mock-model",
      complete: async (): Promise<LlmCompletionResult> => {
        turn += 1;
        if (turn === 1) {
          return {
            content: "",
            toolCalls: [
              { id: "t1", type: "function", function: { name: "place_order", arguments: '{"confirmation_id":"conf_ok"}' } }
            ]
          };
        }
        return { content: "Your order ord_123 is PLACED!", toolCalls: [] };
      }
    };

    const mcp = createMockMcp({
      place_order: () => ({
        isError: false,
        text: JSON.stringify({ id: "ord_123", status: "PLACED" }),
        parsed: { id: "ord_123", status: "PLACED" }
      })
    });

    let placedOrder: unknown;
    const result = await runGenieAgent({
      llm,
      mcp,
      userMessages: [
        { role: "user", content: "Preview my order" },
        { role: "assistant", content: "Total is ₹240. Confirm?" },
        { role: "user", content: "Yes, place the order." }
      ],
      userProfile: { diet: "veg", allergens: [], city: "Pune" },
      callbacks: {
        onOrderPlaced: (ord) => {
          placedOrder = ord;
        }
      }
    });

    expect(result.toolsUsed).toEqual(["place_order"]);
    expect((placedOrder as { id: string }).id).toBe("ord_123");
    expect(result.reply).toContain("ord_123");
  });

  it("enforces exact displayed restaurant ID when user selects the first or second restaurant", async () => {
    const displayed = [
      { id: "R017", name: "Masala Kitchen 17" },
      { id: "R047", name: "Coastal Point 47" }
    ];

    let step = 0;
    const llmFirst: LlmProvider = {
      modelName: "mock-model",
      complete: async ({ messages }): Promise<LlmCompletionResult> => {
        step += 1;
        if (step === 1) {
          // Model initially tries wrong restaurant R047 for "first restaurant"
          return {
            content: "",
            toolCalls: [
              { id: "t1", type: "function", function: { name: "get_menu", arguments: '{"restaurant_id":"R047"}' } }
            ]
          };
        }
        if (step === 2) {
          const mismatch = messages.find(
            (m) => m.role === "tool" && m.content.includes("RESTAURANT_SELECTION_MISMATCH")
          );
          expect(mismatch).toBeDefined();
          return {
            content: "",
            toolCalls: [
              { id: "t2", type: "function", function: { name: "get_menu", arguments: '{"restaurant_id":"R017"}' } }
            ]
          };
        }
        return { content: "Here is the menu for Masala Kitchen 17 (R017).", toolCalls: [] };
      }
    };

    const mcp = createMockMcp({
      get_menu: (args) => ({
        isError: false,
        text: JSON.stringify({
          restaurant: {
            id: args.restaurant_id,
            name: args.restaurant_id === "R017" ? "Masala Kitchen 17" : "Coastal Point 47"
          },
          total: 1,
          dishes: [{ dishId: "D0401", name: "Paneer Tikka", price: 220 }]
        }),
        parsed: {
          restaurant: {
            id: args.restaurant_id,
            name: args.restaurant_id === "R017" ? "Masala Kitchen 17" : "Coastal Point 47"
          },
          total: 1
        }
      })
    });

    const firstRes = await runGenieAgent({
      llm: llmFirst,
      mcp,
      recentRestaurants: displayed,
      userMessages: [{ role: "user", content: "Show me the menu for the first restaurant" }],
      userProfile: { diet: "veg", allergens: [], city: "Pune" }
    });
    expect(firstRes.toolsUsed).toEqual(["get_menu"]);
    expect(firstRes.reply).toContain("Masala Kitchen 17");

    let step2 = 0;
    const llmSecond: LlmProvider = {
      modelName: "mock-model",
      complete: async (): Promise<LlmCompletionResult> => {
        step2 += 1;
        if (step2 === 1) {
          return {
            content: "",
            toolCalls: [
              { id: "t3", type: "function", function: { name: "get_menu", arguments: '{"restaurant_id":"R047"}' } }
            ]
          };
        }
        return { content: "Here is the menu for Coastal Point 47 (R047).", toolCalls: [] };
      }
    };

    const secondRes = await runGenieAgent({
      llm: llmSecond,
      mcp,
      recentRestaurants: displayed,
      userMessages: [{ role: "user", content: "Show me the second restaurant menu" }],
      userProfile: { diet: "veg", allergens: [], city: "Pune" }
    });
    expect(secondRes.toolsUsed).toEqual(["get_menu"]);
    expect(secondRes.reply).toContain("Coastal Point 47");
  });
});
