import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import type {
  MealItemRecord,
  MealRecord,
  UserRecord,
  VesselRecord,
  VesselTopology,
} from '../types.js';
import {
  calculateBmr,
  calculateMifflinStJeorFloor,
  DEFAULT_FIBER_TARGET_G,
  DISCLAIMER_TEXT,
  effectiveAnthropometrics,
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
  computeWeeklyNutrientSwaps,
  estimatePortionGrams,
  formatMealItemResponse,
  getFoodById,
  loadFoodCatalog,
  parseTextMeal,
  recalculateMealTotals,
  resolveFood,
  searchFoods,
} from '../domain/nutrition.js';
import {
  getPopulationPrior,
  inferPortionDistribution,
  isVolumeUnit,
  updateUnitPrior,
} from '../domain/priors.js';
import { allocateMealQuestion } from '../domain/allocator.js';
import { extractLocalDate, formatLocalDate, store } from '../store/sqliteStore.js';
import { isGeminiConfigured } from '../services/geminiClient.js';
import { analyzeMealImage, calibrateVesselPhoto } from '../services/vision.js';
import { generateCopilotReply } from '../services/copilot.js';

const JWT_SECRET = process.env.SECRET_KEY || crypto.randomBytes(32).toString('hex');
const ALLOWED_IMAGE_MIME_RE = /^image\/(jpeg|jpg|png|webp|heic|heif)$/i;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || '').trim();
    if (!ALLOWED_IMAGE_MIME_RE.test(mime)) {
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

export function signAccessToken(userId: string): string {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: '7d' });
}

export function verifyAccessToken(authHeader?: string): UserRecord | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET) as { sub?: string };
    if (!payload.sub) return null;
    return store.getUserById(payload.sub);
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const user = verifyAccessToken(req.headers.authorization);
  if (!user) {
    res.status(401).json({ detail: 'Not authenticated' });
    return;
  }
  req.user = user;
  next();
}

function formatMealDetail(meal: MealRecord) {
  const activeQuestion =
    meal.question && !meal.question.answered_at && !meal.question.skipped
      ? meal.question
      : null;
  const budget = store.getOrCreateDailyBudget(meal.user_id);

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
      carb_g: meal.total_carbs_g,
      carbs_g: meal.total_carbs_g,
      fat_g: meal.total_fat_g,
      fibre_g: meal.total_fiber_g,
      fiber_g: meal.total_fiber_g,
    },
    question: activeQuestion,
    budget: {
      total: budget.budget_total,
      used: budget.budget_used,
    },
  };
}

function computeDailyBudgetData(user: UserRecord, dateStr: string) {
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

  for (const m of meals) {
    consumedKcal += m.kcal_mean;
    varKcal += m.kcal_sd * m.kcal_sd;
    pro += m.total_protein_g;
    carb += m.total_carbs_g;
    fat += m.total_fat_g;
    fiber += m.total_fiber_g;
  }

  const sd = meals.length > 0 ? round1(Math.sqrt(varKcal)) : 0;
  const conformal = store.getConformalCalibrationForUser(user.id);
  const bounds = calibrateConformalBounds(consumedKcal, sd, conformal.qHat);
  const effectiveTarget = guard.effective_target_kcal;
  const remainingKcal = Math.max(0, round1(effectiveTarget - consumedKcal));
  const progressPct =
    effectiveTarget > 0 ? round1(Math.min(100, (consumedKcal / effectiveTarget) * 100)) : 0;

  const userVessels = store.seedVesselsIfEmpty(user.id, user.is_demo);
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
      fiber_target_g: DEFAULT_FIBER_TARGET_G,
    },
    gentle_mode_enabled: true,
    disclaimer: DISCLAIMER_TEXT,
  };
}

function buildMealItemFromPerception(params: {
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
}): MealItemRecord {
  const match = resolveFood(params.labelRaw);
  const food = match.food;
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

  let reason = food ? `${food.source} table match (${match.resolution_tier})` : 'General portion estimate';
  if (params.calibratedVesselMl && isVolumeUnit(params.unit)) {
    reason = `Calibrated vessel (${Math.round(params.calibratedVesselMl)} ml) + ${food?.source ?? 'density'} lookup`;
  } else if (prior && prior.n_obs > 0 && params.context !== 'commercial') {
    reason = `Personal ${params.unit.replace(/_/g, ' ')} prior (${prior.n_obs} obs) + ${food?.source ?? 'lookup'}`;
  }

  return {
    id: crypto.randomUUID(),
    meal_id: params.mealId,
    food_id: food?.id ?? null,
    dish_label_raw: params.labelRaw,
    dish_name: food?.name_en ?? params.labelRaw,
    resolution_tier: match.resolution_tier,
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
    oil_multiplier: 1.0,
    portion_source: portionSource,
    ask_value: kcalSd,
    is_refill: Boolean(params.isRefill),
    is_scale_verified: portionSource === 'user_scale',
    vlm_grams_raw: params.vlmGrams && params.vlmGrams > 0 ? round1(params.vlmGrams) : grams,
    occlusion: params.occlusion ?? 'none',
    ingredient_guess: params.ingredientGuess ?? [],
    reason,
    dish_uncertain: match.resolution_tier === 'unresolved' || (params.confidence ?? 1) < 0.65,
    provenance_citation: food ? `${food.source} ${food.source_code}` : 'ICMR-NIN IFCT 2017',
  };
}

