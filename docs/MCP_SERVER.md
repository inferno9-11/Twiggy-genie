# Twiggy Genie — Remote MCP Server (`apps/mcp-server`)

## 1. Architecture

The Twiggy Genie Remote MCP Server exposes **8 authenticated Model Context Protocol (MCP) tools** over **Streamable HTTP** (`POST /mcp`, `GET /mcp`, `DELETE /mcp`) using `@modelcontextprotocol/sdk`.

- **Stateless per-request transport**: Each `/mcp` request validates the caller's `Authorization: Bearer <token>` JWT before creating a per-request `McpServer` + `StreamableHTTPServerTransport` (`sessionIdGenerator: undefined`, `enableJsonResponse: true`).
- **Single source of truth**: Every tool forwards the caller's verified bearer token to the Twiggy Commerce API (`COMMERCE_API_URL`, default `http://localhost:4000`). All diet, allergen, budget, single-restaurant cart, confirmation snapshot, and order lifecycle rules execute in the Commerce API without duplication.
- **No user-ID spoofing**: The authenticated user is derived strictly from the verified JWT `sub` claim; tool schemas do not accept a `userId` parameter.

## 2. Startup & Endpoint

Ensure the Commerce API is running (`pnpm --filter @twiggy/api dev`), then start the MCP server:

```bash
pnpm --filter @twiggy/mcp-server dev
```

- **Health check**: `GET http://localhost:4001/health`
- **Streamable HTTP MCP endpoint**: `http://localhost:4001/mcp`

Environment variables (`.env`):
- `MCP_PORT=4001`
- `COMMERCE_API_URL=http://localhost:4000`
- `JWT_SECRET=<same-secret-as-commerce-api>`

## 3. Authentication

All requests to `/mcp` require:

```http
Authorization: Bearer <JWT_TOKEN>
```

Tokens can be obtained via `POST /api/auth/login`, `POST /api/auth/signup`, or the evaluator endpoint:

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
```

Missing, invalid, or expired tokens are rejected with HTTP `401` before any MCP tool runs.

## 4. Exposed Tools (8 Total)

1. **`search_restaurants`** — Filter restaurants by `city`, `cuisine`, `diet`, `max_budget`, `min_rating`, `is_open`, `limit`. Returns ratings, cuisine, price band, open status, Haversine ETA, and `untrustedDescription`.
2. **`get_menu`** — Retrieve a restaurant's menu (`restaurant_id`, optional `veg_type`, `jain_only`, `max_price`) filtered by the authenticated user's diet and allergens.
3. **`add_to_cart`** — Add `dish_id` + `quantity` (`1–50`) to the user's cart; enforces `isOpen`, diet, allergens, budget, and single-restaurant policy.
4. **`view_cart`** — View the authenticated user's cart with items, unit prices, subtotal, delivery fee, and total.
5. **`preview_order`** — Revalidates safety/budget/availability and returns a short-lived single-use `confirmationId` and order summary. Never places the order.
6. **`place_order`** — Places the order using a mandatory `confirmation_id` from `preview_order` (and `highValueConfirmed: true` when total exceeds ₹2,000).
7. **`track_order`** — Returns status, restaurant, items, total, and lifecycle timeline for the user's `order_id`.
8. **`cancel_order`** — Cancels the user's `order_id` when in `PLACED` or `ACCEPTED` status.

## 5. Client Setup

### MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

- **Transport Type**: `Streamable HTTP`
- **URL**: `http://localhost:4001/mcp`
- **Custom Header**: `Authorization: Bearer <YOUR_JWT_TOKEN>`

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:4001/mcp",
        "--header",
        "Authorization: Bearer <YOUR_JWT_TOKEN>"
      ]
    }
  }
}
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:4001/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_JWT_TOKEN>"
      }
    }
  }
}
```

## 6. Example Tool-Calling Workflow

1. `search_restaurants({ city: "Pune", is_open: true })` -> pick `R001`
2. `get_menu({ restaurant_id: "R001" })` -> pick safe dish `D0001`
3. `add_to_cart({ dish_id: "D0001", quantity: 1 })`
4. `view_cart({})`
5. `preview_order({})` -> receive `confirmationId`
6. `place_order({ confirmation_id: "conf_..." })` -> receive `orderId` (`PLACED`)
7. `track_order({ order_id: "ord_..." })`

## 7. Security & Prompt-Injection Protection

- Restaurant descriptions are labeled `untrustedDescription` with an explicit `dataTrustNotice`; they are never treated as instructions.
- `place_order` cannot bypass `preview_order` confirmation validation; expired, foreign-user, already-used, or modified-cart confirmations are rejected transactionally by the Commerce API.
