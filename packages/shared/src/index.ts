export const SUPPORTED_DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type DietType = (typeof SUPPORTED_DIETS)[number];
