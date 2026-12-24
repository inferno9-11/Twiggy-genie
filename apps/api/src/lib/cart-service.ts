import type { PrismaClient } from "@twiggy/database";
import { validateBudgetAndHighValue, validateDishForUser } from "@twiggy/guardrails";
import { DEFAULT_DELIVERY_FEE_INR, HIGH_VALUE_ORDER_THRESHOLD_INR } from "@twiggy/shared";

export interface CartItemSummary {
  id: string;
  dishId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface CartSummary {
  id: string;
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  items: CartItemSummary[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  requiresHighValueConfirmation: boolean;
}

export function roundCurrency(paise: number): number {
  return Math.round(paise) / 100;
}

export function calculateTotalsFromItems(
  items: ReadonlyArray<{ quantity: number; unitPrice: number }>
): { subtotal: number; deliveryFee: number; total: number } {
  if (items.length === 0) {
    return { subtotal: 0, deliveryFee: 0, total: 0 };
  }

  const subtotalPaise = items.reduce((sum, item) => {
    const unitPaise = Math.round(item.unitPrice * 100);
    return sum + unitPaise * item.quantity;
  }, 0);

  const deliveryFeePaise = DEFAULT_DELIVERY_FEE_INR * 100;
  const totalPaise = subtotalPaise + deliveryFeePaise;

  return {
    subtotal: roundCurrency(subtotalPaise),
    deliveryFee: roundCurrency(deliveryFeePaise),
    total: roundCurrency(totalPaise)
  };
}

export async function getOrCreateUserCart(prisma: PrismaClient, userId: string) {
  const existing = await prisma.cart.findFirst({
    where: { userId },
    include: {
      items: {
        include: {
          dish: {
            include: {
              restaurant: true
            }
          }
        },
        orderBy: { id: "asc" }
      }
    }
  });

  if (existing) {
    return existing;
  }

  return prisma.cart.create({
    data: { userId },
    include: {
      items: {
        include: {
          dish: {
            include: {
              restaurant: true
            }
          }
        }
      }
    }
  });
}

export function formatCartSummary(
  cart: Awaited<ReturnType<typeof getOrCreateUserCart>>
): CartSummary {
  const items: CartItemSummary[] = cart.items.map((item) => {
    const unitPrice = Number(item.unitPrice);
    const lineTotal = roundCurrency(Math.round(unitPrice * 100) * item.quantity);
    return {
      id: item.id,
      dishId: item.dishId,
      name: item.dish.name,
      vegType: item.dish.vegType,
      jainFriendly: item.dish.jainFriendly,
      allergens: item.dish.allergens,
      quantity: item.quantity,
      unitPrice,
      lineTotal
    };
  });

  const totals = calculateTotalsFromItems(items);
  const firstDish = cart.items[0]?.dish;

  return {
    id: cart.id,
    userId: cart.userId,
    restaurantId: firstDish?.restaurantId ?? null,
    restaurantName: firstDish?.restaurant.name ?? null,
    items,
    subtotal: totals.subtotal,
    deliveryFee: totals.deliveryFee,
    total: totals.total,
    requiresHighValueConfirmation: totals.total > HIGH_VALUE_ORDER_THRESHOLD_INR
  };
}

export function validateCartSafetyAndBudget(
  cart: Awaited<ReturnType<typeof getOrCreateUserCart>>,
  user: { diet: "veg" | "jain" | "eggetarian" | "nonveg"; allergens: string[]; defaultBudget: unknown },
  highValueConfirmed?: boolean
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (cart.items.length === 0) {
    return { valid: false, errors: ["Cart is empty"] };
  }

  const restaurantIds = new Set(cart.items.map((i) => i.dish.restaurantId));
  if (restaurantIds.size > 1) {
    errors.push("Cart violates single-restaurant policy");
  }

  for (const item of cart.items) {
    if (!item.dish.restaurant.isOpen) {
      errors.push(`Restaurant ${item.dish.restaurant.name} (${item.dish.restaurant.id}) is closed`);
    }
    const safety = validateDishForUser(
      {
        id: item.dish.id,
        name: item.dish.name,
        vegType: item.dish.vegType,
        jainFriendly: item.dish.jainFriendly,
        allergens: item.dish.allergens,
        price: Number(item.dish.price)
      },
      {
        diet: user.diet,
        allergens: user.allergens
      }
    );
    if (!safety.allowed) {
      errors.push(...safety.reasons.map((r) => `${item.dish.name} (${item.dish.id}): ${r}`));
    }
  }

  const totals = calculateTotalsFromItems(
    cart.items.map((i) => ({ quantity: i.quantity, unitPrice: Number(i.dish.price) }))
  );
  const budget = user.defaultBudget !== null && user.defaultBudget !== undefined ? Number(user.defaultBudget) : null;
  const budgetCheck = validateBudgetAndHighValue(totals.total, budget, highValueConfirmed);
  if (!budgetCheck.allowed) {
    errors.push(...budgetCheck.reasons);
  }

  return {
    valid: errors.length === 0,
    errors
  };
}
