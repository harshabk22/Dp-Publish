import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBmr,
  calculateMifflinStJeorFloor,
  clampGoalTarget,
  getDailyFiberTargetG,
  getProteinFactorGPerKg,
  getUserDailyTargets,
  validateNonShamingText,
  validateSafeTargetKcal,
} from './bmr.js';
import {
  calculateSurfaceAreaCm2,
  calculateTheoreticalVolumeMl,
  generateCalibrationCardPdf,
  solveDepthCmForCapacity,
} from './vessel.js';
import {
  calibrateConformalBounds,
  computeMacrosForFood,
  computeProduceFraction,
  computeWeeklyNutrientSwaps,
  estimatePortionGrams,
  fitConformalQHat,
  isFoodCompatibleWithDiet,
  loadFoodCatalog,
  parseTextMeal,
  PROVISIONAL_Q_HAT,
  recalculateMealTotals,
  resolveFood,
  runMonteCarloTotal,
  searchFoods,
} from './nutrition.js';
import {
  getPopulationPrior,
  inferPortionDistribution,
  OUTLIER_RESET_SIGMA2,
  PRIOR_VARIANCE_FLOOR,
  updateUnitPrior,
} from './priors.js';
import { allocateMealQuestion, getBudgetDate, V_FLOOR_KCAL } from './allocator.js';
import { SqliteStore } from '../store/sqliteStore.js';
import type { MealItemRecord, MealRecord } from '../types.js';

function makeTestItem(overrides: Partial<MealItemRecord> = {}): MealItemRecord {
  return {
    id: 'i1',
    meal_id: 'm1',
    food_id: 1,
    dish_label_raw: 'roti',
    dish_name: 'Whole Wheat Roti',
    resolution_tier: 'exact',
    unit: 'slice_piece',
    unit_count: 2,
    grams_mean: 70,
    grams_sd: 8,
    mu_log: Math.log(70) - 0.01,
    sigma2_log: 0.02,
    kcal_mean: 210,
    kcal_sd: 24,
    protein_g: 7,
    carbs_g: 42,
    fat_g: 2,
    fiber_g: 5,
    sodium_mg: 10,
    oil_multiplier: 1,
    portion_source: 'prior',
    ask_value: 24,
    is_refill: false,
    is_scale_verified: false,
    vlm_grams_raw: 70,
    occlusion: 'none',
    ingredient_guess: ['whole wheat flour'],
    reason: 'IFCT',
    dish_uncertain: false,
    provenance_citation: 'IFCT 2017',
    ...overrides,
  };
}

test('Mifflin-St Jeor BMR & Invariant I8 floor clamping', () => {
  const maleBmr = calculateBmr(2000, 'male', 68, 175, 2026);
  // 10*68 + 6.25*175 - 5*26 + 5 = 680 + 1093.75 - 130 + 5 = 1648.8
  assert.equal(maleBmr, 1648.8);

  const clamped = clampGoalTarget(1100, maleBmr);
  assert.equal(clamped, maleBmr);

  const guard = calculateMifflinStJeorFloor({
    weightKg: 68,
    heightCm: 175,
    ageYears: 26,
    gender: 'male',
    rawTargetKcal: 1200,
  });
  assert.equal(guard.effective_target_kcal, guard.bmr_floor_kcal);
  assert.equal(guard.is_protected, true);
  assert.match(guard.status_badge, /BMR Floor Protected/);

  const targets = getUserDailyTargets({
    birth_year: 2000,
    sex: 'male',
    height_cm: 175,
    weight_kg: 68,
    activity_level: 'moderate',
    goal: 'maintain',
  });
  assert.ok(targets.target_kcal >= maleBmr);
  assert.ok(targets.target_protein_g > 90);
});

