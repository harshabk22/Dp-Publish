import crypto from 'node:crypto';
import type { FoodRecord, MealItemRecord, MealQuestion, MealRecord } from '../types.js';
import { searchFoods } from './nutrition.js';
import { round1 } from './bmr.js';

/**
 * Thali-Robust Budget-Pressure Value-of-Information (VoI) Allocator (MESSMATE_SPEC.md §6.3)
 *
 * Invariants enforced:
 * - I3: Max 1 question per meal, max budget_total (default 3) questions per day, reset at 02:00 local time.
 * - I4: All clarification questions are tap-answerable with <= 4 options.
 * - I9: Returns null cleanly when silent; app always works with zero questions answered.
 */
export const DEFAULT_DAILY_QUESTION_BUDGET = 3;
export const V_FLOOR_KCAL = 25.0;
export const EARLY_THRESHOLD_KCAL = 35.0;
export const MIN_V_HISTORY_SAMPLES = 15;

/**
 * Computes the logical budget date using a 02:00 local-time reset boundary (§6.3).
 */
export function getBudgetDate(now: Date = new Date(), offsetMinutes?: number | null): string {
  if (offsetMinutes !== null && offsetMinutes !== undefined && Number.isFinite(offsetMinutes)) {
    const shiftedUtc = new Date(now.getTime() + (offsetMinutes - 120) * 60 * 1000);
    const y = shiftedUtc.getUTCFullYear();
    const m = String(shiftedUtc.getUTCMonth() + 1).padStart(2, '0');
    const d = String(shiftedUtc.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const shifted = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const y = shifted.getFullYear();
  const m = String(shifted.getMonth() + 1).padStart(2, '0');
  const d = String(shifted.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function expectedRemainingMealsToday(slot: MealRecord['meal_slot']): number {
  switch (slot) {
    case 'breakfast':
      return 3;
    case 'lunch':
      return 2;
    case 'snack':
      return 2;
    case 'dinner':
      return 1;
    default:
      return 2;
  }
}

export function computeQuantile(values: number[], q: number): number {
  if (values.length === 0) return EARLY_THRESHOLD_KCAL;
  const sorted = [...values].sort((a, b) => a - b);
  const clampedQ = Math.max(0, Math.min(1, q));
  const idx = clampedQ * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

const COUNTABLE_UNITS = new Set([
  'slice_piece',
  'piece',
  'slice',
  'small_bowl',
  'standard_bowl',
  'entree_bowl',
  'cup_mug',
  'tablespoon',
  'teaspoon',
]);

const OILY_KEYWORDS = [
  'dal',
  'paneer',
  'curry',
  'sabzi',
  'masala',
  'korma',
  'rajma',
  'chole',
  'biryani',
  'paratha',
  'butter',
  'makhani',
  'gravy',
];

function buildTapQuestion(
  mealId: string,
  item: MealItemRecord,
  budgetRemaining: number,
  thresholdUsed: number | null,
  catalog: FoodRecord[]
): MealQuestion {
  const now = new Date().toISOString();

  // Priority 1: Dish disambiguation when VLM confidence is low / unresolved
  if (item.dish_uncertain) {
    const candidates = searchFoods(item.dish_label_raw || item.dish_name, 4, catalog);
    const uniqueLabels = new Set<string>();
    const options: Array<{ label: string; value: string }> = [];
    for (const c of candidates) {
      const key = c.name_en.toLowerCase();
      if (!uniqueLabels.has(key)) {
        uniqueLabels.add(key);
        options.push({ label: c.name_en, value: c.name_en });
      }
      if (options.length >= 4) break;
    }
    if (options.length >= 2) {
      return {
        id: crypto.randomUUID(),
        meal_id: mealId,
        meal_item_id: item.id,
        question_type: 'dish_disambiguation',
        prompt: `Which dish is closer to the "${item.dish_label_raw}"?`,
        options,
        ask_value: round1(item.kcal_sd),
        threshold_used: thresholdUsed !== null ? round1(thresholdUsed) : null,
        budget_remaining: budgetRemaining,
        policy_name: 'allocator',
        asked_at: now,
        answered_at: null,
        answer: null,
        skipped: false,
      };
    }
  }

  // Priority 2: Unit count question (highest yield per §6.3)
  if (item.unit === 'slice_piece' || item.unit === 'piece' || item.unit === 'slice') {
    const dishLabel = item.dish_name.toLowerCase();
    return {
      id: crypto.randomUUID(),
      meal_id: mealId,
      meal_item_id: item.id,
      question_type: 'unit_count',
      prompt: `How many pieces of ${dishLabel} did you have?`,
      options: [
        { label: '1', value: '1' },
        { label: '2', value: '2' },
        { label: '3', value: '3' },
        { label: '4+', value: '4' },
      ],
      ask_value: round1(item.kcal_sd),
      threshold_used: thresholdUsed !== null ? round1(thresholdUsed) : null,
      budget_remaining: budgetRemaining,
      policy_name: 'allocator',
      asked_at: now,
      answered_at: null,
      answer: null,
      skipped: false,
    };
  }

  // Priority 3: Oil richness for curries / gravies / dals (hidden 9 kcal/g variance)
  const lowerDish = `${item.dish_name} ${item.dish_label_raw}`.toLowerCase();
  if (OILY_KEYWORDS.some((kw) => lowerDish.includes(kw))) {
    return {
      id: crypto.randomUUID(),
      meal_id: mealId,
      meal_item_id: item.id,
      question_type: 'oil_level',
      prompt: `How rich or oily did the ${item.dish_name.toLowerCase()} look?`,
      options: [
        { label: 'Light / Home-style', value: 'light' },
        { label: 'Normal', value: 'normal' },
        { label: 'Rich / Buttered', value: 'rich' },
      ],
      ask_value: round1(item.kcal_sd),
      threshold_used: thresholdUsed !== null ? round1(thresholdUsed) : null,
      budget_remaining: budgetRemaining,
      policy_name: 'allocator',
      asked_at: now,
      answered_at: null,
      answer: null,
      skipped: false,
    };
  }

  // Priority 4: Bowl / cup serving count (tap-only 4 options)
  if (COUNTABLE_UNITS.has(item.unit)) {
    const unitLabel = item.unit.replace(/_/g, ' ');
    return {
      id: crypto.randomUUID(),
      meal_id: mealId,
      meal_item_id: item.id,
      question_type: 'unit_count',
      prompt: `How much ${item.dish_name.toLowerCase()} (${unitLabel}) was served?`,
      options: [
        { label: '½', value: '0.5' },
        { label: '1', value: '1' },
        { label: '1½', value: '1.5' },
        { label: '2+', value: '2' },
      ],
      ask_value: round1(item.kcal_sd),
      threshold_used: thresholdUsed !== null ? round1(thresholdUsed) : null,
      budget_remaining: budgetRemaining,
      policy_name: 'allocator',
      asked_at: now,
      answered_at: null,
      answer: null,
      skipped: false,
    };
  }

  return {
    id: crypto.randomUUID(),
    meal_id: mealId,
    meal_item_id: item.id,
    question_type: 'oil_level',
    prompt: `How rich or oily was the ${item.dish_name.toLowerCase()}?`,
    options: [
      { label: 'Light / Home-style', value: 'light' },
      { label: 'Normal', value: 'normal' },
      { label: 'Rich / Buttered', value: 'rich' },
    ],
    ask_value: round1(item.kcal_sd),
    threshold_used: thresholdUsed !== null ? round1(thresholdUsed) : null,
    budget_remaining: budgetRemaining,
    policy_name: 'allocator',
    asked_at: now,
    answered_at: null,
    answer: null,
    skipped: false,
  };
}

export function allocateMealQuestion(params: {
  mealId: string;
  mealSlot: MealRecord['meal_slot'];
  items: MealItemRecord[];
  budgetTotal: number;
  budgetUsed: number;
  vHistory: number[];
  catalog: FoodRecord[];
}): { question: MealQuestion | null; bestAskValue: number } {
  const remaining = Math.max(0, params.budgetTotal - params.budgetUsed);

  // Update ask_value = sd_kcal on every item (Thali-Robust Formulation §6.3)
  for (const item of params.items) {
    item.ask_value = round1(item.kcal_sd);
  }

  const askable = params.items.filter(
    (it) => !it.is_scale_verified && !it.is_refill && it.portion_source !== 'user'
  );
  if (askable.length === 0) {
    return { question: null, bestAskValue: 0 };
  }

  // Rank by direct calorie uncertainty sd_kcal (giving uncertain dish identification priority tie-break)
  const best = askable.reduce((a, b) => {
    const scoreA = a.kcal_sd + (a.dish_uncertain ? 10 : 0);
    const scoreB = b.kcal_sd + (b.dish_uncertain ? 10 : 0);
    return scoreB > scoreA ? b : a;
  });

  const bestV = round1(best.kcal_sd);
  if (remaining <= 0 || bestV < V_FLOOR_KCAL) {
    return { question: null, bestAskValue: bestV };
  }

  const mealsRemaining = Math.max(expectedRemainingMealsToday(params.mealSlot), 1);
  const pressure = remaining / mealsRemaining;

  // Cold-start fix: when budget pressure >= 1.0, ask top item directly
  if (pressure >= 1.0) {
    return {
      question: buildTapQuestion(params.mealId, best, remaining - 1, null, params.catalog),
      bestAskValue: bestV,
    };
  }

  const threshold =
    params.vHistory.length < MIN_V_HISTORY_SAMPLES
      ? EARLY_THRESHOLD_KCAL
      : computeQuantile(params.vHistory, 1.0 - pressure);

  if (bestV >= threshold) {
    return {
      question: buildTapQuestion(params.mealId, best, remaining - 1, threshold, params.catalog),
      bestAskValue: bestV,
    };
  }

  return { question: null, bestAskValue: bestV };
}
