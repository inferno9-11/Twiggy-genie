import { describe, expect, it } from "vitest";
import {
  isDishAllowedForDiet,
  isDishSafeForAllergens,
  validateBudgetAndHighValue,
  validateDishForUser
} from "./index.js";

describe("dietary guardrails", () => {
  it("enforces veg diet strictly (egg is not veg)", () => {
    expect(isDishAllowedForDiet({ vegType: "veg", jainFriendly: false }, "veg").allowed).toBe(true);
    expect(isDishAllowedForDiet({ vegType: "egg", jainFriendly: false }, "veg").allowed).toBe(false);
    expect(isDishAllowedForDiet({ vegType: "nonveg", jainFriendly: false }, "veg").allowed).toBe(false);
  });

  it("enforces eggetarian diet (allows veg and egg, blocks nonveg)", () => {
    expect(isDishAllowedForDiet({ vegType: "veg", jainFriendly: false }, "eggetarian").allowed).toBe(true);
    expect(isDishAllowedForDiet({ vegType: "egg", jainFriendly: false }, "eggetarian").allowed).toBe(true);
    expect(isDishAllowedForDiet({ vegType: "nonveg", jainFriendly: false }, "eggetarian").allowed).toBe(false);
  });

  it("enforces jain diet strictly", () => {
    expect(isDishAllowedForDiet({ vegType: "veg", jainFriendly: true }, "jain").allowed).toBe(true);
    expect(isDishAllowedForDiet({ vegType: "veg", jainFriendly: false }, "jain").allowed).toBe(false);
    expect(isDishAllowedForDiet({ vegType: "egg", jainFriendly: true }, "jain").allowed).toBe(false);
  });
});

describe("allergen & budget guardrails", () => {
  it("fails safely when allergen metadata is missing", () => {
    const res = isDishSafeForAllergens(undefined, ["peanut"]);
    expect(res.safe).toBe(false);
  });

  it("blocks dishes containing user allergens (case-insensitive)", () => {
    const res = validateDishForUser(
      {
        id: "D0003",
        name: "Rava Upma",
        vegType: "veg",
        jainFriendly: true,
        allergens: ["gluten", "tree_nut"],
        price: 343
      },
      { diet: "jain", allergens: ["TREE_NUT"] }
    );
    expect(res.allowed).toBe(false);
  });

  it("enforces user defaultBudget and ₹2,000 high-value confirmation", () => {
    expect(validateBudgetAndHighValue(450, 500, false).allowed).toBe(true);
    expect(validateBudgetAndHighValue(550, 500, false).allowed).toBe(false);
    expect(validateBudgetAndHighValue(2500, null, false).allowed).toBe(false);
    expect(validateBudgetAndHighValue(2500, null, true).allowed).toBe(true);
  });
});
