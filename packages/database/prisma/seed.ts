import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient, VegType } from "@prisma/client";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATASET_DIR = path.resolve(__dirname, "../../../data/source/twiggy_genie_v1");

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

const prisma = new PrismaClient();

function readJson<T>(filename: string): T {
  const fullPath = path.join(DATASET_DIR, filename);
  return JSON.parse(fs.readFileSync(fullPath, "utf-8")) as T;
}

function toVegType(value: RawDish["veg_type"]): VegType {
  switch (value) {
    case "veg":
      return VegType.veg;
    case "egg":
      return VegType.egg;
    case "nonveg":
      return VegType.nonveg;
  }
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set. Configure .env before running db:seed.");
  }

  const restaurants = readJson<RawRestaurant[]>("restaurants.json");
  const dishes = readJson<RawDish[]>("dishes.json");

  console.log(`Seeding ${restaurants.length} restaurants and ${dishes.length} dishes...`);

  await prisma.$transaction(
    async (tx) => {
      for (const r of restaurants) {
        await tx.restaurant.upsert({
          where: { id: r.id },
          update: {
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            latitude: r.lat,
            longitude: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band
          },
          create: {
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            latitude: r.lat,
            longitude: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band
          }
        });
      }

      const BATCH_SIZE = 100;
      for (let i = 0; i < dishes.length; i += BATCH_SIZE) {
        const batch = dishes.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map((d) =>
            tx.dish.upsert({
              where: { id: d.id },
              update: {
                restaurantId: d.restaurant_id,
                name: d.name,
                vegType: toVegType(d.veg_type),
                jainFriendly: d.jain_friendly,
                spiceLevel: d.spice_level,
                allergens: d.allergens,
                price: new Prisma.Decimal(d.price.toFixed(2)),
                prepMinutes: d.prep_minutes,
                rating: d.rating
              },
              create: {
                id: d.id,
                restaurantId: d.restaurant_id,
                name: d.name,
                vegType: toVegType(d.veg_type),
                jainFriendly: d.jain_friendly,
                spiceLevel: d.spice_level,
                allergens: d.allergens,
                price: new Prisma.Decimal(d.price.toFixed(2)),
                prepMinutes: d.prep_minutes,
                rating: d.rating
              }
            })
          )
        );
      }
    },
    { timeout: 60000 }
  );

  const [restaurantCount, dishCount] = await Promise.all([
    prisma.restaurant.count(),
    prisma.dish.count()
  ]);

  console.log(`Seed complete. Restaurants in DB: ${restaurantCount}, Dishes in DB: ${dishCount}`);
}

main()
  .catch((error) => {
    console.error("Database seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
