import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { SqliteStore } from '../store/sqliteStore.js';

test('Task 1: SqliteStore.getOrCreateSetting persists JWT secret across factory calls', () => {
  const memStore = new SqliteStore(':memory:');
  const first = (memStore as unknown as { getOrCreateSetting: (k: string, fn: () => string) => string }).getOrCreateSetting(
    'jwt_secret',
    () => 'secret-alpha'
  );
  const second = (memStore as unknown as { getOrCreateSetting: (k: string, fn: () => string) => string }).getOrCreateSetting(
    'jwt_secret',
    () => 'secret-beta'
  );
  assert.equal(first, 'secret-alpha');
  assert.equal(second, 'secret-alpha');
});

test('Task 1: loadEnvFileIfPresent loads .env variables without overwriting existing process.env', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'messmate-env-'));
  const envFile = path.join(tmpDir, '.env');
  fs.writeFileSync(envFile, 'MESSMATE_TEST_ENV_VAR=from_dotenv\nMESSMATE_TEST_EXISTING=override_attempt\n', 'utf8');
  process.env.MESSMATE_TEST_EXISTING = 'from_process';
  delete process.env.MESSMATE_TEST_ENV_VAR;

  try {
    const { loadEnvFileIfPresent } = await import('../config/env.js');
    loadEnvFileIfPresent(envFile);
    assert.equal(process.env.MESSMATE_TEST_ENV_VAR, 'from_dotenv');
    assert.equal(process.env.MESSMATE_TEST_EXISTING, 'from_process');
  } finally {
    delete process.env.MESSMATE_TEST_ENV_VAR;
    delete process.env.MESSMATE_TEST_EXISTING;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Task 1: /auth/demo-token is disabled when ENABLE_DEMO_MODE is unset and /health reports demo_enabled: false', async () => {
  const prevDemo = process.env.ENABLE_DEMO_MODE;
  delete process.env.ENABLE_DEMO_MODE;

  const memStore = new SqliteStore(':memory:');
  const apiMod = (await import('./api.js')) as unknown as {
    createApiRouter?: (s?: SqliteStore) => express.Router;
  };
  assert.equal(typeof apiMod.createApiRouter, 'function', 'createApiRouter must be exported for isolated testing');

  const app = express();
  app.use(express.json());
  app.use('/api/v1', apiMod.createApiRouter!(memStore));
  const server = app.listen(0);
  try {
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/v1`;

    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { demo_enabled?: boolean };
    assert.equal(health.demo_enabled, false);

    const demoRes = await fetch(`${base}/auth/demo-token`);
    assert.equal(demoRes.status, 404);
  } finally {
    server.close();
    if (prevDemo !== undefined) process.env.ENABLE_DEMO_MODE = prevDemo;
  }
});

test('Task 2: analyzeMealImage and calibrateVesselPhoto fail honestly without GEMINI_API_KEY (zero dummy meals)', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    const { analyzeMealImage, calibrateVesselPhoto } = await import('../services/vision.js');
    const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

    const mealRes = (await analyzeMealImage(jpegHeader, 'image/jpeg', 'lunch')) as unknown as {
      failed: boolean;
      used_gemini: boolean;
      items: unknown[];
      error_code?: string;
    };
    assert.equal(mealRes.failed, true);
    assert.equal(mealRes.used_gemini, false);
    assert.equal(mealRes.items.length, 0);
    assert.equal(mealRes.error_code, 'VISION_NOT_CONFIGURED');

    const calRes = (await calibrateVesselPhoto({
      imageBuffer: jpegHeader,
      mimeType: 'image/jpeg',
      vessel: {
        id: 'v1',
        user_id: 'u1',
        name: 'Katori',
        code: 'K1',
        shape_topology: 'parabolic_bowl',
        rim_diameter_cm: 11.5,
        base_diameter_cm: 5,
        depth_cm: 4.5,
        capacity_ml: 233,
        surface_area_cm2: 103,
        confidence_score: 0,
        calibration_status: 'pending_angle_1',
        image_url: null,
        calibration_metadata: {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      angleIndex: 2,
      pitchAngleDeg: null,
    })) as unknown as {
      used_gemini: boolean;
      checkerboard_detected: boolean;
      rim_detected: boolean;
      confidence: number;
      error_code?: string;
    };
    assert.equal(calRes.used_gemini, false);
    assert.equal(calRes.checkerboard_detected, false);
    assert.equal(calRes.rim_detected, false);
    assert.equal(calRes.confidence, 0);
    assert.equal(calRes.error_code, 'VISION_NOT_CONFIGURED');
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Task 2: POST /meals returns 503 and /vessels/:id/capture-angle rejects missing file or unconfigured Vision without faking calibration', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  const memStore = new SqliteStore(':memory:');
  const { createApiRouter } = await import('./api.js');
  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(memStore));
  const server = app.listen(0);

  try {
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/v1`;

    const regRes = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'realuser@example.com', password: 'password123', birth_year: 1998, sex: 'male' }),
    });
    assert.equal(regRes.status, 201);
    const { access_token, user_id } = (await regRes.json()) as { access_token: string; user_id: string };
    const authHeaders = { Authorization: `Bearer ${access_token}` };

    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const mealForm = new FormData();
    mealForm.append('file', new Blob([jpegBytes], { type: 'image/jpeg' }), 'meal.jpg');
    mealForm.append('meal_slot', 'lunch');

    const mealRes = await fetch(`${base}/meals`, {
      method: 'POST',
      headers: authHeaders,
      body: mealForm,
    });
    assert.equal(mealRes.status, 503);
    const mealBody = (await mealRes.json()) as { code?: string };
    assert.equal(mealBody.code, 'VISION_NOT_CONFIGURED');
    assert.equal(memStore.getMealsForUser(user_id, true).length, 0);

    const vesselRes = await fetch(`${base}/vessels`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'My Bowl', shape_topology: 'parabolic_bowl', rim_diameter_cm: 12 }),
    });
    assert.equal(vesselRes.status, 201);
    const vessel = (await vesselRes.json()) as { id: string };

    // No photo attached -> must reject 400
    const noPhotoRes = await fetch(`${base}/vessels/${vessel.id}/capture-angle`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(noPhotoRes.status, 400);

    // Photo attached but Gemini unconfigured -> 503 and stays pending_angle_1
    const calForm = new FormData();
    calForm.append('angle_index', '3');
    calForm.append('file', new Blob([jpegBytes], { type: 'image/jpeg' }), 'bowl.jpg');
    const calRes = await fetch(`${base}/vessels/${vessel.id}/capture-angle`, {
      method: 'POST',
      headers: authHeaders,
      body: calForm,
    });
    assert.equal(calRes.status, 503);
    const storedVessel = memStore.getVesselById(vessel.id);
    assert.equal(storedVessel?.calibration_status, 'pending_angle_1');
    assert.equal(storedVessel?.confidence_score, 0);
  } finally {
    server.close();
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Task 2: generateCopilotReply does not emit hardcoded meal recipes when GEMINI_API_KEY is unset', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const { generateCopilotReply } = await import('../services/copilot.js');
    const reply = await generateCopilotReply({
      message: 'Suggest a balanced high-protein dinner',
      macros: {
        target_kcal: 2200,
        consumed_kcal: 800,
        remaining_kcal: 1400,
        protein_g: 30,
        carb_g: 90,
        fat_g: 25,
      },
      profile: {
        user_id: 'u1',
        birth_year: 1998,
        sex: 'male',
        height_cm: 175,
        weight_kg: 70,
        activity_level: 'moderate',
        goal: 'maintain',
        target_kcal: null,
        diet_type: 'veg',
        allergies: [],
        conditions: [],
        region: null,
        locale: 'en-IN',
        cafeteria_id: null,
      },
      meals: [],
      history: [],
    });
    assert.doesNotMatch(reply, /rajma bowl|paneer bhurji/i);
    assert.match(reply, /GEMINI_API_KEY|configured/i);
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Task 3: detectImageMimeFromBytes identifies JPEG/PNG/WebP/HEIC and rejects spoofed text bytes', async () => {
  const { detectImageMimeFromBytes } = await import('../domain/media.js');

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const webp = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1');
  const heic = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
  const fake = Buffer.from('<html>not-an-image</html>', 'utf8');

  assert.equal(detectImageMimeFromBytes(jpeg), 'image/jpeg');
  assert.equal(detectImageMimeFromBytes(png), 'image/png');
  assert.equal(detectImageMimeFromBytes(webp), 'image/webp');
  assert.equal(detectImageMimeFromBytes(heic), 'image/heic');
  assert.equal(detectImageMimeFromBytes(fake), null);
});

