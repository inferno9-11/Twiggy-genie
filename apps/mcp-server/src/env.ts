import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

const mcpEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MCP_PORT: z.coerce.number().int().positive().default(4001),
  COMMERCE_API_URL: z.string().url().default("http://localhost:4000"),
  JWT_SECRET: z
    .string()
    .min(16, "JWT_SECRET must be at least 16 characters long")
});

export type McpEnv = z.infer<typeof mcpEnvSchema>;

export function validateMcpEnv(rawEnv: Record<string, string | undefined> = process.env): McpEnv {
  const parsed = mcpEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid MCP server environment configuration:\n${issues}`);
  }
  return parsed.data;
}
