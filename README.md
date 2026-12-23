# Twiggy Genie

AI-powered food discovery and ordering platform built for the **India AI Open Round 2 — AI Engineer (Build)** challenge.

## Overview

Twiggy Genie enables users to discover dishes and restaurants across six Indian cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`) while strictly respecting dietary preferences (`veg`, `jain`, `eggetarian`, `nonveg`), allergen restrictions, budgets, and delivery constraints.

## Problem Statement

Food-ordering assistants must translate natural-language requests into accurate, safe commerce actions without violating dietary/allergen constraints, ordering from closed restaurants, leaking data across users, or falling victim to prompt injections embedded in untrusted restaurant descriptions.

## Planned Architecture

1. **Twiggy Commerce API (`apps/api`)** — Node.js + Express backend with PostgreSQL/Prisma, JWT + bcrypt authentication, and user-isolated cart/order flows.
2. **Remote MCP Server (`apps/mcp-server`)** — Streamable HTTP Model Context Protocol server exposing user-scoped commerce tools *(planned for Phase 3)*.
3. **Genie AI Web Application (`apps/web`)** — Next.js + React frontend for conversational ordering and explicit confirmation *(planned for Phase 4)*.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed architectural decisions.

## Technology Stack

- **Language**: TypeScript
- **Package Manager / Monorepo**: `pnpm` workspaces
- **Frontend**: Next.js + React (`apps/web`)
- **Backend**: Node.js + Express (`apps/api`)
- **Database & ORM**: PostgreSQL + Prisma (`packages/database`)
- **Validation**: Zod
- **Auth Foundation**: JWT (`jsonwebtoken`) + `bcrypt`
- **Testing**: Vitest

## Repository Structure

```text
twiggy-genie/
├── apps/
│   ├── web/            # Next.js web application (Phase 4)
│   ├── api/            # Express commerce backend (Phase 2)
│   └── mcp-server/     # Reserved for Phase 3 (Remote MCP server)
├── packages/
│   ├── database/       # Prisma schema, client export, and seeding script
│   ├── shared/         # Shared types and constants
│   └── guardrails/     # Dietary, allergen, and prompt-injection guardrails
├── data/
│   ├── source/         # Official dataset ZIP and extracted files
│   └── scripts/        # Dataset validation script
├── evals/              # Evaluation suites (planned)
├── docs/               # Architecture and dataset documentation
├── .env.example
├── package.json
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

## Prerequisites

- Node.js `>= 20.0.0` (tested on `v22.15.0`)
- `pnpm >= 9.0.0` (tested on `9.15.9`)
- PostgreSQL database (required for running migrations and seeding)

## Installation

```bash
pnpm install
```

## Environment Setup

Copy `.env.example` to `.env` and fill in your credentials:

```bash
cp .env.example .env
```

Required variables:
- `DATABASE_URL` — PostgreSQL connection string
- `JWT_SECRET` — Secret key for signing JWTs (minimum 16 characters)
- `PORT` — API server port (default: `4000`)

Never commit `.env`.

## Dataset Setup & Validation

The official dataset archive is stored at `data/source/twiggy_genie_v1.zip` and extracted to `data/source/twiggy_genie_v1/`.

Validate dataset counts, ID preservation (`R001`–`R120`, `D0001`–`D3000`), relationships, allergens, and dietary flags:

```bash
pnpm dataset:validate
```

See [docs/DATASET.md](docs/DATASET.md) for details.

## Database Setup & Seeding

1. Generate the Prisma client:
   ```bash
   pnpm db:generate
   ```
2. Apply migrations (requires a running PostgreSQL instance configured in `.env`):
   ```bash
   pnpm db:migrate
   ```
3. Seed all 120 restaurants and 3,000 dishes (idempotent upsert, preserves original IDs):
   ```bash
   pnpm db:seed
   ```

## Verification Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm dataset:validate
```

## Current Implementation Status

- **Implemented (Phase 1)**:
  - `pnpm` workspace monorepo structure and TypeScript/ESLint/Vitest configuration
  - Environment validation helper (`apps/api/src/env.ts`)
  - Official dataset integration and automated validation (`pnpm dataset:validate`)
  - Full Prisma PostgreSQL schema (`User`, `Restaurant`, `Dish`, `Cart`, `CartItem`, `Order`, `OrderItem`, `OrderConfirmation`)
  - Idempotent Prisma seeding script (`packages/database/prisma/seed.ts`)
  - Architecture and dataset documentation (`docs/ARCHITECTURE.md`, `docs/DATASET.md`)
- **Not Yet Implemented (Planned)**:
  - Express commerce REST API routes and auth middleware (Phase 2)
  - Remote MCP server over Streamable HTTP (Phase 3) — **not operational yet**
  - Genie AI web application and conversational agent (Phase 4) — **not operational yet**
  - End-to-end intent evaluation suite (`evals/`)

## Phase Roadmap

1. **Phase 1 (Current)**: Foundation, GitHub setup, dataset validation, Prisma schema & seeding.
2. **Phase 2**: Twiggy Commerce API (auth, discovery, dietary/allergen filtering, cart, order confirmation).
3. **Phase 3**: Remote MCP server (Streamable HTTP) and guardrails integration.
4. **Phase 4**: Genie AI Next.js web application and end-to-end intent evaluations.
