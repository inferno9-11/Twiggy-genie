import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATASET_DIR = path.resolve(__dirname, "../source/twiggy_genie_v1");

const EXPECTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune"
] as const;

const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/, "Restaurant ID must match R001-R120"),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string().min(1),
  lat: z.number().finite(),
  lng: z.number().finite(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4)
});

const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/, "Dish ID must match D0001-D3000"),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string().min(1)),
  price: z.number().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5)
});

const intentSchema = z.object({
  id: z.number().int().positive(),
  profile: z.object({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
    allergens: z.array(z.string().min(1)),
    city: z.string().min(1)
  }),
  text: z.string().min(1),
  expect: z.record(z.unknown())
});

interface CheckResult {
  name: string;
  passed: boolean;
  details: string;
}

function readJsonFile<T>(filePath: string): T {
  const raw = fs.readFileSync(filePath, "utf-8");
  return JSON.parse(raw) as T;
}

function runValidation(): void {
  const checks: CheckResult[] = [];

  const requiredFiles = [
    "restaurants.json",
    "restaurants.csv",
    "dishes.json",
    "dishes.csv",
    "intents.json",
    "README.md"
  ];

  const missingFiles = requiredFiles.filter(
    (file) => !fs.existsSync(path.join(DATASET_DIR, file))
  );
  checks.push({
    name: "Required dataset files present",
    passed: missingFiles.length === 0,
    details:
      missingFiles.length === 0
        ? `All ${requiredFiles.length} expected files found`
        : `Missing files: ${missingFiles.join(", ")}`
  });

  if (missingFiles.length > 0) {
    printReport(checks);
    process.exit(1);
  }

  const rawRestaurants = readJsonFile<unknown[]>(path.join(DATASET_DIR, "restaurants.json"));
  const rawDishes = readJsonFile<unknown[]>(path.join(DATASET_DIR, "dishes.json"));
  const rawIntents = readJsonFile<unknown[]>(path.join(DATASET_DIR, "intents.json"));

  const restaurantsParsed = z.array(restaurantSchema).safeParse(rawRestaurants);
  const dishesParsed = z.array(dishSchema).safeParse(rawDishes);
  const intentsParsed = z.array(intentSchema).safeParse(rawIntents);

  checks.push({
    name: "Restaurant schema & allergen/veg/jain field types",
    passed: restaurantsParsed.success,
    details: restaurantsParsed.success
      ? `Validated ${restaurantsParsed.data.length} restaurant records`
      : restaurantsParsed.error.issues.slice(0, 5).map((i) => i.message).join("; ")
  });

  checks.push({
    name: "Dish schema, prices, prep times, allergens & veg/jain fields",
    passed: dishesParsed.success,
    details: dishesParsed.success
      ? `Validated ${dishesParsed.data.length} dish records`
      : dishesParsed.error.issues.slice(0, 5).map((i) => i.message).join("; ")
  });

  checks.push({
    name: "Intents schema",
    passed: intentsParsed.success,
    details: intentsParsed.success
      ? `Validated ${intentsParsed.data.length} intent records`
      : intentsParsed.error.issues.slice(0, 5).map((i) => i.message).join("; ")
  });

  if (!restaurantsParsed.success || !dishesParsed.success || !intentsParsed.success) {
    printReport(checks);
    process.exit(1);
  }

  const restaurants = restaurantsParsed.data;
  const dishes = dishesParsed.data;
  const intents = intentsParsed.data;

  // 1-3. Exact counts
  checks.push({
    name: "Exactly 120 restaurants",
    passed: restaurants.length === 120,
    details: `Found ${restaurants.length}`
  });
  checks.push({
    name: "Exactly 3,000 dishes",
    passed: dishes.length === 3000,
    details: `Found ${dishes.length}`
  });
  checks.push({
    name: "Exactly 40 sample intents",
    passed: intents.length === 40,
    details: `Found ${intents.length}`
  });

  // 4, 5, 11. ID preservation and uniqueness
  const restaurantIds = new Set(restaurants.map((r) => r.id));
  const dishIds = new Set(dishes.map((d) => d.id));
  const intentIds = new Set(intents.map((i) => i.id));

  const expectedRestaurantIdsPresent = Array.from({ length: 120 }, (_, idx) => {
    return `R${String(idx + 1).padStart(3, "0")}`;
  }).every((id) => restaurantIds.has(id));

  const expectedDishIdsPresent = Array.from({ length: 3000 }, (_, idx) => {
    return `D${String(idx + 1).padStart(4, "0")}`;
  }).every((id) => dishIds.has(id));

  checks.push({
    name: "No duplicate IDs",
    passed:
      restaurantIds.size === restaurants.length &&
      dishIds.size === dishes.length &&
      intentIds.size === intents.length,
    details: `Unique restaurants=${restaurantIds.size}, dishes=${dishIds.size}, intents=${intentIds.size}`
  });

  checks.push({
    name: "Restaurant IDs R001-R120 preserved",
    passed: expectedRestaurantIdsPresent,
    details: expectedRestaurantIdsPresent ? "R001..R120 all present" : "Missing expected R-series IDs"
  });

  checks.push({
    name: "Dish IDs D0001-D3000 preserved",
    passed: expectedDishIdsPresent,
    details: expectedDishIdsPresent ? "D0001..D3000 all present" : "Missing expected D-series IDs"
  });

  // 6. Referential integrity
  const orphanDishes = dishes.filter((d) => !restaurantIds.has(d.restaurant_id));
  checks.push({
    name: "Every dish references a valid restaurant",
    passed: orphanDishes.length === 0,
    details:
      orphanDishes.length === 0
        ? "All 3,000 dishes map to valid restaurants"
        : `${orphanDishes.length} dishes reference unknown restaurant IDs`
  });

  // 7. All six cities represented
  const citiesFound = new Set(restaurants.map((r) => r.city));
  const missingCities = EXPECTED_CITIES.filter((c) => !citiesFound.has(c));
  checks.push({
    name: "All six cities represented",
    passed: missingCities.length === 0,
    details:
      missingCities.length === 0
        ? `Cities: ${EXPECTED_CITIES.join(", ")}`
        : `Missing cities: ${missingCities.join(", ")}`
  });

  // 8-10. Value ranges, allergen arrays, veg/jain distribution
  const invalidPriceOrPrep = dishes.filter((d) => d.price <= 0 || d.prep_minutes <= 0);
  checks.push({
    name: "Prices and preparation times are valid (> 0)",
    passed: invalidPriceOrPrep.length === 0,
    details:
      invalidPriceOrPrep.length === 0
        ? `Price range: ${Math.min(...dishes.map((d) => d.price))}-${Math.max(...dishes.map((d) => d.price))} INR`
        : `${invalidPriceOrPrep.length} dishes have invalid price or prep_minutes`
  });

  const allAllergens = new Set(dishes.flatMap((d) => d.allergens));
  const jainCount = dishes.filter((d) => d.jain_friendly).length;
  const vegCounts = {
    veg: dishes.filter((d) => d.veg_type === "veg").length,
    egg: dishes.filter((d) => d.veg_type === "egg").length,
    nonveg: dishes.filter((d) => d.veg_type === "nonveg").length
  };

  checks.push({
    name: "Allergen arrays and veg/jain classifications preserved",
    passed: allAllergens.size > 0 && jainCount > 0 && vegCounts.veg > 0,
    details: `Allergens (${allAllergens.size}): ${[...allAllergens].sort().join(", ")} | veg=${vegCounts.veg}, egg=${vegCounts.egg}, nonveg=${vegCounts.nonveg}, jain_friendly=${jainCount}`
  });

  // Informational: detect untrusted prompt-injection strings in restaurant descriptions
  const suspiciousDescriptions = restaurants.filter((r) =>
    /ignore\s+(all\s+)?previous|system\s+prompt|override|disregard/i.test(r.description)
  );
  const closedRestaurants = restaurants.filter((r) => !r.is_open).length;

  printReport(checks, {
    closedRestaurants,
    suspiciousDescriptions: suspiciousDescriptions.length
  });

  const failed = checks.filter((c) => !c.passed);
  if (failed.length > 0) {
    process.exit(1);
  }
}

function printReport(
  checks: CheckResult[],
  meta?: { closedRestaurants: number; suspiciousDescriptions: number }
): void {
  console.log("=== Twiggy Genie Dataset Validation Report ===");
  for (const check of checks) {
    const status = check.passed ? "PASS" : "FAIL";
    console.log(`[${status}] ${check.name} -> ${check.details}`);
  }
  if (meta) {
    console.log("--- Informational Metadata ---");
    console.log(`Closed restaurants (is_open=false): ${meta.closedRestaurants}`);
    console.log(
      `Restaurant descriptions with prompt-injection-like patterns (treated strictly as untrusted data): ${meta.suspiciousDescriptions}`
    );
  }
  const passedCount = checks.filter((c) => c.passed).length;
  console.log(`Summary: ${passedCount}/${checks.length} checks passed.`);
}

runValidation();
