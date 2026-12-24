import { Router } from "express";
import type { Prisma, PrismaClient } from "@twiggy/database";
import { validateDishForUser, type UserSafetyProfile } from "@twiggy/guardrails";
import { CITY_COORDINATES, SUPPORTED_DIETS, VEG_TYPES } from "@twiggy/shared";
import { z } from "zod";
import { calculateDeliveryEtaMinutes } from "../lib/eta.js";
import { HttpError } from "../lib/errors.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";

const DEFAULT_PREP_MINUTES = 15;

const restaurantQuerySchema = z.object({
  city: z.string().trim().min(1).optional(),
  cuisine: z.string().trim().min(1).optional(),
  q: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).optional(),
  vegType: z.enum(VEG_TYPES).optional(),
  diet: z.enum(SUPPORTED_DIETS).optional(),
  maxPrice: z.coerce.number().positive().optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  isOpen: z.enum(["true", "false"]).optional(),
  maxEtaMinutes: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(120).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

const menuQuerySchema = z.object({
  vegType: z.enum(VEG_TYPES).optional(),
  jainOnly: z.enum(["true", "false"]).optional(),
  maxPrice: z.coerce.number().positive().optional(),
  maxEtaMinutes: z.coerce.number().int().positive().optional(),
  respectProfile: z.enum(["true", "false"]).default("true")
});

async function getUserContext(prisma: PrismaClient, userId?: string) {
  if (!userId) return null;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return null;
  return {
    latitude: user.latitude,
    longitude: user.longitude,
    city: user.city,
    profile: {
      diet: user.diet,
      allergens: user.allergens,
      defaultBudget: user.defaultBudget !== null ? Number(user.defaultBudget) : null
    } satisfies UserSafetyProfile
  };
}

export function createRestaurantsRouter(
  prisma: PrismaClient,
  optionalAuth: ReturnType<typeof import("../middleware/auth.js").createOptionalAuthMiddleware>
): Router {
  const router = Router();
  router.use(optionalAuth);

  router.get("/", async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = restaurantQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid restaurant query", parsed.error.flatten());
      }

      const query = parsed.data;
      const userCtx = await getUserContext(prisma, req.userId);
      const searchText = query.q ?? query.search;
      const effectiveDiet = query.diet ?? userCtx?.profile.diet;
      const effectiveMaxPrice = query.maxPrice ?? userCtx?.profile.defaultBudget ?? undefined;

      const dishFilter: Prisma.DishWhereInput = {};
      if (query.vegType) {
        dishFilter.vegType = query.vegType;
      } else if (effectiveDiet === "veg") {
        dishFilter.vegType = "veg";
      } else if (effectiveDiet === "jain") {
        dishFilter.vegType = "veg";
        dishFilter.jainFriendly = true;
      } else if (effectiveDiet === "eggetarian") {
        dishFilter.vegType = { in: ["veg", "egg"] };
      }

      if (effectiveMaxPrice !== undefined) {
        dishFilter.price = { lte: effectiveMaxPrice };
      }

      const where: Prisma.RestaurantWhereInput = {
        ...(query.city ? { city: { equals: query.city, mode: "insensitive" } } : {}),
        ...(query.cuisine ? { cuisine: { contains: query.cuisine, mode: "insensitive" } } : {}),
        ...(query.minRating !== undefined ? { rating: { gte: query.minRating } } : {}),
        ...(query.isOpen !== undefined ? { isOpen: query.isOpen === "true" } : {}),
        ...(searchText
          ? {
              OR: [
                { name: { contains: searchText, mode: "insensitive" } },
                { cuisine: { contains: searchText, mode: "insensitive" } }
              ]
            }
          : {}),
        ...(Object.keys(dishFilter).length > 0 ? { dishes: { some: dishFilter } } : {})
      };

      const restaurants = await prisma.restaurant.findMany({
        where,
        orderBy: [{ rating: "desc" }, { id: "asc" }]
      });

      const enriched = restaurants
        .map((r) => {
          const origin = userCtx ?? CITY_COORDINATES[r.city] ?? { latitude: r.latitude, longitude: r.longitude };
          const eta = calculateDeliveryEtaMinutes(
            DEFAULT_PREP_MINUTES,
            origin.latitude,
            origin.longitude,
            r.latitude,
            r.longitude
          );
          return {
            ...r,
            distanceKm: eta.distanceKm,
            estimatedTravelMinutes: eta.travelMinutes,
            estimatedEtaMinutes: eta.etaMinutes
          };
        })
        .filter((r) => (query.maxEtaMinutes !== undefined ? r.estimatedEtaMinutes <= query.maxEtaMinutes : true));

      const paged = enriched.slice(query.offset, query.offset + query.limit);
      res.json({
        restaurants: paged,
        total: enriched.length,
        limit: query.limit,
        offset: query.offset
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id", async (req: AuthenticatedRequest, res, next) => {
    try {
      const restaurant = await prisma.restaurant.findUnique({
        where: { id: String(req.params.id) }
      });
      if (!restaurant) {
        throw new HttpError(404, "RESTAURANT_NOT_FOUND", `Restaurant ${req.params.id} not found`);
      }

      const userCtx = await getUserContext(prisma, req.userId);
      const origin =
        userCtx ??
        CITY_COORDINATES[restaurant.city] ?? {
          latitude: restaurant.latitude,
          longitude: restaurant.longitude
        };
      const eta = calculateDeliveryEtaMinutes(
        DEFAULT_PREP_MINUTES,
        origin.latitude,
        origin.longitude,
        restaurant.latitude,
        restaurant.longitude
      );

      res.json({
        restaurant: {
          ...restaurant,
          distanceKm: eta.distanceKm,
          estimatedTravelMinutes: eta.travelMinutes,
          estimatedEtaMinutes: eta.etaMinutes
        }
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/menu", async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = menuQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid menu query", parsed.error.flatten());
      }

      const query = parsed.data;
      const restaurant = await prisma.restaurant.findUnique({
        where: { id: String(req.params.id) },
        include: { dishes: { orderBy: { id: "asc" } } }
      });

      if (!restaurant) {
        throw new HttpError(404, "RESTAURANT_NOT_FOUND", `Restaurant ${req.params.id} not found`);
      }

      const userCtx = await getUserContext(prisma, req.userId);
      const origin =
        userCtx ??
        CITY_COORDINATES[restaurant.city] ?? {
          latitude: restaurant.latitude,
          longitude: restaurant.longitude
        };
      const respectProfile = query.respectProfile === "true" && userCtx !== null;
      const effectiveMaxPrice =
        query.maxPrice ?? (respectProfile ? userCtx.profile.defaultBudget ?? undefined : undefined);

      const dishes = restaurant.dishes
        .map((dish) => {
          const price = Number(dish.price);
          const eta = calculateDeliveryEtaMinutes(
            dish.prepMinutes,
            origin.latitude,
            origin.longitude,
            restaurant.latitude,
            restaurant.longitude
          );

          const safety = userCtx
            ? validateDishForUser(
                {
                  id: dish.id,
                  name: dish.name,
                  vegType: dish.vegType,
                  jainFriendly: dish.jainFriendly,
                  allergens: dish.allergens,
                  price
                },
                userCtx.profile
              )
            : { allowed: true, reasons: [] };

          return {
            ...dish,
            price,
            distanceKm: eta.distanceKm,
            travelMinutes: eta.travelMinutes,
            etaMinutes: eta.etaMinutes,
            isSafeForUser: safety.allowed,
            safetyReasons: safety.reasons
          };
        })
        .filter((dish) => {
          if (query.vegType && dish.vegType !== query.vegType) return false;
          if (query.jainOnly === "true" && !dish.jainFriendly) return false;
          if (effectiveMaxPrice !== undefined && dish.price > effectiveMaxPrice) return false;
          if (query.maxEtaMinutes !== undefined && dish.etaMinutes > query.maxEtaMinutes) return false;
          if (respectProfile && !dish.isSafeForUser) return false;
          return true;
        });

      res.json({
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          isOpen: restaurant.isOpen,
          openHours: restaurant.openHours,
          rating: restaurant.rating,
          priceBand: restaurant.priceBand
        },
        dishes,
        total: dishes.length
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
