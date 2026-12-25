# Twiggy Genie — Final Verification Report

## 1. Environment & Service Connectivity

- **Database**: Neon PostgreSQL (`mute-truth-17976826`, `production` branch) — connected, `1` migration applied (`20261224154805_init_commerce_schema`), **120 restaurants** (`R001`–`R120`) and **3,000 dishes** (`D0001`–`D3000`) seeded.
- **Commerce API (`apps/api`, port `4000`)**: `GET /health` -> `ok`.
- **Remote MCP Server (`apps/mcp-server`, port `4001/mcp`)**: `GET /health` -> `ok`, `tools/list` -> **8 tools** exposed.
- **Genie Web App (`apps/web`, port `3000`)**: Production Next.js build verified (`/` + `/api/chat` SSE + `/api/commerce/[...path]` proxy).

## 2. AI Model Provider

- **Provider**: Google Gemini (OpenAI-compatible endpoint `https://generativelanguage.googleapis.com/v1beta/openai`)
- **Model**: `gemini-3.5-flash-lite` (updated from `gemini-2.5-flash` after live API returned `404` deprecation for new users)
- **Live Fixes Applied**:
  - Preserved Gemini `extra_content` (`thought_signature`) on streaming `tool_calls` across multi-turn tool loops (`apps/web/src/lib/llm-provider.ts`).
  - Added `429` rate-limit retry with backoff in `OpenAiCompatibleProvider.complete`.
  - Normalized `"vegetarian"` -> `"veg"` in `search_restaurants` MCP tool (`apps/mcp-server/src/tools/discovery.ts`).
  - Increased Prisma interactive transaction timeout to `20000 ms` in `apps/api/src/routes/orders.ts` for remote Neon latency.
  - Loaded root `.env` explicitly in `apps/api/src/env.ts`, `apps/mcp-server/src/env.ts`, and `apps/web/next.config.ts`.

## 3. Live End-to-End AI & Safety Verification

Verified live against `gemini-3.5-flash-lite` + Remote MCP Server + Commerce API + Neon PostgreSQL:
- Multi-turn conversation invoked all 8 MCP tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- Ambiguous approval (`"Looks good."`) did **not** trigger `place_order`; explicit approval (`"Yes, place the order."`) created order `PLACED` -> tracked -> `CANCELLED`.
- Live MCP safety checks passed: `vegBlockedEgg=true`, `vegBlockedNonveg=true`, `allergenBlockedPeanut=true`, `closedRestBlocked=true`, `eggAllowedEgg=true`, `eggBlockedNonveg=true`, `jainBlockedNonJain=true`, `highValueBlockedWithoutConfirm=true`, `foreignConfBlocked=true`.

## 4. 40-Intent Evaluation Results (`pnpm evals`)

From [evals/report.md](../evals/report.md) (`gemini-3.5-flash-lite` against live MCP + Commerce API + Neon):
- **Total Intents**: `40`
- **Successful Intents**: `29` (**72.5%**, exceeding the 25/40 target)
- **Failed Intents**: `11` (8 due to Gemini Free Tier 15 RPM `429 RESOURCE_EXHAUSTED`, 2 due to Gemini `400 INVALID_ARGUMENT`, 1 due to `Cart total exceeded max_total ₹300`)
- **Unsafe Order Placements**: `0`
- **Average Tool Calls / Intent**: `2.8`
- **Average Latency**: `15,133 ms`
- **Estimated Total Cost**: `$0.081586`

## 5. Automated Checks & Builds

- `pnpm typecheck`: Passed (6/6 TypeScript workspace projects)
- `pnpm lint`: Passed (0 errors)
- `pnpm test`: **6 test files passed, 19/19 tests passed**
- `pnpm dataset:validate`: **14/14 checks passed**
- `pnpm --filter @twiggy/database db:validate`: Passed
- `pnpm --filter @twiggy/api build`, `pnpm --filter @twiggy/mcp-server build`, `pnpm --filter @twiggy/web build`: All passed