function updateItemWeight(
  item: MealItemRecord,
  newGrams: number,
  portionSource: string,
  isScaleVerified = false
): void {
  const grams = Math.max(5.0, round1(newGrams));
  const food = getFoodById(item.food_id);
  const macros = computeMacrosForFood(item.dish_name, grams, food, item.oil_multiplier);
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
  item.portion_source = portionSource;
  if (isScaleVerified) item.is_scale_verified = true;
}

/**
 * Applies the exact §6.2 Context-Gated Conjugate Normal-Normal Bayesian Prior Update
 * with 2.8-sigma outlier gate, 3-strike reset, and Home/Away commercial freeze gate.
 */
function applyBayesianPriorObservation(params: {
  userId: string;
  item: MealItemRecord;
  context: MealRecord['context'];
  observedGrams: number;
  unitCount: number | null;
  triggeredBy: string | null;
}): void {
  // Asymmetric Dining Gate (§6.1.2): Never update personal priors on commercial / dining-out meals
  if (params.context === 'commercial') return;
  if (!params.item.unit || params.item.unit === 'g' || params.item.unit === 'none') return;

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

interface SwapCandidate {
  name: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  rationale: string;
  recipe_summary: string;
  diets: string[];
  allergens: string[];
}

const DINNER_SWAP_CATALOG: SwapCandidate[] = [
  {
    name: 'Rajma Bowl + 1 Roti',
    calories: 380,
    protein_g: 16,
    carbs_g: 62,
    fat_g: 7,
    fiber_g: 12,
    rationale: 'Plant protein & slow-release fiber that fills your evening gap comfortably.',
    recipe_summary: '1 bowl rajma and 1 roti',
    diets: ['veg', 'vegan', 'eggetarian', 'non_veg'],
    allergens: ['gluten', 'wheat'],
  },
  {
    name: 'Paneer Bhurji + Salad',
    calories: 340,
    protein_g: 22,
    carbs_g: 12,
    fat_g: 22,
    fiber_g: 4,
    rationale: 'High-protein, low-carb vegetarian dinner to close your protein goal.',
    recipe_summary: '150g paneer bhurji and 1 bowl cucumber salad',
    diets: ['veg', 'eggetarian', 'non_veg', 'jain'],
    allergens: ['dairy', 'milk'],
  },
  {
    name: 'Chana Masala + 1 Roti',
    calories: 365,
    protein_g: 15,
    carbs_g: 58,
    fat_g: 8,
    fiber_g: 11,
    rationale: 'Rich in chickpea protein and fiber, 100% plant-based.',
    recipe_summary: '1 bowl chana masala and 1 roti',
    diets: ['veg', 'vegan', 'eggetarian', 'non_veg'],
    allergens: ['gluten', 'wheat'],
  },
  {
    name: 'Moong Dal Khichdi + Curd',
    calories: 320,
    protein_g: 14,
    carbs_g: 52,
    fat_g: 6,
    fiber_g: 7,
    rationale: 'Gentle on digestion with balanced lentils, rice, and probiotic curd.',
    recipe_summary: '1 bowl moong dal khichdi and 1 katori curd',
    diets: ['veg', 'eggetarian', 'non_veg', 'jain'],
    allergens: ['dairy', 'milk'],
  },
  {
    name: 'Grilled Chicken + Dal',
    calories: 370,
    protein_g: 36,
    carbs_g: 20,
    fat_g: 14,
    fiber_g: 6,
    rationale: 'Lean protein boost paired with warm home-style dal.',
    recipe_summary: '150g chicken tikka and 1 katori dal',
    diets: ['non_veg'],
    allergens: [],
  },
  {
    name: 'Tofu Bhurji + Brown Rice',
    calories: 350,
    protein_g: 20,
    carbs_g: 42,
    fat_g: 11,
    fiber_g: 6,
    rationale: 'Dairy-free, gluten-free high-protein evening bowl.',
    recipe_summary: '150g tofu and 1 katori rice',
    diets: ['veg', 'vegan', 'eggetarian', 'non_veg', 'jain'],
    allergens: ['soy'],
  },
];

function createApiRouter(): express.Router {
  const router = express.Router();

  // ---- Health ----
  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'messmate-api',
      runtime: 'node-express',
      storage: 'sqlite',
      gemini_configured: isGeminiConfigured(),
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
    const demoUser = store.getOrCreateDemoUser();
    const token = signAccessToken(demoUser.id);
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
        height_cm: sex === 'female' ? 162 : 175,
        weight_kg: sex === 'female' ? 60 : 70,
        activity_level: 'moderate',
        goal: 'maintain',
        target_kcal: null,
        diet_type: 'veg',
        allergies: [],
        conditions: [],
        region: 'India',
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
    store.seedVesselsIfEmpty(userId, false);

    res.status(201).json({
      access_token: signAccessToken(userId),
      token_type: 'bearer',
      user_id: userId,
      is_demo: false,
    });
  });

  router.post('/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (email === 'demo@messmate.app') {
      store.getOrCreateDemoUser();
    }

    const user = store.getUserByEmail(email);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      res.status(401).json({ detail: 'Invalid email or password.' });
      return;
    }

    res.json({
      access_token: signAccessToken(user.id),
      token_type: 'bearer',
      user_id: user.id,
      is_demo: user.is_demo,
    });
  });

  // ---- All routes below require authentication ----
  router.use(requireAuth);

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
    if (body.sex && ['male', 'female', 'other'].includes(String(body.sex))) {
      user.profile.sex = body.sex;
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
    if (
      body.activity_level &&
      ['sedentary', 'light', 'moderate', 'active', 'very_active'].includes(body.activity_level)
    ) {
      user.profile.activity_level = body.activity_level;
    }
    if (body.goal && ['maintain', 'lose', 'gain', 'awareness'].includes(body.goal)) {
      user.profile.goal = body.goal;
    }
    if (body.diet_type && ['veg', 'eggetarian', 'non_veg', 'vegan', 'jain'].includes(body.diet_type)) {
      user.profile.diet_type = body.diet_type;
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
    const granted = Boolean(req.body?.granted);
    const noticeVersion = String(req.body?.notice_version || 'v1.0');
    if (!purpose) {
      res.status(400).json({ detail: 'Consent purpose is required.' });
      return;
    }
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
    const anonId = crypto.createHash('sha256').update(user.id).digest('hex').slice(0, 16);

    const meals = store.getMealsForUser(user.id, true).map(formatMealDetail);
    const vessels = store.getVessels(user.id);
    const consents = store.getConsents(user.id);
    const chatHistory = store.getChatHistory(user.id, 500);
    const modelRuns = store.getModelRunsForUser(user.id);
    const corrections = store.getCorrectionsForUser(user.id);
    const unitPriors = store.getUnitPriorsForUser(user.id);
    const unitPriorHistory = store.getUnitPriorHistory(user.id);
    const events = store.getEventsForUser(user.id);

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
    const dateStr = extractLocalDate(typeof req.query.date === 'string' ? req.query.date : null);
    res.json(computeDailyBudgetData(req.user!, dateStr));
  });

  router.get('/dashboard/gap-helper', (req: AuthedRequest, res) => {
    const user = req.user!;
    const dateStr = extractLocalDate(typeof req.query.date === 'string' ? req.query.date : null);
    const budget = computeDailyBudgetData(user, dateStr);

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
    const userAllergies = user.profile.allergies.map((a) => a.toLowerCase());

    let swaps = DINNER_SWAP_CATALOG.filter((s) => {
      if (!s.diets.includes(diet)) return false;
      if (s.allergens.some((al) => userAllergies.some((ua) => ua.includes(al) || al.includes(ua)))) {
        return false;
      }
      return true;
    });
    if (swaps.length === 0) {
      swaps = DINNER_SWAP_CATALOG.slice(0, 2);
    }

    const formattedSwaps = swaps.slice(0, 3).map((s) => ({
      name: s.name,
      calories: s.calories,
      protein_g: s.protein_g,
      fiber_g: s.fiber_g,
      rationale: s.rationale,
      one_tap_payload: {
        dish_name: s.name,
        meal_slot: 'dinner',
        estimated_kcal: s.calories,
        protein_g: s.protein_g,
        carbs_g: s.carbs_g,
        fat_g: s.fat_g,
        fiber_g: s.fiber_g,
        recipe_summary: s.recipe_summary,
      },
    }));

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
      source: f.source,
      default_unit: f.default_unit,
      pop_grams_per_unit: f.pop_grams_per_unit,
    }));
    res.json(matches);
  });

  // ---- Meals ----
  router.get('/meals', (req: AuthedRequest, res) => {
    const dateStr = extractLocalDate(typeof req.query.date === 'string' ? req.query.date : null);
    const meals = store.getMealsByDate(req.user!.id, dateStr).map(formatMealDetail);
    res.json(meals);
  });

  const handlePhotoMealUpload = async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(400).json({ detail: 'Meal image file is required.' });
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
    const localDate = extractLocalDate(capturedAt);
    const vesselId = typeof req.body?.vessel_id === 'string' && req.body.vessel_id ? req.body.vessel_id : null;
    const pitchAngle = req.body?.pitch_angle_deg !== undefined ? Number(req.body.pitch_angle_deg) : null;

    const imageKey = store.saveMealMedia(user.id, mealId, file.buffer, file.mimetype || 'image/jpeg');
    store.logEvent(user.id, 'capture_submitted', { meal_id: mealId, source: 'photo', context, meal_slot: mealSlot });

    const candidateVessel = vesselId ? store.getVesselById(vesselId) : null;
    const vessel = candidateVessel && candidateVessel.user_id === user.id ? candidateVessel : null;

    const perception = await analyzeMealImage(file.buffer, file.mimetype || 'image/jpeg', mealSlot, vessel);

    // Spec §9.1: If live VLM failed after retry, persist failed meal + model_runs provenance cleanly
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
        image_key: imageKey,
        vessel_id: vessel ? vessel.id : null,
        pitch_angle_deg: Number.isFinite(pitchAngle) ? pitchAngle : null,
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

    const items: MealItemRecord[] = perception.items.map((dish) => {
      const arch = dish.vessel_archetype || 'standard_bowl';
      const useVesselMl =
        vessel && vessel.capacity_ml > 0 && isVolumeUnit(arch) ? vessel.capacity_ml : null;
      return buildMealItemFromPerception({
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
      });
    });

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
      pitch_angle_deg: Number.isFinite(pitchAngle) ? pitchAngle : null,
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

    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(meal, conformal.qHat);

    // Exact §6.3 Thali-Robust Budget-Pressure VoI Question Allocator
    const budget = store.getOrCreateDailyBudget(user.id);
    const vHistory = store.getAskValueHistory(user.id);
    const alloc = allocateMealQuestion({
      mealId,
      mealSlot,
      items: meal.items,
      budgetTotal: budget.budget_total,
      budgetUsed: budget.budget_used,
      vHistory,
      catalog: loadFoodCatalog(),
    });
    if (alloc.question) {
      meal.question = alloc.question;
      store.incrementDailyBudgetUsed(user.id);
      store.logEvent(user.id, 'question_shown', {
        meal_id: mealId,
        question_type: alloc.question.question_type,
        ask_value: alloc.question.ask_value,
      });
    }

    store.saveMeal(meal);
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
    store.recordSnapshot(meal);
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
  };

  router.post('/meals', upload.single('file'), handlePhotoMealUpload);
  router.post('/meals/upload', upload.single('file'), handlePhotoMealUpload);
  router.post('/meals/photo', upload.single('file'), handlePhotoMealUpload);

  router.post('/meals/text', (req: AuthedRequest, res) => {
    const user = req.user!;
    const text = String(req.body?.text || '').trim();
    if (text.length < 2) {
      res.status(400).json({ detail: 'Meal description text is required.' });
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
    const localDate = extractLocalDate(capturedAt);

    const mealId = crypto.randomUUID();
    const parsedItems = parseTextMeal(text);
    const items: MealItemRecord[] = parsedItems.map((p) => {
      const match = resolveFood(p.dish_label);
      const fallbackGrams = estimatePortionGrams(p, match.food);
      return buildMealItemFromPerception({
        userId: user.id,
        mealId,
        labelRaw: p.dish_label,
        unit: p.unit,
        unitCount: p.unit === 'g' ? 1 : p.unit_count,
        context,
        vlmGrams: p.unit === 'g' ? p.unit_count : fallbackGrams,
        portionSourceOverride: p.unit === 'g' ? 'user' : undefined,
      });
    });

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

    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(meal, conformal.qHat);

    const budget = store.getOrCreateDailyBudget(user.id);
    const vHistory = store.getAskValueHistory(user.id);
    const alloc = allocateMealQuestion({
      mealId,
      mealSlot,
      items: meal.items,
      budgetTotal: budget.budget_total,
      budgetUsed: budget.budget_used,
      vHistory,
      catalog: loadFoodCatalog(),
    });
    if (alloc.question) {
      meal.question = alloc.question;
      store.incrementDailyBudgetUsed(user.id);
      store.logEvent(user.id, 'question_shown', {
        meal_id: mealId,
        question_type: alloc.question.question_type,
        ask_value: alloc.question.ask_value,
      });
    }

    store.saveMeal(meal);
    store.recordSnapshot(meal);
    store.logEvent(user.id, 'capture_submitted', { meal_id: mealId, source: 'text', context });
    store.logEvent(user.id, 'analysis_shown', { meal_id: mealId, items_count: meal.items.length, kcal_mean: meal.kcal_mean });

    res.status(201).json(formatMealDetail(meal));
  });

  router.get('/meals/:id', (req: AuthedRequest, res) => {
    const meal = store.getMealById(paramStr(req.params.id));
    if (!meal || meal.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    res.json(formatMealDetail(meal));
  });

  router.post('/meals/:id/confirm', (req: AuthedRequest, res) => {
    const meal = store.getMealById(paramStr(req.params.id));
    if (!meal || meal.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    meal.status = 'confirmed';
    const conformal = store.getConformalCalibrationForUser(req.user!.id);
    recalculateMealTotals(meal, conformal.qHat);
    store.saveMeal(meal);
    res.json(formatMealDetail(meal));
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
    const meal = store.getMealById(paramStr(req.params.id));
    if (!meal || meal.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    const preset = String(req.body?.preset || '').toLowerCase();
    const presetMap: Record<string, { label: string; grams: number; unit: string; count: number }> = {
      roti: { label: 'roti', grams: 40, unit: 'slice_piece', count: 1 },
      dal: { label: 'dal tadka', grams: 75, unit: 'small_bowl', count: 0.5 },
      rice: { label: 'cooked white rice', grams: 150, unit: 'small_bowl', count: 1 },
    };
    const cfg = presetMap[preset] ?? {
      label: preset || 'roti',
      grams: Number(req.body?.grams) > 0 ? Number(req.body.grams) : 75,
      unit: 'small_bowl',
      count: 1,
    };

    const refillItem = buildMealItemFromPerception({
      userId: req.user!.id,
      mealId: meal.id,
      labelRaw: cfg.label,
      unit: cfg.unit,
      unitCount: cfg.count,
      context: meal.context,
      vlmGrams: cfg.grams,
      portionSourceOverride: 'refill_preset',
      isRefill: true,
    });
    meal.items.push(refillItem);
    const conformal = store.getConformalCalibrationForUser(req.user!.id);
    recalculateMealTotals(meal, conformal.qHat);
    store.saveMeal(meal);
    store.logEvent(req.user!.id, 'refill_added', { meal_id: meal.id, preset, grams: refillItem.grams_mean });

    res.status(201).json({
      item: formatMealItemResponse(refillItem),
      meal: formatMealDetail(meal),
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
      res.json(formatMealDetail(meal));
      return;
    }

    const skipped = forceSkip || Boolean(req.body?.skipped);
    const answer = req.body?.answer !== undefined ? String(req.body.answer) : null;
    meal.question.answered_at = new Date().toISOString();
    meal.question.skipped = skipped;
    meal.question.answer = skipped ? null : answer;

    if (skipped) {
      store.logEvent(user.id, 'question_skipped', {
        meal_id: meal.id,
        question_type: meal.question.question_type,
      });
    } else if (answer) {
      const targetItem =
        meal.items.find((it) => it.id === meal.question?.meal_item_id) ?? meal.items[0];

      if (targetItem && meal.question.question_type === 'oil_level') {
        const oldMult = targetItem.oil_multiplier;
        const multMap: Record<string, number> = {
          light: 0.85,
          normal: 1.0,
          rich: 1.25,
        };
        const mult = multMap[answer.toLowerCase()] ?? 1.0;
        targetItem.oil_multiplier = mult;
        targetItem.reason = `Adjusted for ${answer.toLowerCase()} oil richness`;
        updateItemWeight(targetItem, targetItem.grams_mean, 'user', targetItem.is_scale_verified);
        store.appendCorrection({
          user_id: user.id,
          meal_item_id: targetItem.id,
          field: 'oil_level',
          old_value: oldMult,
          new_value: { answer: answer.toLowerCase(), oil_multiplier: mult },
          source: 'question',
        });
      } else if (targetItem && meal.question.question_type === 'unit_count') {
        const parsedCount = Number(answer.replace('+', ''));
        if (Number.isFinite(parsedCount) && parsedCount > 0) {
          const oldCount = targetItem.unit_count || 1;
          const oldGrams = targetItem.grams_mean;
          const perUnitGrams = oldCount > 0 ? oldGrams / oldCount : oldGrams;
          const newGrams = Math.max(5.0, round1(perUnitGrams * parsedCount));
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
          // Update Bayesian unit prior using VLM/estimated mass vs user-confirmed tap count (§6.2)
          applyBayesianPriorObservation({
            userId: user.id,
            item: targetItem,
            context: meal.context,
            observedGrams: targetItem.vlm_grams_raw || targetItem.grams_mean,
            unitCount: parsedCount,
            triggeredBy: corr.id,
          });
        }
      } else if (targetItem && meal.question.question_type === 'dish_disambiguation') {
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
    res.json(formatMealDetail(meal));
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
    const exactGrams = req.body?.exact_grams !== undefined ? Number(req.body.exact_grams) : null;
    const deltaGrams = req.body?.delta_grams !== undefined ? Number(req.body.delta_grams) : null;
    let nextGrams = item.grams_mean;
    if (exactGrams !== null && Number.isFinite(exactGrams)) {
      nextGrams = exactGrams;
    } else if (deltaGrams !== null && Number.isFinite(deltaGrams)) {
      nextGrams = item.grams_mean + deltaGrams;
    }

    updateItemWeight(item, nextGrams, 'user_stepper', item.is_scale_verified);
    item.reason = 'Adjusted via 5g weight stepper';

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
    res.json(formatMealDetail(meal));
  });

  router.post('/meals/:mealId/supplemental-items', (req: AuthedRequest, res) => {
    const user = req.user!;
    const meal = store.getMealById(paramStr(req.params.mealId));
    if (!meal || meal.user_id !== user.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    const dishName = String(req.body?.dish_name || '').trim();
    const grams = Number(req.body?.grams);
    if (!dishName || !Number.isFinite(grams) || grams <= 0) {
      res.status(400).json({ detail: 'Valid dish_name and positive grams are required.' });
      return;
    }

    const item = buildMealItemFromPerception({
      userId: user.id,
      mealId: meal.id,
      labelRaw: dishName,
      unit: 'g',
      unitCount: 1,
      context: meal.context,
      vlmGrams: grams,
      portionSourceOverride: 'user',
    });
    meal.items.push(item);
    store.appendCorrection({
      user_id: user.id,
      meal_item_id: item.id,
      field: 'add_item',
      old_value: null,
      new_value: { dish_name: item.dish_name, grams: item.grams_mean },
      source: 'manual_edit',
    });
    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(meal, conformal.qHat);
    store.saveMeal(meal);
    res.status(201).json(formatMealItemResponse(item));
  });

  router.post('/meals/:mealId/scale-sync', (req: AuthedRequest, res) => {
    const user = req.user!;
    const meal = store.getMealById(paramStr(req.params.mealId));
    if (!meal || meal.user_id !== user.id) {
      res.status(404).json({ detail: 'Meal not found.' });
      return;
    }
    const gross = Number(req.body?.scale_reading_grams);
    const tare = Number(req.body?.tare_grams || 0);
    const itemId = req.body?.item_id ? String(req.body.item_id) : null;
    if (!Number.isFinite(gross) || gross <= 0 || tare < 0 || tare >= gross) {
      res.status(400).json({ detail: 'Provide valid scale_reading_grams greater than tare_grams.' });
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
    });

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

    res.json(formatMealItemResponse(item));
  });

  router.patch('/meal-items/:itemId', (req: AuthedRequest, res) => {
    const user = req.user!;
    const itemIdParam = paramStr(req.params.itemId);
    const targetMeal = store.findMealByItemId(user.id, itemIdParam);
    const targetItem = targetMeal?.items.find((it) => it.id === itemIdParam) ?? null;
    if (!targetMeal || !targetItem) {
      res.status(404).json({ detail: 'Meal item not found.' });
      return;
    }

    const oldDish = targetItem.dish_name;
    const oldGrams = targetItem.grams_mean;

    if (typeof req.body?.dish_label === 'string' && req.body.dish_label.trim()) {
      const label = req.body.dish_label.trim();
      const match = resolveFood(label);
      targetItem.dish_label_raw = label;
      targetItem.dish_name = match.food?.name_en ?? label;
      targetItem.food_id = match.food?.id ?? null;
      targetItem.resolution_tier = match.resolution_tier;
      targetItem.dish_uncertain = false;
      targetItem.provenance_citation = match.food
        ? `${match.food.source} ${match.food.source_code}`
        : 'User-confirmed label';
      targetItem.reason = match.food
        ? `Updated to ${match.food.name_en} (${match.food.source})`
        : 'Updated dish label';

      store.appendCorrection({
        user_id: user.id,
        meal_item_id: targetItem.id,
        field: 'dish',
        old_value: oldDish,
        new_value: targetItem.dish_name,
        source: 'manual_edit',
      });
    }
    if (req.body?.grams !== undefined && Number.isFinite(Number(req.body.grams))) {
      targetItem.grams_mean = Math.max(5.0, round1(Number(req.body.grams)));
      if (Math.abs(targetItem.grams_mean - oldGrams) >= 0.5) {
        store.appendCorrection({
          user_id: user.id,
          meal_item_id: targetItem.id,
          field: 'grams',
          old_value: oldGrams,
          new_value: targetItem.grams_mean,
          source: 'manual_edit',
        });
      }
    }
    if (typeof req.body?.unit === 'string') targetItem.unit = req.body.unit;
    if (req.body?.unit_count !== undefined && Number.isFinite(Number(req.body.unit_count))) {
      targetItem.unit_count = Number(req.body.unit_count);
    }

    updateItemWeight(
      targetItem,
      targetItem.grams_mean,
      targetItem.portion_source,
      targetItem.is_scale_verified
    );
    const conformal = store.getConformalCalibrationForUser(user.id);
    recalculateMealTotals(targetMeal, conformal.qHat);
    store.saveMeal(targetMeal);
    res.json(formatMealItemResponse(targetItem));
  });

  // ---- Vessels ----
  router.get('/vessels', (req: AuthedRequest, res) => {
    const vessels = store.seedVesselsIfEmpty(req.user!.id, req.user!.is_demo);
    const calibrated = vessels.filter((v) => v.calibration_status === 'calibrated');
    const avgPrecision =
      calibrated.length > 0
        ? calibrated.reduce((sum, v) => sum + (v.confidence_score || 0.9), 0) / calibrated.length
        : 0.92;

    res.json({
      vessels,
      stats: {
        active: calibrated.length,
        avg_precision: Math.round(avgPrecision * 1000) / 1000,
        pending: vessels.length - calibrated.length,
      },
    });
  });

  router.post('/vessels', (req: AuthedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const rawTopo = String(req.body?.shape_topology || 'parabolic_bowl') as VesselTopology;
    const topology: VesselTopology = VALID_TOPOLOGIES.has(rawTopo) ? rawTopo : 'parabolic_bowl';
    const rim = Number(req.body?.rim_diameter_cm);
    const base =
      req.body?.base_diameter_cm !== undefined && req.body?.base_diameter_cm !== null
        ? Number(req.body.base_diameter_cm)
        : null;
    const rawDepth =
      req.body?.depth_cm !== undefined && req.body?.depth_cm !== null ? Number(req.body.depth_cm) : null;
    const rawCap =
      req.body?.capacity_ml !== undefined && req.body?.capacity_ml !== null
        ? Number(req.body.capacity_ml)
        : null;

    if (!name || !Number.isFinite(rim) || rim <= 0) {
      res.status(400).json({ detail: 'Valid vessel name and rim_diameter_cm are required.' });
      return;
    }

    let depthCm: number;
    if (rawDepth !== null && Number.isFinite(rawDepth) && rawDepth > 0) {
      depthCm = round1(rawDepth);
    } else if (rawCap !== null && Number.isFinite(rawCap) && rawCap > 0) {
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
      base_diameter_cm: base !== null && Number.isFinite(base) ? round1(base) : null,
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
    if (req.body?.shape_topology && VALID_TOPOLOGIES.has(req.body.shape_topology)) {
      vessel.shape_topology = req.body.shape_topology;
    }
    if (req.body?.rim_diameter_cm !== undefined && Number(req.body.rim_diameter_cm) > 0) {
      vessel.rim_diameter_cm = round1(Number(req.body.rim_diameter_cm));
    }
    if (req.body?.base_diameter_cm !== undefined) {
      vessel.base_diameter_cm =
        req.body.base_diameter_cm === null ? null : round1(Number(req.body.base_diameter_cm));
    }
    if (req.body?.depth_cm !== undefined && Number(req.body.depth_cm) > 0) {
      vessel.depth_cm = round1(Number(req.body.depth_cm));
    } else if (req.body?.capacity_ml !== undefined && Number(req.body.capacity_ml) > 0) {
      vessel.depth_cm = solveDepthCmForCapacity({
        topology: vessel.shape_topology,
        rimDiameterCm: vessel.rim_diameter_cm,
        targetCapacityMl: Number(req.body.capacity_ml),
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
    const vessel = store.getVesselById(paramStr(req.params.id));
    if (!vessel || vessel.user_id !== req.user!.id) {
      res.status(404).json({ detail: 'Vessel not found.' });
      return;
    }

    const angleIndex =
      Number(req.body?.angle_index) || (vessel.calibration_status === 'pending_angle_2' ? 3 : 2);
    const pitchDeg = req.body?.pitch_angle_deg !== undefined ? Number(req.body.pitch_angle_deg) : 45;

    let visionMeta: Record<string, unknown> = {
      used_gemini: false,
      checkerboard_detected: false,
      rim_detected: false,
      notes: 'No photo buffer attached; retained nominal geometry.',
    };

    if (req.file?.buffer && req.file.buffer.length > 0) {
      const cal = await calibrateVesselPhoto({
        imageBuffer: req.file.buffer,
        mimeType: req.file.mimetype || 'image/jpeg',
        vessel,
        angleIndex,
        pitchAngleDeg: Number.isFinite(pitchDeg) ? pitchDeg : null,
      });

      if (cal.measured_rim_diameter_cm !== null) {
        vessel.rim_diameter_cm = cal.measured_rim_diameter_cm;
      }
      if (angleIndex >= 3 && cal.measured_depth_cm !== null) {
        vessel.depth_cm = cal.measured_depth_cm;
      }
      vessel.surface_area_cm2 = calculateSurfaceAreaCm2(vessel.rim_diameter_cm);
      vessel.capacity_ml = calculateTheoreticalVolumeMl({
        topology: vessel.shape_topology,
        rimDiameterCm: vessel.rim_diameter_cm,
        depthCm: vessel.depth_cm,
        baseDiameterCm: vessel.base_diameter_cm,
        surfaceAreaCm2: vessel.surface_area_cm2,
      });
      vessel.confidence_score = cal.confidence;

      visionMeta = {
        used_gemini: cal.used_gemini,
        model_name: cal.model_name,
        checkerboard_detected: cal.checkerboard_detected,
        rim_detected: cal.rim_detected,
        measured_rim_diameter_cm: cal.measured_rim_diameter_cm,
        measured_depth_cm: cal.measured_depth_cm,
        notes: cal.notes,
      };
    } else {
      vessel.confidence_score = angleIndex >= 3 ? 0.88 : 0.78;
    }

    if (angleIndex >= 3 || vessel.calibration_status === 'pending_angle_2') {
      vessel.calibration_status = 'calibrated';
    } else {
      vessel.calibration_status = 'pending_angle_2';
    }

    vessel.calibration_metadata = {
      ...vessel.calibration_metadata,
      ...visionMeta,
      last_angle_index: angleIndex,
      last_pitch_angle_deg: Number.isFinite(pitchDeg) ? pitchDeg : 45,
    };
    vessel.updated_at = new Date().toISOString();
    store.saveVessel(vessel);
    res.json(vessel);
  });

  // ---- Conversational Co-Pilot ----
  router.get('/chat/history', (req: AuthedRequest, res) => {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    res.json(store.getChatHistory(req.user!.id, limit));
  });

  router.post('/chat', async (req: AuthedRequest, res) => {
    const user = req.user!;
    const message = String(req.body?.message || '').trim();
    if (!message) {
      res.status(400).json({ detail: 'Message cannot be empty.' });
      return;
    }
    const dateStr = extractLocalDate(typeof req.body?.date_query === 'string' ? req.body.date_query : null);
    const budget = computeDailyBudgetData(user, dateStr);
    const meals = store.getMealsByDate(user.id, dateStr);
    const history = store.getChatHistory(user.id, 30);

    const macros = {
      target_kcal: budget.target_kcal,
      consumed_kcal: budget.consumed_kcal,
      remaining_kcal: budget.remaining_kcal,
      protein_g: budget.macro_breakdown.protein_consumed_g,
      carb_g: budget.macro_breakdown.carbs_consumed_g,
      fat_g: budget.macro_breakdown.fat_consumed_g,
    };

    const reply = await generateCopilotReply({
      message,
      macros,
      profile: user.profile,
      meals,
      history,
    });

    store.addChatMessage(user.id, 'user', message);
    store.addChatMessage(user.id, 'assistant', reply);

    res.json({ reply, macros });
  });

  // ---- Rollups & Weekly Digest (§10 Rule-Based Gap Swaps) ----
  router.get('/days/:day', (req: AuthedRequest, res) => {
    const dateStr = extractLocalDate(paramStr(req.params.day));
    const budget = computeDailyBudgetData(req.user!, dateStr);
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
    const cutoffDate = formatLocalDate(new Date(Date.now() - 6 * 86400 * 1000));
    const todayDate = formatLocalDate(new Date());
    const startDate = weekBounds ? weekBounds.startDate : cutoffDate;
    const endDate = weekBounds ? weekBounds.endDate : todayDate;
    const userMeals = store
      .getMealsForUser(user.id)
      .filter((m) => m.local_date >= startDate && m.local_date <= endDate);

    const byDate = new Map<string, { kcal: number; protein: number; fiber: number }>();
    for (const m of userMeals) {
      const cur = byDate.get(m.local_date) ?? { kcal: 0, protein: 0, fiber: 0 };
      cur.kcal += m.kcal_mean;
      cur.protein += m.total_protein_g;
      cur.fiber += m.total_fiber_g;
      byDate.set(m.local_date, cur);
    }

    const daysLogged = Math.min(7, byDate.size);
    const totals = Array.from(byDate.values());
    const totalProtein = totals.reduce((s, d) => s + d.protein, 0);
    const totalFiber = totals.reduce((s, d) => s + d.fiber, 0);
    const avgKcal = daysLogged > 0 ? round1(totals.reduce((s, d) => s + d.kcal, 0) / daysLogged) : 0;
    const avgProtein = daysLogged > 0 ? round1(totalProtein / daysLogged) : 0;
    const avgFiber = daysLogged > 0 ? round1(totalFiber / daysLogged) : 0;

    const dailyTargets = getUserDailyTargets(user.profile);
    const activeDays = Math.max(1, daysLogged);
    const swapResult = computeWeeklyNutrientSwaps({
      consumedWeeklyProteinG: totalProtein,
      consumedWeeklyFiberG: totalFiber,
      targetWeeklyProteinG: dailyTargets.target_protein_g * activeDays,
      targetWeeklyFiberG: DEFAULT_FIBER_TARGET_G * activeDays,
      dietType: user.profile.diet_type || 'veg',
      allergies: user.profile.allergies || [],
    });

    res.json({
      iso_week: paramStr(req.params.isoWeek),
      days_logged: daysLogged,
      avg_kcal: avgKcal,
      avg_protein_g: avgProtein,
      avg_fiber_g: avgFiber,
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
      const snap = store.getSnapshot(m.id);
      const snapMap = new Map((snap?.items ?? []).map((s) => [s.item_id, s]));
      let mealWasEdited = false;

      if (m.question) {
        qAsked += 1;
        if (m.question.skipped) qSkipped += 1;
        else if (m.question.answered_at) qAnswered += 1;
      }

      const allVerified = m.items.length > 0 && m.items.every((it) => it.is_scale_verified);
      if (allVerified && snap) {
        fullyVerifiedMeals += 1;
        if (m.kcal_mean >= snap.kcal_p10 && m.kcal_mean <= snap.kcal_p90) {
          coveredVerifiedMeals += 1;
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
        coverage_holdout: 0.8,
      },
    });
  });

  return router;
}

export const apiRouter = createApiRouter();
export { formatLocalDate };
