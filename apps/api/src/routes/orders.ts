import crypto from "node:crypto";
import { Router } from "express";
import { Prisma, type PrismaClient } from "@twiggy/database";
import {
  HIGH_VALUE_ORDER_THRESHOLD_INR,
  ORDER_CONFIRMATION_TTL_MINUTES,
  type OrderStatus
} from "@twiggy/shared";
import { z } from "zod";
import {
  calculateTotalsFromItems,
  formatCartSummary,
  getOrCreateUserCart,
  validateCartSafetyAndBudget
} from "../lib/cart-service.js";
import { HttpError } from "../lib/errors.js";
import {
  buildOrderTimeline,
  canCancelOrder,
  getNextOrderStatus
} from "../lib/order-lifecycle.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";

const previewOrderSchema = z.object({
  deliveryAddress: z.string().trim().min(1).optional(),
  highValueConfirmed: z.boolean().optional()
});

const placeOrderSchema = z.object({
  confirmationId: z.string().trim().min(1, "confirmationId is required"),
  deliveryAddress: z.string().trim().min(1).optional(),
  highValueConfirmed: z.boolean().optional()
});

interface CartSnapshot {
  restaurantId: string;
  items: Array<{
    dishId: string;
    quantity: number;
    unitPrice: number;
  }>;
  subtotal: number;
  deliveryFee: number;
  total: number;
}

function buildCartSnapshot(summary: ReturnType<typeof formatCartSummary>): CartSnapshot {
  return {
    restaurantId: summary.restaurantId!,
    items: summary.items
      .map((item) => ({
        dishId: item.dishId,
        quantity: item.quantity,
        unitPrice: item.unitPrice
      }))
      .sort((a, b) => a.dishId.localeCompare(b.dishId)),
    subtotal: summary.subtotal,
    deliveryFee: summary.deliveryFee,
    total: summary.total
  };
}

function snapshotsMatch(a: CartSnapshot, b: CartSnapshot): boolean {
  if (a.restaurantId !== b.restaurantId) return false;
  if (a.items.length !== b.items.length) return false;
  if (a.total !== b.total) return false;
  for (let i = 0; i < a.items.length; i += 1) {
    const itemA = a.items[i]!;
    const itemB = b.items[i]!;
    if (
      itemA.dishId !== itemB.dishId ||
      itemA.quantity !== itemB.quantity ||
      itemA.unitPrice !== itemB.unitPrice
    ) {
      return false;
    }
  }
  return true;
}

export function formatOrder(order: {
  id: string;
  userId: string;
  restaurantId: string;
  status: string;
  subtotal: Prisma.Decimal;
  deliveryFee: Prisma.Decimal;
  total: Prisma.Decimal;
  deliveryAddress: string;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  restaurant?: { id: string; name: string; city: string } | null;
  items?: Array<{
    id: string;
    dishId: string;
    quantity: number;
    unitPrice: Prisma.Decimal;
    dish?: { name: string } | null;
  }>;
}) {
  return {
    id: order.id,
    userId: order.userId,
    restaurantId: order.restaurantId,
    restaurant: order.restaurant ?? undefined,
    status: order.status,
    subtotal: Number(order.subtotal),
    deliveryFee: Number(order.deliveryFee),
    total: Number(order.total),
    deliveryAddress: order.deliveryAddress,
    cancelledAt: order.cancelledAt,
    cancellationReason: order.cancellationReason,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    items: order.items?.map((item) => ({
      id: item.id,
      dishId: item.dishId,
      name: item.dish?.name,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice)
    }))
  };
}

