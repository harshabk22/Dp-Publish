import type { FoodRecord } from '../types.js';
import type { SqliteStore } from '../store/sqliteStore.js';

interface UsdaNutrient {
  nutrientId?: number;
  nutrientNumber?: string;
  unitName?: string;
  value?: number;
}

interface UsdaSearchFood {
  fdcId: number;
  description: string;
  dataType?: string;
  foodCategory?: string;
  foodNutrients?: UsdaNutrient[];
}

function pickNutrient(nutrients: UsdaNutrient[], ids: number[], numbers: string[]): number {
  for (const n of nutrients) {
    if (
      (typeof n.nutrientId === 'number' && ids.includes(n.nutrientId)) ||
      (typeof n.nutrientNumber === 'string' && numbers.includes(n.nutrientNumber))
    ) {
      const v = Number(n.value);
      if (Number.isFinite(v) && v >= 0) return v;
    }
  }
  return 0;
}

/**
 * Optional Tier-3 live lookup against USDA FoodData Central REST API v1.
 * Strictly cached in SQLite `food_cache` and returns null unless `USDA_FDC_API_KEY` is configured.
 */
export async function lookupUsdaFdcFood(
  query: string,
  store: SqliteStore
): Promise<FoodRecord | null> {
  const clean = query.trim().toLowerCase();
  if (!clean) return null;

  const cached = store.getCachedFood(clean);
  if (cached) return cached;

  const apiKey = process.env.USDA_FDC_API_KEY?.trim();
  if (!apiKey) return null;

  try {
    const url = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: clean,
        dataType: ['Survey (FNDDS)', 'Foundation', 'SR Legacy'],
        pageSize: 3,
        pageNumber: 1,
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;

    const payload = (await res.json()) as { foods?: UsdaSearchFood[] };
    const top = payload.foods?.[0];
    if (!top || !Array.isArray(top.foodNutrients)) return null;

    const nutrients = top.foodNutrients;
    const kcal = pickNutrient(nutrients, [1008, 2047, 2048], ['208', '957', '958']);
    if (kcal <= 0) return null;

    const food: FoodRecord = {
      id: -Math.abs(Number(top.fdcId) || 1),
      source: 'USDA_FDC',
      source_code: `FDC_${top.fdcId}`,
      name_en: top.description.toLowerCase(),
      aliases: [clean],
      food_group: top.foodCategory || top.dataType || 'USDA FDC',
      density_g_per_ml: 0.9,
      kcal_per_100g: Math.round(kcal * 10) / 10,
      protein_g: Math.round(pickNutrient(nutrients, [1003], ['203']) * 10) / 10,
      fat_g: Math.round(pickNutrient(nutrients, [1004], ['204']) * 10) / 10,
      carb_g: Math.round(pickNutrient(nutrients, [1005], ['205']) * 10) / 10,
      fibre_g: Math.round(pickNutrient(nutrients, [1079], ['291']) * 10) / 10,
      micros: {
        sodium_mg: Math.round(pickNutrient(nutrients, [1093], ['307']) * 10) / 10,
        potassium_mg: Math.round(pickNutrient(nutrients, [1092], ['306']) * 10) / 10,
        saturated_fat_g: Math.round(pickNutrient(nutrients, [1258], ['606']) * 100) / 100,
        // Strictly separate Added Sugars (ID 1235 / #539) from Total Sugars (ID 2000 / #269)
        free_sugar_g: Math.round(pickNutrient(nutrients, [1235], ['539']) * 100) / 100,
        total_sugar_g: Math.round(pickNutrient(nutrients, [2000], ['269']) * 100) / 100,
      },
      default_unit: 'standard_bowl',
      pop_grams_per_unit: 150,
      provenance_note: `USDA FoodData Central (${top.dataType || 'FDC'})`,
    };

    store.saveCachedFood(clean, food);
    return food;
  } catch (err) {
    console.warn('[MessMate USDA FDC] Lookup skipped:', err instanceof Error ? err.message : err);
    return null;
  }
}
