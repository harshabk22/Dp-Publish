import fs from 'node:fs';
import path from 'node:path';
import type { FoodRecord, MealItemRecord, MealRecord } from '../types.js';
import { round1 } from './bmr.js';
import { MASS_UNIT_DEFAULTS_G, VOLUME_UNIT_DEFAULTS_ML } from './priors.js';

export interface ParsedTextItem {
  dish_label: string;
  unit: string;
  unit_count: number;
  unit_explicit: boolean;
}

export interface ResolutionMatch {
  food: FoodRecord | null;
  resolution_tier: 'exact' | 'alias' | 'fuzzy' | 'unresolved';
  confidence_score: number;
}

export const ARCHETYPE_VOLUMES_ML: Record<string, number> = { ...VOLUME_UNIT_DEFAULTS_ML };
export const ARCHETYPE_MASS_G: Record<string, number> = { ...MASS_UNIT_DEFAULTS_G };
export const PROVISIONAL_Q_HAT = 1.35;
export const MIN_CONFORMAL_CALIBRATION_MEALS = 5;
export const MONTE_CARLO_SAMPLES = 2000;

const WORD_TO_NUM: Record<string, number> = {
  half: 0.5,
  one: 1.0,
  two: 2.0,
  three: 3.0,
  four: 4.0,
  five: 5.0,
  six: 6.0,
  a: 1.0,
  an: 1.0,
};

const UNIT_MAP: Record<string, string> = {
  roti: 'slice_piece',
  rotis: 'slice_piece',
  chapati: 'slice_piece',
  chapatis: 'slice_piece',
  phulka: 'slice_piece',
  phulkas: 'slice_piece',
  slice: 'slice_piece',
  slices: 'slice_piece',
  piece: 'slice_piece',
  pieces: 'slice_piece',
  biscuit: 'slice_piece',
  biscuits: 'slice_piece',
  egg: 'slice_piece',
  eggs: 'slice_piece',
  banana: 'slice_piece',
  bananas: 'slice_piece',
  apple: 'slice_piece',
  apples: 'slice_piece',
  idli: 'slice_piece',
  idlis: 'slice_piece',
  dosa: 'slice_piece',
  dosas: 'slice_piece',
  paratha: 'slice_piece',
  parathas: 'slice_piece',
  samosa: 'slice_piece',
  samosas: 'slice_piece',
  katori: 'small_bowl',
  katoris: 'small_bowl',
  bowl: 'standard_bowl',
  bowls: 'standard_bowl',
  cup: 'cup_mug',
  cups: 'cup_mug',
  glass: 'cup_mug',
  glasses: 'cup_mug',
  plate: 'dinner_plate',
  plates: 'dinner_plate',
  spoon: 'tablespoon',
  tablespoon: 'tablespoon',
  tbsp: 'tablespoon',
  palm: 'palm',
  fist: 'fist',
  thumb: 'thumb',
};

const SELF_DISH_UNITS = new Set([
  'roti', 'rotis', 'chapati', 'chapatis', 'phulka', 'phulkas',
  'egg', 'eggs', 'apple', 'apples', 'banana', 'bananas',
  'biscuit', 'biscuits', 'idli', 'idlis', 'dosa', 'dosas',
  'paratha', 'parathas', 'samosa', 'samosas',
]);

const PLURAL_MAP: Record<string, string> = {
  rotis: 'roti',
  chapatis: 'chapati',
  phulkas: 'phulka',
  eggs: 'egg',
  biscuits: 'biscuit',
  idlis: 'idli',
  dosas: 'dosa',
  apples: 'apple',
  bananas: 'banana',
  parathas: 'paratha',
  samosas: 'samosa',
};

let cachedCatalog: FoodRecord[] | null = null;

export function loadFoodCatalog(): FoodRecord[] {
  if (cachedCatalog) return cachedCatalog;
  const candidatePaths = [
    path.resolve(process.cwd(), 'data', 'foods.json'),
    path.resolve(process.cwd(), '..', 'data', 'foods.json'),
  ];
  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      cachedCatalog = JSON.parse(fs.readFileSync(p, 'utf8')) as FoodRecord[];
      return cachedCatalog;
    }
  }
  cachedCatalog = [];
  return cachedCatalog;
}