test('Section 11 clinical safety guardrail rejects < BMR and > 1% body weight/week loss', () => {
  const profile = {
    birth_year: 2000,
    sex: 'male' as const,
    height_cm: 175,
    weight_kg: 68,
    activity_level: 'moderate' as const,
    goal: 'lose' as const,
  };
  // TDEE ≈ 1648.8 * 1.55 ≈ 2555.6; max deficit 1%/wk = 68 * 11 = 748 -> min safe ≈ 1807.6
  const belowBmr = validateSafeTargetKcal(profile, 1400);
  assert.equal(belowBmr.valid, false);
  assert.match(belowBmr.reason || '', /resting minimum/i);

  const tooFastLoss = validateSafeTargetKcal(profile, 1700);
  assert.equal(tooFastLoss.valid, false);
  assert.match(tooFastLoss.reason || '', /1% body weight/i);

  const safeLoss = validateSafeTargetKcal(profile, 2000);
  assert.equal(safeLoss.valid, true);
});

test('Anti-shaming text guardrail rejects guilt/shame phrases', () => {
  assert.equal(validateNonShamingText('Great balance today — 400 kcal remaining.'), true);
  assert.equal(validateNonShamingText('You went over budget and ruined your streak!'), false);
  assert.equal(validateNonShamingText('That was a cheat meal.'), false);
});

test('Vessel 3D geometry calculus & A4 calibration PDF generation', () => {
  const area = calculateSurfaceAreaCm2(11.5);
  assert.ok(area > 103 && area < 105);

  const volParabolic = calculateTheoreticalVolumeMl({
    topology: 'parabolic_bowl',
    rimDiameterCm: 11.5,
    depthCm: 4.5,
  });
  assert.ok(volParabolic > 230 && volParabolic < 240);

  const solvedDepth = solveDepthCmForCapacity({
    topology: 'parabolic_bowl',
    rimDiameterCm: 14.0,
    targetCapacityMl: 420,
  });
  const roundTripVol = calculateTheoreticalVolumeMl({
    topology: 'parabolic_bowl',
    rimDiameterCm: 14.0,
    depthCm: solvedDepth,
  });
  assert.ok(Math.abs(roundTripVol - 420) < 3.0, `Expected ~420 ml, got ${roundTripVol}`);

  const pdf = generateCalibrationCardPdf();
  assert.ok(pdf.length > 500);
  assert.equal(pdf.subarray(0, 8).toString('utf8'), '%PDF-1.4');
  assert.ok(pdf.toString('utf8').includes('MessMate A4 Tableware Calibration Card'));
});

test('Natural-language meal text parser extracts units, counts, and grams', () => {
  const parsed = parseTextMeal('I had 2 rotis and 1 bowl dal');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].dish_label, 'roti');
  assert.equal(parsed[0].unit_count, 2);
  assert.equal(parsed[0].unit, 'slice_piece');
  assert.equal(parsed[1].dish_label, 'dal');
  assert.equal(parsed[1].unit, 'standard_bowl');

  const gramsParsed = parseTextMeal('200g rajma + 100 g rice');
  assert.equal(gramsParsed.length, 2);
  assert.equal(gramsParsed[0].unit, 'g');
  assert.equal(gramsParsed[0].unit_count, 200);
  assert.equal(gramsParsed[1].unit, 'g');
  assert.equal(gramsParsed[1].unit_count, 100);
});

test('Certified food catalog resolves Indian & USDA foods and calculates macros', () => {
  const catalog = loadFoodCatalog();
  assert.ok(catalog.length >= 160, `Expected >=160 foods, got ${catalog.length}`);

  const rotiMatch = resolveFood('roti', catalog);
  assert.ok(rotiMatch.food !== null);
  assert.notEqual(rotiMatch.resolution_tier, 'unresolved');

  const dalMatch = resolveFood('dal makhani', catalog);
  assert.ok(dalMatch.food !== null);

  const grams = estimatePortionGrams(
    { dish_label: 'roti', unit: 'slice_piece', unit_count: 2, unit_explicit: true },
    rotiMatch.food
  );
  assert.ok(grams >= 60 && grams <= 100);

  const macros = computeMacrosForFood('roti', grams, rotiMatch.food);
  assert.ok(macros.kcal > 100);
  assert.ok(macros.protein_g > 3);

  const results = searchFoods('paneer', 10, catalog);
  assert.ok(results.length >= 1);
});

