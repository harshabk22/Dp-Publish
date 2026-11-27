import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import type {
  FoodRecord,
  MealItemRecord,
  MealRecord,
  UserRecord,
  VesselRecord,
  VesselTopology,
} from '../types.js';
import {
  calculateBmr,
  calculateMifflinStJeorFloor,
  CARDIOMETABOLIC_GUIDELINES,
  DISCLAIMER_TEXT,
  effectiveAnthropometrics,
  getCardiometabolicTargets,
  getUserDailyTargets,
  round1,
  validateSafeTargetKcal,
} from '../domain/bmr.js';
import {
  calculateSurfaceAreaCm2,
  calculateTheoreticalVolumeMl,
  DEFAULT_DEPTH_RATIOS,
  generateCalibrationCardPdf,
  solveDepthCmForCapacity,
  VALID_TOPOLOGIES,
} from '../domain/vessel.js';
import {
  calibrateConformalBounds,
  computeMacrosForFood,
  computeProduceFraction,
  computeWeeklyNutrientSwaps,
  estimatePortionGrams,
  formatMealItemResponse,
  getFoodById,
  isFoodCompatibleWithDiet,
  isMealEligibleForSwap,
  loadFoodCatalog,
  parseTextMeal,
  recalculateMealTotals,
  resolveFood,
  resolveIngredientsComposite,
  searchFoods,
} from '../domain/nutrition.js';
import {
  getPopulationPrior,
  inferPortionDistribution,
  isVolumeUnit,
  updateUnitPrior,
} from '../domain/priors.js';
import { allocateMealQuestion, getBudgetDate } from '../domain/allocator.js';
import { extractLocalDate, SqliteStore, store as defaultStore } from '../store/sqliteStore.js';
import { detectImageMimeFromBytes } from '../domain/media.js';
import { isGeminiConfigured } from '../services/geminiClient.js';
import { analyzeMealImage, calibrateVesselPhoto } from '../services/vision.js';
import { generateCopilotReply } from '../services/copilot.js';
import { lookupUsdaFdcFood } from '../services/usdaClient.js';

function getJwtSecret(store: SqliteStore = defaultStore): string {
  const configured = process.env.SECRET_KEY?.trim();
  if (configured) return configured;
  return store.getOrCreateSetting('jwt_secret', () => crypto.randomBytes(32).toString('hex'));
}
const ALLOWED_IMAGE_MIME_RE = /^image\/(jpeg|jpg|png|webp|heic|heif)$/i;
const ALLOWED_IMAGE_EXT_RE = /\.(jpe?g|png|webp|heic|heif)$/i;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || '').trim();
    const extOk = ALLOWED_IMAGE_EXT_RE.test(String(file.originalname || '').trim());
    if (!ALLOWED_IMAGE_MIME_RE.test(mime) && !(mime === 'application/octet-stream' && extOk)) {
      cb(new Error('INVALID_IMAGE_MIME: Please upload a valid image file (JPEG, PNG, WebP, or HEIC).'));
      return;
    }
    cb(null, true);
  },
});

export function parseIsoWeekDateRange(isoWeek: string): { startDate: string; endDate: string } | null {
  const match = String(isoWeek || '')
    .trim()
    .match(/^(\d{4})-W(\d{2})$/i);
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(week) || week < 1 || week > 53) {
    return null;
  }
  // ISO 8601: Week 1 is the week with Jan 4th in it; Monday is day 1
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7; // 1 (Mon) .. 7 (Sun)
  const week1Monday = new Date(Date.UTC(year, 0, 4 - (jan4Day - 1)));
  const startUtc = new Date(week1Monday.getTime() + (week - 1) * 7 * 86400 * 1000);
  const endUtc = new Date(startUtc.getTime() + 6 * 86400 * 1000);
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  return { startDate: fmt(startUtc), endDate: fmt(endUtc) };
}

interface AuthedRequest extends Request {
  user?: UserRecord;
}

function paramStr(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export function signAccessToken(userId: string, store: SqliteStore = defaultStore): string {
  return jwt.sign({ sub: userId }, getJwtSecret(store), { expiresIn: '7d' });
}

export function verifyAccessToken(authHeader?: string, store: SqliteStore = defaultStore): UserRecord | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    const payload = jwt.verify(token, getJwtSecret(store)) as { sub?: string };
    if (!payload.sub) return null;
    return store.getUserById(payload.sub);
  } catch {
    return null;
  }
}

function makeRequireAuth(store: SqliteStore) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const user = verifyAccessToken(req.headers.authorization, store);
    if (!user) {
      res.status(401).json({ detail: 'Not authenticated' });
      return;
    }
    req.user = user;
    next();
  };
}

const ALLOWED_CONSENT_PURPOSES = new Set(['core_logging', 'model_improvement', 'research_dataset']);

function parseCapturedOffsetMinutes(isoStr?: string | null): number | null {
  if (!isoStr) return null;
  const trimmed = isoStr.trim();
  if (/Z$/i.test(trimmed)) return 0;
  const match = trimmed.match(/([+-])(\d{2}):?(\d{2})$/);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const hh = Number(match[2]);
  const mm = Number(match[3]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh > 14 || mm > 59) return null;
  return sign * (hh * 60 + mm);
}

function parseValidatedDateParam(raw: unknown): { ok: true; dateStr: string } | { ok: false } {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, dateStr: extractLocalDate(null) };
  }
  const s = String(raw).trim();
  const match = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return { ok: false };
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return { ok: false };
  }
  return { ok: true, dateStr: s };
}

function requireCoreLoggingConsent(store: SqliteStore, userId: string, res: Response): boolean {
  if (!store.hasActiveConsent(userId, 'core_logging')) {
    res.status(403).json({
      detail: 'Core meal logging consent is disabled. Enable it under Profile -> Privacy & Data to log entries.',
    });
    return false;
  }
  return true;
}

export function getCalibratedVesselVolumeForDish(
  vessel: Pick<VesselRecord, 'calibration_status' | 'shape_topology' | 'capacity_ml'> | null | undefined,
  dishArchetype: string
): number | null {
  if (!vessel || vessel.calibration_status !== 'calibrated' || !(vessel.capacity_ml > 0)) {
    return null;
  }
  const arch = String(dishArchetype || '').toLowerCase();
  if (vessel.shape_topology === 'shallow_plate' || vessel.shape_topology === 'multi_compartment_thali') {
    return null;
  }
  if (vessel.shape_topology === 'cylindrical') {
    return arch === 'cup_mug' || arch === 'cup_glass' ? vessel.capacity_ml : null;
  }
  if (['small_bowl', 'standard_bowl', 'entree_bowl', 'large_bowl'].includes(arch)) {
    return vessel.capacity_ml;
  }
  return null;
}

function finalizeAndPersistMeal(
  meal: MealRecord,
  store: SqliteStore,
  offsetMinutes: number | null
): void {
  const conformal = store.getConformalCalibrationForUser(meal.user_id);
  recalculateMealTotals(meal, conformal.qHat);

  const budgetDate = getBudgetDate(new Date(), offsetMinutes);
  const budget = store.getOrCreateDailyBudget(meal.user_id, budgetDate);
  const vHistory = store.getAskValueHistory(meal.user_id);
  const alloc = allocateMealQuestion({
    mealId: meal.id,
    mealSlot: meal.meal_slot,
    items: meal.items,
    budgetTotal: budget.budget_total,
    budgetUsed: budget.budget_used,
    vHistory,
    catalog: loadFoodCatalog(),
  });
  if (alloc.question) {
    meal.question = alloc.question;
    store.incrementDailyBudgetUsed(meal.user_id, budgetDate);
    store.logEvent(meal.user_id, 'question_shown', {
      meal_id: meal.id,
      question_type: alloc.question.question_type,
      ask_value: alloc.question.ask_value,
    });
  }

  store.saveMeal(meal);
  store.recordSnapshot(meal);
}

function formatMealDetail(meal: MealRecord, store: SqliteStore = defaultStore) {
  const activeQuestion =
    meal.question && !meal.question.answered_at && !meal.question.skipped
      ? meal.question
      : null;
  const budgetDate = getBudgetDate(new Date(), parseCapturedOffsetMinutes(meal.captured_at));
  const budget = store.getOrCreateDailyBudget(meal.user_id, budgetDate);

  return {
    meal_id: meal.id,
    id: meal.id,
    meal_slot: meal.meal_slot,
    context: meal.context,
    source: meal.source,
    status: meal.status,
    plate_type: meal.plate_type,
    captured_at: meal.captured_at,
    local_date: meal.local_date,
    image_url: meal.image_key ? `/media/meals/${meal.image_key}` : null,
    vessel_id: meal.vessel_id,
    items: meal.items.map(formatMealItemResponse),
    total: {
      kcal_mean: meal.kcal_mean,
      kcal_sd: meal.kcal_sd,
      kcal_p10: meal.kcal_p10,
      kcal_p90: meal.kcal_p90,
      protein_g: meal.total_protein_g,
      carbs_g: meal.total_carbs_g,
      fat_g: meal.total_fat_g,
      fiber_g: meal.total_fiber_g,
      sodium_mg: round1(meal.total_sodium_mg ?? 0),
      potassium_mg: round1(meal.total_potassium_mg ?? 0),
      saturated_fat_g: Math.round(Number(meal.total_saturated_fat_g ?? 0) * 100) / 100,
      free_sugar_g: Math.round(Number(meal.total_free_sugar_g ?? 0) * 100) / 100,
      produce_g: round1(meal.total_produce_g ?? 0),
    },
    question: activeQuestion,
    budget: {
      total: budget.budget_total,
      used: budget.budget_used,
    },
  };
}

function computeDailyBudgetData(user: UserRecord, dateStr: string, store: SqliteStore = defaultStore) {
  const meals = store.getMealsByDate(user.id, dateStr);
  const targets = getUserDailyTargets(user.profile);
  const anthro = effectiveAnthropometrics(user.profile);
  const guard = calculateMifflinStJeorFloor({
    weightKg: anthro.weightKg,
    heightCm: anthro.heightCm,
    ageYears: anthro.ageYears,
    gender: anthro.sex,
    rawTargetKcal: targets.target_kcal,
  });

  let consumedKcal = 0;
  let varKcal = 0;
  let pro = 0;
  let carb = 0;
  let fat = 0;
  let fiber = 0;
  let sodiumMg = 0;
  let potassiumMg = 0;
  let satFatG = 0;
  let freeSugarG = 0;
  let produceG = 0;

  for (const m of meals) {
    consumedKcal += m.kcal_mean;
    varKcal += m.kcal_sd * m.kcal_sd;
    pro += m.total_protein_g;
    carb += m.total_carbs_g;
    fat += m.total_fat_g;
    fiber += m.total_fiber_g;
    sodiumMg += Number(m.total_sodium_mg ?? m.items.reduce((s, it) => s + Number(it.sodium_mg ?? 0), 0));
    potassiumMg += Number(m.total_potassium_mg ?? m.items.reduce((s, it) => s + Number(it.potassium_mg ?? 0), 0));
    satFatG += Number(m.total_saturated_fat_g ?? m.items.reduce((s, it) => s + Number(it.saturated_fat_g ?? 0), 0));
    freeSugarG += Number(m.total_free_sugar_g ?? m.items.reduce((s, it) => s + Number(it.free_sugar_g ?? 0), 0));
    produceG += Number(m.total_produce_g ?? m.items.reduce((s, it) => s + Number(it.produce_g ?? 0), 0));
  }

  const sd = meals.length > 0 ? round1(Math.sqrt(varKcal)) : 0;
  const conformal = store.getConformalCalibrationForUser(user.id);
  const bounds = calibrateConformalBounds(consumedKcal, sd, conformal.qHat);
  const effectiveTarget = guard.effective_target_kcal;
  const cardioTargets = getCardiometabolicTargets(effectiveTarget);
  const remainingKcal = Math.max(0, round1(effectiveTarget - consumedKcal));
  const progressPct =
    effectiveTarget > 0 ? round1(Math.min(100, (consumedKcal / effectiveTarget) * 100)) : 0;

  const userVessels = user.is_demo
    ? store.seedVesselsIfEmpty(user.id, true)
    : store.getVessels(user.id);
  const calibratedVessel = userVessels.find((v) => v.calibration_status === 'calibrated') ?? null;

  return {
    date: dateStr,
    consumed_kcal: round1(consumedKcal),
    target_kcal: effectiveTarget,
    remaining_kcal: remainingKcal,
    circular_progress_pct: progressPct,
    honest_range: {
      p10: bounds.kcal_p10,
      p90: bounds.kcal_p90,
      mean: round1(consumedKcal),
      sd,
    },
    bmr_floor_callout: guard.callout_text,
    safe_floor_kcal: guard.bmr_floor_kcal,
    floor_met: consumedKcal >= guard.bmr_floor_kcal,
    active_vessel: calibratedVessel
      ? {
          id: calibratedVessel.id,
          name: calibratedVessel.name,
          code: calibratedVessel.code,
          capacity_ml: calibratedVessel.capacity_ml,
          status: calibratedVessel.calibration_status,
          match_pct: Math.round((calibratedVessel.confidence_score || 0) * 100),
        }
      : null,
    macro_breakdown: {
      protein_consumed_g: round1(pro),
      protein_target_g: targets.target_protein_g,
      carbs_consumed_g: round1(carb),
      carbs_target_g: targets.target_carb_g,
      fat_consumed_g: round1(fat),
      fat_target_g: targets.target_fat_g,
      fiber_consumed_g: round1(fiber),
      fiber_target_g: targets.target_fiber_g,
    },
    health_metrics: {
      sodium_mg: round1(sodiumMg),
      sodium_max_mg: cardioTargets.sodium_max_mg,
      potassium_mg: round1(potassiumMg),
      potassium_target_mg: cardioTargets.potassium_target_mg,
      saturated_fat_g: Math.round(satFatG * 100) / 100,
      saturated_fat_max_g: cardioTargets.saturated_fat_max_g,
      saturated_fat_icmr_g: cardioTargets.saturated_fat_icmr_g,
      free_sugar_g: Math.round(freeSugarG * 100) / 100,
      free_sugar_max_g: cardioTargets.free_sugar_max_g,
      free_sugar_ideal_g: cardioTargets.free_sugar_ideal_g,
      produce_g: round1(produceG),
      produce_target_g: cardioTargets.produce_target_g,
      produce_icmr_g: cardioTargets.produce_icmr_g,
      sodium_note: 'Recipe estimate — actual sodium varies with added cooking salt.',
    },
    gentle_mode_enabled: true,
    disclaimer: DISCLAIMER_TEXT,
  };
}