export function getFoodById(foodId: number | null): FoodRecord | null {
  if (foodId === null || foodId === undefined) return null;
  return loadFoodCatalog().find((f) => f.id === foodId) ?? null;
}

export function parseTextMeal(text: string): ParsedTextItem[] {
  let cleaned = text.toLowerCase().trim();
  cleaned = cleaned.replace(
    /^(i\s+had|had|i\s+ate|ate|eating|logged|log|having|drank|i\s+drank)\s+/i,
    ''
  );
  const chunks = cleaned.split(/,|\sand\s|\swith\s|\splus\s|\+\s*/i);
  const items: ParsedTextItem[] = [];

  for (const rawChunk of chunks) {
    const chunk = rawChunk.trim();
    if (!chunk) continue;
    const words = chunk.split(/\s+/);
    if (!words.length) continue;

    let unitCount = 1.0;
    let unit = 'standard_bowl';
    let unitExplicit = false;
    const labelWords: string[] = [];

    let i = 0;
    while (i < words.length) {
      const word = words[i];
      const gramMatch = word.match(/^(\d+(?:\.\d+)?)(g|gm|gms|gram|grams)$/);
      if (gramMatch) {
        unitCount = parseFloat(gramMatch[1]);
        unit = 'g';
        unitExplicit = true;
        i += 1;
        continue;
      }
      if (
        /^\d+(?:\.\d+)?$/.test(word) &&
        i + 1 < words.length &&
        ['g', 'gm', 'gms', 'gram', 'grams'].includes(words[i + 1])
      ) {
        unitCount = parseFloat(word);
        unit = 'g';
        unitExplicit = true;
        i += 2;
        continue;
      }
      if (/^\d+(?:\.\d+)?$/.test(word)) {
        unitCount = parseFloat(word);
        i += 1;
        continue;
      }
      if (i === 0 && word in WORD_TO_NUM) {
        unitCount = WORD_TO_NUM[word];
        i += 1;
        continue;
      }
      if (word in UNIT_MAP) {
        unit = UNIT_MAP[word];
        unitExplicit = true;
        if (SELF_DISH_UNITS.has(word)) {
          labelWords.push(word);
        }
        i += 1;
        continue;
      }
      labelWords.push(word);
      i += 1;
    }

    let dishLabel = labelWords.join(' ').trim() || chunk;
    dishLabel = PLURAL_MAP[dishLabel] ?? dishLabel;
    items.push({
      dish_label: dishLabel,
      unit,
      unit_count: unitCount,
      unit_explicit: unitExplicit,
    });
  }

  if (!items.length && cleaned) {
    items.push({
      dish_label: cleaned,
      unit: 'standard_bowl',
      unit_count: 1.0,
      unit_explicit: false,
    });
  }
  return items;
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 1)
  );
}

export function resolveFood(query: string, catalog: FoodRecord[] = loadFoodCatalog()): ResolutionMatch {
  const clean = query.toLowerCase().trim();
  if (!clean) {
    return { food: null, resolution_tier: 'unresolved', confidence_score: 0 };
  }

  for (const f of catalog) {
    if (f.name_en.toLowerCase() === clean) {
      return { food: f, resolution_tier: 'exact', confidence_score: 1.0 };
    }
  }

  for (const f of catalog) {
    if (f.aliases.some((a) => a.toLowerCase() === clean)) {
      return { food: f, resolution_tier: 'alias', confidence_score: 0.96 };
    }
  }

  const qTokens = tokenize(clean);
  let bestFood: FoodRecord | null = null;
  let bestScore = 0;

  for (const f of catalog) {
    const candidates = [f.name_en, ...f.aliases];
    let foodBest = 0;

    for (const cand of candidates) {
      const cLower = cand.toLowerCase();
      if (cLower.includes(clean) || clean.includes(cLower)) {
        const lenRatio = Math.min(clean.length, cLower.length) / Math.max(clean.length, cLower.length);
        foodBest = Math.max(foodBest, 0.72 + 0.22 * lenRatio);
      }
      const cTokens = tokenize(cLower);
      if (qTokens.size > 0 && cTokens.size > 0) {
        let overlap = 0;
        for (const t of qTokens) {
          if (cTokens.has(t)) overlap += 1;
        }
        if (overlap > 0) {
          const jaccard = overlap / (qTokens.size + cTokens.size - overlap);
          const recall = overlap / qTokens.size;
          foodBest = Math.max(foodBest, 0.5 * jaccard + 0.45 * recall);
        }
      }
    }

    if (foodBest > bestScore) {
      bestScore = foodBest;
      bestFood = f;
    }
  }

  if (bestFood && bestScore >= 0.45) {
    return {
      food: bestFood,
      resolution_tier: bestScore >= 0.85 ? 'alias' : 'fuzzy',
      confidence_score: Math.round(bestScore * 1000) / 1000,
    };
  }

  return { food: null, resolution_tier: 'unresolved', confidence_score: 0 };
}

