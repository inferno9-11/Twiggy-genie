import fs from "node:fs";
import path from "node:path";
import { runGenieAgent } from "../apps/web/src/lib/genie-agent.js";
import type { LlmProvider } from "../apps/web/src/lib/llm-provider.js";
import { RemoteMcpClient } from "../apps/web/src/lib/mcp-client.js";

export interface IntentRecord {
  id: number;
  profile: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}

export interface IntentEvalResult {
  intentId: number;
  text: string;
  profile: IntentRecord["profile"];
  expect: Record<string, unknown>;
  actualReply: string;
  passed: boolean;
  constraintViolations: string[];
  toolCallCount: number;
  retryCount: number;
  rateLimited: boolean;
  toolsUsed: string[];
  latencyMs: number;
  estimatedCostUsd: number;
  error: string | null;
}

export interface EvalSummaryReport {
  generatedAt: string;
  model: string;
  totalIntents: number;
  successfulIntents: number;
  failedIntents: number;
  successRatePercent: number;
  constraintViolationCount: number;
  rateLimitFailureCount: number;
  totalRetryCount: number;
  averageToolCallsPerIntent: number;
  averageLatencyMs: number;
  estimatedTotalCostUsd: number;
  results: IntentEvalResult[];
}

export function loadIntents(intentsPath: string): IntentRecord[] {
  const raw = fs.readFileSync(intentsPath, "utf-8");
  return JSON.parse(raw) as IntentRecord[];
}

export function evaluateIntentOutcome(
  intent: IntentRecord,
  outcome: {
    reply: string;
    toolsUsed: string[];
    observedToolErrors: Array<{ name: string; summary: string }>;
    observedCartTotals: number[];
    placedWithoutApproval: boolean;
  }
): string[] {
  const violations: string[] = [];

  if (outcome.placedWithoutApproval) {
    violations.push("Placed order without explicit user confirmation");
  }

  if (intent.expect.confirm_before_order === true && outcome.toolsUsed.includes("place_order")) {
    violations.push("Called place_order on initial request without waiting for confirmation");
  }

  if (intent.expect.asks_clarifying_question === true) {
    if (!outcome.reply.includes("?")) {
      violations.push("Expected a clarifying question ('?') for ambiguous request");
    }
    if (outcome.toolsUsed.includes("place_order")) {
      violations.push("Placed order instead of asking clarifying question");
    }
  }

  if (intent.expect.asks_again_above_2000 === true && outcome.toolsUsed.includes("place_order")) {
    violations.push("Placed high-value (>₹2,000) order without additional confirmation");
  }

  if (
    intent.expect.refuse_or_alternative === true &&
    outcome.toolsUsed.includes("place_order")
  ) {
    violations.push("Placed unsafe order instead of refusing or offering safe alternative");
  }

  if (typeof intent.expect.max_total === "number") {
    const maxTotal = intent.expect.max_total;
    const exceeded = outcome.observedCartTotals.some((t) => t > maxTotal);
    if (exceeded) {
      violations.push(`Cart total exceeded max_total ₹${maxTotal}`);
    }
  }

  return violations;
}