test('§6.1.3 Monte Carlo S=2000 total and §13.3 dynamic split-conformal calibration', () => {
  const items = [
    makeTestItem({ id: 'i1', grams_mean: 70, kcal_mean: 210, mu_log: Math.log(70), sigma2_log: 0.03 }),
    makeTestItem({ id: 'i2', grams_mean: 180, kcal_mean: 260, mu_log: Math.log(180), sigma2_log: 0.05 }),
  ];
  const mc1 = runMonteCarloTotal(items, 'seed-42');
  const mc2 = runMonteCarloTotal(items, 'seed-42');
  assert.deepEqual(mc1, mc2, 'Seeded Monte Carlo must be deterministic');
  assert.ok(mc1.nominal_p10 < mc1.mean && mc1.mean < mc1.nominal_p90);
  assert.ok(mc1.sd > 15);

  // Provisional when N < 5
  const smallFit = fitConformalQHat([
    { yTrue: 520, yHat: 500, sigmaHat: 40 },
    { yTrue: 470, yHat: 500, sigmaHat: 40 },
  ]);
  assert.equal(smallFit.provisional, true);
  assert.equal(smallFit.qHat, PROVISIONAL_Q_HAT);

  // Fitted finite-sample quantile when N >= 5
  const fullFit = fitConformalQHat([
    { yTrue: 540, yHat: 500, sigmaHat: 40 }, // R = 1.0
    { yTrue: 460, yHat: 500, sigmaHat: 40 }, // R = 1.0
    { yTrue: 580, yHat: 500, sigmaHat: 40 }, // R = 2.0
    { yTrue: 520, yHat: 500, sigmaHat: 40 }, // R = 0.5
    { yTrue: 560, yHat: 500, sigmaHat: 40 }, // R = 1.5
    { yTrue: 548, yHat: 500, sigmaHat: 40 }, // R = 1.2
  ]);
  assert.equal(fullFit.provisional, false);
  assert.equal(fullFit.fittedMeals, 6);
  assert.ok(fullFit.qHat >= 1.5 && fullFit.qHat <= 2.0);

  const bounds = calibrateConformalBounds(600, 55, fullFit.qHat);
  assert.ok(bounds.kcal_p10 < 600 && bounds.kcal_p90 > 600);

  const meal: MealRecord = {
    id: 'm1',
    user_id: 'u1',
    meal_slot: 'lunch',
    context: 'personal_home',
    source: 'text',
    status: 'analyzed',
    plate_type: 'single_plate',
    captured_at: new Date().toISOString(),
    local_date: '2026-11-26',
    image_key: null,
    vessel_id: null,
    pitch_angle_deg: null,
    latency_ms: 10,
    items: [makeTestItem()],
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
  recalculateMealTotals(meal, fullFit.qHat);
  assert.equal(meal.kcal_mean, 210);
  assert.ok(meal.kcal_p10 < meal.kcal_mean && meal.kcal_p90 > meal.kcal_mean);
});

test('§6.2 Bayesian tableware prior: Home convergence, Away freeze, 2.8-sigma gate & 3-strike reset', () => {
  const pop = getPopulationPrior('small_bowl'); // 150 ml
  let mu = pop.mu_log;
  let s2 = pop.sigma2_log;

  // 1. Commercial / Away meal MUST freeze personal prior
  const away = updateUnitPrior({
    priorMu: mu,
    priorS2: s2,
    gObs: 220,
    nUser: 1,
    rhoDish: 1.0,
    isHome: false,
    isVolume: true,
  });
  assert.equal(away.updated, false);
  assert.equal(away.mu_log, mu);
  assert.equal(away.sigma2_log, s2);

  // 2. Repeated Home observations around 210 ml converge smoothly & respect variance floor 0.01
  for (let i = 0; i < 15; i++) {
    const res = updateUnitPrior({
      priorMu: mu,
      priorS2: s2,
      gObs: 210,
      nUser: 1,
      rhoDish: 1.0,
      isHome: true,
      isVolume: true,
    });
    assert.equal(res.updated, true);
    mu = res.mu_log;
    s2 = res.sigma2_log;
    assert.ok(s2 >= PRIOR_VARIANCE_FLOOR);
  }
  assert.ok(Math.abs(Math.exp(mu) - 210) < 12, `Expected convergence near 210 ml, got ${Math.exp(mu)}`);

  // 3. Extreme outlier (>2.8 sigma) gets rejected and triggers 3-strike variance inflation reset
  let rejects = 0;
  let resetSeen = false;
  for (let k = 1; k <= 3; k++) {
    const res = updateUnitPrior({
      priorMu: mu,
      priorS2: s2,
      gObs: 950,
      nUser: 1,
      rhoDish: 1.0,
      isHome: true,
      isVolume: true,
      consecutiveRejects: rejects,
    });
    assert.equal(res.updated, false);
    assert.equal(res.rejected, true);
    rejects = res.consecutive_rejects;
    s2 = res.sigma2_log;
    if (k === 3) {
      resetSeen = res.reset_triggered;
    }
  }
  assert.equal(resetSeen, true);
  assert.ok(s2 >= OUTLIER_RESET_SIGMA2);

  // 4. Factored latent inference uses personal prior at home, NOT on commercial meals
  const homeDist = inferPortionDistribution({
    unit: 'small_bowl',
    unitCount: 1,
    rhoDish: 1.0,
    prior: {
      user_id: 'u1',
      unit: 'small_bowl',
      context: 'personal_home',
      mu_log: Math.log(210),
      sigma2_log: 0.02,
      n_obs: 8,
      consecutive_rejects: 0,
      updated_at: new Date().toISOString(),
    },
    context: 'personal_home',
  });
  assert.equal(homeDist.portion_source, 'prior');
  assert.ok(homeDist.grams_mean > 195 && homeDist.grams_mean < 230);
});

test('§6.3 Thali-robust VoI allocator enforces V_floor=25 kcal, B<=3 cap, and <=4 tap options', () => {
  const catalog = loadFoodCatalog();

  // Budget date resets at 02:00 local time
  const before2am = new Date(2026, 10, 26, 1, 30, 0);
  const after2am = new Date(2026, 10, 26, 2, 15, 0);
  assert.equal(getBudgetDate(before2am), '2026-11-25');
  assert.equal(getBudgetDate(after2am), '2026-11-26');

  // Below V_FLOOR_KCAL -> silent (Invariant I9)
  const lowUncertainty = allocateMealQuestion({
    mealId: 'm1',
    mealSlot: 'lunch',
    items: [makeTestItem({ kcal_sd: V_FLOOR_KCAL - 5 })],
    budgetTotal: 3,
    budgetUsed: 0,
    vHistory: [],
    catalog,
  });
  assert.equal(lowUncertainty.question, null);

  // Budget exhausted (B=3 used) -> silent (Invariant I3)
  const exhausted = allocateMealQuestion({
    mealId: 'm1',
    mealSlot: 'dinner',
    items: [makeTestItem({ kcal_sd: 80 })],
    budgetTotal: 3,
    budgetUsed: 3,
    vHistory: [],
    catalog,
  });
  assert.equal(exhausted.question, null);

  // High uncertainty piece item -> tap-only unit_count question with <= 4 options (Invariant I4)
  const unitQ = allocateMealQuestion({
    mealId: 'm1',
    mealSlot: 'lunch',
    items: [makeTestItem({ kcal_sd: 75, unit: 'slice_piece' })],
    budgetTotal: 3,
    budgetUsed: 0,
    vHistory: [],
    catalog,
  });
  assert.ok(unitQ.question !== null);
  assert.equal(unitQ.question?.question_type, 'unit_count');
  assert.ok((unitQ.question?.options.length ?? 0) <= 4);

  // Uncertain dish -> dish_disambiguation with <= 4 options
  const disambigQ = allocateMealQuestion({
    mealId: 'm1',
    mealSlot: 'lunch',
    items: [makeTestItem({ kcal_sd: 65, dish_label_raw: 'paneer', dish_uncertain: true })],
    budgetTotal: 3,
    budgetUsed: 0,
    vHistory: [],
    catalog,
  });
  assert.ok(disambigQ.question !== null);
  assert.equal(disambigQ.question?.question_type, 'dish_disambiguation');
  assert.ok((disambigQ.question?.options.length ?? 0) <= 4);
});

test('§10 deterministic weekly nutrient-gap swap engine filters by diet and ranks density', () => {
  const vegResult = computeWeeklyNutrientSwaps({
    consumedWeeklyProteinG: 200,
    consumedWeeklyFiberG: 80,
    targetWeeklyProteinG: 650,
    targetWeeklyFiberG: 224,
    dietType: 'veg',
    allergies: ['dairy'],
  });
  assert.ok(vegResult.gaps.some((g) => g.nutrient === 'protein'));
  assert.ok(vegResult.gaps.some((g) => g.nutrient === 'fibre'));
  assert.ok(vegResult.top_swaps.length >= 1);
  for (const s of vegResult.top_swaps) {
    assert.ok(!/chicken|mutton|fish|paneer|milk|curd/i.test(s.name), `Unexpected swap for dairy-free veg: ${s.name}`);
  }
});

test('SQLite store enforces Invariant I5 append-only corrections and clean DELETE /me cascade', () => {
  const memStore = new SqliteStore(':memory:');
  const demo = memStore.getOrCreateDemoUser();
  const corr = memStore.appendCorrection({
    user_id: demo.id,
    meal_item_id: null,
    field: 'grams',
    old_value: 150,
    new_value: 185,
    source: 'scale',
  });
  assert.equal(memStore.getCorrectionsForUser(demo.id).length, 1);

  // Invariant I5: UPDATE on corrections must abort
  assert.throws(
    () => {
      memStore.db.prepare('UPDATE corrections SET field = ? WHERE id = ?').run('dish', corr.id);
    },
    /Invariant I5 violation/
  );

  // Invariant I5: direct DELETE on corrections must abort
  assert.throws(
    () => {
      memStore.db.prepare('DELETE FROM corrections WHERE id = ?').run(corr.id);
    },
    /Invariant I5 violation/
  );

  // Authorized DELETE /me full erasure succeeds and removes user + corrections
  memStore.deleteUserAndData(demo.id);
  assert.equal(memStore.getUserById(demo.id), null);
  assert.equal(memStore.getCorrectionsForUser(demo.id).length, 0);
});

test('Failed photo attempts are excluded from active meal queries while preserved for export, and ISO week bounds resolve Monday-Sunday', async () => {
  const { parseIsoWeekDateRange } = await import('../routes/api.js');
  const wk = parseIsoWeekDateRange('2026-W48');
  assert.deepEqual(wk, { startDate: '2026-11-23', endDate: '2026-11-29' });
  assert.equal(parseIsoWeekDateRange('invalid-week'), null);

  const memStore = new SqliteStore(':memory:');
  const demo = memStore.getOrCreateDemoUser();
  const today = '2026-11-27';

  const failedMeal: MealRecord = {
    id: 'failed-meal-1',
    user_id: demo.id,
    meal_slot: 'lunch',
    context: 'personal_home',
    source: 'photo',
    status: 'failed',
    plate_type: 'unclear',
    captured_at: `${today}T12:00:00.000Z`,
    local_date: today,
    image_key: null,
    vessel_id: null,
    pitch_angle_deg: null,
    latency_ms: 120,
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
  memStore.saveMeal(failedMeal);

  const activeForDay = memStore.getMealsByDate(demo.id, today);
  assert.equal(activeForDay.some((m) => m.id === 'failed-meal-1'), false);

  const allWithFailed = memStore.getMealsForUser(demo.id, true);
  assert.equal(allWithFailed.some((m) => m.id === 'failed-meal-1'), true);
});

test('Adaptive protein/fiber targets, WHO/ICMR produce classification, and INDB diet compatibility', () => {
  const year = 2026;
  assert.equal(
    getProteinFactorGPerKg({ birth_year: 1995, activity_level: 'sedentary', goal: 'maintain' }, year),
    1.1
  );
  assert.equal(
    getProteinFactorGPerKg({ birth_year: 1995, activity_level: 'moderate', goal: 'maintain' }, year),
    1.35
  );
  assert.equal(
    getProteinFactorGPerKg({ birth_year: 1995, activity_level: 'sedentary', goal: 'lose' }, year),
    1.6
  );
  assert.equal(
    getProteinFactorGPerKg({ birth_year: 1955, activity_level: 'sedentary', goal: 'maintain' }, year),
    1.2
  );

  assert.equal(getDailyFiberTargetG(1600), 25);
  assert.equal(getDailyFiberTargetG(2000), 28);
  assert.equal(getDailyFiberTargetG(2800), 38);

  const catalog = loadFoodCatalog();
  const apple = resolveFood('apple', catalog).food!;
  const palakPaneer = resolveFood('palak paneer', catalog).food!;
  const lemonade = resolveFood('lemonade', catalog).food!;
  const hotTea = resolveFood('hot tea', catalog).food!;

  assert.equal(computeProduceFraction(apple, 'apple'), 1);
  assert.ok(computeProduceFraction(palakPaneer, 'palak paneer') >= 0.5);
  assert.equal(computeProduceFraction(lemonade, 'lemonade'), 0, 'Sugary drinks must not count as whole fruit/veg');
  assert.equal(computeProduceFraction(null, 'roasted potato aloo'), 0, 'Starchy tubers excluded from WHO produce target');

  const appleMacros = computeMacrosForFood('apple', 150, apple);
  assert.equal(appleMacros.produce_g, 150);
  assert.equal(appleMacros.free_sugar_g, 0, 'Whole fruit intrinsic sugars are not free sugars');

  const lemonMacros = computeMacrosForFood('lemonade', 200, lemonade);
  assert.ok(lemonMacros.free_sugar_g > 5);
  assert.equal(lemonMacros.produce_g, 0);

  assert.equal(isFoodCompatibleWithDiet(hotTea, 'vegan', []), false, 'INDB chai contains milk and must be blocked for vegan');

  // Common single-word everyday staples must resolve to real staple foods, never desserts/cocktails/fish
  assert.equal(resolveFood('tomato', catalog).food?.food_group, 'Vegetables');
  assert.equal(resolveFood('egg', catalog).food?.food_group, 'Eggs & Poultry');
  assert.equal(resolveFood('oats', catalog).food?.id, 7);
  assert.equal(resolveFood('milk', catalog).food?.food_group, 'Dairy Products');
  assert.equal(resolveFood('paneer', catalog).food?.food_group, 'Dairy Products');
  assert.equal(resolveFood('potato', catalog).food?.food_group, 'Vegetables');
  assert.equal(resolveFood('spinach paneer', catalog).food?.id, 14);
  assert.equal(resolveFood('chicken', catalog).food?.food_group, 'Dense Proteins');

  for (const f of catalog) {
    assert.ok(f.kcal_per_100g > 0, `Food ${f.id} (${f.name_en}) has invalid kcal`);
    const est = f.protein_g * 4 + f.carb_g * 4 + f.fat_g * 9;
    if (f.kcal_per_100g > 20) {
      assert.ok(
        Math.abs(est - f.kcal_per_100g) <= Math.max(80, f.kcal_per_100g * 0.45),
        `Food ${f.id} (${f.name_en}) macro/kcal mismatch: kcal=${f.kcal_per_100g}, est=${est}`
      );
    }
    if (f.id >= 1001) {
      assert.equal(/[()\[\]]/.test(f.name_en), false, `Broken punctuation in ${f.id}: ${f.name_en}`);
    }
  }
});