test('Task 3: SqliteStore preserves .heic extension and image/heic MIME type, and POST /meals rejects spoofed non-image bytes with 400', async () => {
  const memStore = new SqliteStore(':memory:');
  const heicBytes = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
  const key = memStore.saveMealMedia('u1', 'm1', heicBytes, 'image/heic');
  assert.equal(key, 'u1/m1.heic');
  const loaded = memStore.readMealMedia('u1', 'm1.heic');
  assert.equal(loaded?.mimeType, 'image/heic');

  const { createApiRouter } = await import('./api.js');
  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(memStore));
  const server = app.listen(0);
  try {
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/v1`;
    const regRes = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mimecheck@example.com', password: 'password123', birth_year: 1995, sex: 'female' }),
    });
    const { access_token } = (await regRes.json()) as { access_token: string };

    const spoofForm = new FormData();
    spoofForm.append('file', new Blob([Buffer.from('not-real-image')], { type: 'image/jpeg' }), 'fake.jpg');
    const res = await fetch(`${base}/meals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access_token}` },
      body: spoofForm,
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('Task 4: data/foods.json has zero duplicate names or alias collisions across records', () => {
  const foods = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'data', 'foods.json'), 'utf8')) as Array<{
    id: number;
    name_en: string;
    aliases: string[];
  }>;
  const nameOwner = new Map<string, number>();
  const aliasOwner = new Map<string, number>();

  for (const f of foods) {
    const n = f.name_en.trim().toLowerCase();
    assert.equal(nameOwner.has(n), false, `Duplicate name_en "${n}"`);
    nameOwner.set(n, f.id);
  }
  for (const f of foods) {
    for (const rawAlias of f.aliases) {
      const a = rawAlias.trim().toLowerCase();
      assert.equal(
        nameOwner.has(a) && nameOwner.get(a) !== f.id,
        false,
        `Alias "${a}" on food ${f.id} (${f.name_en}) collides with name_en of food ${nameOwner.get(a)}`
      );
      assert.equal(
        aliasOwner.has(a) && aliasOwner.get(a) !== f.id,
        false,
        `Duplicate alias "${a}" shared between food ${aliasOwner.get(a)} and food ${f.id}`
      );
      aliasOwner.set(a, f.id);
    }
  }
  assert.ok(foods.length >= 1000, `Expected INDB-enriched catalog >= 1000 foods, got ${foods.length}`);
});

test('Task 4: Tier-2 ingredient decomposition resolves composite dishes and unresolved foods never falsely cite IFCT 2017', async () => {
  const nutritionMod = (await import('../domain/nutrition.js')) as unknown as {
    resolveIngredientsComposite?: (
      ingredients: string[]
    ) => { food: { name_en: string; kcal_per_100g: number } | null; matchedNames: string[] };
  };
  assert.equal(typeof nutritionMod.resolveIngredientsComposite, 'function', 'resolveIngredientsComposite must exist');
  const comp = nutritionMod.resolveIngredientsComposite!(['paneer', 'spinach']);
  assert.ok(comp.food !== null);
  assert.ok(comp.matchedNames.length >= 2);
  assert.ok(comp.food!.kcal_per_100g > 50);

  const memStore = new SqliteStore(':memory:');
  const { createApiRouter } = await import('./api.js');
  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(memStore));
  const server = app.listen(0);
  try {
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/v1`;
    const regRes = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'provenance@example.com', password: 'password123', birth_year: 1995, sex: 'male' }),
    });
    const { access_token } = (await regRes.json()) as { access_token: string };

    const txtRes = await fetch(`${base}/meals/text`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '100g xylophonian quantum stew', meal_slot: 'lunch' }),
    });
    assert.equal(txtRes.status, 201);
    const meal = (await txtRes.json()) as { items: Array<{ resolution_tier: string; provenance_citation: string }> };
    assert.equal(meal.items[0].resolution_tier, 'unresolved');
    assert.doesNotMatch(meal.items[0].provenance_citation, /ICMR-NIN IFCT 2017/);
  } finally {
    server.close();
  }
});