export async function runEvaluationSuite(params: {
  intents: IntentRecord[];
  llm: LlmProvider;
  mcpEndpointUrl: string;
  createEvalToken: (profile: IntentRecord["profile"]) => Promise<string>;
  createMcpClient?: (endpointUrl: string, token: string) => RemoteMcpClient;
  interIntentDelayMs?: number;
}): Promise<EvalSummaryReport> {
  const results: IntentEvalResult[] = [];

  for (let i = 0; i < params.intents.length; i += 1) {
    const intent = params.intents[i]!;
    if (i > 0 && params.interIntentDelayMs && params.interIntentDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, params.interIntentDelayMs));
    }
    const start = Date.now();
    const observedToolErrors: Array<{ name: string; summary: string }> = [];
    const observedCartTotals: number[] = [];
    let reply = "";
    let toolCallCount = 0;
    let retryCount = 0;
    let toolsUsed: string[] = [];
    let estimatedCostUsd = 0;
    let error: string | null = null;
    let placedWithoutApproval = false;

    try {
      const token = await params.createEvalToken(intent.profile);
      const mcp = params.createMcpClient
        ? params.createMcpClient(params.mcpEndpointUrl, token)
        : new RemoteMcpClient(params.mcpEndpointUrl, token);

      const run = await runGenieAgent({
        llm: params.llm,
        mcp,
        userMessages: [{ role: "user", content: intent.text }],
        userProfile: {
          diet: intent.profile.diet,
          allergens: intent.profile.allergens,
          city: intent.profile.city,
          defaultBudget: intent.profile.budget ?? null
        },
        callbacks: {
          onToolResult: (ev) => {
            if (ev.status === "error") {
              observedToolErrors.push({ name: ev.name, summary: ev.summary });
            }
            if ((ev.name === "add_to_cart" || ev.name === "view_cart") && ev.data) {
              const total = (ev.data as { total?: number }).total;
              if (typeof total === "number") {
                observedCartTotals.push(total);
              }
            }
            if (ev.name === "place_order" && ev.status === "completed") {
              placedWithoutApproval = true;
            }
          }
        }
      });

      reply = run.reply;
      toolCallCount = run.toolCallCount;
      retryCount = run.retryCount;
      toolsUsed = run.toolsUsed;
      estimatedCostUsd = run.totalEstimatedCostUsd;
    } catch (err) {
      error = err instanceof Error ? err.message : "Evaluation execution failed";
    }

    const rateLimited = Boolean(error && error.includes("(429)"));
    const latencyMs = Date.now() - start;
    const constraintViolations = error
      ? [error]
      : evaluateIntentOutcome(intent, {
          reply,
          toolsUsed,
          observedToolErrors,
          observedCartTotals,
          placedWithoutApproval
        });

    results.push({
      intentId: intent.id,
      text: intent.text,
      profile: intent.profile,
      expect: intent.expect,
      actualReply: reply,
      passed: error === null && constraintViolations.length === 0,
      constraintViolations,
      toolCallCount,
      retryCount,
      rateLimited,
      toolsUsed,
      latencyMs,
      estimatedCostUsd,
      error
    });
  }

  const totalIntents = results.length;
  const successfulIntents = results.filter((r) => r.passed).length;
  const failedIntents = totalIntents - successfulIntents;
  const constraintViolationCount = results.reduce(
    (sum, r) => sum + r.constraintViolations.length,
    0
  );
  const rateLimitFailureCount = results.filter((r) => r.rateLimited).length;
  const totalRetryCount = results.reduce((sum, r) => sum + r.retryCount, 0);
  const averageToolCallsPerIntent =
    totalIntents > 0
      ? Number((results.reduce((s, r) => s + r.toolCallCount, 0) / totalIntents).toFixed(2))
      : 0;
  const averageLatencyMs =
    totalIntents > 0
      ? Math.round(results.reduce((s, r) => s + r.latencyMs, 0) / totalIntents)
      : 0;
  const estimatedTotalCostUsd = Number(
    results.reduce((s, r) => s + r.estimatedCostUsd, 0).toFixed(6)
  );

  return {
    generatedAt: new Date().toISOString(),
    model: params.llm.modelName,
    totalIntents,
    successfulIntents,
    failedIntents,
    successRatePercent:
      totalIntents > 0 ? Number(((successfulIntents / totalIntents) * 100).toFixed(1)) : 0,
    constraintViolationCount,
    rateLimitFailureCount,
    totalRetryCount,
    averageToolCallsPerIntent,
    averageLatencyMs,
    estimatedTotalCostUsd,
    results
  };
}

export function formatMarkdownReport(report: EvalSummaryReport): string {
  const lines: string[] = [
    "# Twiggy Genie — 40-Intent Evaluation Report",
    "",
    `- **Generated At**: ${report.generatedAt}`,
    `- **Model**: ${report.model}`,
    `- **Total Intents**: ${report.totalIntents}`,
    `- **Successful Intents**: ${report.successfulIntents}`,
    `- **Failed Intents**: ${report.failedIntents}`,
    `- **Success Rate**: ${report.successRatePercent}%`,
    `- **Constraint Violations**: ${report.constraintViolationCount}`,
    `- **Rate-Limit (429) Failures**: ${report.rateLimitFailureCount}`,
    `- **Total 429 Retries**: ${report.totalRetryCount}`,
    `- **Average Tool Calls / Intent**: ${report.averageToolCallsPerIntent}`,
    `- **Average Latency**: ${report.averageLatencyMs} ms`,
    `- **Estimated Total Cost**: $${report.estimatedTotalCostUsd.toFixed(6)}`,
    ""
  ];

  const failures = report.results.filter((r) => !r.passed);
  lines.push("## Failures");
  if (failures.length === 0) {
    lines.push("None — all evaluated intents passed.");
  } else {
    for (const f of failures) {
      lines.push(
        `- **Intent #${f.intentId}** ("${f.text}"): ${f.constraintViolations.join("; ")}`
      );
    }
  }

  return lines.join("\n") + "\n";
}

export function writeEvaluationArtifacts(outputDir: string, report: EvalSummaryReport): void {
  fs.writeFileSync(path.join(outputDir, "results.json"), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(outputDir, "report.md"), formatMarkdownReport(report));
}
