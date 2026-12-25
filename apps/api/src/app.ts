import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { PrismaClient } from "@twiggy/database";
import { HttpError } from "./lib/errors.js";
import { createAuthMiddleware, createOptionalAuthMiddleware } from "./middleware/auth.js";
import { createAuthRouter } from "./routes/auth.js";
import { createCartRouter } from "./routes/cart.js";
import { createDishesRouter } from "./routes/dishes.js";
import { createEvalRouter } from "./routes/eval.js";
import { createOrdersRouter } from "./routes/orders.js";
import { createRestaurantsRouter } from "./routes/restaurants.js";
import { createUsersRouter } from "./routes/users.js";

export interface AppDependencies {
  prisma: PrismaClient;
  jwtSecret: string;
}

export function createApp({ prisma, jwtSecret }: AppDependencies): Express {
  const app = express();
  const allowedOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean)
    : undefined;
  app.use(cors(allowedOrigins ? { origin: allowedOrigins } : undefined));
  app.use(express.json());

  const requireAuth = createAuthMiddleware(prisma, jwtSecret);
  const optionalAuth = createOptionalAuthMiddleware(prisma, jwtSecret);

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "twiggy-api" });
  });

  app.use("/api/auth", createAuthRouter(prisma, jwtSecret));
  app.use("/api/users", createUsersRouter(prisma, requireAuth));
  app.use("/api/eval", createEvalRouter(prisma, jwtSecret));
  app.use("/api/restaurants", createRestaurantsRouter(prisma, optionalAuth));
  app.use("/api/dishes", createDishesRouter(prisma, optionalAuth));
  app.use("/api/cart", createCartRouter(prisma, requireAuth));
  app.use("/api/orders", createOrdersRouter(prisma, requireAuth));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {})
        }
      });
      return;
    }

    console.error("Unhandled API error:", err);
    res.status(500).json({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred"
      }
    });
  });

  return app;
}
