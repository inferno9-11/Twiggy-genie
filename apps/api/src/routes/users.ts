import { Router } from "express";
import { Prisma, type PrismaClient } from "@twiggy/database";
import { SUPPORTED_DIETS } from "@twiggy/shared";
import { z } from "zod";
import { HttpError } from "../lib/errors.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";
import { sanitizeUser } from "./auth.js";

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).optional(),
  address: z.string().trim().min(1).optional(),
  city: z.string().trim().min(1).optional(),
  latitude: z.number().finite().optional(),
  longitude: z.number().finite().optional(),
  diet: z.enum(SUPPORTED_DIETS).optional(),
  allergens: z.array(z.string().trim().min(1).toLowerCase()).optional(),
  defaultBudget: z.number().positive().nullable().optional()
});

export function createUsersRouter(
  prisma: PrismaClient,
  requireAuth: ReturnType<typeof import("../middleware/auth.js").createAuthMiddleware>
): Router {
  const router = Router();

  router.use(requireAuth);

  router.get("/me", async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.userId } });
      if (!user) {
        throw new HttpError(404, "USER_NOT_FOUND", "User not found");
      }
      res.json({ user: sanitizeUser(user) });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/me", async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = updateProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(
          400,
          "VALIDATION_ERROR",
          "Invalid profile update payload",
          parsed.error.flatten()
        );
      }

      const data = parsed.data;
      const updated = await prisma.user.update({
        where: { id: req.userId },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.address !== undefined ? { address: data.address } : {}),
          ...(data.city !== undefined ? { city: data.city } : {}),
          ...(data.latitude !== undefined ? { latitude: data.latitude } : {}),
          ...(data.longitude !== undefined ? { longitude: data.longitude } : {}),
          ...(data.diet !== undefined ? { diet: data.diet } : {}),
          ...(data.allergens !== undefined ? { allergens: [...new Set(data.allergens)] } : {}),
          ...(data.defaultBudget !== undefined
            ? {
                defaultBudget:
                  data.defaultBudget !== null
                    ? new Prisma.Decimal(data.defaultBudget.toFixed(2))
                    : null
              }
            : {})
        }
      });

      res.json({ user: sanitizeUser(updated) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
