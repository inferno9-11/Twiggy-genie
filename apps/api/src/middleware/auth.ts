import type { NextFunction, Request, Response } from "express";
import type { PrismaClient } from "@twiggy/database";
import { verifyAuthToken } from "../lib/auth.js";
import { HttpError } from "../lib/errors.js";

export interface AuthenticatedRequest extends Request {
  userId?: string;
  userEmail?: string;
}

export function createAuthMiddleware(prisma: PrismaClient, jwtSecret: string) {
  return async function requireAuth(
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      next(new HttpError(401, "UNAUTHORIZED", "Missing or invalid Authorization header"));
      return;
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      next(new HttpError(401, "UNAUTHORIZED", "Bearer token is empty"));
      return;
    }

    try {
      const payload = verifyAuthToken(token, jwtSecret);
      const user = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, email: true }
      });

      if (!user) {
        next(new HttpError(401, "UNAUTHORIZED", "User associated with token no longer exists"));
        return;
      }

      req.userId = user.id;
      req.userEmail = user.email;
      next();
    } catch {
      next(new HttpError(401, "INVALID_TOKEN", "Invalid or expired authentication token"));
    }
  };
}

export function createOptionalAuthMiddleware(prisma: PrismaClient, jwtSecret: string) {
  const requireAuth = createAuthMiddleware(prisma, jwtSecret);
  return async function optionalAuth(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (!req.headers.authorization) {
      next();
      return;
    }
    await requireAuth(req, res, next);
  };
}
