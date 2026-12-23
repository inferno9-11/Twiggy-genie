# Twiggy Genie — System Architecture

## 1. Three Major System Components

Twiggy Genie is designed around three decoupled components inside a `pnpm` monorepo:

1. **Twiggy Commerce API (`apps/api`)** — A Node.js + Express REST backend backed by PostgreSQL and Prisma. It owns authentication (JWT + bcrypt), user profile & dietary/allergen preferences, restaurant/dish discovery, cart management, and order lifecycle.
2. **Remote MCP Server (`apps/mcp-server`)** — Planned for Phase 3. A Model Context Protocol server using Streamable HTTP transport that exposes safe, user-scoped commerce tools (menu lookup, cart updates, order confirmation) to AI clients.
3. **Genie AI Web Application (`apps/web`)** — Planned for Phase 4. A Next.js + React frontend providing the conversational Genie AI interface, restaurant/dish browsing, cart review, and explicit order confirmation UX.

## 2. Monorepo Structure

```text
twiggy-genie/
├── apps/
│   ├── web/            # Next.js + React frontend
│   ├── api/            # Express commerce backend
│   └── mcp-server/     # Reserved for Phase 3 (Remote MCP server)
├── packages/
│   ├── database/       # Prisma schema, client export, and seeding script
│   ├── shared/         # Shared domain types and constants
│   └── guardrails/     # Dietary, allergen, and prompt-injection guardrails
├── data/
│   ├── source/         # Original dataset ZIP and extracted JSON/CSV files
│   └── scripts/        # Dataset validation script
├── evals/              # End-to-end intent evaluation suite (planned)
└── docs/               # Architecture and dataset documentation
```

**Why a pnpm workspace monorepo?** Sharing `@twiggy/database`, `@twiggy/shared`, and `@twiggy/guardrails` across `apps/api`, `apps/mcp-server`, and `apps/web` guarantees a single source of truth for types, validation schemas, and database access without publishing private packages.

## 3. Database Entity Relationships

The Prisma schema (`packages/database/prisma/schema.prisma`) models 8 core entities:

- **User**: Stores account credentials (`passwordHash`), location (`address`, `latitude`, `longitude`, `city`), dietary profile (`diet`: `veg | jain | eggetarian | nonveg`), `allergens` (`String[]`), and optional `defaultBudget` (`Decimal(10, 2)`).
- **Restaurant**: Preserves original `R001`–`R120` IDs, city, cuisine, untrusted `description`, coordinates, `rating`, `openHours`, `isOpen`, and `priceBand`.
- **Dish**: Preserves original `D0001`–`D3000` IDs, belongs to a `Restaurant` (`restaurantId`), and stores `vegType` (`veg | egg | nonveg`), `jainFriendly`, `spiceLevel`, `allergens` (`String[]`), `price` (`Decimal(10, 2)`), `prepMinutes`, and `rating`.
- **Cart** & **CartItem**: Every `Cart` belongs to a specific `User` (`userId`). `CartItem` links `cartId` and `dishId` with a unique `(cartId, dishId)` constraint and `unitPrice` (`Decimal(10, 2)`).
- **Order** & **OrderItem**: Every `Order` belongs to a specific `User` (`userId`) and `Restaurant` (`restaurantId`), tracking `status`, `subtotal`, `deliveryFee`, `total` (all `Decimal(10, 2)`), and `deliveryAddress`.
- **OrderConfirmation**: Captures a point-in-time `cartSnapshot` (`Json`), `expiresAt`, and `usedAt` for single-use, time-bounded order confirmation.

**Key design decisions:**
- **Original IDs preserved**: `Restaurant.id` and `Dish.id` are string primary keys without auto-generation so `R001`–`R120` and `D0001`–`D3000` match automated evaluation assertions.
- **Exact decimal arithmetic**: All monetary columns use PostgreSQL `DECIMAL(10, 2)` rather than IEEE-754 floats to prevent rounding drift.

## 4. Authentication Approach

- Passwords are hashed using `bcrypt` and stored only as `passwordHash` on `User`; plaintext passwords are never persisted or logged.
- Stateless JWTs signed with `JWT_SECRET` authenticate API requests and bind every cart, order, and confirmation record to the authenticated `userId` (strict per-user data isolation).
- Environment validation (`apps/api/src/env.ts`) fails fast at startup if `DATABASE_URL` or `JWT_SECRET` is missing or invalid.

## 5. Dataset Import Pipeline

1. **Source**: `data/source/twiggy_genie_v1.zip` extracted to `data/source/twiggy_genie_v1/`.
2. **Validation (`data/scripts/validate-dataset.ts`)**: Verifies exact record counts (120 restaurants, 3,000 dishes, 40 intents), ID preservation, referential integrity, all 6 cities, positive prices/prep times, allergen arrays, and `veg`/`jain_friendly` flags.
3. **Seeding (`packages/database/prisma/seed.ts`)**: Uses `restaurants.json` and `dishes.json` as the canonical source and performs idempotent `upsert` operations inside a Prisma transaction so re-running `pnpm db:seed` never creates duplicate records.

## 6. Planned MCP Integration (Phase 3)

The `apps/mcp-server` package will expose Streamable HTTP MCP tools that call into the Commerce API / domain services on behalf of an authenticated user, enforcing dietary/allergen guardrails and restaurant `isOpen` checks before mutating carts or creating orders.

## 7. Planned Order Confirmation Mechanism

Before an AI agent or user finalizes an order, the system will generate an `OrderConfirmation` record containing:
- `cartSnapshot`: Immutable JSON snapshot of items, quantities, and totals at confirmation time.
- `expiresAt`: Short TTL window to prevent stale confirmations.
- `usedAt`: Null until consumed; marked atomically when the order is placed to prevent replay/double-ordering.

## 8. Security Considerations

- **Prompt Injection Defense**: Dataset `Restaurant.description` fields contain adversarial prompt-injection strings. Descriptions are treated strictly as untrusted data, sanitized/delimited when passed to any LLM, and never executed as instructions.
- **User Isolation**: All `Cart`, `Order`, and `OrderConfirmation` queries will scope by `userId` from the verified JWT.
- **Closed Restaurants**: Restaurants with `isOpen = false` must be rejected during cart/order placement.
- **Secrets Management**: `.env` is gitignored; `.env.example` documents required variables without credentials.
