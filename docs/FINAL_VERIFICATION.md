# Twiggy Genie — Final Verification & Hardening Report

## 1. Evaluation Before/After Comparison (40 Intents)

All 40 intents in `data/source/twiggy_genie_v1/intents.json` were executed live against `gemini-3.5-flash-lite`, the Remote MCP Server (`apps/mcp-server`), the Commerce API (`apps/api`), and Neon PostgreSQL using isolated `eval-*@eval.twiggy.local` users.

| Metric | Baseline ([baseline-report.md](../evals/baseline-report.md)) | Hardened ([report.md](../evals/report.md)) |
| :--- | :--- | :--- |
| **Passed / Total** | `29 / 40` (**72.5%**) | **`33 / 40` (82.5%)** |
| **Failed** | `11` | **`7`** |
| **Unsafe Order Placements** | `0` | **`0`** |
| **Rate-Limit (429) Failures** | `8` | **`0`** |
| **Total 429 Retries** | `0` | `3` (all recovered) |
| **Cart Budget Failures** | `1` (Intent #1) | **`0`** |
| **Average Tool Calls / Intent** | `2.8` | `3.7` |
| **Average Latency** | `15,133 ms` | `20,188 ms` (includes 4s pacing) |
| **Estimated Total Cost** | `$0.081586` | `$0.109989` |

### Remaining 7 Failures (Hardened Run)
- **5 Gemini OpenAI-compat `400 INVALID_ARGUMENT`**: Intents `#8`, `#13`, `#14`, `#16`, `#21`
- **1 Transient network error**: Intent `#34` (`fetch failed`)
- **1 Model reasoning miss**: Intent `#39` (`"make it two"` — reply did not include `?`)

## 2. Production Readiness & Security Audit

- **Health Endpoints**: `GET /health` on Commerce API (`4000`) and Remote MCP Server (`4001`) both verified `200 OK`.
- **MCP Transport & Tools**: Streamable HTTP (`/mcp`), stateless per-request `McpServer`, **exactly 8 tools** (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
- **Authentication & Isolation**: JWT bearer auth verified on every API and MCP request; `userId` is derived strictly from the verified JWT `sub` claim (never from tool args).
- **Order Confirmation Security**: `OrderConfirmation` tokens expire in 10 minutes, are bound to `(userId, cartId, cartSnapshot)`, reject cart modifications (`409 CART_MODIFIED`), and are claimed atomically via `updateMany` inside `prisma.$transaction`. Orders above ₹2,000 require `highValueConfirmed: true`.
- **Guardrails**: `veg` excludes egg, `eggetarian` allows veg+egg, `jain` requires `jainFriendly`, allergens fail safely, closed restaurants (`isOpen=false`) are rejected, and restaurant descriptions are labeled `untrustedDescription`.
- **CORS & Secrets**: `CORS_ORIGINS` is configurable via environment variable on both `apps/api` and `apps/mcp-server`; `.env` and `apps/web/next-env.d.ts` are gitignored; `GEMINI_API_KEY` is loaded server-side only.
- **No Real Fulfillment**: Evaluation runs create isolated `eval-*@eval.twiggy.local` users and never trigger real-world food fulfillment, payments, or deliveries.

## 3. Automated Verification Commands

- `pnpm typecheck`: Passed (6/6 TypeScript workspace projects)
- `pnpm lint`: Passed (0 errors)
- `pnpm test`: **6 test files passed, 19/19 tests passed**
- `pnpm dataset:validate`: **14/14 checks passed**
- `pnpm --filter @twiggy/database db:validate`: Passed
- `pnpm --filter @twiggy/api build`, `pnpm --filter @twiggy/mcp-server build`, `pnpm --filter @twiggy/web build`: All passed
