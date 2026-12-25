# Twiggy Genie — Web Application & Evaluation Framework (`apps/web`, `evals/`)

## 1. Frontend Architecture

The Genie AI web application is built with **Next.js 15 (App Router) + React 19** inside `apps/web`:

- **Authentication (`src/components/AuthScreen.tsx`)**: Supports Sign In (`POST /api/auth/login`), Sign Up (`POST /api/auth/signup`), and Quick Eval (`POST /api/eval/token`) via the server-side proxy (`/api/commerce/[...path]`).
- **Workspace (`src/components/GenieWorkspace.tsx`)**:
  - **Left Sidebar**: Multi-conversation session history (`+ New Chat` and session switching).
  - **Center Chat Pane**: Streaming conversational assistant with **visible MCP tool execution traces** (`Running`, `Completed`, `Error`, non-sensitive input summary, and result summary).
  - **Right Panel**: Tabbed live **Cart** (`CartPanel.tsx`), **Orders** (`OrdersPanel.tsx`), and **Dietary Profile** (`ProfilePanel.tsx`).

## 2. LLM Provider & Remote MCP Integration

- **LLM Provider (`src/lib/llm-provider.ts`)**: Uses OpenAI-compatible streaming chat completions with function calling (`OPENAI_API_KEY` + `gpt-4o-mini` by default, or `GEMINI_API_KEY` + `gemini-2.5-flash` via Google's OpenAI-compatible endpoint).
- **Remote MCP Client (`src/lib/mcp-client.ts`)**: Connects to the Remote MCP Server (`MCP_SERVER_URL`, default `http://localhost:4001/mcp`) over Streamable HTTP using the authenticated user's `Authorization: Bearer <token>`.
- **Agent Orchestrator (`src/lib/genie-agent.ts`)**:
  - Discovers the 8 MCP tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
  - Streams tokens and tool events over Server-Sent Events (`POST /api/chat`).
  - Deduplicates identical tool calls within a turn.
  - Blocks `place_order` unless the latest user turn contains explicit approval (`isExplicitOrderApproval`).

## 3. Cart Synchronization & Order Confirmation

- `add_to_cart` and `view_cart` tool results emit `cart_updated` SSE events, immediately syncing the live Cart panel from backend responses.
- `preview_order` emits `confirmation_required`, displaying the confirmation ID, delivery address, total, and (for orders above ₹2,000) the mandatory high-value confirmation checkbox.
- `place_order` emits `order_placed`, clearing the cart and switching to the Orders tracking tab.

## 4. Environment Variables

Configure in root `.env` (see `.env.example`):

- `DATABASE_URL` / `DATABASE_URL_UNPOOLED` — Neon PostgreSQL connection strings
- `JWT_SECRET` — Shared JWT signing secret
- `PORT=4000` — Commerce API port
- `MCP_PORT=4001` — Remote MCP Server port
- `COMMERCE_API_URL=http://localhost:4000`
- `MCP_SERVER_URL=http://localhost:4001/mcp`
- `OPENAI_API_KEY` (or `GEMINI_API_KEY`) — Required for live AI chat and live 40-intent evaluation

## 5. 40-Intent Evaluation Framework (`evals/`)

- `evals/evaluator.ts`: Executes all 40 intents from `data/source/twiggy_genie_v1/intents.json` through `runGenieAgent`, recording pass/fail, constraint violations, tool call count, latency, and estimated model cost.
- `evals/run-evals.ts`: CLI runner (`pnpm evals`) that provisions fresh eval tokens via `POST /api/eval/token` and writes `evals/results.json` and `evals/report.md`.

## 6. Running Tests & Building

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @twiggy/web build
```
