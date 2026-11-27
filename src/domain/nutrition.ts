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
  tablespoons: 'tablespoon',
  tbsp: 'tablespoon',
  tbsps: 'tablespoon',
  teaspoon: 'teaspoon',
  teaspoons: 'teaspoon',
  tsp: 'teaspoon',
  tsps: 'teaspoon',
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
const catalogIndexCache = new WeakMap<
  FoodRecord[],
  { exact: Map<string, FoodRecord>; alias: Map<string, FoodRecord> }
>();

function getCatalogIndex(catalog: FoodRecord[]): {
  exact: Map<string, FoodRecord>;
  alias: Map<string, FoodRecord>;
} {
  let cached = catalogIndexCache.get(catalog);
  if (cached) return cached;
  const exact = new Map<string, FoodRecord>();
  const alias = new Map<string, FoodRecord>();
  for (const f of catalog) {
    const key = f.name_en.toLowerCase();
    if (!exact.has(key)) exact.set(key, f);
  }
  for (const f of catalog) {
    for (const rawAlias of f.aliases) {
      const a = rawAlias.toLowerCase();
      if (!alias.has(a)) alias.set(a, f);
    }
  }
  cached = { exact, alias };
  catalogIndexCache.set(catalog, cached);
  return cached;
}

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

const QUERY_STOPWORDS = new Set(['and', 'with', 'in', 'of', 'the', 'or', 'on', 'for', 'to', 'from']);
const VOLUME_MASS_UNIT_WORDS = new Set([
  'g', 'gm', 'gms', 'gram', 'grams',
  'kg', 'kgs', 'kilogram', 'kilograms',
  'ml', 'mls', 'milliliter', 'milliliters', 'millilitre', 'millilitres',
  'l', 'litre', 'litres', 'liter', 'liters',
]);

function applyMassOrVolumeUnit(unitToken: string, count: number): { unitCount: number; unit: 'g' | 'ml' } | null {
  if (['g', 'gm', 'gms', 'gram', 'grams'].includes(unitToken)) {
    return { unitCount: count, unit: 'g' };
  }
  if (['kg', 'kgs', 'kilogram', 'kilograms'].includes(unitToken)) {
    return { unitCount: count * 1000, unit: 'g' };
  }
  if (['ml', 'mls', 'milliliter', 'milliliters', 'millilitre', 'millilitres'].includes(unitToken)) {
    return { unitCount: count, unit: 'ml' };
  }
  if (['l', 'litre', 'litres', 'liter', 'liters'].includes(unitToken)) {
    return { unitCount: count * 1000, unit: 'ml' };
  }
  return null;
}