test('Task 4: SqliteStore caches external USDA FDC lookups and usdaClient skips network when key is unset', async () => {
  const prevUsda = process.env.USDA_FDC_API_KEY;
  delete process.env.USDA_FDC_API_KEY;
  try {
    const memStore = new SqliteStore(':memory:');
    const storeAny = memStore as unknown as {
      saveCachedFood: (q: string, food: Record<string, unknown>) => void;
      getCachedFood: (q: string) => { source: string; source_code: string; name_en: string } | null;
    };
    assert.equal(typeof storeAny.saveCachedFood, 'function', 'saveCachedFood must exist');
    storeAny.saveCachedFood('avocado toast', {
      id: 990001,
      source: 'USDA_FDC',
      source_code: 'FDC_171705',
      name_en: 'avocado toast',
      aliases: [],
      food_group: 'FNDDS',
      density_g_per_ml: 0.75,
      kcal_per_100g: 215,
      protein_g: 5.5,
      fat_g: 12.1,
      carb_g: 22.0,
      fibre_g: 4.8,
      micros: { sodium_mg: 280 },
      default_unit: 'slice_piece',
      pop_grams_per_unit: 90,
      provenance_note: 'USDA FoodData Central API',
    });
    const cached = storeAny.getCachedFood('Avocado Toast');
    assert.equal(cached?.source_code, 'FDC_171705');

    const { lookupUsdaFdcFood } = await import('../services/usdaClient.js');
    const miss = await lookupUsdaFdcFood('avocado', memStore);
    assert.equal(miss, null);
  } finally {
    if (prevUsda !== undefined) process.env.USDA_FDC_API_KEY = prevUsda;
  }
});