export function createOrdersRouter(
  prisma: PrismaClient,
  requireAuth: ReturnType<typeof import("../middleware/auth.js").createAuthMiddleware>
): Router {
  const router = Router();
  router.use(requireAuth);

  router.post("/preview", async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = previewOrderSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid preview payload", parsed.error.flatten());
      }

      const [user, cart] = await Promise.all([
        prisma.user.findUnique({ where: { id: req.userId! } }),
        getOrCreateUserCart(prisma, req.userId!)
      ]);

      if (!user) {
        throw new HttpError(404, "USER_NOT_FOUND", "User not found");
      }

      // Allow preview to succeed for >2000 orders while flagging requiresHighValueConfirmation;
      // budget and safety rules are still enforced strictly.
      const validation = validateCartSafetyAndBudget(cart, user, true);
      if (!validation.valid) {
        throw new HttpError(400, "ORDER_PREVIEW_REJECTED", validation.errors.join("; "), {
          reasons: validation.errors
        });
      }

      const summary = formatCartSummary(cart);
      const snapshot = buildCartSnapshot(summary);
      const confirmationId = `conf_${crypto.randomBytes(20).toString("hex")}`;
      const expiresAt = new Date(Date.now() + ORDER_CONFIRMATION_TTL_MINUTES * 60 * 1000);

      await prisma.orderConfirmation.create({
        data: {
          id: confirmationId,
          userId: user.id,
          cartId: cart.id,
          cartSnapshot: snapshot as unknown as Prisma.InputJsonValue,
          expiresAt
        }
      });

      res.status(200).json({
        confirmationId,
        expiresAt,
        deliveryAddress: parsed.data.deliveryAddress ?? user.address,
        summary,
        requiresHighValueConfirmation: summary.total > HIGH_VALUE_ORDER_THRESHOLD_INR
      });
    } catch (error) {
      next(error);
    }
  });

  const handlePlaceOrder = async (
    req: AuthenticatedRequest,
    res: import("express").Response,
    next: import("express").NextFunction
  ) => {
    try {
      const parsed = placeOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(
          400,
          "CONFIRMATION_REQUIRED",
          "Valid confirmationId is required to place an order",
          parsed.error.flatten()
        );
      }

      const { confirmationId, deliveryAddress, highValueConfirmed } = parsed.data;

      const createdOrder = await prisma.$transaction(async (tx) => {
        const confirmation = await tx.orderConfirmation.findUnique({
          where: { id: confirmationId }
        });

        if (!confirmation) {
          throw new HttpError(404, "INVALID_CONFIRMATION", "Order confirmation not found");
        }
        if (confirmation.userId !== req.userId!) {
          throw new HttpError(
            403,
            "CONFIRMATION_FORBIDDEN",
            "Order confirmation belongs to another user"
          );
        }
        if (confirmation.usedAt !== null) {
          throw new HttpError(
            409,
            "CONFIRMATION_ALREADY_USED",
            "Order confirmation has already been used"
          );
        }
        if (confirmation.expiresAt.getTime() <= Date.now()) {
          throw new HttpError(400, "CONFIRMATION_EXPIRED", "Order confirmation has expired");
        }

        const [user, cart] = await Promise.all([
          tx.user.findUnique({ where: { id: req.userId! } }),
          tx.cart.findUnique({
            where: { id: confirmation.cartId },
            include: {
              items: {
                include: {
                  dish: {
                    include: { restaurant: true }
                  }
                },
                orderBy: { id: "asc" }
              }
            }
          })
        ]);

        if (!user) {
          throw new HttpError(404, "USER_NOT_FOUND", "User not found");
        }
        if (!cart || cart.userId !== user.id || cart.items.length === 0) {
          throw new HttpError(409, "CART_MODIFIED", "Cart is empty or no longer matches preview");
        }

        const currentTotals = calculateTotalsFromItems(
          cart.items.map((item) => ({
            quantity: item.quantity,
            unitPrice: Number(item.dish.price)
          }))
        );
        const currentSnapshot: CartSnapshot = {
          restaurantId: cart.items[0]!.dish.restaurantId,
          items: cart.items
            .map((item) => ({
              dishId: item.dishId,
              quantity: item.quantity,
              unitPrice: Number(item.dish.price)
            }))
            .sort((a, b) => a.dishId.localeCompare(b.dishId)),
          subtotal: currentTotals.subtotal,
          deliveryFee: currentTotals.deliveryFee,
          total: currentTotals.total
        };

        const storedSnapshot = confirmation.cartSnapshot as unknown as CartSnapshot;
        if (!snapshotsMatch(currentSnapshot, storedSnapshot)) {
          throw new HttpError(
            409,
            "CART_MODIFIED",
            "Cart has been modified since preview; please generate a new preview confirmation"
          );
        }

        const validation = validateCartSafetyAndBudget(cart, user, highValueConfirmed);
        if (!validation.valid) {
          throw new HttpError(400, "ORDER_VALIDATION_FAILED", validation.errors.join("; "), {
            reasons: validation.errors
          });
        }

        // Atomic single-use claim to prevent race conditions / duplicate order placement
        const claimed = await tx.orderConfirmation.updateMany({
          where: {
            id: confirmationId,
            userId: req.userId!,
            usedAt: null,
            expiresAt: { gt: new Date() }
          },
          data: { usedAt: new Date() }
        });

        if (claimed.count !== 1) {
          throw new HttpError(
            409,
            "CONFIRMATION_ALREADY_USED",
            "Order confirmation could not be claimed (already used or expired)"
          );
        }

        const order = await tx.order.create({
          data: {
            userId: user.id,
            restaurantId: currentSnapshot.restaurantId,
            status: "PLACED",
            subtotal: new Prisma.Decimal(currentTotals.subtotal.toFixed(2)),
            deliveryFee: new Prisma.Decimal(currentTotals.deliveryFee.toFixed(2)),
            total: new Prisma.Decimal(currentTotals.total.toFixed(2)),
            deliveryAddress: deliveryAddress ?? user.address,
            items: {
              create: cart.items.map((item) => ({
                dishId: item.dishId,
                quantity: item.quantity,
                unitPrice: new Prisma.Decimal(Number(item.dish.price).toFixed(2))
              }))
            }
          },
          include: {
            restaurant: { select: { id: true, name: true, city: true } },
            items: { include: { dish: { select: { name: true } } } }
          }
        });

        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

        return order;
      }, { timeout: 20000 });

      res.status(201).json({ order: formatOrder(createdOrder) });
    } catch (error) {
      next(error);
    }
  };

  router.post("/", handlePlaceOrder);
  router.post("/place", handlePlaceOrder);

  router.get("/", async (req: AuthenticatedRequest, res, next) => {
    try {
      const orders = await prisma.order.findMany({
        where: { userId: req.userId! },
        include: {
          restaurant: { select: { id: true, name: true, city: true } },
          items: { include: { dish: { select: { name: true } } } }
        },
        orderBy: { createdAt: "desc" }
      });

      res.json({ orders: orders.map(formatOrder) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id", async (req: AuthenticatedRequest, res, next) => {
    try {
      const order = await prisma.order.findUnique({
        where: { id: String(req.params.id) },
        include: {
          restaurant: { select: { id: true, name: true, city: true } },
          items: { include: { dish: { select: { name: true } } } }
        }
      });

      if (!order) {
        throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
      }
      if (order.userId !== req.userId!) {
        throw new HttpError(403, "ORDER_FORBIDDEN", "You do not have access to this order");
      }

      res.json({ order: formatOrder(order) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/track", async (req: AuthenticatedRequest, res, next) => {
    try {
      const order = await prisma.order.findUnique({
        where: { id: String(req.params.id) },
        include: {
          restaurant: { select: { id: true, name: true, city: true } }
        }
      });

      if (!order) {
        throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
      }
      if (order.userId !== req.userId!) {
        throw new HttpError(403, "ORDER_FORBIDDEN", "You do not have access to this order");
      }

      const timeline = buildOrderTimeline(order.status as OrderStatus);
      res.json({
        orderId: order.id,
        restaurant: order.restaurant,
        ...timeline,
        updatedAt: order.updatedAt
      });
    } catch (error) {
      next(error);
    }
  });

  const handleAdvance = async (
    req: AuthenticatedRequest,
    res: import("express").Response,
    next: import("express").NextFunction
  ) => {
    try {
      const order = await prisma.order.findUnique({
        where: { id: String(req.params.id) }
      });

      if (!order) {
        throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
      }
      if (order.userId !== req.userId!) {
        throw new HttpError(403, "ORDER_FORBIDDEN", "You do not have access to this order");
      }

      const nextStatus = getNextOrderStatus(order.status as OrderStatus);
      if (!nextStatus) {
        throw new HttpError(
          409,
          "INVALID_TRANSITION",
          `Order in status ${order.status} cannot advance further`
        );
      }

      const updated = await prisma.order.update({
        where: { id: order.id },
        data: { status: nextStatus },
        include: {
          restaurant: { select: { id: true, name: true, city: true } },
          items: { include: { dish: { select: { name: true } } } }
        }
      });

      res.json({
        order: formatOrder(updated),
        timeline: buildOrderTimeline(updated.status as OrderStatus)
      });
    } catch (error) {
      next(error);
    }
  };

  router.post("/:id/advance", handleAdvance);
  router.post("/:id/simulate", handleAdvance);

  router.post("/:id/cancel", async (req: AuthenticatedRequest, res, next) => {
    try {
      const cancelSchema = z.object({
        reason: z.string().trim().min(1).max(200).optional()
      });
      const parsed = cancelSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid cancellation payload", parsed.error.flatten());
      }

      const order = await prisma.order.findUnique({
        where: { id: String(req.params.id) }
      });

      if (!order) {
        throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
      }
      if (order.userId !== req.userId!) {
        throw new HttpError(403, "ORDER_FORBIDDEN", "You do not have access to this order");
      }

      if (!canCancelOrder(order.status as OrderStatus)) {
        throw new HttpError(
          409,
          "CANCELLATION_NOT_ALLOWED",
          `Order in status ${order.status} can no longer be cancelled (cancellation is only permitted in PLACED or ACCEPTED states)`
        );
      }

      const updated = await prisma.order.update({
        where: { id: order.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: parsed.data.reason ?? "Cancelled by user"
        },
        include: {
          restaurant: { select: { id: true, name: true, city: true } },
          items: { include: { dish: { select: { name: true } } } }
        }
      });

      res.json({
        order: formatOrder(updated),
        timeline: buildOrderTimeline(updated.status as OrderStatus)
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
