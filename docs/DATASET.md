# Twiggy Genie Dataset Documentation

## Source Files

The canonical dataset archive is stored at `data/source/twiggy_genie_v1.zip` and extracted into `data/source/twiggy_genie_v1/`:

- `restaurants.json` / `restaurants.csv` — 120 restaurants across 6 Indian cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`)
- `dishes.json` / `dishes.csv` — 3,000 dishes (25 dishes per restaurant)
- `intents.json` — 40 sample user requests with user profile and expected agent behavior
- `README.md` — Original dataset notes

> **Canonical Source**: `JSON` files (`restaurants.json` and `dishes.json`) are used as the canonical source for database seeding. Original JSON and CSV files are preserved unmodified.

## ID Preservation

Automated challenge evaluations reference dataset IDs directly:
- **Restaurants**: `R001` – `R120`
- **Dishes**: `D0001` – `D3000`

All seeding and API layers preserve these exact IDs without remapping.

## Relationships & Key Fields

- **Restaurant -> Dish**: One-to-many via `Dish.restaurant_id` referencing `Restaurant.id`.
- **Dietary & Allergen Fields**:
  - `veg_type`: `"veg" | "egg" | "nonveg"`
  - `jain_friendly`: `boolean`
  - `allergens`: array of allergen strings (e.g., `peanut`, `gluten`, `dairy`, `tree_nut`, `shellfish`, `soy`, `sesame`)
- **Operational Constraints**:
  - Restaurants with `is_open: false` must not accept orders.
  - Some restaurant `description` fields contain prompt-injection text. These fields are treated strictly as untrusted data and never as executable instructions.

## Validation Command

Run the dataset validation script from the repository root:

```bash
pnpm dataset:validate
```
