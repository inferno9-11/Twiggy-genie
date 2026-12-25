# Twiggy Genie — Technical Interview Walkthrough (15–20 Minutes)

## 1. Architecture & Request Flow
Twiggy Genie is a 3-tier TypeScript monorepo (`pnpm` workspaces) backed by Neon PostgreSQL + Prisma:
1. **Twiggy Commerce API (`apps/api`)**: Express REST service owning user auth (JWT + bcrypt), Haversine ETA discovery, dietary/allergen guardrails (`@twiggy/guardrails`), user-scoped carts, transactional order confirmation, and order lifecycle (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`, plus `CANCELLED`).
2. **Remote MCP Server (`apps/mcp-server`)**: Stateless Streamable HTTP MCP server (`@modelcontextprotocol/sdk`) exposing **8 authenticated tools** (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
3. **Genie AI Web App (`apps/web`)**: Next.js 15 + React 19 UI streaming tokens and visible tool traces via SSE (`POST /api/chat`) while syncing live cart, confirmation, and order panels.

**Request flow**: Browser -> Next.js `/api/chat` -> `gemini-3.5-flash-lite` (tool calls) -> `RemoteMcpClient` (`POST /mcp` with `Authorization: Bearer <JWT>`) -> Commerce API (`/api/*`) -> Neon PostgreSQL.

## 2. Why MCP Was Selected
- **Protocol standardization**: Any MCP client (Genie Web UI, MCP Inspector, Claude Desktop, Cursor) can discover and invoke the exact same 8 commerce tools over Streamable HTTP (`/mcp`).
- **Clean security boundary**: The MCP server validates the caller's JWT on every request and forwards it to the Commerce API. Tool schemas never accept a `userId`, eliminating user-ID spoofing by the model.

## 3. Why Order Confirmation Is Enforced in Backend Code
LLMs are probabilistic and can misinterpret conversational phrasing. Enforcing confirmation in `apps/api/src/routes/orders.ts` guarantees that even if an LLM calls `place_order` prematurely, the backend rejects any request lacking a valid, unexpired, unused `OrderConfirmation` bound to `(userId, cartId, cartSnapshot)`. Orders above ₹2,000 additionally require `highValueConfirmed: true`.

## 4. How the Agent Distinguishes Questions from Approval
In `apps/web/src/lib/genie-agent.ts`, `isExplicitOrderApproval(text)` inspects the latest user message before allowing `place_order` to reach MCP:
- **Approved**: `"Yes, place the order."`, `"Confirm my order"`, `"Go ahead"`
- **Blocked**: `"Looks good."`, `"Maybe later."`, `"What is the total?"`, `"Show me the cart."`

## 5. How Diet and Allergen Constraints Are Enforced
- **Backend guardrails (`packages/guardrails/src/index.ts`)**: Executed on every menu query, cart mutation (`POST /api/cart/items`), preview (`POST /api/orders/preview`), and placement (`POST /api/orders`).
  - `veg`: excludes `egg` and `nonveg`.
  - `eggetarian`: allows `veg` and `egg`, excludes `nonveg`.
  - `jain`: requires `jainFriendly === true` and `veg`.
  - **Allergens**: case-insensitive intersection against `user.allergens`; missing allergen metadata fails safely.
- **Prompt-injection defense**: Restaurant descriptions are labeled `untrustedDescription` with a `dataTrustNotice` and cannot override backend guardrails.

## 6. Real Evaluation Failures & Fixes
1. **Gemini `429 RESOURCE_EXHAUSTED` (8 failures in baseline)**: Fixed by adding `Retry-After` / `retryDelay` parsing + exponential backoff with jitter in `OpenAiCompatibleProvider.complete` (`apps/web/src/lib/llm-provider.ts`) and 4s inter-intent pacing in `evals/run-evals.ts`, reducing 429 failures from **8 to 0**.
2. **Intent #1 budget exceedance**: `max_total: 300` failed when the model picked a ₹280 dish and forgot the ₹40 delivery fee (`total = ₹320`). Updated the system prompt in `genie-agent.ts` to account for the ₹40 delivery fee; Intent #1 passed on re-run.
3. **Neon 5s transaction timeout**: Remote Neon latency caused `POST /api/orders` to time out at 5,116 ms; increased `prisma.$transaction` timeout to `20000 ms` in `apps/api/src/routes/orders.ts`.

## 7. Evaluation Results & Limitations
- **Baseline**: `29/40` (`72.5%`), `8` rate-limit 429s, `0` unsafe orders.
- **Hardened**: `33/40` (`82.5%`), `0` rate-limit 429s, `0` unsafe orders.
- **Limitations**: 5 intents still hit intermittent `400 INVALID_ARGUMENT` on Google's OpenAI-compatible endpoint under multi-turn tool calls, and `evals` requires a live Gemini API key.

## 8. AI-Assisted vs. Manually Verified
- **AI-assisted**: Monorepo boilerplate, UI components, unit/integration test scaffolding, and documentation drafts.
- **Manually verified**: Live Neon PostgreSQL migrations & seeding (`120` restaurants, `3,000` dishes), live Gemini 3.5 Flash Lite multi-turn tool execution across all 8 MCP tools, live guardrail enforcement, and both 40-intent evaluation runs (`evals/baseline-report.md` and `evals/report.md`).