function buildMealItemFromPerception(
  params: {
    userId: string;
    mealId: string;
    labelRaw: string;
    unit: string;
    unitCount: number;
    context: MealRecord['context'];
    vlmGrams?: number | null;
    calibratedVesselMl?: number | null;
    portionSourceOverride?: string;
    isRefill?: boolean;
    confidence?: number;
    occlusion?: 'none' | 'partial' | 'heavy';
    ingredientGuess?: string[];
    preResolvedFood?: FoodRecord | null;
  },
  store: SqliteStore = defaultStore
): MealItemRecord {
  const match = resolveFood(params.labelRaw);
  let food: FoodRecord | null = match.food;
  let resolutionTier = match.resolution_tier;
  let provenanceCitation = food ? `${food.source} ${food.source_code}` : 'Unverified proximate estimate (not in IFCT/USDA)';
  let reasonSuffix = food ? `${food.source} table match (${resolutionTier})` : 'Unverified proximate estimate';

  if (!food && params.preResolvedFood) {
    food = params.preResolvedFood;
    resolutionTier = 'fuzzy';
    provenanceCitation = `${food.source} ${food.source_code}`;
    reasonSuffix = `${food.source} external lookup`;
  } else if (!food && params.ingredientGuess && params.ingredientGuess.length > 0) {
    const comp = resolveIngredientsComposite(params.ingredientGuess);
    if (comp.food) {
      food = comp.food;
      resolutionTier = 'fuzzy';
      provenanceCitation = `Ingredient composite (${comp.matchedNames.join(', ')})`;
      reasonSuffix = `Ingredient match (${comp.matchedNames.slice(0, 3).join(', ')})`;
    }
  }

  const rhoDish = food?.density_g_per_ml ?? 0.95;
  const prior =
    params.context !== 'commercial' ? store.getUnitPrior(params.userId, params.unit, params.context) : null;

  const dist = inferPortionDistribution({
    unit: params.unit,
    unitCount: params.unitCount,
    rhoDish,
    prior,
    context: params.context,
    vlmGrams: params.vlmGrams,
    popGramsPerUnit: food?.pop_grams_per_unit,
    calibratedVesselMl: params.calibratedVesselMl,
  });

  const grams = Math.max(5.0, round1(dist.grams_mean));
  const macros = computeMacrosForFood(params.labelRaw, grams, food, 1.0);
  const kcalPerG = grams > 0 ? macros.kcal / grams : 1.2;
  const kcalSd = round1(dist.grams_sd * kcalPerG);
  const portionSource = params.portionSourceOverride ?? dist.portion_source;

  let reason = reasonSuffix;
  if (params.calibratedVesselMl && isVolumeUnit(params.unit)) {
    reason = `Calibrated vessel (${Math.round(params.calibratedVesselMl)} ml) + ${food?.source ?? 'density'} lookup`;
  } else if (prior && prior.n_obs > 0 && params.context !== 'commercial') {
    reason = `Personal ${params.unit.replace(/_/g, ' ')} prior (${prior.n_obs} obs) + ${food?.source ?? 'lookup'}`;
  }

  return {
    id: crypto.randomUUID(),
    meal_id: params.mealId,
    food_id: food && food.id > 0 ? food.id : null,
    dish_label_raw: params.labelRaw,
    dish_name: food && food.id > 0 ? food.name_en : params.labelRaw,
    resolution_tier: resolutionTier,
    unit: params.unit,
    unit_count: params.unitCount,
    grams_mean: grams,
    grams_sd: dist.grams_sd,
    mu_log: dist.mu_log,
    sigma2_log: dist.sigma2_log,
    kcal_mean: macros.kcal,
    kcal_sd: kcalSd,
    protein_g: macros.protein_g,
    carbs_g: macros.carbs_g,
    fat_g: macros.fat_g,
    fiber_g: macros.fiber_g,
    sodium_mg: macros.sodium_mg,
    potassium_mg: macros.potassium_mg,
    saturated_fat_g: macros.saturated_fat_g,
    free_sugar_g: macros.free_sugar_g,
    produce_g: macros.produce_g,
    oil_multiplier: 1.0,
    portion_source: portionSource,
    ask_value: kcalSd,
    is_refill: Boolean(params.isRefill),
    is_scale_verified: portionSource === 'user_scale',
    vlm_grams_raw: params.vlmGrams && params.vlmGrams > 0 ? round1(params.vlmGrams) : grams,
    occlusion: params.occlusion ?? 'none',
    ingredient_guess: params.ingredientGuess ?? [],
    reason,
    dish_uncertain: resolutionTier === 'unresolved' || (params.confidence ?? 1) < 0.65,
    provenance_citation: provenanceCitation,
  };
}

function updateItemWeight(
  item: MealItemRecord,
  newGrams: number,
  portionSource: string,
  isScaleVerified = false,
  prevOilMultiplier = item.oil_multiplier,
  resolvedFoodOverride?: FoodRecord | null
): void {
  const grams = Math.max(5.0, round1(newGrams));
  const food = resolvedFoodOverride !== undefined ? resolvedFoodOverride : getFoodById(item.food_id);
  let macros: ReturnType<typeof computeMacrosForFood>;
  if (resolvedFoodOverride === undefined && !food && item.resolution_tier !== 'unresolved' && item.grams_mean > 0) {
    const scale = grams / item.grams_mean;
    const oilScale = prevOilMultiplier > 0 ? item.oil_multiplier / prevOilMultiplier : 1.0;
    macros = {
      kcal: round1(item.kcal_mean * scale * oilScale),
      protein_g: round1(item.protein_g * scale),
      carbs_g: round1(item.carbs_g * scale),
      fat_g: round1(item.fat_g * scale * oilScale),
      fiber_g: round1(item.fiber_g * scale),
      sodium_mg: round1(item.sodium_mg * scale),
      potassium_mg: round1(Number(item.potassium_mg ?? 0) * scale),
      saturated_fat_g: Math.round(Number(item.saturated_fat_g ?? 0) * scale * oilScale * 100) / 100,
      free_sugar_g: Math.round(Number(item.free_sugar_g ?? 0) * scale * 100) / 100,
      produce_g: round1(Number(item.produce_g ?? 0) * scale),
    };
  } else {
    macros = computeMacrosForFood(item.dish_name, grams, food, item.oil_multiplier);
  }
  const s2 = isScaleVerified ? 0.001 : portionSource === 'user' || portionSource === 'user_stepper' ? 0.012 : 0.03;
  const mu = Math.log(grams) - s2 / 2;
  const gramsSd = Math.max(2.0, round1(grams * Math.sqrt(Math.exp(s2) - 1)));
  const kcalPerG = grams > 0 ? macros.kcal / grams : 1.2;

  item.grams_mean = grams;
  item.grams_sd = gramsSd;
  item.mu_log = mu;
  item.sigma2_log = s2;
  item.kcal_mean = macros.kcal;
  item.kcal_sd = round1(gramsSd * kcalPerG);
  item.ask_value = item.kcal_sd;
  item.protein_g = macros.protein_g;
  item.carbs_g = macros.carbs_g;
  item.fat_g = macros.fat_g;
  item.fiber_g = macros.fiber_g;
  item.sodium_mg = macros.sodium_mg;
  item.potassium_mg = macros.potassium_mg;
  item.saturated_fat_g = macros.saturated_fat_g;
  item.free_sugar_g = macros.free_sugar_g;
  item.produce_g = macros.produce_g;
  item.portion_source = portionSource;
  item.is_scale_verified = Boolean(isScaleVerified);
}

/**
 * Applies the exact §6.2 Context-Gated Conjugate Normal-Normal Bayesian Prior Update
 * with 2.8-sigma outlier gate, 3-strike reset, and Home/Away commercial freeze gate.
 */
function applyBayesianPriorObservation(
  params: {
    userId: string;
    item: MealItemRecord;
    context: MealRecord['context'];
    observedGrams: number;
    unitCount: number | null;
    triggeredBy: string | null;
  },
  store: SqliteStore = defaultStore
): void {
  // Asymmetric Dining Gate (§6.1.2): Never update personal priors on commercial / dining-out meals
  if (params.context === 'commercial') return;
  if (!params.item.unit || params.item.unit === 'g' || params.item.unit === 'ml' || params.item.unit === 'none') return;

  const food = getFoodById(params.item.food_id);
  const rhoDish = food?.density_g_per_ml ?? 0.95;
  const existing = store.getUnitPrior(params.userId, params.item.unit, params.context);
  const pop = getPopulationPrior(params.item.unit, food?.pop_grams_per_unit);

  const priorMu = existing ? existing.mu_log : pop.mu_log;
  const priorS2 = existing ? existing.sigma2_log : pop.sigma2_log;
  const prevRejects = existing ? existing.consecutive_rejects : 0;
  const prevObs = existing ? existing.n_obs : 0;

  const result = updateUnitPrior({
    priorMu,
    priorS2,
    gObs: params.observedGrams,
    nUser: params.unitCount,
    rhoDish,
    isHome: true,
    isVolume: isVolumeUnit(params.item.unit),
    consecutiveRejects: prevRejects,
  });

  if (result.updated || result.rejected) {
    store.upsertUnitPrior(
      {
        user_id: params.userId,
        unit: params.item.unit,
        context: params.context,
        mu_log: result.mu_log,
        sigma2_log: result.sigma2_log,
        n_obs: result.updated ? prevObs + 1 : prevObs,
        consecutive_rejects: result.consecutive_rejects,
        updated_at: new Date().toISOString(),
      },
      params.triggeredBy
    );
  }
}

function getProfilePayload(user: UserRecord) {
  const p = user.profile;
  const bmr = calculateBmr(p.birth_year, p.sex, p.weight_kg, p.height_cm);
  const targets = getUserDailyTargets(p);
  return {
    ...p,
    email: user.email,
    is_demo: user.is_demo,
    bmr,
    clamped_target_kcal: targets.target_kcal,
    effective_target_kcal: targets.target_kcal,
  };
}

/**
 * Dynamically ranks diet- and allergy-safe dinner suggestions from the certified
 * IFCT/INDB food catalog to fill remaining protein and fiber deficits.
 */