function tokenizeQuantityPrefix(chunk: string): {
  unitCount: number;
  unit: string;
  unitExplicit: boolean;
  dishLabel: string;
} {
  const words = chunk
    .replace(/[()]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const cleanedWords = words.map((w) => w.replace(/^[,.;:]+|[,.;:]+$/g, '')).filter(Boolean);
  let unitCount = 1.0;
  let unit = 'standard_bowl';
  let unitExplicit = false;
  let sawNumericPrefix = false;
  let lastNumericWasFraction = false;
  const labelWords: string[] = [];

  let i = 0;
  while (i < cleanedWords.length) {
    const word = cleanedWords[i];
    if ((sawNumericPrefix || unitExplicit) && labelWords.length === 0 && (word === 'x' || word === 'of')) {
      i += 1;
      continue;
    }

    const attachedMultMatch = labelWords.length === 0 ? word.match(/^(-?\d+(?:\.\d+)?)x$/i) : null;
    if (attachedMultMatch) {
      unitCount = parseFloat(attachedMultMatch[1]);
      sawNumericPrefix = true;
      lastNumericWasFraction = false;
      i += 1;
      continue;
    }

    const attachedUnitMatch = word.match(
      /^(-?\d+(?:\.\d+)?)(g|gm|gms|gram|grams|kg|kgs|kilogram|kilograms|ml|mls|milliliter|milliliters|millilitre|millilitres|l|litre|litres|liter|liters)$/i
    );
    if (attachedUnitMatch) {
      const converted = applyMassOrVolumeUnit(attachedUnitMatch[2].toLowerCase(), parseFloat(attachedUnitMatch[1]));
      if (converted) {
        unitCount = converted.unitCount;
        unit = converted.unit;
        unitExplicit = true;
        sawNumericPrefix = true;
        lastNumericWasFraction = false;
        i += 1;
        continue;
      }
    }

    const fracMatch = word.match(/^(-?\d+)\/(\d+)$/);
    if (fracMatch) {
      const num = Number(fracMatch[1]);
      const denom = Number(fracMatch[2]);
      const fracVal = denom > 0 ? num / denom : 0;
      const combinedCount =
        denom > 0 && sawNumericPrefix && !lastNumericWasFraction && labelWords.length === 0 && unitCount >= 0
          ? unitCount + fracVal
          : fracVal;
      const nextWord = i + 1 < cleanedWords.length ? cleanedWords[i + 1].toLowerCase() : '';
      if (nextWord && VOLUME_MASS_UNIT_WORDS.has(nextWord)) {
        const converted = applyMassOrVolumeUnit(nextWord, combinedCount);
        if (converted) {
          unitCount = converted.unitCount;
          unit = converted.unit;
          unitExplicit = true;
          sawNumericPrefix = true;
          lastNumericWasFraction = true;
          i += 2;
          continue;
        }
      }
      unitCount = combinedCount;
      sawNumericPrefix = true;
      lastNumericWasFraction = true;
      i += 1;
      continue;
    }

    if (/^-?\d+(?:\.\d+)?$/.test(word)) {
      const numVal = parseFloat(word);
      const nextWord = i + 1 < cleanedWords.length ? cleanedWords[i + 1].toLowerCase() : '';
      if (nextWord && VOLUME_MASS_UNIT_WORDS.has(nextWord)) {
        const converted = applyMassOrVolumeUnit(nextWord, numVal);
        if (converted) {
          unitCount = converted.unitCount;
          unit = converted.unit;
          unitExplicit = true;
          sawNumericPrefix = true;
          lastNumericWasFraction = false;
          i += 2;
          continue;
        }
      }
      unitCount = numVal;
      sawNumericPrefix = true;
      lastNumericWasFraction = false;
      i += 1;
      continue;
    }

    if (i === 0 && word in WORD_TO_NUM) {
      unitCount = WORD_TO_NUM[word];
      sawNumericPrefix = true;
      lastNumericWasFraction = false;
      i += 1;
      continue;
    }

    if (word in UNIT_MAP) {
      if (unit === 'g' || unit === 'ml') {
        labelWords.push(PLURAL_MAP[word] ?? word);
      } else if (SELF_DISH_UNITS.has(word)) {
        // Self-dish nouns (egg, banana, idli...) only imply slice_piece when not inside a container
        // (e.g. "1 bowl egg curry") and when acting as the head noun (last token in phrase).
        if (!unitExplicit && i === cleanedWords.length - 1) {
          unit = UNIT_MAP[word];
          unitExplicit = true;
        }
        labelWords.push(word);
      } else {
        unit = UNIT_MAP[word];
        unitExplicit = true;
      }
      i += 1;
      continue;
    }

    labelWords.push(word);
    i += 1;
  }

  let dishLabel = labelWords.join(' ').trim();
  dishLabel = PLURAL_MAP[dishLabel] ?? dishLabel;
  return { unitCount, unit, unitExplicit, dishLabel };
}

function isExactOrAliasCatalogFood(label: string, catalog: FoodRecord[]): boolean {
  const clean = label.toLowerCase().trim();
  if (!clean) return false;
  const { exact, alias } = getCatalogIndex(catalog);
  return exact.has(clean) || alias.has(clean);
}

function stripLeadingCatalogQuantity(text: string): string | null {
  const m = text.match(
    /^\s*(?:\d+(?:\.\d+)?|\d+\/\d+)\s*(?:g|gm|gms|gram|grams|kg|kgs|kilogram|kilograms|ml|mls|l|litre|litres|liter|liters|cups?|bowls?|plates?|katoris?|tbsp|tsp)?\s+(.+)$/i
  );
  return m ? m[1].trim() : null;
}

export function parseTextMeal(text: string): ParsedTextItem[] {
  const catalog = loadFoodCatalog();
  let cleaned = text.toLowerCase().trim();
  cleaned = cleaned.replace(
    /^(i\s+had|had|i\s+ate|ate|eating|logged|log|having|drank|i\s+drank)\s+/i,
    ''
  );
  const directCatalogLabel = stripLeadingCatalogQuantity(cleaned) || cleaned;
  const commaChunks = isExactOrAliasCatalogFood(directCatalogLabel, catalog)
    ? [cleaned]
    : cleaned.split(/,|\splus\s|\+\s*/i);
  const finalChunks: string[] = [];

  for (const segment of commaChunks) {
    const trimmedSeg = segment.trim();
    if (!trimmedSeg) continue;
    const preParsed = tokenizeQuantityPrefix(trimmedSeg);
    const strippedSeg = stripLeadingCatalogQuantity(trimmedSeg);
    if (isExactOrAliasCatalogFood(strippedSeg || preParsed.dishLabel, catalog) || isExactOrAliasCatalogFood(preParsed.dishLabel, catalog)) {
      finalChunks.push(trimmedSeg);
    } else {
      for (const sub of trimmedSeg.split(/\sand\s|\swith\s/i)) {
        const s = sub.trim();
        if (s) finalChunks.push(s);
      }
    }
  }

  const items: ParsedTextItem[] = [];
  for (const chunk of finalChunks) {
    const parsed = tokenizeQuantityPrefix(chunk);
    if (!parsed.dishLabel || !/[a-z0-9]/i.test(parsed.dishLabel)) {
      continue;
    }
    items.push({
      dish_label: parsed.dishLabel,
      unit: parsed.unit,
      unit_count: parsed.unitCount,
      unit_explicit: parsed.unitExplicit,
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
      .filter((t) => t.length > 1 && !QUERY_STOPWORDS.has(t))
  );
}

export function resolveFood(query: string, catalog: FoodRecord[] = loadFoodCatalog()): ResolutionMatch {
  const clean = query.toLowerCase().trim();
  if (!clean) {
    return { food: null, resolution_tier: 'unresolved', confidence_score: 0 };
  }

  const { exact, alias } = getCatalogIndex(catalog);
  const exactMatch = exact.get(clean);
  if (exactMatch) {
    return { food: exactMatch, resolution_tier: 'exact', confidence_score: 1.0 };
  }

  const aliasMatch = alias.get(clean);
  if (aliasMatch) {
    return { food: aliasMatch, resolution_tier: 'alias', confidence_score: 0.96 };
  }

  const qTokens = tokenize(clean);
  const queryHasNonVeg = NON_VEG_KEYWORDS.some((kw) => hasKeywordWord(clean, kw));
  let bestFood: FoodRecord | null = null;
  let bestScore = 0;

  for (const f of catalog) {
    const fNonVeg =
      (f.diet_flags || []).includes('non_veg') ||
      NON_VEG_KEYWORDS.some((kw) => hasKeywordWord(`${f.name_en} ${f.aliases.join(' ')}`, kw));
    if (!queryHasNonVeg && fNonVeg) {
      continue;
    }

    const candidates = [f.name_en, ...f.aliases];
    let foodBest = 0;

    for (const cand of candidates) {
      const cLower = cand.toLowerCase();
      if (hasKeywordWord(cLower, clean) || hasKeywordWord(clean, cLower)) {
        const lenRatio = Math.min(clean.length, cLower.length) / Math.max(clean.length, cLower.length);
        if (lenRatio >= 0.55) {
          foodBest = Math.max(foodBest, 0.5 + 0.34 * lenRatio);
        }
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
          const score = 0.5 * jaccard + 0.45 * recall;
          if ((qTokens.size === 1 && jaccard < 0.55) || (qTokens.size <= 2 && jaccard < 0.34)) {
            continue;
          }
          foodBest = Math.max(foodBest, score);
        }
      }
    }

    if (foodBest > bestScore) {
      bestScore = foodBest;
      bestFood = f;
    }
  }

  if (bestFood && bestScore >= 0.52) {
    return {
      food: bestFood,
      resolution_tier: bestScore >= 0.85 ? 'alias' : 'fuzzy',
      confidence_score: Math.round(bestScore * 1000) / 1000,
    };
  }

  return { food: null, resolution_tier: 'unresolved', confidence_score: 0 };
}

/**
 * Tier-2 Ingredient Decomposition: when a composite dish name is missing from foods.json,
 * resolve its detected ingredients against certified IFCT/INDB/USDA rows and average per-100g macros.
 */
export function resolveIngredientsComposite(
  ingredients: string[],
  catalog: FoodRecord[] = loadFoodCatalog()
): { food: FoodRecord | null; matchedNames: string[] } {
  const seenIds = new Set<number>();
  const matched: FoodRecord[] = [];
  for (const ing of ingredients) {
    const clean = String(ing || '').trim();
    if (!clean) continue;
    const res = resolveFood(clean, catalog);
    if (res.food && !seenIds.has(res.food.id)) {
      seenIds.add(res.food.id);
      matched.push(res.food);
    }
  }
  if (matched.length === 0) {
    return { food: null, matchedNames: [] };
  }

  const n = matched.length;
  const avg = (fn: (f: FoodRecord) => number) =>
    round1(matched.reduce((acc, f) => acc + fn(f), 0) / n);
  const sources = Array.from(new Set(matched.map((f) => f.source))).join('/');
  const matchedNames = matched.map((f) => f.name_en);

  return {
    matchedNames,
    food: {
      id: -1,
      source: sources,
      source_code: 'INGREDIENT_COMPOSITE',
      name_en: matchedNames.join(' + '),
      aliases: [],
      food_group: matched[0].food_group,
      density_g_per_ml: Math.round((matched.reduce((a, f) => a + f.density_g_per_ml, 0) / n) * 100) / 100,
      kcal_per_100g: avg((f) => f.kcal_per_100g),
      protein_g: avg((f) => f.protein_g),
      fat_g: avg((f) => f.fat_g),
      carb_g: avg((f) => f.carb_g),
      fibre_g: avg((f) => f.fibre_g),
      micros: {
        sodium_mg: avg((f) => Number(f.micros?.sodium_mg ?? 0)),
        potassium_mg: avg((f) => Number(f.micros?.potassium_mg ?? 0)),
        saturated_fat_g: Math.round((matched.reduce((a, f) => a + Number(f.micros?.saturated_fat_g ?? 0), 0) / n) * 100) / 100,
        free_sugar_g: Math.round((matched.reduce((a, f) => a + Number(f.micros?.free_sugar_g ?? 0), 0) / n) * 100) / 100,
      },
      produce_fraction: Math.round((matched.reduce((a, f) => a + computeProduceFraction(f, f.name_en), 0) / n) * 100) / 100,
      default_unit: matched[0].default_unit,
      pop_grams_per_unit: avg((f) => f.pop_grams_per_unit),
      provenance_note: `Ingredient composite (${matchedNames.join(', ')})`,
    },
  };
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
  if (parsed.unit === 'ml') {
    const density = food?.density_g_per_ml ?? 1.0;
    return Math.max(5.0, round1(parsed.unit_count * density));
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

const STARCHY_TUBER_RE =
  /\b(potato|potatoes|aloo|alu|sweet potato|shakarkand|yam|colocasia|arbi|tapioca|cassava|fries|chips)\b/i;

const NON_PRODUCE_GROUPS = new Set([
  'Beverages',
  'Sweets & Desserts',
  'Condiments',
  'Condiments & Sauces',
  'Fats & Oils',
]);

/**
 * Computes the non-starchy vegetable & whole-fruit fraction (0..1) per WHO (400g) & ICMR-NIN (500g)
 * definitions, explicitly excluding potatoes/starchy tubers, juices, sweets, and condiments.
 */
export function computeProduceFraction(food: FoodRecord | null, dishName = ''): number {
  const nameLower = `${food?.name_en || ''} ${dishName}`.toLowerCase();
  if (STARCHY_TUBER_RE.test(nameLower)) {
    return 0;
  }
  if (!food) {
    if (/\b(salad|spinach|palak|greens|broccoli|cauliflower|cabbage|carrot|tomato|cucumber|bhindi|lauki|gobi|baingan|apple|banana|orange|papaya|guava|mango|pear|berries|watermelon|melon|pomegranate)\b/i.test(nameLower)) {
      return 1.0;
    }
    return 0;
  }
  if (NON_PRODUCE_GROUPS.has(food.food_group)) {
    return 0;
  }
  if (typeof food.produce_fraction === 'number' && Number.isFinite(food.produce_fraction)) {
    return Math.max(0, Math.min(1, food.produce_fraction));
  }
  if (['Fruits', 'Loose Greens & Salads', 'Salads', 'Vegetables'].includes(food.food_group)) {
    return 1.0;
  }
  if (['Vegetables & Curries', 'Vegetables & Soups'].includes(food.food_group)) {
    return 0.55;
  }
  return 0;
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
  potassium_mg: number;
  saturated_fat_g: number;
  free_sugar_g: number;
  produce_g: number;
} {
  const produceFrac = computeProduceFraction(food, dishName);
  const produceG = round1(grams * produceFrac);

  if (food) {
    const ratio = grams / 100.0;
    const sodiumPer100 = Number(food.micros?.sodium_mg ?? 0);
    const potassiumPer100 = Number(food.micros?.potassium_mg ?? 0);
    const satFatPer100 = Number(food.micros?.saturated_fat_g ?? 0);
    const freeSugarPer100 = Number(food.micros?.free_sugar_g ?? 0);
    return {
      kcal: round1(food.kcal_per_100g * ratio * oilMultiplier),
      protein_g: round1(food.protein_g * ratio),
      carbs_g: round1(food.carb_g * ratio),
      fat_g: round1(food.fat_g * ratio * oilMultiplier),
      fiber_g: round1(food.fibre_g * ratio),
      sodium_mg: round1(sodiumPer100 * ratio),
      potassium_mg: round1(potassiumPer100 * ratio),
      saturated_fat_g: Math.round(satFatPer100 * ratio * oilMultiplier * 100) / 100,
      free_sugar_g: Math.round(freeSugarPer100 * ratio * 100) / 100,
      produce_g: produceG,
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
      potassium_mg: 0,
      saturated_fat_g: Math.round(grams * 0.6 * 100) / 100,
      free_sugar_g: 0,
      produce_g: 0,
    };
  }
  return {
    kcal: round1(grams * 1.5 * oilMultiplier),
    protein_g: round1(grams * 0.05),
    carbs_g: round1(grams * 0.2),
    fat_g: round1(grams * 0.03 * oilMultiplier),
    fiber_g: round1(grams * 0.02),
    sodium_mg: 0,
    potassium_mg: 0,
    saturated_fat_g: Math.round(grams * 0.01 * oilMultiplier * 100) / 100,
    free_sugar_g: 0,
    produce_g: produceG,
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
  let totNa = 0;
  let totK = 0;
  let totSatFat = 0;
  let totFreeSugar = 0;
  let totProduce = 0;

  for (const item of meal.items) {
    totKcal += item.kcal_mean;
    totP += item.protein_g;
    totC += item.carbs_g;
    totF += item.fat_g;
    totFib += item.fiber_g;
    totNa += Number(item.sodium_mg ?? 0);
    totK += Number(item.potassium_mg ?? 0);
    totSatFat += Number(item.saturated_fat_g ?? 0);
    totFreeSugar += Number(item.free_sugar_g ?? 0);
    totProduce += Number(item.produce_g ?? 0);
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
  meal.total_sodium_mg = round1(totNa);
  meal.total_potassium_mg = round1(totK);
  meal.total_saturated_fat_g = Math.round(totSatFat * 100) / 100;
  meal.total_free_sugar_g = Math.round(totFreeSugar * 100) / 100;
  meal.total_produce_g = round1(totProduce);
}

const NON_VEG_KEYWORDS = [
  'chicken', 'mutton', 'lamb', 'goat', 'fish', 'prawn', 'prawns', 'shrimp', 'shrimps',
  'crab', 'beef', 'pork', 'meat', 'keema', 'tuna', 'salmon', 'rohu', 'pomfret',
  'hilsa', 'katla', 'surmai', 'duck', 'turkey', 'bacon', 'ham', 'sausage', 'sardine', 'anchovy',
];
const EGG_KEYWORDS = ['egg', 'eggs', 'omelette', 'omelettes', 'bhurji egg', 'anda', 'mayonnaise'];
const DAIRY_KEYWORDS = [
  'paneer', 'milk', 'buttermilk', 'curd', 'yogurt', 'dahi', 'ghee', 'butter',
  'cheese', 'lassi', 'chaas', 'kheer', 'raita', 'cream', 'malai', 'makhani', 'dairy',
  'khoya', 'khoa', 'mawa', 'chena', 'rabri', 'kulfi', 'custard', 'milkshake',
];
const JAIN_AVOID_KEYWORDS = [
  'onion', 'onions', 'pyaz', 'garlic', 'lahsun', 'potato', 'potatoes', 'aloo', 'alu',
  'carrot', 'carrots', 'gajar', 'beetroot', 'radish', 'mooli', 'turnip', 'yam', 'colocasia', 'arbi',
  'ginger', 'mushroom', 'tapioca', 'sweet potato',
];

const NON_MEAL_SWAP_GROUPS = new Set([
  'Beverages',
  'Sweets & Desserts',
  'Condiments',
  'Condiments & Sauces',
  'Fats & Oils',
]);

export function isMealEligibleForSwap(food: FoodRecord): boolean {
  return !NON_MEAL_SWAP_GROUPS.has(food.food_group);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasKeywordWord(hay: string, kw: string): boolean {
  return new RegExp(`\\b${escapeRegex(kw)}\\b`, 'i').test(hay);
}

export function isFoodCompatibleWithDiet(food: FoodRecord, dietType: string, allergies: string[]): boolean {
  const hay = `${food.name_en} ${food.food_group} ${food.aliases.join(' ')}`.toLowerCase();
  const flags = new Set(food.diet_flags || []);
  const foodAllergens = new Set((food.allergen_tags || []).map((a) => a.toLowerCase()));
  const diet = (dietType || 'veg').toLowerCase();

  if (diet === 'veg' || diet === 'vegan' || diet === 'jain') {
    if (flags.has('non_veg') || flags.has('egg')) return false;
    if (NON_VEG_KEYWORDS.some((kw) => hasKeywordWord(hay, kw))) return false;
    if (EGG_KEYWORDS.some((kw) => hasKeywordWord(hay, kw))) return false;
  } else if (diet === 'eggetarian') {
    if (flags.has('non_veg')) return false;
    if (NON_VEG_KEYWORDS.some((kw) => hasKeywordWord(hay, kw))) return false;
  }

  if (diet === 'vegan') {
    if (flags.has('dairy')) return false;
    if (DAIRY_KEYWORDS.some((kw) => hasKeywordWord(hay, kw))) return false;
  }
  if (diet === 'jain') {
    if (flags.has('jain_avoid')) return false;
    if (JAIN_AVOID_KEYWORDS.some((kw) => hasKeywordWord(hay, kw))) return false;
  }

  for (const allergy of allergies) {
    const a = allergy.trim().toLowerCase();
    if (!a) continue;
    if (foodAllergens.has(a)) return false;
    if ((a === 'dairy' || a === 'milk') && (flags.has('dairy') || DAIRY_KEYWORDS.some((kw) => hasKeywordWord(hay, kw)))) {
      return false;
    }
    if ((a === 'egg' || a === 'eggs') && (flags.has('egg') || EGG_KEYWORDS.some((kw) => hasKeywordWord(hay, kw)))) {
      return false;
    }
    if (new RegExp(`\\b${escapeRegex(a)}\\b`, 'i').test(hay)) {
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
  consumedWeeklyProduceG?: number;
  targetWeeklyProduceG?: number;
  dietType: string;
  allergies: string[];
  catalog?: FoodRecord[];
}): {
  gaps: Array<{ nutrient: 'protein' | 'fibre' | 'produce'; deficit_g: number; pct_short: number }>;
  top_swaps: Array<{ name: string; rationale: string }>;
} {
  const catalog = params.catalog ?? loadFoodCatalog();
  const gaps: Array<{ nutrient: 'protein' | 'fibre' | 'produce'; deficit_g: number; pct_short: number }> = [];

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

  if (
    params.targetWeeklyProduceG !== undefined &&
    params.targetWeeklyProduceG > 0 &&
    params.consumedWeeklyProduceG !== undefined
  ) {
    const prodGap = params.targetWeeklyProduceG - params.consumedWeeklyProduceG;
    if (prodGap > 0.15 * params.targetWeeklyProduceG) {
      gaps.push({
        nutrient: 'produce',
        deficit_g: round1(prodGap),
        pct_short: Math.round((prodGap / params.targetWeeklyProduceG) * 100),
      });
    }
  }

  const compatible = catalog.filter(
    (f) =>
      f.kcal_per_100g >= 35 &&
      f.kcal_per_100g <= 450 &&
      isMealEligibleForSwap(f) &&
      isFoodCompatibleWithDiet(f, params.dietType, params.allergies)
  );

  const topSwaps: Array<{ name: string; rationale: string }> = [];
  const seen = new Set<number>();

  const targetNutrients: Array<'protein' | 'fibre' | 'produce'> =
    gaps.length > 0 ? gaps.map((g) => g.nutrient) : ['protein', 'fibre'];

  const rankedByNutrient = targetNutrients.map((nut) =>
    [...compatible]
      .filter((f) => {
        if (nut === 'protein') return f.protein_g >= 6;
        if (nut === 'produce') return computeProduceFraction(f, f.name_en) >= 0.4;
        return f.fibre_g >= 3.5;
      })
      .sort((a, b) => {
        const scoreA =
          nut === 'protein'
            ? a.protein_g
            : nut === 'produce'
              ? computeProduceFraction(a, a.name_en) * 100 + a.fibre_g * 4
              : a.fibre_g;
        const scoreB =
          nut === 'protein'
            ? b.protein_g
            : nut === 'produce'
              ? computeProduceFraction(b, b.name_en) * 100 + b.fibre_g * 4
              : b.fibre_g;
        return scoreB / Math.max(1, b.kcal_per_100g) - scoreA / Math.max(1, a.kcal_per_100g);
      })
  );

  // Interleave round-robin so protein, fibre, and produce deficits each get concrete swaps
  const indices = targetNutrients.map(() => 0);
  while (topSwaps.length < 3) {
    let addedInRound = false;
    for (let t = 0; t < targetNutrients.length && topSwaps.length < 3; t++) {
      const nut = targetNutrients[t];
      const ranked = rankedByNutrient[t];
      while (indices[t] < ranked.length && seen.has(ranked[indices[t]].id)) {
        indices[t] += 1;
      }
      if (indices[t] < ranked.length) {
        const f = ranked[indices[t]];
        indices[t] += 1;
        seen.add(f.id);
        if (nut === 'produce') {
          const pct = Math.round(computeProduceFraction(f, f.name_en) * 100);
          topSwaps.push({
            name: f.name_en,
            rationale: `${pct}% fruits/veg, ${round1(f.fibre_g)}g fiber per 100g (${Math.round(f.kcal_per_100g)} kcal, ${f.source})`,
          });
        } else {
          const val = nut === 'protein' ? f.protein_g : f.fibre_g;
          const label = nut === 'protein' ? 'protein' : 'fiber';
          topSwaps.push({
            name: f.name_en,
            rationale: `${round1(val)}g ${label} per 100g (${Math.round(f.kcal_per_100g)} kcal, ${f.source})`,
          });
        }
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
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
    fat_g: item.fat_g,
    fiber_g: item.fiber_g,
    sodium_mg: item.sodium_mg,
    potassium_mg: round1(Number(item.potassium_mg ?? 0)),
    saturated_fat_g: Math.round(Number(item.saturated_fat_g ?? 0) * 100) / 100,
    free_sugar_g: Math.round(Number(item.free_sugar_g ?? 0) * 100) / 100,
    produce_g: round1(Number(item.produce_g ?? 0)),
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
