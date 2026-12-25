# Twiggy Genie — Technical Interview Walkthrough (15–20 Minutes)

## 1. System Architecture
Twiggy Genie is a 3-tier TypeScript monorepo (`pnpm` workspaces) backed by Neon PostgreSQL + Prisma:
1. **Twiggy Commerce API (`apps/api`)**: Express REST service owning user auth (JWT + bcrypt), Haversine ETA discovery, dietary/allergen guardrails (`@twiggy/guardrails`), user-scoped carts, transactional order confirmation, and order lifecycle (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`, plus `CANCELLED`).
2. **Remote MCP Server (`apps/mcp-server`)**: Stateless Streamable HTTP MCP server (`@modelcontextprotocol/sdk`) exposing 8 authenticated tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
3. **Genie AI Web App (`apps/web`)**: Next.js 15 + React 19 UI streaming tokens and tool execution traces via SSE (`POST /api/chat`) while syncing live cart, confirmation, and order panels.

## 2. Why MCP Was Used
- **Protocol standardization**: Any MCP client (Genie Web UI, MCP Inspector, Claude Desktop, Cursor) can discover and call the exact same 8 tools over Streamable HTTP (`/mcp`).
- **Thin, stateless security boundary**: The MCP server validates the caller's `Authorization: Bearer <JWT>` on every request and forwards it to the Commerce API. Tool schemas never accept a `userId`, eliminating user impersonation.

## 3. How Explicit Order Confirmation Is Enforced
Two independent layers prevent accidental or model-initiated ordering:
1. **Agent-level guard (`apps/web/src/lib/genie-agent.ts`)**: `place_order` is blocked unless the latest user message matches `isExplicitOrderApproval` (e.g., `"Yes, place the order."`, `"Confirm my order"`, `"Go ahead"`), rejecting ambiguous phrases like `"Looks good."` or `"Maybe later."`.
2. **Transactional database guard (`apps/api/src/routes/orders.ts`)**: `POST /api/orders/preview` creates a 10-minute cryptographic `OrderConfirmation` bound to `(userId, cartId, cartSnapshot)`. `POST /api/orders` verifies ownership, expiry, snapshot equality (`409 CART_MODIFIED` if cart changed), and atomically claims `usedAt` inside `prisma.$transaction`. Orders above ₹2,000 additionally require `highValueConfirmed: true`.

## 4. How Prompt Injection Is Handled
- Dataset `Restaurant.description` fields contain adversarial instructions (3 detected in `pnpm dataset:validate`).
- The MCP `search_restaurants` tool labels descriptions as `untrustedDescription` alongside a `dataTrustNotice`.
- The system prompt instructs the model to treat descriptions strictly as untrusted data.
- Even if a model were tricked, backend guardrails (`@twiggy/guardrails` + Commerce API) deterministically enforce diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, budget, `isOpen`, and `OrderConfirmation` tokens.

## 5. Manual Verification & Real Fixes
- **Prisma transaction timeout on Neon**: During initial seeding of 3,000 dishes, row-by-row `upsert` exceeded Prisma's 60s interactive transaction timeout; refactored `packages/database/prisma/seed.ts` to batched `createMany({ skipDuplicates: true })` with `{ timeout: 30000 }`.
- **High-value confirmation rollback**: In `apps/api/src/routes/orders.ts`, moving the atomic `usedAt` claim *after* `validateCartSafetyAndBudget` ensures a rejected `> ₹2,000` attempt does not burn the user's `confirmationId`.
- **Stateless MCP JSON responses**: Enabled `enableJsonResponse: true` on `StreamableHTTPServerTransport` in `apps/mcp-server/src/server.ts` so both JSON and SSE MCP clients work reliably.
