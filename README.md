# Twiggy Genie

AI-powered food discovery and ordering platform built for the India AI Open Round 2 AI Engineer (Build) challenge.

> **Status**: Phase 1 (Foundation & Database Setup) in progress.

## Planned Architecture

1. **Twiggy Commerce API** (`apps/api`) — Node.js + Express backend with PostgreSQL/Prisma, JWT auth, and user-isolated cart/order flows.
2. **Remote MCP Server** (`apps/mcp-server`) — Streamable HTTP MCP server (planned for Phase 3).
3. **Genie AI Web Application** (`apps/web`) — Next.js + React frontend (planned for Phase 4).

## Monorepo Structure

- `apps/web` — Next.js web application
- `apps/api` — Express commerce backend
- `apps/mcp-server` — Reserved for Phase 3 (Remote MCP server)
- `packages/database` — Prisma schema, client, and seeding
- `packages/shared` — Shared types, schemas, and constants
- `packages/guardrails` — Dietary, allergen, and prompt-injection guardrails
- `data/source` — Official Twiggy Genie dataset
- `data/scripts` — Dataset validation scripts
- `evals` — Evaluation suites (planned)
- `docs` — Architecture and technical documentation