function suggestDynamicDinnerSwaps(params: {
  diet: string;
  allergies: string[];
  proDeficit: number;
  fibDeficit: number;
  calsLeft: number;
}) {
  const catalog = loadFoodCatalog();
  const eligible = catalog.filter(
    (f) =>
      f.kcal_per_100g >= 45 &&
      f.kcal_per_100g <= 360 &&
      f.fat_g <= 30 &&
      (f.protein_g >= 3 || f.fibre_g >= 2) &&
      isMealEligibleForSwap(f) &&
      isFoodCompatibleWithDiet(f, params.diet, params.allergies)
  );

  const prioritizeProtein = params.proDeficit >= params.fibDeficit * 1.5;
  const densityScore = (f: FoodRecord) => {
    const kcal = Math.max(1, f.kcal_per_100g);
    return prioritizeProtein ? f.protein_g / kcal : (f.protein_g + f.fibre_g * 1.5) / kcal;
  };

  const candidates = eligible
    .map((f) => {
      const servingGrams = f.pop_grams_per_unit >= 40 ? Math.min(250, f.pop_grams_per_unit) : 150;
      const macros = computeMacrosForFood(f.name_en, servingGrams, f);
      return { food: f, servingGrams, macros, score: densityScore(f) };
    })
    .sort((a, b) => b.score - a.score);

  const budgetCap = Math.max(450, params.calsLeft + 100);
  const withinBudget = candidates.filter((c) => c.macros.kcal <= budgetCap);
  const chosen = (withinBudget.length > 0 ? withinBudget : candidates).slice(0, 3);

  return chosen.map(({ food: f, servingGrams, macros }) => ({
    name: f.name_en,
    calories: macros.kcal,
    protein_g: macros.protein_g,
    fiber_g: macros.fiber_g,
    rationale: `${round1(f.protein_g)}g protein, ${round1(f.fibre_g)}g fiber per 100g (${f.source} ${f.source_code})`,
    one_tap_payload: {
      dish_name: f.name_en,
      meal_slot: 'dinner',
      estimated_kcal: macros.kcal,
      protein_g: macros.protein_g,
      carbs_g: macros.carbs_g,
      fat_g: macros.fat_g,
      fiber_g: macros.fiber_g,
      recipe_summary: `${Math.round(servingGrams)}g ${f.name_en}`,
    },
  }));
}

