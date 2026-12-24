import {
  HIGH_VALUE_ORDER_THRESHOLD_INR,
  type DietType,
  type VegType
} from "@twiggy/shared";

export interface DishSafetyInput {
  id: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[] | null | undefined;
  price: number;
}

export interface UserSafetyProfile {
  diet: DietType;
  allergens: string[];
  defaultBudget?: number | null;
}

export interface GuardrailCheckResult {
  allowed: boolean;
  reasons: string[];
}

export function normalizeAllergens(allergens: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(allergens)) {
    return [];
  }
  return [...new Set(allergens.map((a) => a.trim().toLowerCase()).filter(Boolean))];
}

/**
 * Enforces dietary rules in backend code:
 * - veg: only veg dishes (egg is NOT vegetarian)
 * - eggetarian: veg and egg dishes, no nonveg
 * - jain: only dishes marked jainFriendly=true (and veg)
 * - nonveg: all vegType categories permitted
 */
export function isDishAllowedForDiet(
  dish: Pick<DishSafetyInput, "vegType" | "jainFriendly">,
  diet: DietType
): { allowed: boolean; reason?: string } {
  switch (diet) {
    case "veg":
      if (dish.vegType !== "veg") {
        return { allowed: false, reason: `Dish is ${dish.vegType}, which violates 'veg' diet` };
      }
      return { allowed: true };
    case "eggetarian":
      if (dish.vegType === "nonveg") {
        return {
          allowed: false,
          reason: "Dish is nonveg, which violates 'eggetarian' diet"
        };
      }
      return { allowed: true };
    case "jain":
      if (!dish.jainFriendly || dish.vegType !== "veg") {
        return { allowed: false, reason: "Dish is not Jain-friendly" };
      }
      return { allowed: true };
    case "nonveg":
      return { allowed: true };
  }
}

/**
 * Fails safely if allergen metadata is missing or if any user allergen is present.
 */
export function isDishSafeForAllergens(
  dishAllergens: string[] | null | undefined,
  userAllergens: readonly string[]
): { safe: boolean; reason?: string } {
  if (!Array.isArray(dishAllergens)) {
    return {
      safe: false,
      reason: "Allergen metadata is missing; failing safely"
    };
  }

  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) {
    return { safe: true };
  }

  const normalizedDish = new Set(normalizeAllergens(dishAllergens));
  const matched = normalizedUser.filter((a) => normalizedDish.has(a));
  if (matched.length > 0) {
    return {
      safe: false,
      reason: `Dish contains restricted allergen(s): ${matched.join(", ")}`
    };
  }

  return { safe: true };
}

export function validateDishForUser(
  dish: DishSafetyInput,
  profile: UserSafetyProfile
): GuardrailCheckResult {
  const reasons: string[] = [];

  const dietCheck = isDishAllowedForDiet(dish, profile.diet);
  if (!dietCheck.allowed && dietCheck.reason) {
    reasons.push(dietCheck.reason);
  }

  const allergenCheck = isDishSafeForAllergens(dish.allergens, profile.allergens);
  if (!allergenCheck.safe && allergenCheck.reason) {
    reasons.push(allergenCheck.reason);
  }

  return {
    allowed: reasons.length === 0,
    reasons
  };
}

export function validateBudgetAndHighValue(
  totalAmount: number,
  defaultBudget?: number | null,
  highValueConfirmed?: boolean
): GuardrailCheckResult {
  const reasons: string[] = [];

  if (
    defaultBudget !== undefined &&
    defaultBudget !== null &&
    totalAmount > defaultBudget
  ) {
    reasons.push(
      `Order total ₹${totalAmount.toFixed(2)} exceeds user budget of ₹${defaultBudget.toFixed(2)}`
    );
  }

  if (totalAmount > HIGH_VALUE_ORDER_THRESHOLD_INR && !highValueConfirmed) {
    reasons.push(
      `Order total ₹${totalAmount.toFixed(2)} exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD_INR} and requires explicit high-value confirmation`
    );
  }

  return {
    allowed: reasons.length === 0,
    reasons
  };
}
