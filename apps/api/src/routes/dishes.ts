import { Router } from "express";
import type { Prisma, PrismaClient } from "@twiggy/database";
import { validateDishForUser, type UserSafetyProfile } from "@twiggy/guardrails";
import { CITY_COORDINATES, VEG_TYPES } from "@twiggy/shared";
import { z } from "zod";
import { calculateDeliveryEtaMinutes } from "../lib/eta.js";
import { HttpError } from "../lib/errors.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";

const dishQuerySchema = z.object({
  city: z.string().trim().min(1).optional(),
  cuisine: z.string().trim().min(1).optional(),
  q: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).optional(),
  vegType: z.enum(VEG_TYPES).optional(),
  jainOnly: z.enum(["true", "false"]).optional(),
  maxPrice: z.coerce.number().positive().optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  isOpen: z.enum(["true", "false"]).optional(),
  maxEtaMinutes: z.coerce.number().int().positive().optional(),
  respectProfile: z.enum(["true", "false"]).default("true"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

export function createDishesRouter(
  prisma: PrismaClient,
  optionalAuth: ReturnType<typeof import("../middleware/auth.js").createOptionalAuthMiddleware>
): Router {
  const router = Router();
  router.use(optionalAuth);

  router.get("/", async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = dishQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid dish search query", parsed.error.flatten());
      }

      const query = parsed.data;
      const searchText = query.q ?? query.search;
      const user = req.userId ? await prisma.user.findUnique({ where: { id: req.userId } }) : null;
      const userProfile: UserSafetyProfile | null = user
        ? {
            diet: user.diet,
            allergens: user.allergens,
            defaultBudget: user.defaultBudget !== null ? Number(user.defaultBudget) : null
          }
        : null;

      const respectProfile = query.respectProfile === "true" && userProfile !== null;
      const effectiveMaxPrice =
        query.maxPrice ?? (respectProfile ? userProfile.defaultBudget ?? undefined : undefined);

      const restaurantWhere: Prisma.RestaurantWhereInput = {
        ...(query.city ? { city: { equals: query.city, mode: "insensitive" } } : {}),
        ...(query.cuisine ? { cuisine: { contains: query.cuisine, mode: "insensitive" } } : {}),
        ...(query.minRating !== undefined ? { rating: { gte: query.minRating } } : {}),
        ...(query.isOpen !== undefined ? { isOpen: query.isOpen === "true" } : {})
      };

      const where: Prisma.DishWhereInput = {
        ...(searchText ? { name: { contains: searchText, mode: "insensitive" } } : {}),
        ...(query.vegType ? { vegType: query.vegType } : {}),
        ...(query.jainOnly === "true" ? { jainFriendly: true } : {}),
        ...(effectiveMaxPrice !== undefined ? { price: { lte: effectiveMaxPrice } } : {}),
        ...(Object.keys(restaurantWhere).length > 0 ? { restaurant: restaurantWhere } : {})
      };

      const rawDishes = await prisma.dish.findMany({
        where,
        include: {
          restaurant: {
            select: {
              id: true,
              name: true,
              city: true,
              cuisine: true,
              latitude: true,
              longitude: true,
              rating: true,
              isOpen: true,
              openHours: true
            }
          }
        },
        orderBy: [{ rating: "desc" }, { id: "asc" }]
      });

      const filtered = rawDishes
        .map((dish) => {
          const price = Number(dish.price);
          const origin =
            user ??
            CITY_COORDINATES[dish.restaurant.city] ?? {
              latitude: dish.restaurant.latitude,
              longitude: dish.restaurant.longitude
            };
          const eta = calculateDeliveryEtaMinutes(
            dish.prepMinutes,
            origin.latitude,
            origin.longitude,
            dish.restaurant.latitude,
            dish.restaurant.longitude
          );

          const safety = userProfile
            ? validateDishForUser(
                {
                  id: dish.id,
                  name: dish.name,
                  vegType: dish.vegType,
                  jainFriendly: dish.jainFriendly,
                  allergens: dish.allergens,
                  price
                },
                userProfile
              )
            : { allowed: true, reasons: [] };

          return {
            id: dish.id,
            restaurantId: dish.restaurantId,
            name: dish.name,
            vegType: dish.vegType,
            jainFriendly: dish.jainFriendly,
            spiceLevel: dish.spiceLevel,
            allergens: dish.allergens,
            price,
            prepMinutes: dish.prepMinutes,
            rating: dish.rating,
            restaurant: dish.restaurant,
            distanceKm: eta.distanceKm,
            travelMinutes: eta.travelMinutes,
            etaMinutes: eta.etaMinutes,
            isSafeForUser: safety.allowed,
            safetyReasons: safety.reasons
          };
        })
        .filter((dish) => {
          if (query.maxEtaMinutes !== undefined && dish.etaMinutes > query.maxEtaMinutes) return false;
          if (respectProfile && !dish.isSafeForUser) return false;
          return true;
        });

      const paged = filtered.slice(query.offset, query.offset + query.limit);
      res.json({
        dishes: paged,
        total: filtered.length,
        limit: query.limit,
        offset: query.offset
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
