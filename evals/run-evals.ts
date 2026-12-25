import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MissingLlmKeyError,
  OpenAiCompatibleProvider,
  resolveLlmConfig
} from "../apps/web/src/lib/llm-provider.js";
import {
  loadIntents,
  runEvaluationSuite,
  writeEvaluationArtifacts,
  type IntentRecord
} from "./evaluator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const INTENTS_PATH = path.resolve(__dirname, "../data/source/twiggy_genie_v1/intents.json");

async function main(): Promise<void> {
  let llm;
  try {
    llm = new OpenAiCompatibleProvider(resolveLlmConfig());
  } catch (error) {
    if (error instanceof MissingLlmKeyError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const commerceApiUrl = (process.env.COMMERCE_API_URL ?? "http://localhost:4000").replace(
    /\/+$/,
    ""
  );
  const mcpEndpointUrl = process.env.MCP_SERVER_URL ?? "http://localhost:4001/mcp";
  const intents = loadIntents(INTENTS_PATH);

  console.log(`Running ${intents.length} intents using model ${llm.modelName}...`);

  const report = await runEvaluationSuite({
    intents,
    llm,
    mcpEndpointUrl,
    interIntentDelayMs: 4000,
    createEvalToken: async (profile: IntentRecord["profile"]) => {
      const res = await fetch(`${commerceApiUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile)
      });
      if (!res.ok) {
        throw new Error(`POST /api/eval/token failed with status ${res.status}`);
      }
      const data = (await res.json()) as { token: string };
      return data.token;
    }
  });

  writeEvaluationArtifacts(__dirname, report);
  console.log(
    `Evaluation complete: ${report.successfulIntents}/${report.totalIntents} passed (${report.successRatePercent}%). Report written to evals/results.json and evals/report.md.`
  );
}

main().catch((err) => {
  console.error("Evaluation runner failed:", err);
  process.exit(1);
});
