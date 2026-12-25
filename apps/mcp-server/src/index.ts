import { validateMcpEnv } from "./env.js";
import { createMcpApp } from "./server.js";
import { registerCommerceTools } from "./tools/commerce.js";
import { registerDiscoveryTools } from "./tools/discovery.js";

const env = validateMcpEnv();
const app = createMcpApp({
  jwtSecret: env.JWT_SECRET,
  commerceApiUrl: env.COMMERCE_API_URL,
  registerTools: [registerDiscoveryTools, registerCommerceTools]
});

app.listen(env.MCP_PORT, () => {
  console.log(`Twiggy Genie Remote MCP Server listening on http://localhost:${env.MCP_PORT}/mcp`);
});