export function searchFoods(query: string, limit = 15, catalog: FoodRecord[] = loadFoodCatalog()): FoodRecord[] {
  const clean = query.toLowerCase().trim();
  if (!clean) return catalog.slice(0, limit);

  const scored = catalog
    .map((f) => {
      const nameL = f.name_en.toLowerCase();
      const aliasL = f.aliases.map((a) => a.toLowerCase());
      let score = 0;
      if (nameL === clean) score = 100;
      else if (aliasL.includes(clean)) score = 95;
      else if (nameL.startsWith(clean)) score = 85;
      else if (nameL.includes(clean)) score = 75;
      else if (aliasL.some((a) => a.includes(clean))) score = 68;
      else {
        const qTokens = tokenize(clean);
        const fTokens = tokenize([nameL, ...aliasL].join(' '));
        let overlap = 0;
        for (const t of qTokens) {
          if (fTokens.has(t)) overlap += 1;
        }
        if (overlap > 0) score = (overlap / Math.max(1, qTokens.size)) * 55;
      }
      return { f, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return scored.map((entry) => entry.f);
}

export function estimatePortionGrams(parsed: ParsedTextItem, food: FoodRecord | null): number {
  if (parsed.unit === 'g') {
    return Math.max(5.0, round1(parsed.unit_count));
  }
  const count = Math.max(0.25, parsed.unit_count || 1.0);
  if (!parsed.unit_explicit && food?.pop_grams_per_unit) {
    return round1(food.pop_grams_per_unit * count);
  }
  if (parsed.unit in ARCHETYPE_VOLUMES_ML) {
    const ml = ARCHETYPE_VOLUMES_ML[parsed.unit];
    const density = food?.density_g_per_ml ?? 0.95;
    return round1(ml * density * count);
  }
  if (parsed.unit === 'slice_piece' && food?.pop_grams_per_unit) {
    return round1(food.pop_grams_per_unit * count);
  }
  const perUnit = ARCHETYPE_MASS_G[parsed.unit] ?? food?.pop_grams_per_unit ?? 150.0;
  return round1(perUnit * count);
}

export function computeMacrosForFood(
  dishName: string,
  grams: number,
  food: FoodRecord | null,
  oilMultiplier = 1.0
): {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  sodium_mg: number;
} {
  if (food) {
    const ratio = grams / 100.0;
    const sodiumPer100 = Number(food.micros?.sodium_mg ?? 0);
    return {
      kcal: round1(food.kcal_per_100g * ratio * oilMultiplier),
      protein_g: round1(food.protein_g * ratio),
      carbs_g: round1(food.carb_g * ratio),
      fat_g: round1(food.fat_g * ratio * oilMultiplier),
      fiber_g: round1(food.fibre_g * ratio),
      sodium_mg: round1(sodiumPer100 * ratio),
    };
  }
  const lower = dishName.toLowerCase();
  if (['ghee', 'oil', 'butter', 'tel', 'makhan'].some((kw) => lower.includes(kw))) {
    return {
      kcal: round1(grams * 9.0),
      protein_g: 0,
      carbs_g: 0,
      fat_g: round1(grams * 0.99),
      fiber_g: 0,
      sodium_mg: 0,
    };
  }
  return {
    kcal: round1(grams * 1.5 * oilMultiplier),
    protein_g: round1(grams * 0.05),
    carbs_g: round1(grams * 0.2),
    fat_g: round1(grams * 0.03 * oilMultiplier),
    fiber_g: round1(grams * 0.02),
    sodium_mg: 0,
  };
}

/**
 * Deterministic PRNG (Mulberry32) + Box-Muller for reproducible S=2000 Monte Carlo draws (§6.1.3)
 */
function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-10, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * Exact §6.1.3 Monte Carlo Total (S = 2000 log-normal draws across meal items)
 */
export function runMonteCarloTotal(
  items: MealItemRecord[],
  seedKey = 'messmate-mc',
  samples = MONTE_CARLO_SAMPLES
): { mean: number; sd: number; nominal_p10: number; nominal_p90: number } {
  if (items.length === 0) {
    return { mean: 0, sd: 0, nominal_p10: 0, nominal_p90: 0 };
  }

  const rng = createSeededRng(seedKey);
  const totals = new Float64Array(samples);

  for (const item of items) {
    const kcalPerG = item.grams_mean > 0 ? item.kcal_mean / item.grams_mean : 0;
    if (kcalPerG <= 0 || item.grams_mean <= 0) continue;

    // Derive log-normal (mu, sigma) from item distribution
    let sigma = Math.sqrt(Math.max(1e-5, item.sigma2_log || 0));
    let mu = item.mu_log;
    if (!Number.isFinite(mu) || mu === 0 || !Number.isFinite(sigma) || sigma <= 0.005) {
      const cv = Math.max(0.02, item.grams_sd / Math.max(1, item.grams_mean));
      const s2 = Math.log(1 + cv * cv);
      sigma = Math.sqrt(s2);
      mu = Math.log(item.grams_mean) - s2 / 2;
    }

    for (let s = 0; s < samples; s++) {
      const z = drawStandardNormal(rng);
      const g = Math.exp(mu + sigma * z);
      totals[s] += g * kcalPerG;
    }
  }

  let sum = 0;
  for (let s = 0; s < samples; s++) sum += totals[s];
  const mean = sum / samples;

  let varSum = 0;
  for (let s = 0; s < samples; s++) {
    const diff = totals[s] - mean;
    varSum += diff * diff;
  }
  const sd = Math.sqrt(varSum / Math.max(1, samples - 1));

  const sorted = Array.from(totals).sort((a, b) => a - b);
  const p10 = sorted[Math.floor(0.1 * (samples - 1))] ?? 0;
  const p90 = sorted[Math.floor(0.9 * (samples - 1))] ?? mean;

  return {
    mean: round1(mean),
    sd: round1(sd),
    nominal_p10: round1(Math.max(0, p10)),
    nominal_p90: round1(p90),
  };
}

/**
 * Exact §13.3 Finite-Sample Split-Conformal Non-Conformity Quantile Fitting:
 *   R_i = |Y_{i,true} - Y_hat_i| / sigma_hat_i
 *   q_hat_{0.90} = Quantile({R_i}, ceil((N + 1) * 0.90) / N)
 */
export function fitConformalQHat(
  verifiedPairs: Array<{ yTrue: number; yHat: number; sigmaHat: number }>,
  alpha = 0.1
): { qHat: number; fittedMeals: number; provisional: boolean } {
  const valid = verifiedPairs.filter(
    (p) => Number.isFinite(p.yTrue) && Number.isFinite(p.yHat) && p.sigmaHat > 1.0
  );
  const n = valid.length;
  if (n < MIN_CONFORMAL_CALIBRATION_MEALS) {
    return { qHat: PROVISIONAL_Q_HAT, fittedMeals: n, provisional: true };
  }

  const residuals = valid
    .map((p) => Math.abs(p.yTrue - p.yHat) / Math.max(10.0, p.sigmaHat))
    .sort((a, b) => a - b);

  const level = Math.min(1.0, Math.ceil((n + 1) * (1 - alpha)) / n);
  const idx = Math.min(n - 1, Math.max(0, Math.ceil(level * n) - 1));
  const rawQ = residuals[idx] ?? PROVISIONAL_Q_HAT;
  const clampedQ = Math.round(Math.max(0.8, Math.min(3.5, rawQ)) * 1000) / 1000;

  return { qHat: clampedQ, fittedMeals: n, provisional: false };
}

export function calibrateConformalBounds(
  kcalMean: number,
  kcalSd: number,
  qHat = PROVISIONAL_Q_HAT
): { kcal_p10: number; kcal_p90: number } {
  if (kcalMean <= 0) {
    return { kcal_p10: 0, kcal_p90: 0 };
  }
  const halfWidth = Math.max(kcalSd * qHat, kcalMean * 0.06);
  return {
    kcal_p10: round1(Math.max(0, kcalMean - halfWidth)),
    kcal_p90: round1(kcalMean + halfWidth),
  };
}

export function recalculateMealTotals(meal: MealRecord, qHat = PROVISIONAL_Q_HAT): void {
  let totKcal = 0;
  let totP = 0;
  let totC = 0;
  let totF = 0;
  let totFib = 0;

  for (const item of meal.items) {
    totKcal += item.kcal_mean;
    totP += item.protein_g;
    totC += item.carbs_g;
    totF += item.fat_g;
    totFib += item.fiber_g;
    item.ask_value = round1(item.kcal_sd);
  }

  const mc = runMonteCarloTotal(meal.items, `${meal.id}:${meal.items.length}`);
  const sd = meal.items.length > 0 ? Math.max(8.0, mc.sd) : 0;
  const bounds = calibrateConformalBounds(totKcal, sd, qHat);

  meal.kcal_mean = round1(totKcal);
  meal.kcal_sd = round1(sd);
  meal.kcal_p10 = bounds.kcal_p10;
  meal.kcal_p90 = bounds.kcal_p90;
  meal.total_protein_g = round1(totP);
  meal.total_carbs_g = round1(totC);
  meal.total_fat_g = round1(totF);
  meal.total_fiber_g = round1(totFib);
}

const NON_VEG_KEYWORDS = ['chicken', 'mutton', 'lamb', 'fish', 'prawn', 'shrimp', 'beef', 'pork', 'meat', 'keema', 'tuna', 'salmon', 'rohu', 'pomfret'];
const EGG_KEYWORDS = ['egg', 'omelette', 'bhurji egg', 'anda'];
const DAIRY_KEYWORDS = ['paneer', 'milk', 'curd', 'yogurt', 'dahi', 'ghee', 'butter', 'cheese', 'lassi', 'kheer', 'raita', 'cream', 'malai', 'makhani'];
const JAIN_AVOID_KEYWORDS = ['onion', 'garlic', 'potato', 'aloo', 'carrot', 'gajar', 'beetroot', 'radish', 'mooli'];

export function isFoodCompatibleWithDiet(food: FoodRecord, dietType: string, allergies: string[]): boolean {
  const hay = `${food.name_en} ${food.food_group} ${food.aliases.join(' ')}`.toLowerCase();
  const diet = (dietType || 'veg').toLowerCase();

  if (diet === 'veg' || diet === 'vegan' || diet === 'jain') {
    if (NON_VEG_KEYWORDS.some((kw) => hay.includes(kw))) return false;
    if (EGG_KEYWORDS.some((kw) => hay.includes(kw))) return false;
  } else if (diet === 'eggetarian') {
    if (NON_VEG_KEYWORDS.some((kw) => hay.includes(kw))) return false;
  }

  if (diet === 'vegan') {
    if (DAIRY_KEYWORDS.some((kw) => hay.includes(kw))) return false;
  }
  if (diet === 'jain') {
    if (JAIN_AVOID_KEYWORDS.some((kw) => hay.includes(kw))) return false;
  }

  for (const allergy of allergies) {
    const a = allergy.trim().toLowerCase();
    if (!a) continue;
    if (a === 'dairy' || a === 'milk') {
      if (DAIRY_KEYWORDS.some((kw) => hay.includes(kw))) return false;
    } else if (hay.includes(a)) {
      return false;
    }
  }
  return true;
}

/**
 * Exact §10 Rule-Based Weekly Digest Nutrient-Gap Swap Engine (Deterministic, No LLM):
 * Ranks diet/allergy-safe foods from certified catalog by nutrient / kcal density
 * whenever weekly gap > 15% of recommended intake for protein or fibre.
 */
export function computeWeeklyNutrientSwaps(params: {
  consumedWeeklyProteinG: number;
  consumedWeeklyFiberG: number;
  targetWeeklyProteinG: number;
  targetWeeklyFiberG: number;
  dietType: string;
  allergies: string[];
  catalog?: FoodRecord[];
}): {
  gaps: Array<{ nutrient: 'protein' | 'fibre'; deficit_g: number; pct_short: number }>;
  top_swaps: Array<{ name: string; rationale: string }>;
} {
  const catalog = params.catalog ?? loadFoodCatalog();
  const gaps: Array<{ nutrient: 'protein' | 'fibre'; deficit_g: number; pct_short: number }> = [];

  const proGap = params.targetWeeklyProteinG - params.consumedWeeklyProteinG;
  if (params.targetWeeklyProteinG > 0 && proGap > 0.15 * params.targetWeeklyProteinG) {
    gaps.push({
      nutrient: 'protein',
      deficit_g: round1(proGap),
      pct_short: Math.round((proGap / params.targetWeeklyProteinG) * 100),
    });
  }

  const fibGap = params.targetWeeklyFiberG - params.consumedWeeklyFiberG;
  if (params.targetWeeklyFiberG > 0 && fibGap > 0.15 * params.targetWeeklyFiberG) {
    gaps.push({
      nutrient: 'fibre',
      deficit_g: round1(fibGap),
      pct_short: Math.round((fibGap / params.targetWeeklyFiberG) * 100),
    });
  }

  const compatible = catalog.filter(
    (f) => f.kcal_per_100g >= 35 && f.kcal_per_100g <= 450 && isFoodCompatibleWithDiet(f, params.dietType, params.allergies)
  );

  const topSwaps: Array<{ name: string; rationale: string }> = [];
  const seen = new Set<number>();

  const targetNutrients: Array<'protein' | 'fibre'> =
    gaps.length > 0 ? gaps.map((g) => g.nutrient) : ['protein', 'fibre'];

  for (const nut of targetNutrients) {
    const ranked = [...compatible]
      .filter((f) => (nut === 'protein' ? f.protein_g >= 6 : f.fibre_g >= 3.5))
      .sort((a, b) => {
        const densA = (nut === 'protein' ? a.protein_g : a.fibre_g) / Math.max(1, a.kcal_per_100g);
        const densB = (nut === 'protein' ? b.protein_g : b.fibre_g) / Math.max(1, b.kcal_per_100g);
        return densB - densA;
      });

    for (const f of ranked) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      const val = nut === 'protein' ? f.protein_g : f.fibre_g;
      const label = nut === 'protein' ? 'protein' : 'fiber';
      topSwaps.push({
        name: f.name_en,
        rationale: `${round1(val)}g ${label} per 100g (${Math.round(f.kcal_per_100g)} kcal, ${f.source})`,
      });
      if (topSwaps.length >= 3) break;
    }
    if (topSwaps.length >= 3) break;
  }

  return { gaps, top_swaps: topSwaps };
}

export function formatMealItemResponse(item: MealItemRecord) {
  return {
    id: item.id,
    dish_label: item.dish_label_raw || item.dish_name,
    dish_name: item.dish_name,
    food_id: item.food_id,
    resolution_tier: item.resolution_tier,
    unit: item.unit,
    unit_count: item.unit_count,
    grams_mean: item.grams_mean,
    grams_sd: item.grams_sd,
    kcal_mean: item.kcal_mean,
    kcal_sd: item.kcal_sd,
    protein_g: item.protein_g,
    carbs_g: item.carbs_g,
    carb_g: item.carbs_g,
    fat_g: item.fat_g,
    fiber_g: item.fiber_g,
    fibre_g: item.fiber_g,
    sodium_mg: item.sodium_mg,
    portion_source: item.portion_source,
    ask_value: item.ask_value,
    is_refill: item.is_refill,
    is_scale_verified: item.is_scale_verified,
    vlm_grams_raw: item.vlm_grams_raw,
    occlusion: item.occlusion,
    ingredient_guess: item.ingredient_guess,
    reason: item.reason,
    dish_uncertain: item.dish_uncertain,
    provenance_citation: item.provenance_citation,
  };
}
