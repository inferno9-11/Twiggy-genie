import { Router } from "express";
import { Prisma, type PrismaClient } from "@twiggy/database";
import { CITY_COORDINATES, SUPPORTED_DIETS } from "@twiggy/shared";
import { z } from "zod";
import { hashPassword, signAuthToken, verifyPassword } from "../lib/auth.js";
import { HttpError } from "../lib/errors.js";

const signupSchema = z.object({
  name: z.string().trim().min(1, "Name is required"),
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  address: z.string().trim().min(1, "Address is required"),
  city: z.string().trim().min(1, "City is required"),
  latitude: z.number().finite().optional(),
  longitude: z.number().finite().optional(),
  diet: z.enum(SUPPORTED_DIETS).default("veg"),
  allergens: z.array(z.string().trim().min(1).toLowerCase()).default([]),
  defaultBudget: z.number().positive().nullable().optional()
});

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1)
});

export function sanitizeUser<T extends { passwordHash?: string; defaultBudget?: Prisma.Decimal | null }>(
  user: T
) {
  const { passwordHash: _removed, ...rest } = user;
  return {
    ...rest,
    defaultBudget:
      rest.defaultBudget !== undefined && rest.defaultBudget !== null
        ? Number(rest.defaultBudget)
        : null
  };
}

export function createAuthRouter(prisma: PrismaClient, jwtSecret: string): Router {
  const router = Router();

  router.post("/signup", async (req, res, next) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid signup payload", parsed.error.flatten());
      }

      const data = parsed.data;
      const existing = await prisma.user.findUnique({ where: { email: data.email } });
      if (existing) {
        throw new HttpError(409, "EMAIL_EXISTS", "An account with this email already exists");
      }

      const fallbackCoords = CITY_COORDINATES[data.city] ?? { latitude: 18.5204, longitude: 73.8567 };
      const passwordHash = await hashPassword(data.password);

      const user = await prisma.user.create({
        data: {
          name: data.name,
          email: data.email,
          passwordHash,
          address: data.address,
          city: data.city,
          latitude: data.latitude ?? fallbackCoords.latitude,
          longitude: data.longitude ?? fallbackCoords.longitude,
          diet: data.diet,
          allergens: [...new Set(data.allergens)],
          defaultBudget:
            data.defaultBudget !== undefined && data.defaultBudget !== null
              ? new Prisma.Decimal(data.defaultBudget.toFixed(2))
              : null
        }
      });

      const token = signAuthToken({ sub: user.id, email: user.email }, jwtSecret);
      res.status(201).json({ token, user: sanitizeUser(user) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/login", async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid login payload", parsed.error.flatten());
      }

      const { email, password } = parsed.data;
      const user = await prisma.user.findUnique({ where: { email } });
      if (!user) {
        throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password");
      }

      const valid = await verifyPassword(password, user.passwordHash);
      if (!valid) {
        throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password");
      }

      const token = signAuthToken({ sub: user.id, email: user.email }, jwtSecret);
      res.status(200).json({ token, user: sanitizeUser(user) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