test('Task 5: New users start with empty vessels, null avg_precision, null omitted biometrics, and null holdout coverage', async () => {
  const memStore = new SqliteStore(':memory:');
  const { createApiRouter } = await import('./api.js');
  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(memStore));
  const server = app.listen(0);
  try {
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/v1`;

    const regRes = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'realuser@example.com', password: 'password123', birth_year: 1998, sex: 'female' }),
    });
    assert.equal(regRes.status, 201);
    const { access_token } = (await regRes.json()) as { access_token: string };
    const headers = { Authorization: `Bearer ${access_token}` };

    const profRes = await fetch(`${base}/me/profile`, { headers });
    assert.equal(profRes.status, 200);
    const prof = (await profRes.json()) as { height_cm: number | null; weight_kg: number | null; region: string | null };
    assert.equal(prof.height_cm, null);
    assert.equal(prof.weight_kg, null);
    assert.equal(prof.region, null);

    const budRes = await fetch(`${base}/dashboard/daily-budget`, { headers });
    assert.equal(budRes.status, 200);
    const bud = (await budRes.json()) as { active_vessel: unknown };
    assert.equal(bud.active_vessel, null);

    const vesselsRes = await fetch(`${base}/vessels`, { headers });
    assert.equal(vesselsRes.status, 200);
    const vesselsData = (await vesselsRes.json()) as {
      vessels: unknown[];
      stats: { active: number; avg_precision: number | null; pending: number };
    };
    assert.equal(vesselsData.vessels.length, 0);
    assert.equal(vesselsData.stats.avg_precision, null);
    assert.equal(vesselsData.stats.active, 0);
    assert.equal(vesselsData.stats.pending, 0);

    const accRes = await fetch(`${base}/monitor/accuracy`, { headers });
    assert.equal(accRes.status, 200);
    const acc = (await accRes.json()) as {
      fully_verified_meals: number;
      calibration: { coverage_holdout: number | null };
    };
    assert.equal(acc.fully_verified_meals, 0);
    assert.equal(acc.calibration.coverage_holdout, null);
  } finally {
    server.close();
  }
});

test('Task 5: /dashboard/gap-helper uses dynamic diet/allergy-filtered foods from foods.json, canonical JSON keys, and drops /meals/upload alias', async () => {
  const memStore = new SqliteStore(':memory:');
  const { createApiRouter } = await import('./api.js');
  const { loadFoodCatalog, isFoodCompatibleWithDiet } = await import('../domain/nutrition.js');
  const foods = loadFoodCatalog();
  const byName = new Map(foods.map((f) => [f.name_en.toLowerCase(), f]));

  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(memStore));
  const server = app.listen(0);
  try {
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/v1`;

    const regRes = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'vegan@example.com', password: 'password123', birth_year: 1996, sex: 'male' }),
    });
    const { access_token } = (await regRes.json()) as { access_token: string };
    const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

    const updRes = await fetch(`${base}/me/profile`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ diet_type: 'vegan', allergies: ['soy', 'wheat'] }),
    });
    assert.equal(updRes.status, 200);

    const gapRes = await fetch(`${base}/dashboard/gap-helper`, { headers });
    assert.equal(gapRes.status, 200);
    const gap = (await gapRes.json()) as {
      suggested_swaps: Array<{ name: string; calories: number; protein_g: number; fiber_g: number; one_tap_payload: { recipe_summary: string } }>;
    };
    assert.ok(gap.suggested_swaps.length >= 1);
    for (const s of gap.suggested_swaps) {
      assert.notEqual(s.name, 'Rajma Bowl + 1 Roti');
      assert.notEqual(s.name, 'Tofu Bhurji + Brown Rice');
      const matched = byName.get(s.name.toLowerCase());
      assert.ok(matched, `Suggested swap "${s.name}" must come from foods.json`);
      assert.equal(
        isFoodCompatibleWithDiet(matched!, 'vegan', ['soy', 'wheat']),
        true,
        `Suggested swap "${s.name}" violates vegan or soy/wheat allergy constraint`
      );
    }

    const txtRes = await fetch(`${base}/meals/text`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '150g cooked white rice', meal_slot: 'lunch' }),
    });
    assert.equal(txtRes.status, 201);
    const meal = (await txtRes.json()) as {
      total: Record<string, unknown>;
      items: Array<Record<string, unknown>>;
    };
    assert.ok('carbs_g' in meal.total);
    assert.ok('fiber_g' in meal.total);
    assert.equal('carb_g' in meal.total, false, 'meal.total must not duplicate carb_g');
    assert.equal('fibre_g' in meal.total, false, 'meal.total must not duplicate fibre_g');
    assert.ok('carbs_g' in meal.items[0]);
    assert.ok('fiber_g' in meal.items[0]);
    assert.equal('carb_g' in meal.items[0], false, 'meal item must not duplicate carb_g');
    assert.equal('fibre_g' in meal.items[0], false, 'meal item must not duplicate fibre_g');

    const dupUploadRes = await fetch(`${base}/meals/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access_token}` },
    });
    assert.equal(dupUploadRes.status, 404);
  } finally {
    server.close();
  }
});



