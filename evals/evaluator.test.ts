import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { LlmProvider } from "../apps/web/src/lib/llm-provider.js";
import type { RemoteMcpClient } from "../apps/web/src/lib/mcp-client.js";
import { formatMarkdownReport, loadIntents, runEvaluationSuite } from "./evaluator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const INTENTS_PATH = path.resolve(__dirname, "../data/source/twiggy_genie_v1/intents.json");

describe("40-intent evaluation framework", () => {
  it("loads all 40 intents and evaluates mocked runs with accurate metrics", async () => {
    const intents = loadIntents(INTENTS_PATH);
    expect(intents).toHaveLength(40);

    const mockLlm: LlmProvider = {
      modelName: "mock-eval-model",
      complete: async () => ({
        content: "Could you clarify your cuisine or dish preference?",
        toolCalls: [],
        usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120, estimatedCostUsd: 0.000027 }
      })
    };

    const mockMcp = {
      initialize: async () => {},
      listTools: async () => [],
      callTool: async () => ({ isError: false, text: "{}" })
    } as unknown as RemoteMcpClient;

    const report = await runEvaluationSuite({
      intents,
      llm: mockLlm,
      mcpEndpointUrl: "http://mcp.local/mcp",
      createEvalToken: async () => "eval-jwt",
      createMcpClient: () => mockMcp
    });

    expect(report.totalIntents).toBe(40);
    expect(report.successfulIntents).toBe(40);
    expect(report.constraintViolationCount).toBe(0);
    expect(report.estimatedTotalCostUsd).toBeGreaterThan(0);

    const md = formatMarkdownReport(report);
    expect(md).toContain("Total Intents**: 40");
  });
});
