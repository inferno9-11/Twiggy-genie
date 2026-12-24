import { Router } from "express";
import { Prisma, type PrismaClient } from "@twiggy/database";
import { validateDishForUser } from "@twiggy/guardrails";
import { z } from "zod";
import {
  calculateTotalsFromItems,
  formatCartSummary,
  getOrCreateUserCart
} from "../lib/cart-service.js";
import { HttpError } from "../lib/errors.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";

const addItemSchema = z.object({
  dishId: z.string().trim().min(1, "dishId is required"),
  quantity: z.number().int("Quantity must be an integer").min(1, "Quantity must be at least 1").max(50, "Quantity cannot exceed 50")
});

const updateQuantitySchema = z.object({
  quantity: z.number().int("Quantity must be an integer").min(1, "Quantity must be at least 1").max(50, "Quantity cannot exceed 50")
});

export function createCartRouter(
  prisma: PrismaClient,
  requireAuth: ReturnType<typeof import("../middleware/auth.js").createAuthMiddleware>
): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/", async (req: AuthenticatedRequest, res, next) => {
    try {
      const cart = await getOrCreateUserCart(prisma, req.userId!);
      res.json({ cart: formatCartSummary(cart) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/items", async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = addItemSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid cart item payload", parsed.error.flatten());
      }

      const { dishId, quantity } = parsed.data;
      const [user, dish, cart] = await Promise.all([
        prisma.user.findUnique({ where: { id: req.userId! } }),
        prisma.dish.findUnique({ where: { id: dishId }, include: { restaurant: true } }),
        getOrCreateUserCart(prisma, req.userId!)
      ]);

      if (!user) {
        throw new HttpError(404, "USER_NOT_FOUND", "User not found");
      }
      if (!dish) {
        throw new HttpError(404, "DISH_NOT_FOUND", `Dish ${dishId} not found`);
      }
      if (!dish.restaurant.isOpen) {
        throw new HttpError(
          400,
          "RESTAURANT_CLOSED",
          `Restaurant ${dish.restaurant.name} (${dish.restaurant.id}) is currently closed`
        );
      }

      const safety = validateDishForUser(
        {
          id: dish.id,
          name: dish.name,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          allergens: dish.allergens,
          price: Number(dish.price)
        },
        {
          diet: user.diet,
          allergens: user.allergens
        }
      );

      if (!safety.allowed) {
        throw new HttpError(403, "GUARDRAIL_VIOLATION", safety.reasons.join("; "), {
          reasons: safety.reasons
        });
      }

      // Single-restaurant-per-cart policy
      const existingRestaurantId = cart.items[0]?.dish.restaurantId;
      if (existingRestaurantId && existingRestaurantId !== dish.restaurantId) {
        throw new HttpError(
          409,
          "DIFFERENT_RESTAURANT",
          "Cart already contains items from another restaurant. Clear the cart before switching restaurants."
        );
      }

      const existingItem = cart.items.find((item) => item.dishId === dish.id);
      const nextQuantity = (existingItem?.quantity ?? 0) + quantity;
      if (nextQuantity > 50) {
        throw new HttpError(400, "VALIDATION_ERROR", "Total quantity for a dish cannot exceed 50");
      }

      const dishPrice = Number(dish.price);
      const projectedItems = existingItem
        ? cart.items.map((item) =>
            item.dishId === dish.id
              ? { quantity: nextQuantity, unitPrice: dishPrice }
              : { quantity: item.quantity, unitPrice: Number(item.unitPrice) }
          )
        : [
            ...cart.items.map((item) => ({
              quantity: item.quantity,
              unitPrice: Number(item.unitPrice)
            })),
            { quantity, unitPrice: dishPrice }
          ];

      const projectedTotals = calculateTotalsFromItems(projectedItems);
      if (user.defaultBudget !== null && projectedTotals.total > Number(user.defaultBudget)) {
        throw new HttpError(
          400,
          "BUDGET_EXCEEDED",
          `Adding this item brings total to ₹${projectedTotals.total.toFixed(2)}, exceeding your budget of ₹${Number(user.defaultBudget).toFixed(2)}`
        );
      }

      const unitPriceDecimal = new Prisma.Decimal(dishPrice.toFixed(2));
      if (existingItem) {
        await prisma.cartItem.update({
          where: { id: existingItem.id },
          data: { quantity: nextQuantity, unitPrice: unitPriceDecimal }
        });
      } else {
        await prisma.cartItem.create({
          data: {
            cartId: cart.id,
            dishId: dish.id,
            quantity,
            unitPrice: unitPriceDecimal
          }
        });
      }

      const updatedCart = await getOrCreateUserCart(prisma, req.userId!);
      res.status(200).json({ cart: formatCartSummary(updatedCart) });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/items/:itemId", async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = updateQuantitySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid quantity payload", parsed.error.flatten());
      }

      const [user, cart] = await Promise.all([
        prisma.user.findUnique({ where: { id: req.userId! } }),
        getOrCreateUserCart(prisma, req.userId!)
      ]);

      if (!user) {
        throw new HttpError(404, "USER_NOT_FOUND", "User not found");
      }

      const itemId = String(req.params.itemId);
      const targetItem = cart.items.find((i) => i.id === itemId || i.dishId === itemId);
      if (!targetItem) {
        throw new HttpError(404, "CART_ITEM_NOT_FOUND", "Cart item not found for this user");
      }

      if (!targetItem.dish.restaurant.isOpen) {
        throw new HttpError(
          400,
          "RESTAURANT_CLOSED",
          `Restaurant ${targetItem.dish.restaurant.name} is currently closed`
        );
      }

      const dishPrice = Number(targetItem.dish.price);
      const projectedItems = cart.items.map((item) =>
        item.id === targetItem.id
          ? { quantity: parsed.data.quantity, unitPrice: dishPrice }
          : { quantity: item.quantity, unitPrice: Number(item.unitPrice) }
      );
      const projectedTotals = calculateTotalsFromItems(projectedItems);

      if (user.defaultBudget !== null && projectedTotals.total > Number(user.defaultBudget)) {
        throw new HttpError(
          400,
          "BUDGET_EXCEEDED",
          `Updated total ₹${projectedTotals.total.toFixed(2)} exceeds your budget of ₹${Number(user.defaultBudget).toFixed(2)}`
        );
      }

      await prisma.cartItem.update({
        where: { id: targetItem.id },
        data: {
          quantity: parsed.data.quantity,
          unitPrice: new Prisma.Decimal(dishPrice.toFixed(2))
        }
      });

      const updatedCart = await getOrCreateUserCart(prisma, req.userId!);
      res.json({ cart: formatCartSummary(updatedCart) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/items/:itemId", async (req: AuthenticatedRequest, res, next) => {
    try {
      const cart = await getOrCreateUserCart(prisma, req.userId!);
      const itemId = String(req.params.itemId);
      const targetItem = cart.items.find((i) => i.id === itemId || i.dishId === itemId);
      if (!targetItem) {
        throw new HttpError(404, "CART_ITEM_NOT_FOUND", "Cart item not found for this user");
      }

      await prisma.cartItem.delete({ where: { id: targetItem.id } });
      const updatedCart = await getOrCreateUserCart(prisma, req.userId!);
      res.json({ cart: formatCartSummary(updatedCart) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/", async (req: AuthenticatedRequest, res, next) => {
    try {
      const cart = await getOrCreateUserCart(prisma, req.userId!);
      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      const updatedCart = await getOrCreateUserCart(prisma, req.userId!);
      res.json({ cart: formatCartSummary(updatedCart) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
