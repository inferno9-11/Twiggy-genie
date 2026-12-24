import crypto from "node:crypto";
import { Router } from "express";
import { Prisma, type PrismaClient } from "@twiggy/database";
import { CITY_COORDINATES, SUPPORTED_DIETS } from "@twiggy/shared";
import { z } from "zod";
import { hashPassword, signAuthToken } from "../lib/auth.js";
import { HttpError } from "../lib/errors.js";

const evalTokenSchema = z.object({
  diet: z.enum(SUPPORTED_DIETS),
  allergens: z.array(z.string().trim().min(1).toLowerCase()).default([]),
  city: z.string().trim().min(1, "City is required"),
  budget: z.number().positive("Budget must be positive").optional()
});

export function createEvalRouter(prisma: PrismaClient, jwtSecret: string): Router {
  const router = Router();

  router.post("/token", async (req, res, next) => {
    try {
      const parsed = evalTokenSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(
          400,
          "VALIDATION_ERROR",
          "Invalid evaluation token request",
          parsed.error.flatten()
        );
      }

      const { diet, allergens, city, budget } = parsed.data;
      const coords = CITY_COORDINATES[city] ?? { latitude: 18.5204, longitude: 73.8567 };
      const uniqueSuffix = crypto.randomUUID();
      const email = `eval-${uniqueSuffix}@eval.twiggy.local`;
      const passwordHash = await hashPassword(crypto.randomBytes(24).toString("hex"));

      const user = await prisma.user.create({
        data: {
          name: `Eval User (${city})`,
          email,
          passwordHash,
          address: `Eval Address, ${city}`,
          city,
          latitude: coords.latitude,
          longitude: coords.longitude,
          diet,
          allergens: [...new Set(allergens)],
          defaultBudget: budget !== undefined ? new Prisma.Decimal(budget.toFixed(2)) : null
        }
      });

      const token = signAuthToken({ sub: user.id, email: user.email, isEval: true }, jwtSecret);
      res.status(200).json({ token });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
