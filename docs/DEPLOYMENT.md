# Twiggy Genie — Production Deployment Guide

## 1. Deployment Architecture

- **Database**: Neon PostgreSQL (`mute-truth-17976826`, `production` branch)
- **Commerce API (`apps/api`)**: Render Web Service (`render.yaml` -> `twiggy-commerce-api`)
- **Remote MCP Server (`apps/mcp-server`)**: Render Web Service (`render.yaml` -> `twiggy-mcp-server`)
- **Genie Web App (`apps/web`)**: Vercel (`apps/web/vercel.json`)

## 2. Database Setup (Neon)

Run migrations and seed only against your target database using `DATABASE_URL` and `DATABASE_URL_UNPOOLED`:

```bash
pnpm --filter @twiggy/database exec prisma migrate deploy
pnpm db:seed
```

## 3. Commerce API & Remote MCP Server (Render)

1. Connect `https://github.com/inferno9-11/Twiggy-genie` in Render using [render.yaml](../render.yaml).
   > **Note**: Because `NODE_ENV=production` is set in Render `envVars`, [render.yaml](../render.yaml) passes `--prod=false` to `pnpm install --frozen-lockfile` so `prisma`, `typescript`, and `@types/*` `devDependencies` are installed during the build phase.
2. Set secret environment variables for **`twiggy-commerce-api`**:
   - `DATABASE_URL` (Neon pooled URL)
   - `DATABASE_URL_UNPOOLED` (Neon direct URL)
   - `JWT_SECRET` (random 32+ char secret)
   - `CORS_ORIGINS` (your Vercel frontend URL, e.g. `https://twiggy-genie.vercel.app`)
3. Set environment variables for **`twiggy-mcp-server`**:
   - `COMMERCE_API_URL` (e.g. `https://twiggy-commerce-api.onrender.com`)
   - `JWT_SECRET` (exact same secret as Commerce API)
   - `CORS_ORIGINS` (optional comma-separated allowed origins)
4. Verify health checks:
   - `GET https://<commerce-api>/health`
   - `GET https://<mcp-server>/health`
   - Public MCP endpoint: `https://<mcp-server>/mcp`

## 4. Genie Web App (Vercel)

1. Import `https://github.com/inferno9-11/Twiggy-genie` in Vercel with **Root Directory** set to `apps/web`.
2. Set environment variables in Vercel:
   - `COMMERCE_API_URL` -> `https://<commerce-api>`
   - `MCP_SERVER_URL` -> `https://<mcp-server>/mcp`
   - `GEMINI_API_KEY` -> Google AI Studio API key (`gemini-2.5-flash`)
3. Deploy and verify `https://<your-vercel-app>/`.