export function createApiRouter(store: SqliteStore = defaultStore): express.Router {
  const router = express.Router();
  const requireStoreAuth = makeRequireAuth(store);

  // ---- Health ----
  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'messmate-api',
      runtime: 'node-express',
      storage: 'sqlite',
      gemini_configured: isGeminiConfigured(),
      demo_enabled: process.env.ENABLE_DEMO_MODE === '1',
    });
  });

  // ---- Public calibration card PDF (opened directly via <a href>) ----
  router.get('/vessels/calibration-card.pdf', (_req, res) => {
    const pdf = generateCalibrationCardPdf();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="messmate_a4_calibration_target.pdf"');
    res.send(pdf);
  });

  // ---- Auth ----
  const handleDemoToken = (_req: Request, res: Response) => {
    if (process.env.ENABLE_DEMO_MODE !== '1') {
      res.status(404).json({ detail: 'Demo mode is disabled.' });
      return;
    }
    const demoUser = store.getOrCreateDemoUser();
    const token = signAccessToken(demoUser.id, store);
    res.json({
      access_token: token,
      token_type: 'bearer',
      user_id: demoUser.id,
      is_demo: true,
    });
  };
  router.get('/auth/demo-token', handleDemoToken);
  router.post('/auth/demo-token', handleDemoToken);

  router.post('/auth/register', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const birthYear = Number(req.body?.birth_year);
    const sexRaw = String(req.body?.sex || 'male').toLowerCase();
    const sex: 'male' | 'female' | 'other' =
      sexRaw === 'female' ? 'female' : sexRaw === 'other' ? 'other' : 'male';
    const currentYear = new Date().getUTCFullYear();

    if (!email || !email.includes('@')) {
      res.status(400).json({ detail: 'Valid email address is required.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ detail: 'Password must be at least 6 characters.' });
      return;
    }
    if (!Number.isInteger(birthYear) || birthYear < 1900 || birthYear > currentYear - 18) {
      res.status(400).json({ detail: 'Users must be at least 18 years old.' });
      return;
    }
    if (store.getUserByEmail(email)) {
      res.status(409).json({ detail: 'An account with this email already exists.' });
      return;
    }

    const rawHeight = req.body?.height_cm !== undefined && req.body?.height_cm !== null ? Number(req.body.height_cm) : null;
    const rawWeight = req.body?.weight_kg !== undefined && req.body?.weight_kg !== null ? Number(req.body.weight_kg) : null;
    const heightCm = rawHeight !== null && Number.isFinite(rawHeight) && rawHeight >= 100 && rawHeight <= 250 ? rawHeight : null;
    const weightKg = rawWeight !== null && Number.isFinite(rawWeight) && rawWeight >= 30 && rawWeight <= 300 ? rawWeight : null;
    const region = typeof req.body?.region === 'string' && req.body.region.trim() ? req.body.region.trim() : null;

    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    const user: UserRecord = {
      id: userId,
      email,
      password_hash: bcrypt.hashSync(password, 8),
      study_arm: 'B_adaptive',
      is_demo: false,
      created_at: now,
      profile: {
        user_id: userId,
        birth_year: birthYear,
        sex,
        height_cm: heightCm,
        weight_kg: weightKg,
        activity_level: 'moderate',
        goal: 'maintain',
        target_kcal: null,
        diet_type: 'veg',
        allergies: [],
        conditions: [],
        region,
        locale: 'en-IN',
        cafeteria_id: null,
      },
    };
    store.createUser(user);
    store.addConsent({
      id: crypto.randomUUID(),
      user_id: userId,
      purpose: 'core_logging',
      granted: true,
      notice_version: 'v1.0',
      granted_at: now,
      revoked_at: null,
    });

    res.status(201).json({
      access_token: signAccessToken(userId, store),
      token_type: 'bearer',
      user_id: userId,
      is_demo: false,
    });
  });

  router.post('/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (email === 'demo@messmate.app' && process.env.ENABLE_DEMO_MODE === '1') {
      store.getOrCreateDemoUser();
    }

    const user = store.getUserByEmail(email);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      res.status(401).json({ detail: 'Invalid email or password.' });
      return;
    }
    if (user.is_demo && process.env.ENABLE_DEMO_MODE !== '1') {
      res.status(401).json({ detail: 'Demo login is disabled.' });
      return;
    }

    res.json({
      access_token: signAccessToken(user.id, store),
      token_type: 'bearer',
      user_id: user.id,
      is_demo: user.is_demo,
    });
  });

  // ---- All routes below require authentication ----
  router.use(requireStoreAuth);

  // ---- Profile & Privacy ----
  router.get('/me/profile', (req: AuthedRequest, res) => {
    res.json(getProfilePayload(req.user!));
  });

  router.put('/me/profile', (req: AuthedRequest, res) => {
    const user = req.user!;
    const body = req.body || {};
    const currentYear = new Date().getUTCFullYear();

    if (body.birth_year !== undefined) {
      const by = Number(body.birth_year);
      if (!Number.isInteger(by) || by < 1900 || by > currentYear - 18) {
        res.status(400).json({ detail: 'Age must be 18 or older.' });
        return;
      }
      user.profile.birth_year = by;
    }
    if (body.sex !== undefined) {
      const sexVal = String(body.sex);
      if (!['male', 'female', 'other'].includes(sexVal)) {
        res.status(400).json({ detail: 'Invalid sex value.' });
        return;
      }
      user.profile.sex = sexVal as UserRecord['profile']['sex'];
    }
    if (body.height_cm !== undefined && body.height_cm !== null) {
      const h = Number(body.height_cm);
      if (!Number.isFinite(h) || h < 100 || h > 250) {
        res.status(400).json({ detail: 'Height must be between 100 and 250 cm.' });
        return;
      }
      user.profile.height_cm = h;
    }
    if (body.weight_kg !== undefined && body.weight_kg !== null) {
      const w = Number(body.weight_kg);
      if (!Number.isFinite(w) || w < 30 || w > 300) {
        res.status(400).json({ detail: 'Weight must be between 30 and 300 kg.' });
        return;
      }
      user.profile.weight_kg = w;
    }
    if (body.activity_level !== undefined) {
      const act = String(body.activity_level);
      if (!['sedentary', 'light', 'moderate', 'active', 'very_active'].includes(act)) {
        res.status(400).json({ detail: 'Invalid activity_level value.' });
        return;
      }
      user.profile.activity_level = act as UserRecord['profile']['activity_level'];
    }
    if (body.goal !== undefined) {
      const goalVal = String(body.goal);
      if (!['maintain', 'lose', 'gain', 'awareness'].includes(goalVal)) {
        res.status(400).json({ detail: 'Invalid goal value.' });
        return;
      }
      user.profile.goal = goalVal as UserRecord['profile']['goal'];
    }
    if (body.diet_type !== undefined) {
      const dietVal = String(body.diet_type);
      if (!['veg', 'eggetarian', 'non_veg', 'vegan', 'jain'].includes(dietVal)) {
        res.status(400).json({ detail: 'Invalid diet_type value.' });
        return;
      }
      user.profile.diet_type = dietVal as UserRecord['profile']['diet_type'];
    }
    if (body.target_kcal !== undefined) {
      if (body.target_kcal === null) {
        user.profile.target_kcal = null;
      } else {
        const requested = Number(body.target_kcal);
        if (!Number.isFinite(requested) || requested <= 0) {
          res.status(400).json({ detail: 'target_kcal must be a positive number.' });
          return;
        }
        // Section 11 Clinical Safety Guardrail: reject < BMR or > 1% body weight/week rapid loss
        const safety = validateSafeTargetKcal(user.profile, requested);
        if (!safety.valid) {
          res.status(400).json({
            detail: safety.reason,
            min_safe_kcal: safety.minSafeKcal,
            bmr_floor_kcal: safety.bmr,
          });
          return;
        }
        user.profile.target_kcal = round1(requested);
      }
    } else if (user.profile.target_kcal !== null) {
      const safety = validateSafeTargetKcal(user.profile, user.profile.target_kcal);
      if (!safety.valid) {
        user.profile.target_kcal = round1(safety.minSafeKcal);
      }
    }
    if (body.region !== undefined) {
      user.profile.region = body.region ? String(body.region).trim() : null;
    }
    if (Array.isArray(body.allergies)) {
      user.profile.allergies = body.allergies.map((a: unknown) => String(a).trim()).filter(Boolean);
    }

    store.updateProfile(user.profile);
    res.json(getProfilePayload(user));
  });

  router.get('/me/consents', (req: AuthedRequest, res) => {
    res.json(store.getConsents(req.user!.id));
  });

  router.post('/me/consents', (req: AuthedRequest, res) => {
    const purpose = String(req.body?.purpose || '').trim();
    const rawGranted = req.body?.granted;
    const noticeVersion = String(req.body?.notice_version || 'v1.0');
    if (!ALLOWED_CONSENT_PURPOSES.has(purpose)) {
      res.status(400).json({
        detail: 'Consent purpose must be one of core_logging, model_improvement, or research_dataset.',
      });
      return;
    }
    if (typeof rawGranted !== 'boolean') {
      res.status(400).json({ detail: 'Consent granted field must be a boolean.' });
      return;
    }
    const granted = rawGranted;
    const now = new Date().toISOString();
    const record = {
      id: crypto.randomUUID(),
      user_id: req.user!.id,
      purpose,
      granted,
      notice_version: noticeVersion,
      granted_at: now,
      revoked_at: granted ? null : now,
    };
    store.addConsent(record);
    res.status(201).json(record);
  });

  router.get('/me/export', (req: AuthedRequest, res) => {
    const user = req.user!;
    const deidentified = req.query.deidentified === '1' || req.query.deidentified === 'true';
    const anonId = `u_${crypto.createHash('sha256').update(user.id).digest('hex').slice(0, 16)}`;

    const meals = store.getMealsForUser(user.id, true).map((m) => {
      const detail = formatMealDetail(m, store);
      return deidentified ? { ...detail, image_url: null } : detail;
    });
    const vessels = store.getVessels(user.id).map((v) => (deidentified ? { ...v, user_id: anonId, image_url: null } : v));
    const consents = store.getConsents(user.id).map((c) => (deidentified ? { ...c, user_id: anonId } : c));
    const chatHistory = deidentified ? [] : store.getChatHistory(user.id, 500);
    const modelRuns = store.getModelRunsForUser(user.id);
    const corrections = store.getCorrectionsForUser(user.id).map((c) => (deidentified ? { ...c, user_id: anonId } : c));
    const unitPriors = store.getUnitPriorsForUser(user.id).map((p) => (deidentified ? { ...p, user_id: anonId } : p));
    const unitPriorHistory = store
      .getUnitPriorHistory(user.id)
      .map((h) => (deidentified ? { ...h, user_id: anonId } : h));
    const events = store.getEventsForUser(user.id).map((e) => (deidentified ? { ...e, user_id: anonId } : e));

    const profilePayload = getProfilePayload(user);
    const exportedProfile = deidentified
      ? { ...profilePayload, user_id: anonId, email: undefined }
      : profilePayload;

    res.json({
      exported_at: new Date().toISOString(),
      deidentified,
      disclaimer: DISCLAIMER_TEXT,
      profile: exportedProfile,
      consents,
      vessels,
      meals,
      model_runs: modelRuns,
      corrections,
      unit_priors: unitPriors,
      unit_prior_history: unitPriorHistory,
      events,
      chat_history: chatHistory,
    });
  });

  router.delete('/me', (req: AuthedRequest, res) => {
    store.deleteUserAndData(req.user!.id);
    res.status(204).send();
  });

  // ---- Dashboard ----
  router.get('/dashboard/daily-budget', (req: AuthedRequest, res) => {
    const parsedDate = parseValidatedDateParam(req.query.date);
    if (!parsedDate.ok) {
      res.status(400).json({ detail: 'Invalid date format; expected YYYY-MM-DD.' });
      return;
    }
    res.json(computeDailyBudgetData(req.user!, parsedDate.dateStr, store));
  });

  router.get('/dashboard/gap-helper', (req: AuthedRequest, res) => {
    const user = req.user!;
    const parsedDate = parseValidatedDateParam(req.query.date);
    if (!parsedDate.ok) {
      res.status(400).json({ detail: 'Invalid date format; expected YYYY-MM-DD.' });
      return;
    }
    const budget = computeDailyBudgetData(user, parsedDate.dateStr, store);

    const proDeficit = Math.max(
      0,
      round1(budget.macro_breakdown.protein_target_g - budget.macro_breakdown.protein_consumed_g)
    );
    const fibDeficit = Math.max(
      0,
      round1(budget.macro_breakdown.fiber_target_g - budget.macro_breakdown.fiber_consumed_g)
    );
    const calsLeft = budget.remaining_kcal;

    const diet = user.profile.diet_type || 'veg';
    const userAllergies = user.profile.allergies;

    const formattedSwaps = suggestDynamicDinnerSwaps({
      diet,
      allergies: userAllergies,
      proDeficit,
      fibDeficit,
      calsLeft,
    });

    const advice =
      proDeficit > 15
        ? `A protein-rich dinner will help close your evening nutrition gap comfortably within your remaining ${Math.round(calsLeft)} kcal.`
        : `You're right on pace today — a light, balanced dinner fits comfortably within your remaining ${Math.round(calsLeft)} kcal.`;

    res.json({
      macro_deficits: {
        protein_g: proDeficit,
        fiber_g: fibDeficit,
        calories_remaining: calsLeft,
      },
      advice,
      suggested_swaps: formattedSwaps,
      default_one_tap_payload: formattedSwaps[0]?.one_tap_payload ?? null,
      disclaimer: DISCLAIMER_TEXT,
    });
  });

  // ---- Foods Search ----
  router.get('/foods/search', (req: AuthedRequest, res) => {
    const q = String(req.query.q || '');
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 15));
    const matches = searchFoods(q, limit).map((f) => ({
      id: f.id,
      name_en: f.name_en,
      kcal_per_100g: f.kcal_per_100g,
      protein_g: f.protein_g,
      carb_g: f.carb_g,
      fat_g: f.fat_g,
      fibre_g: f.fibre_g,
      sodium_mg: Number(f.micros?.sodium_mg ?? 0),
      potassium_mg: Number(f.micros?.potassium_mg ?? 0),
      saturated_fat_g: Number(f.micros?.saturated_fat_g ?? 0),
      free_sugar_g: Number(f.micros?.free_sugar_g ?? 0),
      produce_fraction: computeProduceFraction(f, f.name_en),
      source: f.source,
      default_unit: f.default_unit,
      pop_grams_per_unit: f.pop_grams_per_unit,
    }));
    res.json(matches);
  });

  // ---- Meals ----
  router.get('/meals', (req: AuthedRequest, res) => {
    const parsedDate = parseValidatedDateParam(req.query.date);
    if (!parsedDate.ok) {
      res.status(400).json({ detail: 'Invalid date format; expected YYYY-MM-DD.' });
      return;
    }
    const meals = store.getMealsByDate(req.user!.id, parsedDate.dateStr).map((m) => formatMealDetail(m, store));
    res.json(meals);
  });

  const handlePhotoMealUpload = async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!requireCoreLoggingConsent(store, user.id, res)) return;

    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(400).json({ detail: 'Meal image file is required.' });
      return;
    }

    const detectedMime = detectImageMimeFromBytes(file.buffer);
    if (!detectedMime) {
      res.status(400).json({ detail: 'Invalid or corrupted image file. Upload a valid JPEG, PNG, WebP, or HEIC photo.' });
      return;
    }

    if (!isGeminiConfigured()) {
      res.status(503).json({
        detail: 'Photo analysis requires GEMINI_API_KEY in .env (or log by text).',
        code: 'VISION_NOT_CONFIGURED',
      });
      return;
    }

    const mealId = crypto.randomUUID();
    const rawSlot = String(req.body?.meal_slot || 'lunch').toLowerCase();
    const mealSlot: MealRecord['meal_slot'] = ['breakfast', 'lunch', 'dinner', 'snack'].includes(rawSlot)
      ? (rawSlot as MealRecord['meal_slot'])
      : 'lunch';
    const rawCtx = String(req.body?.context || 'personal_home').toLowerCase();
    const context: MealRecord['context'] = ['personal_home', 'personal_office', 'commercial'].includes(rawCtx)
      ? (rawCtx as MealRecord['context'])
      : 'personal_home';
    const capturedAt =
      typeof req.body?.captured_at === 'string' && req.body.captured_at
        ? req.body.captured_at
        : new Date().toISOString();
    if (Number.isNaN(Date.parse(capturedAt))) {
      res.status(400).json({ detail: 'Invalid captured_at timestamp.' });
      return;
    }
    const localDate = extractLocalDate(capturedAt);
    const offsetMinutes = parseCapturedOffsetMinutes(capturedAt);
    const vesselId = typeof req.body?.vessel_id === 'string' && req.body.vessel_id ? req.body.vessel_id : null;
    const rawPitch = req.body?.pitch_angle_deg;
    const pitchAngle = rawPitch !== undefined && rawPitch !== '' ? Number(rawPitch) : null;

    const candidateVessel = vesselId ? store.getVesselById(vesselId) : null;
    const vessel = candidateVessel && candidateVessel.user_id === user.id ? candidateVessel : null;

    const perception = await analyzeMealImage(file.buffer, detectedMime, mealSlot, vessel);

    // Ensure account was not deleted while Vision inference was in flight
    if (!store.getUserById(user.id)) {
      res.status(401).json({ detail: 'Account no longer exists.' });
      return;
    }

    // Spec §9.1: If live VLM failed after retry, persist failed meal without writing unreferenced media to disk
    if (perception.failed) {
      const failedMeal: MealRecord = {
        id: mealId,
        user_id: user.id,
        meal_slot: mealSlot,
        context,
        source: 'photo',
        status: 'failed',
        plate_type: perception.plate_type,
        captured_at: capturedAt,
        local_date: localDate,
        image_key: null,
        vessel_id: vessel ? vessel.id : null,
        pitch_angle_deg: pitchAngle !== null && Number.isFinite(pitchAngle) ? pitchAngle : null,
        latency_ms: perception.latency_ms,
        items: [],
        kcal_mean: 0,
        kcal_sd: 0,
        kcal_p10: 0,
        kcal_p90: 0,
        total_protein_g: 0,
        total_carbs_g: 0,
        total_fat_g: 0,
        total_fiber_g: 0,
        question: null,
      };
      store.saveMeal(failedMeal);
      store.recordModelRun({
        id: crypto.randomUUID(),
        meal_id: mealId,
        model_name: perception.model_name,
        prompt_version: perception.prompt_version,
        k_samples: perception.k_samples,
        temperature: perception.temperature,
        raw_responses: perception.raw_responses,
        latency_ms: perception.latency_ms,
        created_at: new Date().toISOString(),
      });
      res.status(200).json({
        meal_id: mealId,
        status: 'failed',
        message: 'Could not analyze this photo cleanly. Please retake or log by text.',
      });
      return;
    }

    const items: MealItemRecord[] = await Promise.all(
      perception.items.map(async (dish) => {
        const arch = dish.vessel_archetype || 'standard_bowl';
        const useVesselMl = getCalibratedVesselVolumeForDish(vessel, arch);
        const localMatch = resolveFood(dish.dish_label);
        const compositeFood =
          !localMatch.food && dish.ingredient_guess?.length
            ? resolveIngredientsComposite(dish.ingredient_guess).food
            : null;
        const externalFood =
          !localMatch.food && !compositeFood ? await lookupUsdaFdcFood(dish.dish_label, store) : null;
        return buildMealItemFromPerception(
          {
            userId: user.id,
            mealId,
            labelRaw: dish.dish_label,
            unit: arch,
            unitCount: dish.unit_count && dish.unit_count > 0 ? dish.unit_count : 1,
            context,
            vlmGrams: dish.grams_estimate,
            calibratedVesselMl: useVesselMl,
            confidence: dish.confidence,
            occlusion: dish.occlusion,
            ingredientGuess: dish.ingredient_guess,
            preResolvedFood: externalFood,
          },
          store
        );
      })
    );

    if (!store.getUserById(user.id)) {
      res.status(401).json({ detail: 'Account no longer exists.' });
      return;
    }

    const imageKey = store.saveMealMedia(user.id, mealId, file.buffer, detectedMime);
    try {
      const meal: MealRecord = {
        id: mealId,
        user_id: user.id,
        meal_slot: mealSlot,
        context,
        source: 'photo',
        status: 'analyzed',
        plate_type: perception.plate_type,
        captured_at: capturedAt,
        local_date: localDate,
        image_key: imageKey,
        vessel_id: vessel ? vessel.id : null,
        pitch_angle_deg: pitchAngle !== null && Number.isFinite(pitchAngle) ? pitchAngle : null,
        latency_ms: perception.latency_ms,
        items,
        kcal_mean: 0,
        kcal_sd: 0,
        kcal_p10: 0,
        kcal_p90: 0,
        total_protein_g: 0,
        total_carbs_g: 0,
        total_fat_g: 0,
        total_fiber_g: 0,
        question: null,
      };

      finalizeAndPersistMeal(meal, store, offsetMinutes);
      store.recordModelRun({
        id: crypto.randomUUID(),
        meal_id: mealId,
        model_name: perception.model_name,
        prompt_version: perception.prompt_version,
        k_samples: perception.k_samples,
        temperature: perception.temperature,
        raw_responses: perception.raw_responses,
        latency_ms: perception.latency_ms,
        created_at: new Date().toISOString(),
      });
      store.logEvent(user.id, 'capture_submitted', { meal_id: mealId, source: 'photo', context, meal_slot: mealSlot });
      store.logEvent(user.id, 'analysis_shown', {
        meal_id: mealId,
        items_count: meal.items.length,
        kcal_mean: meal.kcal_mean,
        used_gemini: perception.used_gemini,
      });

      res.status(202).json({
        meal_id: mealId,
        status: meal.status,
        message: `Analyzed ${meal.items.length} dishes`,
      });
    } catch (err) {
      store.deleteMealMedia(imageKey);
      throw err;
    }
  };

  router.post('/meals', upload.single('file'), handlePhotoMealUpload);
  router.post('/meals/photo', upload.single('file'), handlePhotoMealUpload);

  router.post('/meals/text', async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!requireCoreLoggingConsent(store, user.id, res)) return;

    const text = String(req.body?.text || '').trim();
    if (text.length < 2 || text.length > 500) {
      res.status(400).json({ detail: 'Meal description text between 2 and 500 characters is required.' });
      return;
    }

    const parsedItems = parseTextMeal(text);
    if (
      parsedItems.length === 0 ||
      parsedItems.some((p) => {
        if (!Number.isFinite(p.unit_count) || p.unit_count <= 0) return true;
        if ((p.unit === 'g' || p.unit === 'ml') && p.unit_count > 5000) return true;
        if (p.unit !== 'g' && p.unit !== 'ml' && p.unit_count > 50) return true;
        return false;
      })
    ) {
      res.status(400).json({ detail: 'Enter valid dishes with positive portions (up to 5000 g/ml or 50 units).' });
      return;
    }

    const rawSlot = String(req.body?.meal_slot || 'lunch').toLowerCase();
    const mealSlot: MealRecord['meal_slot'] = ['breakfast', 'lunch', 'dinner', 'snack'].includes(rawSlot)
      ? (rawSlot as MealRecord['meal_slot'])
      : 'lunch';
    const rawCtx = String(req.body?.context || 'personal_home').toLowerCase();
    const context: MealRecord['context'] = ['personal_home', 'personal_office', 'commercial'].includes(rawCtx)
      ? (rawCtx as MealRecord['context'])
      : 'personal_home';
    const capturedAt =
      typeof req.body?.captured_at === 'string' && req.body.captured_at
        ? req.body.captured_at
        : new Date().toISOString();
    if (Number.isNaN(Date.parse(capturedAt))) {
      res.status(400).json({ detail: 'Invalid captured_at timestamp.' });
      return;
    }
    const localDate = extractLocalDate(capturedAt);
    const offsetMinutes = parseCapturedOffsetMinutes(capturedAt);

    const mealId = crypto.randomUUID();
    const items: MealItemRecord[] = await Promise.all(
      parsedItems.map(async (p) => {
        const match = resolveFood(p.dish_label);
        const externalFood = !match.food ? await lookupUsdaFdcFood(p.dish_label, store) : null;
        const resolvedFood = match.food ?? externalFood;
        const fallbackGrams = estimatePortionGrams(p, resolvedFood);
        return buildMealItemFromPerception(
          {
            userId: user.id,
            mealId,
            labelRaw: p.dish_label,
            unit: p.unit,
            unitCount: p.unit === 'g' || p.unit === 'ml' ? 1 : p.unit_count,
            context,
            vlmGrams: p.unit === 'g' ? Math.max(5.0, p.unit_count) : p.unit === 'ml' ? Math.max(5.0, fallbackGrams) : fallbackGrams,
            portionSourceOverride: p.unit === 'g' || p.unit === 'ml' ? 'user' : undefined,
            preResolvedFood: externalFood,
          },
          store
        );
      })
    );

    if (!store.getUserById(user.id)) {
      res.status(401).json({ detail: 'Account no longer exists.' });
      return;
    }

    const meal: MealRecord = {
      id: mealId,
      user_id: user.id,
      meal_slot: mealSlot,
      context,
      source: 'text',
      status: 'analyzed',
      plate_type: 'single_plate',
      captured_at: capturedAt,
      local_date: localDate,
      image_key: null,
      vessel_id: null,
      pitch_angle_deg: null,
      latency_ms: 8,
      items,
      kcal_mean: 0,
      kcal_sd: 0,
      kcal_p10: 0,
      kcal_p90: 0,
      total_protein_g: 0,
      total_carbs_g: 0,
      total_fat_g: 0,
      total_fiber_g: 0,
      question: null,
    };

    finalizeAndPersistMeal(meal, store, offsetMinutes);
    store.logEvent(user.id, 'capture_submitted', { meal_id: mealId, source: 'text', context });
    store.logEvent(user.id, 'analysis_shown', { meal_id: mealId, items_count: meal.items.length, kcal_mean: meal.kcal_mean });

    res.status(201).json(formatMealDetail(meal, store));
  });

  router.get('/meals/:id', (req: AuthedRequest, res) => {
    const meal = store.getMealById(paramStr(req.params.id));
    if (!meal || meal.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    res.json(formatMealDetail(meal, store));
  });

  router.post('/meals/:id/confirm', (req: AuthedRequest, res) => {
    const meal = store.getMealById(paramStr(req.params.id));
    if (!meal || meal.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    if (meal.status === 'failed') {
      res.status(400).json({ detail: 'Cannot confirm a failed meal analysis.' });
      return;
    }
    meal.status = 'confirmed';
    const conformal = store.getConformalCalibrationForUser(req.user!.id);
    recalculateMealTotals(meal, conformal.qHat);
    store.saveMeal(meal);
    res.json(formatMealDetail(meal, store));
  });

  router.delete('/meals/:id', (req: AuthedRequest, res) => {
    const meal = store.getMealById(paramStr(req.params.id));
    if (!meal || meal.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    store.deleteMeal(meal.id);
    res.status(204).send();
  });

  router.post('/meals/:id/refills', (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!requireCoreLoggingConsent(store, user.id, res)) return;

    const meal = store.getMealById(paramStr(req.params.id));
    if (!meal || meal.user_id !== user.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    const preset = String(req.body?.preset || '').toLowerCase().trim();
    const presetMap: Record<string, { label: string; grams: number; unit: string; count: number }> = {
      roti: { label: 'roti', grams: 30, unit: 'slice_piece', count: 1 },
      dal: { label: 'dal tadka', grams: 75, unit: 'small_bowl', count: 0.5 },
      rice: { label: 'cooked white rice', grams: 150, unit: 'small_bowl', count: 1 },
    };

    let cfg = Object.hasOwn(presetMap, preset) ? presetMap[preset] : undefined;
    let isExplicitCustomGrams = false;
    if (!cfg) {
      isExplicitCustomGrams = req.body?.grams !== undefined && req.body?.grams !== null;
      const rawGrams = isExplicitCustomGrams ? Number(req.body.grams) : 75;
      if (!Number.isFinite(rawGrams) || rawGrams <= 0 || rawGrams > 5000) {
        res.status(400).json({ detail: 'Refill grams must be a positive finite number up to 5000g.' });
        return;
      }
      cfg = {
        label: preset || 'roti',
        grams: round1(rawGrams),
        unit: isExplicitCustomGrams ? 'g' : 'small_bowl',
        count: 1,
      };
    }

    const refillItem = buildMealItemFromPerception({
      userId: user.id,
      mealId: meal.id,
      labelRaw: cfg.label,
      unit: cfg.unit,
      unitCount: cfg.count,
      context: meal.context,
      vlmGrams: cfg.grams,
      portionSourceOverride: isExplicitCustomGrams ? 'user' : 'refill_preset',
      isRefill: true,
    }, store);
    meal.items.push(refillItem);
    store.appendCorrection({
      user_id: user.id,
      meal_item_id: refillItem.id,
      field: 'add_item',
      old_value: null,
      new_value: { dish_name: refillItem.dish_name, grams: refillItem.grams_mean, preset, source_type: 'refill' },
      source: 'manual_edit',
    });
    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(meal, conformal.qHat);
    store.saveMeal(meal);
    store.logEvent(user.id, 'refill_added', { meal_id: meal.id, preset, grams: refillItem.grams_mean });

    res.status(201).json({
      item: formatMealItemResponse(refillItem),
      meal: formatMealDetail(meal, store),
    });
  });

  const handleQuestionAnswer = (req: AuthedRequest, res: Response, forceSkip = false) => {
    const user = req.user!;
    const meal = store.getMealById(paramStr(req.params.id));
    if (!meal || meal.user_id !== user.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    if (!meal.question) {
      res.json(formatMealDetail(meal, store));
      return;
    }
    if (meal.question.answered_at || meal.question.skipped) {
      res.status(409).json({ detail: 'This clarification question has already been completed.' });
      return;
    }

    const skipped = forceSkip || req.body?.skipped === true;
    const rawAnswer = req.body?.answer;
    const answer =
      typeof rawAnswer === 'string' || typeof rawAnswer === 'number'
        ? String(rawAnswer).trim() || null
        : null;
    if (!skipped && !answer) {
      res.status(400).json({ detail: 'A non-empty answer string is required unless skipped is true.' });
      return;
    }

    const targetItem = !skipped
      ? meal.items.find((it) => it.id === meal.question?.meal_item_id) ?? null
      : null;
    if (!skipped && !targetItem) {
      meal.question = null;
      store.saveMeal(meal);
      res.status(409).json({ detail: 'The dish associated with this question was removed.' });
      return;
    }

    if (!skipped && answer && meal.question.question_type === 'unit_count') {
      const parsedCount = Number(answer.replace('+', ''));
      if (!Number.isFinite(parsedCount) || parsedCount <= 0 || parsedCount > 50) {
        res.status(400).json({ detail: 'Provide a valid positive item count (<= 50).' });
        return;
      }
    }

    meal.question.answered_at = new Date().toISOString();
    meal.question.skipped = skipped;
    meal.question.answer = skipped ? null : answer;

    if (skipped) {
      store.logEvent(user.id, 'question_skipped', {
        meal_id: meal.id,
        question_type: meal.question.question_type,
      });
    } else if (answer && targetItem) {
      if (meal.question.question_type === 'oil_level') {
        const oldMult = targetItem.oil_multiplier;
        const multMap: Record<string, number> = {
          light: 0.85,
          normal: 1.0,
          rich: 1.25,
        };
        const mult = multMap[answer.toLowerCase()] ?? 1.0;
        targetItem.oil_multiplier = mult;
        targetItem.reason = `Adjusted for ${answer.toLowerCase()} oil richness`;
        updateItemWeight(
          targetItem,
          targetItem.grams_mean,
          targetItem.portion_source,
          targetItem.is_scale_verified,
          oldMult
        );
        store.appendCorrection({
          user_id: user.id,
          meal_item_id: targetItem.id,
          field: 'oil_level',
          old_value: oldMult,
          new_value: { answer: answer.toLowerCase(), oil_multiplier: mult },
          source: 'question',
        });
      } else if (meal.question.question_type === 'unit_count') {
        const parsedCount = Number(answer.replace('+', ''));
        if (Number.isFinite(parsedCount) && parsedCount > 0) {
          const oldCount = targetItem.unit_count || 1;
          const oldGrams = targetItem.grams_mean;
          const perUnitGrams = oldCount > 0 ? oldGrams / oldCount : oldGrams;
          const newGrams = Math.min(5000, Math.max(5.0, round1(perUnitGrams * parsedCount)));
          targetItem.unit_count = parsedCount;
          targetItem.reason = `Confirmed ${parsedCount} ${targetItem.unit.replace(/_/g, ' ')}`;
          updateItemWeight(targetItem, newGrams, 'user', targetItem.is_scale_verified);
          const corr = store.appendCorrection({
            user_id: user.id,
            meal_item_id: targetItem.id,
            field: 'unit_count',
            old_value: { unit_count: oldCount, grams: oldGrams },
            new_value: { unit_count: parsedCount, grams: targetItem.grams_mean },
            source: 'question',
          });
          // Only update Bayesian unit prior when there was a genuine visual photo observation (§6.2)
          if (meal.source === 'photo' && targetItem.portion_source === 'model') {
            applyBayesianPriorObservation({
              userId: user.id,
              item: targetItem,
              context: meal.context,
              observedGrams: targetItem.vlm_grams_raw || targetItem.grams_mean,
              unitCount: parsedCount,
              triggeredBy: corr.id,
            }, store);
          }
        }
      } else if (meal.question.question_type === 'dish_disambiguation') {
        const oldDish = targetItem.dish_name;
        const match = resolveFood(answer);
        targetItem.dish_label_raw = answer;
        targetItem.dish_name = match.food?.name_en ?? answer;
        targetItem.food_id = match.food?.id ?? null;
        targetItem.resolution_tier = match.resolution_tier;
        targetItem.dish_uncertain = false;
        targetItem.provenance_citation = match.food
          ? `${match.food.source} ${match.food.source_code}`
          : 'User-confirmed label';
        targetItem.reason = `Confirmed dish: ${targetItem.dish_name}`;
        updateItemWeight(targetItem, targetItem.grams_mean, targetItem.portion_source, targetItem.is_scale_verified);
        store.appendCorrection({
          user_id: user.id,
          meal_item_id: targetItem.id,
          field: 'dish',
          old_value: oldDish,
          new_value: targetItem.dish_name,
          source: 'question',
        });
      }

      store.logEvent(user.id, 'question_answered', {
        meal_id: meal.id,
        question_type: meal.question.question_type,
        answer,
      });
    }

    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(meal, conformal.qHat);
    store.saveMeal(meal);
    res.json(formatMealDetail(meal, store));
  };

  router.post('/meals/:id/answer', (req: AuthedRequest, res) => handleQuestionAnswer(req, res, false));
  router.post('/meals/:id/dismiss', (req: AuthedRequest, res) => handleQuestionAnswer(req, res, true));

  // ---- Meal Item Edits ----
  router.patch('/meals/:mealId/items/:itemId', (req: AuthedRequest, res) => {
    const user = req.user!;
    const meal = store.getMealById(paramStr(req.params.mealId));
    if (!meal || meal.user_id !== user.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    const itemIdParam = paramStr(req.params.itemId);
    const item = meal.items.find((it) => it.id === itemIdParam);
    if (!item) {
      res.status(404).json({ detail: 'Meal item not found.' });
      return;
    }

    const oldGrams = item.grams_mean;
    const hasExact = req.body?.exact_grams !== undefined && req.body?.exact_grams !== null;
    const hasDelta = req.body?.delta_grams !== undefined && req.body?.delta_grams !== null;
    const exactGrams = hasExact ? Number(req.body.exact_grams) : null;
    const deltaGrams = hasDelta ? Number(req.body.delta_grams) : null;
    let nextGrams: number;
    if (exactGrams !== null && Number.isFinite(exactGrams) && exactGrams > 0 && exactGrams <= 5000) {
      nextGrams = exactGrams;
    } else if (deltaGrams !== null && Number.isFinite(deltaGrams)) {
      nextGrams = item.grams_mean + deltaGrams;
      if (nextGrams <= 0 || nextGrams > 5000) {
        res.status(400).json({ detail: 'Resulting grams must be between 0 and 5000g.' });
        return;
      }
    } else {
      res.status(400).json({ detail: 'Valid finite exact_grams or delta_grams (<= 5000g) is required.' });
      return;
    }

    updateItemWeight(item, nextGrams, 'user_stepper', false);
    item.reason = 'Adjusted via 5g weight stepper';
    if (
      meal.question &&
      meal.question.meal_item_id === item.id &&
      meal.question.question_type === 'unit_count' &&
      !meal.question.answered_at &&
      !meal.question.skipped
    ) {
      meal.question = null;
    }

    store.appendCorrection({
      user_id: user.id,
      meal_item_id: item.id,
      field: 'grams',
      old_value: oldGrams,
      new_value: item.grams_mean,
      source: 'manual_edit',
    });
    store.logEvent(user.id, 'manual_edit', {
      meal_id: meal.id,
      item_id: item.id,
      old_grams: oldGrams,
      new_grams: item.grams_mean,
    });

    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(meal, conformal.qHat);
    store.saveMeal(meal);
    res.json(formatMealItemResponse(item));
  });

  router.delete('/meals/:mealId/items/:itemId', (req: AuthedRequest, res) => {
    const user = req.user!;
    const meal = store.getMealById(paramStr(req.params.mealId));
    if (!meal || meal.user_id !== user.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    const itemIdParam = paramStr(req.params.itemId);
    const idx = meal.items.findIndex((it) => it.id === itemIdParam);
    if (idx === -1) {
      res.status(404).json({ detail: 'Meal item not found.' });
      return;
    }
    const [removed] = meal.items.splice(idx, 1);
    if (meal.question?.meal_item_id === removed.id) {
      meal.question = null;
    }
    store.appendCorrection({
      user_id: user.id,
      meal_item_id: removed.id,
      field: 'remove_item',
      old_value: { dish_name: removed.dish_name, grams_mean: removed.grams_mean },
      new_value: null,
      source: 'manual_edit',
    });
    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(meal, conformal.qHat);
    store.saveMeal(meal);
    res.json(formatMealDetail(meal, store));
  });

  router.post('/meals/:mealId/supplemental-items', async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!requireCoreLoggingConsent(store, user.id, res)) return;

    const meal = store.getMealById(paramStr(req.params.mealId));
    if (!meal || meal.user_id !== user.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    const dishName = String(req.body?.dish_name || '').trim();
    const grams = Number(req.body?.grams);
    if (!dishName || !Number.isFinite(grams) || grams <= 0 || grams > 5000) {
      res.status(400).json({ detail: 'Valid dish_name and positive grams (<= 5000) are required.' });
      return;
    }

    const localMatch = resolveFood(dishName);
    const externalFood = !localMatch.food ? await lookupUsdaFdcFood(dishName, store) : null;
    if (!store.getUserById(user.id)) {
      res.status(401).json({ detail: 'Account no longer exists.' });
      return;
    }
    const freshMeal = store.getMealById(meal.id);
    if (!freshMeal || freshMeal.user_id !== user.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }

    const item = buildMealItemFromPerception({
      userId: user.id,
      mealId: freshMeal.id,
      labelRaw: dishName,
      unit: 'g',
      unitCount: 1,
      context: freshMeal.context,
      vlmGrams: grams,
      portionSourceOverride: 'user',
      preResolvedFood: externalFood,
    }, store);
    freshMeal.items.push(item);
    store.appendCorrection({
      user_id: user.id,
      meal_item_id: item.id,
      field: 'add_item',
      old_value: null,
      new_value: { dish_name: item.dish_name, grams: item.grams_mean },
      source: 'manual_edit',
    });
    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(freshMeal, conformal.qHat);
    store.saveMeal(freshMeal);
    res.status(201).json({
      ...formatMealItemResponse(item),
      meal: formatMealDetail(freshMeal, store),
    });
  });

  router.post('/meals/:mealId/scale-sync', (req: AuthedRequest, res) => {
    const user = req.user!;
    const meal = store.getMealById(paramStr(req.params.mealId));
    if (!meal || meal.user_id !== user.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    const gross = Number(req.body?.scale_reading_grams);
    const hasTare = req.body?.tare_grams !== undefined && req.body?.tare_grams !== null && req.body?.tare_grams !== '';
    const tare = hasTare ? Number(req.body.tare_grams) : 0;
    const itemId = req.body?.item_id ? String(req.body.item_id) : null;
    if (!Number.isFinite(gross) || gross <= 0 || gross > 5000 || !Number.isFinite(tare) || tare < 0 || tare >= gross) {
      res.status(400).json({ detail: 'Provide valid scale_reading_grams (<= 5000g) greater than tare_grams.' });
      return;
    }

    const item = itemId ? meal.items.find((it) => it.id === itemId) : meal.items[0];
    if (!item) {
      res.status(404).json({ detail: 'Target meal item not found.' });
      return;
    }

    const oldGrams = item.grams_mean;
    const netGrams = Math.max(5.0, round1(gross - tare));
    updateItemWeight(item, netGrams, 'user_scale', true);
    item.reason = `Weighed on kitchen scale (${netGrams}g net)`;
    if (
      meal.question &&
      meal.question.meal_item_id === item.id &&
      meal.question.question_type === 'unit_count' &&
      !meal.question.answered_at &&
      !meal.question.skipped
    ) {
      meal.question = null;
    }

    const corr = store.appendCorrection({
      user_id: user.id,
      meal_item_id: item.id,
      field: 'grams',
      old_value: oldGrams,
      new_value: netGrams,
      source: 'scale',
    });

    // Exact §6.2 Context-Gated Conjugate Normal-Normal Bayesian Prior Update
    applyBayesianPriorObservation({
      userId: user.id,
      item,
      context: meal.context,
      observedGrams: netGrams,
      unitCount: item.unit_count || 1,
      triggeredBy: corr.id,
    }, store);

    store.logEvent(user.id, 'scale_sync', {
      meal_id: meal.id,
      item_id: item.id,
      old_grams: oldGrams,
      net_grams: netGrams,
      context: meal.context,
    });

    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(meal, conformal.qHat);
    store.saveMeal(meal);

    res.json({
      ...formatMealItemResponse(item),
      meal: formatMealDetail(meal, store),
    });
  });

  router.patch('/meal-items/:itemId', async (req: AuthedRequest, res) => {
    const user = req.user!;
    const itemIdParam = paramStr(req.params.itemId);
    const initialMeal = store.findMealByItemId(user.id, itemIdParam);
    const initialItem = initialMeal?.items.find((it) => it.id === itemIdParam) ?? null;
    if (!initialMeal || !initialItem) {
      res.status(404).json({ detail: 'Meal item not found.' });
      return;
    }

    const oldDish = initialItem.dish_name;
    const oldGrams = initialItem.grams_mean;
    const oldCount = initialItem.unit_count || 1;
    let nextGrams = oldGrams;
    let gramsEdited = false;

    if (req.body?.grams !== undefined) {
      const parsedGrams = Number(req.body.grams);
      if (!Number.isFinite(parsedGrams) || parsedGrams <= 0 || parsedGrams > 5000) {
        res.status(400).json({ detail: 'grams must be a positive finite number up to 5000.' });
        return;
      }
      nextGrams = Math.max(5.0, round1(parsedGrams));
      gramsEdited = true;
    } else if (req.body?.unit_count !== undefined) {
      const parsedCount = Number(req.body.unit_count);
      if (!Number.isFinite(parsedCount) || parsedCount <= 0 || parsedCount > 50) {
        res.status(400).json({ detail: 'unit_count must be a positive finite number up to 50.' });
        return;
      }
      const scaled = oldCount > 0 ? (oldGrams / oldCount) * parsedCount : oldGrams;
      if (scaled > 5000) {
        res.status(400).json({ detail: 'Resulting weight cannot exceed 5000g.' });
        return;
      }
      nextGrams = Math.max(5.0, round1(scaled));
      gramsEdited = true;
    }

    let resolvedFoodForWeight: FoodRecord | null | undefined = undefined;
    let relabelResult:
      | { label: string; food: FoodRecord | null; tier: MealItemRecord['resolution_tier'] }
      | null = null;
    if (typeof req.body?.dish_label === 'string' && req.body.dish_label.trim()) {
      const label = req.body.dish_label.trim();
      const match = resolveFood(label);
      const externalFood = !match.food ? await lookupUsdaFdcFood(label, store) : null;
      if (!store.getUserById(user.id)) {
        res.status(401).json({ detail: 'Account no longer exists.' });
        return;
      }
      const food = match.food ?? externalFood;
      resolvedFoodForWeight = food;
      relabelResult = {
        label,
        food,
        tier: match.food ? match.resolution_tier : externalFood ? 'fuzzy' : 'unresolved',
      };
    }

    const targetMeal = store.findMealByItemId(user.id, itemIdParam);
    const targetItem = targetMeal?.items.find((it) => it.id === itemIdParam) ?? null;
    if (!targetMeal || !targetItem) {
      res.status(404).json({ detail: 'Meal item not found.' });
      return;
    }

    if (relabelResult) {
      const { label, food, tier } = relabelResult;
      targetItem.dish_label_raw = label;
      targetItem.dish_name = food?.name_en ?? label;
      targetItem.food_id = food?.id && food.id > 0 ? food.id : null;
      targetItem.resolution_tier = tier;
      targetItem.dish_uncertain = false;
      targetItem.provenance_citation = food
        ? `${food.source} ${food.source_code}`
        : 'User-confirmed label';
      targetItem.reason = food
        ? `Updated to ${food.name_en} (${food.source})`
        : 'Updated dish label';

      if (
        targetMeal.question &&
        targetMeal.question.meal_item_id === targetItem.id &&
        !targetMeal.question.answered_at &&
        !targetMeal.question.skipped
      ) {
        targetMeal.question = null;
      }

      store.appendCorrection({
        user_id: user.id,
        meal_item_id: targetItem.id,
        field: 'dish',
        old_value: oldDish,
        new_value: targetItem.dish_name,
        source: 'manual_edit',
      });
    }

    if (typeof req.body?.unit === 'string' && req.body.unit.trim()) {
      targetItem.unit = req.body.unit.trim();
    }
    if (req.body?.unit_count !== undefined && Number.isFinite(Number(req.body.unit_count)) && Number(req.body.unit_count) > 0) {
      targetItem.unit_count = Number(req.body.unit_count);
    }

    if (gramsEdited && Math.abs(nextGrams - oldGrams) >= 0.5) {
      if (
        targetMeal.question &&
        targetMeal.question.meal_item_id === targetItem.id &&
        targetMeal.question.question_type === 'unit_count' &&
        !targetMeal.question.answered_at &&
        !targetMeal.question.skipped
      ) {
        targetMeal.question = null;
      }
      store.appendCorrection({
        user_id: user.id,
        meal_item_id: targetItem.id,
        field: 'grams',
        old_value: oldGrams,
        new_value: nextGrams,
        source: 'manual_edit',
      });
    }

    const nextSource = gramsEdited ? 'user' : targetItem.portion_source;
    const nextVerified = gramsEdited ? false : targetItem.is_scale_verified;
    updateItemWeight(
      targetItem,
      nextGrams,
      nextSource,
      nextVerified,
      targetItem.oil_multiplier,
      resolvedFoodForWeight
    );
    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(targetMeal, conformal.qHat);
    store.saveMeal(targetMeal);
    res.json(formatMealItemResponse(targetItem));
  });

  // ---- Vessels ----
  router.get('/vessels', (req: AuthedRequest, res) => {
    const vessels = req.user!.is_demo
      ? store.seedVesselsIfEmpty(req.user!.id, true)
      : store.getVessels(req.user!.id);
    const calibrated = vessels.filter((v) => v.calibration_status === 'calibrated');
    const avgPrecision =
      calibrated.length > 0
        ? Math.round(
            (calibrated.reduce((sum, v) => sum + (v.confidence_score || 0.9), 0) / calibrated.length) * 1000
          ) / 1000
        : null;

    res.json({
      vessels,
      stats: {
        active: calibrated.length,
        avg_precision: avgPrecision,
        pending: vessels.length - calibrated.length,
      },
    });
  });

  router.post('/vessels', (req: AuthedRequest, res) => {
    if (!requireCoreLoggingConsent(store, req.user!.id, res)) return;

    const name = String(req.body?.name || '').trim();
    const rawTopo = req.body?.shape_topology;
    if (rawTopo !== undefined && !VALID_TOPOLOGIES.has(rawTopo)) {
      res.status(400).json({ detail: 'Invalid shape_topology.' });
      return;
    }
    const topology: VesselTopology = rawTopo ? (rawTopo as VesselTopology) : 'parabolic_bowl';
    const rim = Number(req.body?.rim_diameter_cm);
    const hasBase = req.body?.base_diameter_cm !== undefined && req.body?.base_diameter_cm !== null;
    const base = hasBase ? Number(req.body.base_diameter_cm) : null;
    const hasDepth = req.body?.depth_cm !== undefined && req.body?.depth_cm !== null;
    const rawDepth = hasDepth ? Number(req.body.depth_cm) : null;
    const hasCap = req.body?.capacity_ml !== undefined && req.body?.capacity_ml !== null;
    const rawCap = hasCap ? Number(req.body.capacity_ml) : null;

    if (!name || !Number.isFinite(rim) || rim <= 0 || rim > 100) {
      res.status(400).json({ detail: 'Valid vessel name and rim_diameter_cm (0 < rim <= 100) are required.' });
      return;
    }
    if (hasBase && (base === null || !Number.isFinite(base) || base <= 0 || base > 100)) {
      res.status(400).json({ detail: 'base_diameter_cm must be a finite number between 0 and 100 cm.' });
      return;
    }
    if (hasDepth && (rawDepth === null || !Number.isFinite(rawDepth) || rawDepth <= 0 || rawDepth > 100)) {
      res.status(400).json({ detail: 'depth_cm must be a finite number between 0 and 100 cm.' });
      return;
    }
    if (hasCap && (rawCap === null || !Number.isFinite(rawCap) || rawCap <= 0 || rawCap > 20000)) {
      res.status(400).json({ detail: 'capacity_ml must be a finite number between 0 and 20000 ml.' });
      return;
    }

    let depthCm: number;
    if (rawDepth !== null) {
      depthCm = round1(rawDepth);
    } else if (rawCap !== null) {
      depthCm = solveDepthCmForCapacity({
        topology,
        rimDiameterCm: rim,
        targetCapacityMl: rawCap,
        baseDiameterCm: base,
      });
    } else {
      depthCm = round1(rim * DEFAULT_DEPTH_RATIOS[topology]);
    }

    const surfaceArea = calculateSurfaceAreaCm2(rim);
    const capacityMl = calculateTheoreticalVolumeMl({
      topology,
      rimDiameterCm: rim,
      depthCm,
      baseDiameterCm: base,
      surfaceAreaCm2: surfaceArea,
    });
    const code = String(req.body?.code || `VS-${Math.floor(100 + Math.random() * 899)}`).trim();
    const now = new Date().toISOString();

    const vessel: VesselRecord = {
      id: crypto.randomUUID(),
      user_id: req.user!.id,
      name,
      code,
      shape_topology: topology,
      rim_diameter_cm: round1(rim),
      base_diameter_cm: base !== null ? round1(base) : null,
      depth_cm: depthCm,
      capacity_ml: capacityMl,
      surface_area_cm2: surfaceArea,
      confidence_score: 0.0,
      calibration_status: 'pending_angle_1',
      image_url: null,
      calibration_metadata: {},
      created_at: now,
      updated_at: now,
    };
    store.saveVessel(vessel);
    res.status(201).json(vessel);
  });

  router.patch('/vessels/:id', (req: AuthedRequest, res) => {
    const vessel = store.getVesselById(paramStr(req.params.id));
    if (!vessel || vessel.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Vessel not found.' });
      return;
    }

    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      vessel.name = req.body.name.trim();
    }
    if (typeof req.body?.code === 'string' && req.body.code.trim()) {
      vessel.code = req.body.code.trim();
    }
    if (req.body?.shape_topology !== undefined) {
      if (!VALID_TOPOLOGIES.has(req.body.shape_topology)) {
        res.status(400).json({ detail: 'Invalid shape_topology.' });
        return;
      }
      vessel.shape_topology = req.body.shape_topology;
    }
    if (req.body?.rim_diameter_cm !== undefined) {
      const r = Number(req.body.rim_diameter_cm);
      if (!Number.isFinite(r) || r <= 0 || r > 100) {
        res.status(400).json({ detail: 'rim_diameter_cm must be a finite number between 0 and 100 cm.' });
        return;
      }
      vessel.rim_diameter_cm = round1(r);
    }
    if (req.body?.base_diameter_cm !== undefined) {
      if (req.body.base_diameter_cm === null) {
        vessel.base_diameter_cm = null;
      } else {
        const b = Number(req.body.base_diameter_cm);
        if (!Number.isFinite(b) || b <= 0 || b > 100) {
          res.status(400).json({ detail: 'base_diameter_cm must be null or a finite number between 0 and 100 cm.' });
          return;
        }
        vessel.base_diameter_cm = round1(b);
      }
    }
    if (req.body?.depth_cm !== undefined && req.body.depth_cm !== null) {
      const d = Number(req.body.depth_cm);
      if (!Number.isFinite(d) || d <= 0 || d > 100) {
        res.status(400).json({ detail: 'depth_cm must be a finite number between 0 and 100 cm.' });
        return;
      }
      vessel.depth_cm = round1(d);
    } else if (req.body?.capacity_ml !== undefined && req.body.capacity_ml !== null) {
      const cap = Number(req.body.capacity_ml);
      if (!Number.isFinite(cap) || cap <= 0 || cap > 20000) {
        res.status(400).json({ detail: 'capacity_ml must be a finite number between 0 and 20000 ml.' });
        return;
      }
      vessel.depth_cm = solveDepthCmForCapacity({
        topology: vessel.shape_topology,
        rimDiameterCm: vessel.rim_diameter_cm,
        targetCapacityMl: cap,
        baseDiameterCm: vessel.base_diameter_cm,
      });
    }

    vessel.surface_area_cm2 = calculateSurfaceAreaCm2(vessel.rim_diameter_cm);
    vessel.capacity_ml = calculateTheoreticalVolumeMl({
      topology: vessel.shape_topology,
      rimDiameterCm: vessel.rim_diameter_cm,
      depthCm: vessel.depth_cm,
      baseDiameterCm: vessel.base_diameter_cm,
      surfaceAreaCm2: vessel.surface_area_cm2,
    });
    vessel.updated_at = new Date().toISOString();
    store.saveVessel(vessel);
    res.json(vessel);
  });

  router.delete('/vessels/:id', (req: AuthedRequest, res) => {
    const vessel = store.getVesselById(paramStr(req.params.id));
    if (!vessel || vessel.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Vessel not found.' });
      return;
    }
    store.deleteVessel(vessel.id);
    res.status(204).send();
  });

  router.post('/vessels/:id/capture-angle', upload.single('file'), async (req: AuthedRequest, res) => {
    if (!requireCoreLoggingConsent(store, req.user!.id, res)) return;

    const vessel = store.getVesselById(paramStr(req.params.id));
    if (!vessel || vessel.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Vessel not found.' });
      return;
    }

    if (!req.file?.buffer || req.file.buffer.length === 0) {
      res.status(400).json({ detail: 'Calibration photo file is required.' });
      return;
    }

    const detectedMime = detectImageMimeFromBytes(req.file.buffer);
    if (!detectedMime) {
      res.status(400).json({ detail: 'Invalid or corrupted image file. Upload a valid JPEG, PNG, WebP, or HEIC photo.' });
      return;
    }

    if (!isGeminiConfigured()) {
      res.status(503).json({
        detail: 'Optical bowl calibration requires GEMINI_API_KEY in .env.',
        code: 'VISION_NOT_CONFIGURED',
      });
      return;
    }

    const rawAngle = req.body?.angle_index !== undefined ? Number(req.body.angle_index) : NaN;
    const angleIndex =
      Number.isInteger(rawAngle) && rawAngle >= 2 && rawAngle <= 5
        ? rawAngle
        : vessel.calibration_status === 'pending_angle_2'
          ? 3
          : 2;
    const parsedPitch = req.body?.pitch_angle_deg !== undefined ? Number(req.body.pitch_angle_deg) : null;
    const pitchDeg = parsedPitch !== null && Number.isFinite(parsedPitch) ? parsedPitch : null;

    const cal = await calibrateVesselPhoto({
      imageBuffer: req.file.buffer,
      mimeType: detectedMime,
      vessel,
      angleIndex,
      pitchAngleDeg: pitchDeg,
    });

    if (!store.getUserById(req.user!.id)) {
      res.status(401).json({ detail: 'Account no longer exists.' });
      return;
    }
    const freshVessel = store.getVesselById(vessel.id);
    if (!freshVessel || freshVessel.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Vessel not found.' });
      return;
    }

    const visionMeta: Record<string, unknown> = {
      used_gemini: cal.used_gemini,
      model_name: cal.model_name,
      checkerboard_detected: cal.checkerboard_detected,
      rim_detected: cal.rim_detected,
      measured_rim_diameter_cm: cal.measured_rim_diameter_cm,
      measured_depth_cm: cal.measured_depth_cm,
      notes: cal.notes,
    };

    if (!cal.used_gemini || !cal.checkerboard_detected || !cal.rim_detected) {
      freshVessel.calibration_metadata = {
        ...freshVessel.calibration_metadata,
        ...visionMeta,
        last_angle_index: angleIndex,
        last_pitch_angle_deg: pitchDeg,
      };
      freshVessel.updated_at = new Date().toISOString();
      store.saveVessel(freshVessel);
      res.status(422).json({
        detail: cal.notes,
        code: cal.error_code || 'NO_CHECKERBOARD',
        vessel: freshVessel,
      });
      return;
    }

    if (cal.measured_rim_diameter_cm !== null) {
      freshVessel.rim_diameter_cm = cal.measured_rim_diameter_cm;
    }
    if (angleIndex >= 3 && cal.measured_depth_cm !== null) {
      freshVessel.depth_cm = cal.measured_depth_cm;
    }
    freshVessel.surface_area_cm2 = calculateSurfaceAreaCm2(freshVessel.rim_diameter_cm);
    freshVessel.capacity_ml = calculateTheoreticalVolumeMl({
      topology: freshVessel.shape_topology,
      rimDiameterCm: freshVessel.rim_diameter_cm,
      depthCm: freshVessel.depth_cm,
      baseDiameterCm: freshVessel.base_diameter_cm,
      surfaceAreaCm2: freshVessel.surface_area_cm2,
    });
    freshVessel.confidence_score = cal.confidence;

    if (angleIndex >= 3) {
      freshVessel.calibration_status = 'calibrated';
    } else {
      freshVessel.calibration_status = 'pending_angle_2';
    }

    freshVessel.calibration_metadata = {
      ...freshVessel.calibration_metadata,
      ...visionMeta,
      last_angle_index: angleIndex,
      last_pitch_angle_deg: pitchDeg,
    };
    freshVessel.updated_at = new Date().toISOString();
    store.saveVessel(freshVessel);
    res.json(freshVessel);
  });

  // ---- Conversational Co-Pilot ----
  router.get('/chat/history', (req: AuthedRequest, res) => {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    res.json(store.getChatHistory(req.user!.id, limit));
  });

  router.post('/chat', async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!requireCoreLoggingConsent(store, user.id, res)) return;

    const message = String(req.body?.message || '').trim();
    if (!message || message.length > 2000) {
      res.status(400).json({ detail: 'Message must be between 1 and 2000 characters.' });
      return;
    }
    const parsedDate = parseValidatedDateParam(req.body?.date_query);
    if (!parsedDate.ok) {
      res.status(400).json({ detail: 'Invalid date_query format; expected YYYY-MM-DD.' });
      return;
    }
    const dateStr = parsedDate.dateStr;
    const budget = computeDailyBudgetData(user, dateStr, store);
    const meals = store.getMealsByDate(user.id, dateStr);
    const history = store.getChatHistory(user.id, 30);

    const macros = {
      target_kcal: budget.target_kcal,
      consumed_kcal: budget.consumed_kcal,
      remaining_kcal: budget.remaining_kcal,
      protein_g: budget.macro_breakdown.protein_consumed_g,
      carb_g: budget.macro_breakdown.carbs_consumed_g,
      fat_g: budget.macro_breakdown.fat_consumed_g,
      fiber_g: budget.macro_breakdown.fiber_consumed_g,
      sodium_mg: budget.health_metrics.sodium_mg,
      potassium_mg: budget.health_metrics.potassium_mg,
      saturated_fat_g: budget.health_metrics.saturated_fat_g,
      free_sugar_g: budget.health_metrics.free_sugar_g,
      produce_g: budget.health_metrics.produce_g,
    };

    const reply = await generateCopilotReply({
      message,
      macros,
      profile: user.profile,
      meals,
      history,
    });

    if (!store.getUserById(user.id)) {
      res.status(401).json({ detail: 'Account no longer exists.' });
      return;
    }

    store.addChatMessage(user.id, 'user', message);
    store.addChatMessage(user.id, 'assistant', reply);

    res.json({ reply, macros });
  });

  // ---- Rollups & Weekly Digest (§10 Rule-Based Gap Swaps) ----
  router.get('/days/:day', (req: AuthedRequest, res) => {
    const parsedDate = parseValidatedDateParam(paramStr(req.params.day));
    if (!parsedDate.ok) {
      res.status(400).json({ detail: 'Invalid day parameter; expected YYYY-MM-DD.' });
      return;
    }
    const dateStr = parsedDate.dateStr;
    const budget = computeDailyBudgetData(req.user!, dateStr, store);
    const meals = store.getMealsByDate(req.user!.id, dateStr);
    res.json({
      date: dateStr,
      meals_logged: meals.length,
      consumed_kcal: budget.consumed_kcal,
      target_kcal: budget.target_kcal,
      macro_breakdown: budget.macro_breakdown,
    });
  });

  router.get('/weeks/:isoWeek', (req: AuthedRequest, res) => {
    const user = req.user!;
    const isoWeekParam = paramStr(req.params.isoWeek);
    const weekBounds = parseIsoWeekDateRange(isoWeekParam);
    if (!weekBounds) {
      res.status(400).json({ detail: 'Invalid ISO week format; expected YYYY-Www (e.g. 2026-W48).' });
      return;
    }
    const { startDate, endDate } = weekBounds;
    const userMeals = store
      .getMealsForUser(user.id)
      .filter((m) => m.local_date >= startDate && m.local_date <= endDate);

    const byDate = new Map<
      string,
      { kcal: number; protein: number; fiber: number; sodium: number; potassium: number; satFat: number; freeSugar: number; produce: number }
    >();
    for (const m of userMeals) {
      const cur = byDate.get(m.local_date) ?? {
        kcal: 0,
        protein: 0,
        fiber: 0,
        sodium: 0,
        potassium: 0,
        satFat: 0,
        freeSugar: 0,
        produce: 0,
      };
      cur.kcal += m.kcal_mean;
      cur.protein += m.total_protein_g;
      cur.fiber += m.total_fiber_g;
      cur.sodium += Number(m.total_sodium_mg ?? m.items.reduce((s, it) => s + Number(it.sodium_mg ?? 0), 0));
      cur.potassium += Number(m.total_potassium_mg ?? m.items.reduce((s, it) => s + Number(it.potassium_mg ?? 0), 0));
      cur.satFat += Number(m.total_saturated_fat_g ?? m.items.reduce((s, it) => s + Number(it.saturated_fat_g ?? 0), 0));
      cur.freeSugar += Number(m.total_free_sugar_g ?? m.items.reduce((s, it) => s + Number(it.free_sugar_g ?? 0), 0));
      cur.produce += Number(m.total_produce_g ?? m.items.reduce((s, it) => s + Number(it.produce_g ?? 0), 0));
      byDate.set(m.local_date, cur);
    }

    const daysLogged = Math.min(7, byDate.size);
    const totals = Array.from(byDate.values());
    const totalProtein = totals.reduce((s, d) => s + d.protein, 0);
    const totalFiber = totals.reduce((s, d) => s + d.fiber, 0);
    const totalProduce = totals.reduce((s, d) => s + d.produce, 0);
    const avgKcal = daysLogged > 0 ? round1(totals.reduce((s, d) => s + d.kcal, 0) / daysLogged) : 0;
    const avgProtein = daysLogged > 0 ? round1(totalProtein / daysLogged) : 0;
    const avgFiber = daysLogged > 0 ? round1(totalFiber / daysLogged) : 0;
    const avgProduce = daysLogged > 0 ? round1(totalProduce / daysLogged) : 0;
    const avgSodium = daysLogged > 0 ? round1(totals.reduce((s, d) => s + d.sodium, 0) / daysLogged) : 0;
    const avgPotassium = daysLogged > 0 ? round1(totals.reduce((s, d) => s + d.potassium, 0) / daysLogged) : 0;
    const avgSatFat = daysLogged > 0 ? round1(totals.reduce((s, d) => s + d.satFat, 0) / daysLogged) : 0;
    const avgFreeSugar = daysLogged > 0 ? round1(totals.reduce((s, d) => s + d.freeSugar, 0) / daysLogged) : 0;

    const dailyTargets = getUserDailyTargets(user.profile);
    const activeDays = Math.max(1, daysLogged);
    const swapResult = computeWeeklyNutrientSwaps({
      consumedWeeklyProteinG: totalProtein,
      consumedWeeklyFiberG: totalFiber,
      targetWeeklyProteinG: dailyTargets.target_protein_g * activeDays,
      targetWeeklyFiberG: dailyTargets.target_fiber_g * activeDays,
      consumedWeeklyProduceG: totalProduce,
      targetWeeklyProduceG: CARDIOMETABOLIC_GUIDELINES.WHO_PRODUCE_MIN_G * activeDays,
      dietType: user.profile.diet_type || 'veg',
      allergies: user.profile.allergies || [],
    });

    res.json({
      iso_week: isoWeekParam,
      days_logged: daysLogged,
      avg_kcal: avgKcal,
      avg_protein_g: avgProtein,
      avg_fiber_g: avgFiber,
      avg_produce_g: avgProduce,
      avg_sodium_mg: avgSodium,
      avg_potassium_mg: avgPotassium,
      avg_saturated_fat_g: avgSatFat,
      avg_free_sugar_g: avgFreeSugar,
      nutrient_gaps: swapResult.gaps,
      top_swaps: swapResult.top_swaps,
      disclaimer: DISCLAIMER_TEXT,
    });
  });

  // ---- Accuracy Monitor ----
  router.get('/monitor/accuracy', (req: AuthedRequest, res) => {
    const user = req.user!;
    const days = Math.max(1, Math.min(365, Number(req.query.days) || 30));
    const cutoffMs = Date.now() - days * 86400 * 1000;

    const userMeals = store
      .getMealsForUser(user.id)
      .filter((m) => new Date(m.captured_at).getTime() >= cutoffMs);
    const snapshots = store.getSnapshotsForUser(user.id);

    let editedMeals = 0;
    let totalItems = 0;
    let editedItems = 0;
    let identityCorrections = 0;
    let missedAdded = 0;
    let scaleCheckedItems = 0;
    let absErrSum = 0;
    let signedErrSum = 0;
    let truthSum = 0;
    let fullyVerifiedMeals = 0;
    let coveredVerifiedMeals = 0;
    let qAsked = 0;
    let qAnswered = 0;
    let qSkipped = 0;

    for (const m of userMeals) {
      const snap = snapshots.get(m.id);
      const snapMap = new Map((snap?.items ?? []).map((s) => [s.item_id, s]));
      const currentIds = new Set(m.items.map((it) => it.id));
      let mealWasEdited = false;

      if (m.question) {
        qAsked += 1;
        if (m.question.skipped) qSkipped += 1;
        else if (m.question.answered_at) qAnswered += 1;
      }

      if (snap && snap.items.length > 0) {
        for (const s of snap.items) {
          if (!currentIds.has(s.item_id)) {
            editedItems += 1;
            totalItems += 1;
            mealWasEdited = true;
          }
        }
        const origItems = m.items.filter((it) => snapMap.has(it.id));
        if (origItems.length === snap.items.length && origItems.every((it) => it.is_scale_verified)) {
          fullyVerifiedMeals += 1;
          const origTotalKcal = origItems.reduce((sum, it) => sum + it.kcal_mean, 0);
          if (origTotalKcal >= snap.kcal_p10 && origTotalKcal <= snap.kcal_p90) {
            coveredVerifiedMeals += 1;
          }
        }
      }

      for (const it of m.items) {
        totalItems += 1;
        const orig = snapMap.get(it.id);
        if (!orig) {
          if (!it.is_refill) {
            missedAdded += 1;
            mealWasEdited = true;
          }
        } else {
          if (Math.abs(it.grams_mean - orig.grams_mean) >= 2.0) {
            editedItems += 1;
            mealWasEdited = true;
          }
          if (it.food_id !== orig.food_id) {
            identityCorrections += 1;
            mealWasEdited = true;
          }
        }
        if (it.is_scale_verified) {
          scaleCheckedItems += 1;
          const pred = orig?.grams_mean ?? it.vlm_grams_raw;
          absErrSum += Math.abs(pred - it.grams_mean);
          signedErrSum += pred - it.grams_mean;
          truthSum += it.grams_mean;
        }
      }
      if (mealWasEdited) editedMeals += 1;
    }

    const priors = store.getUnitPriorsForUser(user.id).map((p) => ({
      unit: p.unit,
      context: p.context,
      typical_ml_or_g: Math.round(Math.exp(p.mu_log)),
      sigma2_log: Math.round(p.sigma2_log * 1000) / 1000,
      observations: p.n_obs,
    }));

    const conformal = store.getConformalCalibrationForUser(user.id);

    res.json({
      window_days: days,
      meals_analysed: userMeals.length,
      meal_edit_rate: userMeals.length > 0 ? round1((editedMeals / userMeals.length) * 100) / 100 : null,
      item_edit_rate: totalItems > 0 ? round1((editedItems / totalItems) * 100) / 100 : null,
      dish_identity_corrections: identityCorrections,
      missed_dishes_added_by_user: missedAdded,
      scale_checked_items: scaleCheckedItems,
      scale_mae_g: scaleCheckedItems > 0 ? round1(absErrSum / scaleCheckedItems) : null,
      scale_bias_pct:
        scaleCheckedItems > 0 && truthSum > 0 ? round1((signedErrSum / truthSum) * 100) : null,
      fully_verified_meals: fullyVerifiedMeals,
      interval_coverage_verified:
        fullyVerifiedMeals > 0 ? round1((coveredVerifiedMeals / fullyVerifiedMeals) * 100) / 100 : null,
      questions: {
        asked: qAsked,
        answered: qAnswered,
        skipped: qSkipped,
      },
      priors,
      calibration: {
        version: 'conformal-v1',
        provisional: conformal.provisional,
        q_hat: conformal.qHat,
        fitted_meals: conformal.fittedMeals,
        coverage_holdout:
          fullyVerifiedMeals > 0 ? round1((coveredVerifiedMeals / fullyVerifiedMeals) * 100) / 100 : null,
      },
    });
  });

  return router;
}
