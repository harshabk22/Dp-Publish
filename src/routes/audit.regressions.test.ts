import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { SqliteStore } from '../store/sqliteStore.js';

async function registerTestUser(base: string, email: string, extra: Record<string, unknown> = {}) {
  const res = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password: 'password123',
      birth_year: 1995,
      sex: 'male',
      ...extra,
    }),
  });
  assert.equal(res.status, 201);
  return (await res.json()) as { access_token: string; user_id: string };
}

test('Audit 1: CORS blocks .run.app and spoofed x-forwarded-host, and server error handler returns 400 on Multer/JSON errors', async () => {
  const serverMod = (await import('../../server.js')) as unknown as {
    createApp?: (store?: SqliteStore) => express.Express;
    isCorsOriginAllowed?: (origin: string, hostHeader: string) => boolean;
  };
  assert.equal(typeof serverMod.isCorsOriginAllowed, 'function', 'server.ts must export isCorsOriginAllowed');
  assert.equal(typeof serverMod.createApp, 'function', 'server.ts must export createApp');

  assert.equal(serverMod.isCorsOriginAllowed!('https://attacker.run.app', 'localhost:3000'), false);
  assert.equal(serverMod.isCorsOriginAllowed!('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(serverMod.isCorsOriginAllowed!('https://messmate.example.com', 'messmate.example.com'), true);

  const memStore = new SqliteStore(':memory:');
  const app = serverMod.createApp!(memStore);
  const srv = app.listen(0);
  try {
    const addr = srv.address() as { port: number };
    const root = `http://127.0.0.1:${addr.port}`;

    // Spoofed x-forwarded-host must NOT reflect arbitrary origin
    const corsRes = await fetch(`${root}/health`, {
      headers: {
        Origin: 'https://evil.example.org',
        'X-Forwarded-Host': 'evil.example.org',
      },
    });
    assert.equal(corsRes.status, 200);
    assert.equal(corsRes.headers.get('access-control-allow-origin'), null);

    // Malformed JSON -> 400 with accurate message
    const badJson = await fetch(`${root}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);
    const badJsonBody = (await badJson.json()) as { detail: string };
    assert.doesNotMatch(badJsonBody.detail, /15 MB/);

    // Wrong Multer field name -> 400 (not 500)
    const { access_token } = await registerTestUser(`${root}/api/v1`, 'multer@example.com');
    const fd = new FormData();
    fd.append('wrong_field', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], { type: 'image/jpeg' }), 'a.jpg');
    const upRes = await fetch(`${root}/api/v1/meals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access_token}` },
      body: fd,
    });
    assert.equal(upRes.status, 400);
  } finally {
    srv.close();
  }
});

test('Audit 2 & 3: De-identified export scrubs all user_id/image_url/chat PII and revoking core_logging blocks writes', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const memStore = new SqliteStore(':memory:');
    const { createApiRouter } = await import('./api.js');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', createApiRouter(memStore));
    const srv = app.listen(0);
    try {
      const addr = srv.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}/api/v1`;
      const { access_token, user_id } = await registerTestUser(base, 'privacy@example.com');
      const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

      await fetch(`${base}/vessels`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'My Bowl', shape_topology: 'parabolic_bowl', rim_diameter_cm: 12 }),
      });
      const mealRes = await fetch(`${base}/meals/text`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: '2 rotis and 1 bowl dal', meal_slot: 'lunch' }),
      });
      const meal = (await mealRes.json()) as { meal_id: string };
      // Give the meal a fake image_key + chat message to verify full de-identification
      const storedMeal = memStore.getMealById(meal.meal_id)!;
      storedMeal.image_key = `${user_id}/${meal.meal_id}.jpg`;
      memStore.saveMeal(storedMeal);
      memStore.addChatMessage(user_id, 'user', 'My private phone number is 555-0199');

      const expRes = await fetch(`${base}/me/export?deidentified=1`, { headers });
      assert.equal(expRes.status, 200);
      const exp = (await expRes.json()) as {
        profile: { user_id: string; email?: string };
        meals: Array<{ image_url: string | null }>;
        chat_history: unknown[];
      };
      const rawJson = JSON.stringify(exp);
      assert.equal(rawJson.includes(user_id), false, 'De-identified export must not leak raw user UUID anywhere');
      assert.equal(rawJson.includes('privacy@example.com'), false, 'De-identified export must not leak email');
      assert.equal(exp.meals[0].image_url, null);
      assert.equal(exp.chat_history.length, 0);

      // Consent validation & enforcement
      const badPurpose = await fetch(`${base}/me/consents`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ purpose: 'evil_purpose', granted: true }),
      });
      assert.equal(badPurpose.status, 400);

      const stringFalse = await fetch(`${base}/me/consents`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ purpose: 'core_logging', granted: 'false' }),
      });
      assert.equal(stringFalse.status, 400);

      const revokeRes = await fetch(`${base}/me/consents`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ purpose: 'core_logging', granted: false }),
      });
      assert.equal(revokeRes.status, 201);

      const blockedMeal = await fetch(`${base}/meals/text`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: '1 roti', meal_slot: 'dinner' }),
      });
      assert.equal(blockedMeal.status, 403);
    } finally {
      srv.close();
    }
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Audit 4: PATCH /meal-items/:itemId proportionally scales kcal & macros for Tier-2/3 (food_id=null) items', async () => {
  const memStore = new SqliteStore(':memory:');
  const { createApiRouter } = await import('./api.js');
  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(memStore));
  const srv = app.listen(0);
  try {
    const addr = srv.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/v1`;
    const { access_token, user_id } = await registerTestUser(base, 'tier3@example.com');
    const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

    const itemId = 'tier3-item-1';
    memStore.saveMeal({
      id: 'tier3-meal-1',
      user_id,
      meal_slot: 'lunch',
      context: 'personal_home',
      source: 'photo',
      status: 'analyzed',
      plate_type: 'bowl',
      captured_at: new Date().toISOString(),
      local_date: '2026-11-27',
      image_key: null,
      vessel_id: null,
      pitch_angle_deg: null,
      latency_ms: 100,
      items: [
        {
          id: itemId,
          meal_id: 'tier3-meal-1',
          food_id: null,
          dish_label_raw: 'avocado toast',
          dish_name: 'avocado toast',
          resolution_tier: 'fuzzy',
          unit: 'slice_piece',
          unit_count: 1,
          grams_mean: 100,
          grams_sd: 10,
          mu_log: Math.log(100),
          sigma2_log: 0.03,
          kcal_mean: 200,
          kcal_sd: 20,
          protein_g: 10,
          carbs_g: 22,
          fat_g: 8,
          fiber_g: 5,
          sodium_mg: 280,
          oil_multiplier: 1.0,
          portion_source: 'usda_fdc',
          ask_value: 20,
          is_refill: false,
          is_scale_verified: false,
          vlm_grams_raw: 100,
          occlusion: 'none',
          ingredient_guess: ['avocado', 'bread'],
          reason: 'USDA FDC external lookup',
          dish_uncertain: false,
          provenance_citation: 'USDA_FDC FDC_171705',
        },
      ],
      kcal_mean: 200,
      kcal_sd: 20,
      kcal_p10: 170,
      kcal_p90: 230,
      total_protein_g: 10,
      total_carbs_g: 22,
      total_fat_g: 8,
      total_fiber_g: 5,
      question: null,
    });

    const patchRes = await fetch(`${base}/meal-items/${itemId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ grams: 200 }),
    });
    assert.equal(patchRes.status, 200);
    const updated = (await patchRes.json()) as {
      grams_mean: number;
      kcal_mean: number;
      protein_g: number;
      carbs_g: number;
    };
    assert.equal(updated.grams_mean, 200);
    assert.equal(updated.kcal_mean, 400);
    assert.equal(updated.protein_g, 20);
    assert.equal(updated.carbs_g, 44);
  } finally {
    srv.close();
  }
});

test('Audit 5 & 9: Vessel calibration gating, thali/uncalibrated safety, explicit confidence 0, and numeric bounds', async () => {
  const apiMod = (await import('./api.js')) as unknown as {
    getCalibratedVesselVolumeForDish?: (vessel: Record<string, unknown> | null, archetype: string) => number | null;
  };
  assert.equal(
    typeof apiMod.getCalibratedVesselVolumeForDish,
    'function',
    'getCalibratedVesselVolumeForDish helper must enforce calibrated bowl-only rules'
  );

  // Uncalibrated bowl must NEVER override volume
  assert.equal(
    apiMod.getCalibratedVesselVolumeForDish!(
      { calibration_status: 'pending_angle_1', shape_topology: 'parabolic_bowl', capacity_ml: 250 },
      'standard_bowl'
    ),
    null
  );
  // Calibrated thali plate must NEVER apply 1180ml onto a bowl or tablespoon
  assert.equal(
    apiMod.getCalibratedVesselVolumeForDish!(
      { calibration_status: 'calibrated', shape_topology: 'multi_compartment_thali', capacity_ml: 1180 },
      'small_bowl'
    ),
    null
  );
  assert.equal(
    apiMod.getCalibratedVesselVolumeForDish!(
      { calibration_status: 'calibrated', shape_topology: 'parabolic_bowl', capacity_ml: 250 },
      'tablespoon'
    ),
    null
  );
  // Valid calibrated bowl matches bowl archetypes
  assert.equal(
    apiMod.getCalibratedVesselVolumeForDish!(
      { calibration_status: 'calibrated', shape_topology: 'parabolic_bowl', capacity_ml: 240 },
      'small_bowl'
    ),
    240
  );

  const memStore = new SqliteStore(':memory:');
  const { createApiRouter } = await import('./api.js');
  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(memStore));
  const srv = app.listen(0);
  try {
    const addr = srv.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/v1`;
    const { access_token } = await registerTestUser(base, 'vessels@example.com');
    const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

    const badCreate = await fetch(`${base}/vessels`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Bad', rim_diameter_cm: null, base_diameter_cm: -3 }),
    });
    assert.equal(badCreate.status, 400);

    const okCreate = await fetch(`${base}/vessels`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Bowl', shape_topology: 'parabolic_bowl', rim_diameter_cm: 12 }),
    });
    const vessel = (await okCreate.json()) as { id: string };

    const badPatch = await fetch(`${base}/vessels/${vessel.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ base_diameter_cm: 'not-a-number' }),
    });
    assert.equal(badPatch.status, 400);
  } finally {
    srv.close();
  }
});

test('Audit 6, 10, & 13: parseTextMeal preserves compound foods, rejects garbage text, fixes diet regexes & weekly fibre swaps', async () => {
  const { parseTextMeal, isFoodCompatibleWithDiet, computeWeeklyNutrientSwaps, loadFoodCatalog } = await import(
    '../domain/nutrition.js'
  );
  const parsed = parseTextMeal('150g hummus with olive oil');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].dish_label, 'hummus with olive oil');
  assert.equal(parsed[0].unit, 'g');
  assert.equal(parsed[0].unit_count, 150);

  assert.equal(parseTextMeal(',,,').length, 0);

  const catalog = loadFoodCatalog();
  const baingan = catalog.find((f) => f.name_en.toLowerCase() === 'baingan bharta')!;
  const pakora = catalog.find((f) => f.name_en.toLowerCase() === 'onion pakora')!;
  assert.equal(isFoodCompatibleWithDiet(baingan, 'vegan', []), true, 'eggplant must not trigger egg keyword');
  assert.equal(isFoodCompatibleWithDiet(pakora, 'vegan', []), true, 'kanda bhaji must not trigger anda keyword');

  const swaps = computeWeeklyNutrientSwaps({
    consumedWeeklyProteinG: 200,
    consumedWeeklyFiberG: 60,
    targetWeeklyProteinG: 650,
    targetWeeklyFiberG: 224,
    dietType: 'veg',
    allergies: [],
  });
  assert.ok(swaps.top_swaps.some((s) => s.rationale.includes('protein')));
  assert.ok(swaps.top_swaps.some((s) => s.rationale.includes('fiber')));

  const memStore = new SqliteStore(':memory:');
  const { createApiRouter } = await import('./api.js');
  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(memStore));
  const srv = app.listen(0);
  try {
    const addr = srv.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/v1`;
    const { access_token } = await registerTestUser(base, 'text@example.com');
    const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

    const badWeek = await fetch(`${base}/weeks/not-a-week`, { headers });
    assert.equal(badWeek.status, 400);

    const garbageMeal = await fetch(`${base}/meals/text`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: ',,,' }),
    });
    assert.equal(garbageMeal.status, 400);

    const zeroMeal = await fetch(`${base}/meals/text`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '0g rice' }),
    });
    assert.equal(zeroMeal.status, 400);
  } finally {
    srv.close();
  }
});

test('Audit 7, 15, & 16: Question idempotency, deleted target item clears question, no text prior corruption, demo login gate & input validation', async () => {
  const prevDemo = process.env.ENABLE_DEMO_MODE;
  delete process.env.ENABLE_DEMO_MODE;
  try {
    const memStore = new SqliteStore(':memory:');
    // Even if demo user exists in DB from an earlier run, login must fail when ENABLE_DEMO_MODE !== '1'
    memStore.getOrCreateDemoUser();

    const { createApiRouter } = await import('./api.js');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', createApiRouter(memStore));
    const srv = app.listen(0);
    try {
      const addr = srv.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}/api/v1`;

      const demoLoginRes = await fetch(`${base}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'demo@messmate.app', password: 'demo1234' }),
      });
      assert.equal(demoLoginRes.status, 401);

      const { access_token, user_id } = await registerTestUser(base, 'qa@example.com');
      const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

      // Save text meal with unit_count question on item 1 + another item 2
      memStore.saveMeal({
        id: 'q-meal-1',
        user_id,
        meal_slot: 'lunch',
        context: 'personal_home',
        source: 'text',
        status: 'analyzed',
        plate_type: 'single_plate',
        captured_at: new Date().toISOString(),
        local_date: '2026-11-27',
        image_key: null,
        vessel_id: null,
        pitch_angle_deg: null,
        latency_ms: 10,
        items: [
          {
            id: 'q-item-1',
            meal_id: 'q-meal-1',
            food_id: 1,
            dish_label_raw: 'dal tadka',
            dish_name: 'dal tadka',
            resolution_tier: 'exact',
            unit: 'standard_bowl',
            unit_count: 1,
            grams_mean: 350,
            grams_sd: 30,
            mu_log: Math.log(350),
            sigma2_log: 0.04,
            kcal_mean: 400,
            kcal_sd: 40,
            protein_g: 18,
            carbs_g: 50,
            fat_g: 12,
            fiber_g: 8,
            sodium_mg: 400,
            oil_multiplier: 1,
            portion_source: 'population',
            ask_value: 40,
            is_refill: false,
            is_scale_verified: false,
            vlm_grams_raw: 350,
            occlusion: 'none',
            ingredient_guess: [],
            reason: 'test',
            dish_uncertain: false,
            provenance_citation: 'INDB',
          },
        ],
        kcal_mean: 400,
        kcal_sd: 40,
        kcal_p10: 340,
        kcal_p90: 460,
        total_protein_g: 18,
        total_carbs_g: 50,
        total_fat_g: 12,
        total_fiber_g: 8,
        question: {
          id: 'q-1',
          meal_id: 'q-meal-1',
          meal_item_id: 'q-item-1',
          question_type: 'unit_count',
          prompt: 'How many bowls?',
          options: ['0.5', '1', '2'],
          ask_value: 40,
          threshold_used: 35,
          budget_remaining: 3,
          policy_name: 'messmate_voi',
          asked_at: new Date().toISOString(),
          answered_at: null,
          answer: null,
          skipped: false,
        },
      });

      // Null answer must fail with 400 (never become "null")
      const nullAns = await fetch(`${base}/meals/q-meal-1/answer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ answer: null }),
      });
      assert.equal(nullAns.status, 400);

      // Text meal unit_count answer must NOT corrupt unit_priors, and duplicate answer returns 409
      const okAns = await fetch(`${base}/meals/q-meal-1/answer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ answer: '0.5' }),
      });
      assert.equal(okAns.status, 200);
      assert.equal(memStore.getUnitPriorsForUser(user_id).length, 0);

      const dupAns = await fetch(`${base}/meals/q-meal-1/answer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ answer: '2' }),
      });
      assert.equal(dupAns.status, 409);

      // Deleting item targeted by meal.question must clear meal.question
      memStore.saveMeal({
        ...memStore.getMealById('q-meal-1')!,
        id: 'q-meal-2',
        items: [
          { ...memStore.getMealById('q-meal-1')!.items[0], id: 'q-item-2a', meal_id: 'q-meal-2' },
          { ...memStore.getMealById('q-meal-1')!.items[0], id: 'q-item-2b', meal_id: 'q-meal-2' },
        ],
        question: {
          id: 'q-2',
          meal_id: 'q-meal-2',
          meal_item_id: 'q-item-2a',
          question_type: 'dish_disambiguation',
          prompt: 'Which dish?',
          options: ['dal tadka', 'sambar'],
          ask_value: 40,
          threshold_used: 35,
          budget_remaining: 3,
          policy_name: 'messmate_voi',
          asked_at: new Date().toISOString(),
          answered_at: null,
          answer: null,
          skipped: false,
        },
      });
      const delItemRes = await fetch(`${base}/meals/q-meal-2/items/q-item-2a`, { method: 'DELETE', headers });
      assert.equal(delItemRes.status, 200);
      const afterDel = (await delItemRes.json()) as { question: unknown };
      assert.equal(afterDel.question, null);

      // Profile enum & numeric validation
      const badProf = await fetch(`${base}/me/profile`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ diet_type: 'invalid_diet' }),
      });
      assert.equal(badProf.status, 400);

      const badScale = await fetch(`${base}/meals/q-meal-1/scale-sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ scale_reading_grams: 150, tare_grams: 'abc' }),
      });
      assert.equal(badScale.status, 400);

      const badPatchItem = await fetch(`${base}/meals/q-meal-1/items/q-item-1`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({}),
      });
      assert.equal(badPatchItem.status, 400);

      const longChat = await fetch(`${base}/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: 'x'.repeat(3000) }),
      });
      assert.equal(longChat.status, 400);
    } finally {
      srv.close();
    }
  } finally {
    if (prevDemo !== undefined) process.env.ENABLE_DEMO_MODE = prevDemo;
  }
});

test('Audit 8 & 14: Media path traversal blocked cleanly and atomic daily budget consumption never exceeds total', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'messmate-media-audit-'));
  try {
    const memStore = new SqliteStore(path.join(tmpRoot, 'test.db'), path.join(tmpRoot, 'uploads'));
    const user = memStore.getOrCreateDemoUser();
    assert.equal(memStore.readMealMedia(user.id, '../etc/passwd'), null);
    assert.equal(memStore.readMealMedia(user.id, '..\\secret.jpg'), null);

    // Atomic budget increment cannot exceed budget_total = 3
    const freshDate = '2099-01-01';
    const b0 = memStore.getOrCreateDailyBudget(user.id, freshDate);
    assert.equal(b0.budget_used, 0);
    assert.equal(memStore.incrementDailyBudgetUsed(user.id, freshDate).budget_used, 1);
    assert.equal(memStore.incrementDailyBudgetUsed(user.id, freshDate).budget_used, 2);
    assert.equal(memStore.incrementDailyBudgetUsed(user.id, freshDate).budget_used, 3);
    const over = memStore.incrementDailyBudgetUsed(user.id, freshDate);
    assert.equal(over.budget_used, 3);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Audit 17: Plural egg/dairy keywords, refills constructor lookup, scale-sync clears stale unit_count, and timezone-aware budget readout', async () => {
  const { isFoodCompatibleWithDiet, loadFoodCatalog } = await import('../domain/nutrition.js');
  const catalog = loadFoodCatalog();
  const scrambledEggs = catalog.find((f) => f.id === 147)!;
  const shakshuka = catalog.find((f) => f.id === 163)!;
  const buttermilk = catalog.find((f) => f.id === 128)!;
  assert.equal(isFoodCompatibleWithDiet(scrambledEggs, 'veg', []), false, 'scrambled eggs must be blocked for veg');
  assert.equal(isFoodCompatibleWithDiet(shakshuka, 'vegan', []), false, 'poached eggs alias must be blocked for vegan');
  assert.equal(isFoodCompatibleWithDiet(buttermilk, 'vegan', []), false, 'buttermilk must be blocked for vegan');
  assert.equal(isFoodCompatibleWithDiet(buttermilk, 'veg', ['dairy']), false, 'buttermilk must be blocked for dairy allergy');

  const memStore = new SqliteStore(':memory:');
  const { createApiRouter } = await import('./api.js');
  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(memStore));
  const srv = app.listen(0);
  try {
    const addr = serverAddress(srv);
    const base = `http://127.0.0.1:${addr.port}/api/v1`;
    const { access_token, user_id } = await registerTestUser(base, 'edge@example.com');
    const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

    // Use a capture timestamp with +14:00 offset to exercise timezone-aware budget lookup vs server local
    const futureOffsetIso = new Date().toISOString().slice(0, 19) + '+14:00';
    const mealRes = await fetch(`${base}/meals/text`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '2 rotis', meal_slot: 'lunch', captured_at: futureOffsetIso }),
    });
    assert.equal(mealRes.status, 201);
    const meal = (await mealRes.json()) as {
      meal_id: string;
      items: Array<{ id: string }>;
      question: { question_type: string } | null;
      budget: { used: number };
    };
    if (meal.question) {
      assert.equal(meal.budget.used, 1, 'formatMealDetail budget must use meal timezone offset consistently');
    }

    // Prototype key "constructor" on /refills must NOT crash with 500
    const refillRes = await fetch(`${base}/meals/${meal.meal_id}/refills`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ preset: 'constructor' }),
    });
    assert.notEqual(refillRes.status, 500);

    // scale-sync must clear stale unit_count question so answering afterwards cannot overwrite weighed mass
    const ssMealRes = await fetch(`${base}/meals/text`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '2 rotis', meal_slot: 'dinner' }),
    });
    assert.equal(ssMealRes.status, 201);
    const ssMeal = (await ssMealRes.json()) as {
      meal_id: string;
      items: Array<{ id: string }>;
      question: { question_type: string } | null;
    };
    if (ssMeal.question?.question_type === 'unit_count') {
      const scaleRes = await fetch(`${base}/meals/${ssMeal.meal_id}/scale-sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ scale_reading_grams: 90, item_id: ssMeal.items[0].id }),
      });
      assert.equal(scaleRes.status, 200);
      const afterScale = memStore.getMealById(ssMeal.meal_id)!;
      assert.equal(afterScale.question, null, 'scale-sync must clear stale unit_count question on the weighed item');
      assert.equal(memStore.getMealById(ssMeal.meal_id)!.items[0].grams_mean, 90);
    }
    void user_id;
  } finally {
    srv.close();
  }
});

function serverAddress(srv: ReturnType<express.Express['listen']>): { port: number } {
  return srv.address() as { port: number };
}

test('Audit 18: Legacy SQLite DB migrates cleanly, Tier-2 oil scaling isolates fat/sat_fat/kcal, daily-budget & weeks expose health_metrics, and USDA separates added sugars', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'messmate-mig-'));
  const legacyDb = path.join(tmpDir, 'legacy.db');
  const rawDb = new DatabaseSync(legacyDb);
  rawDb.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, study_arm TEXT NOT NULL DEFAULT 'B_adaptive', is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE profiles (user_id TEXT PRIMARY KEY, birth_year INTEGER NOT NULL, sex TEXT NOT NULL, height_cm REAL, weight_kg REAL, activity_level TEXT NOT NULL DEFAULT 'moderate', goal TEXT NOT NULL DEFAULT 'maintain', target_kcal REAL, diet_type TEXT NOT NULL DEFAULT 'veg', allergies_json TEXT NOT NULL DEFAULT '[]', conditions_json TEXT NOT NULL DEFAULT '[]', region TEXT, locale TEXT NOT NULL DEFAULT 'en-IN', cafeteria_id TEXT);
    CREATE TABLE meals (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, meal_slot TEXT NOT NULL, context TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL, plate_type TEXT NOT NULL, captured_at TEXT NOT NULL, local_date TEXT NOT NULL, image_key TEXT, vessel_id TEXT, pitch_angle_deg REAL, latency_ms INTEGER, kcal_mean REAL NOT NULL DEFAULT 0, kcal_sd REAL NOT NULL DEFAULT 0, kcal_p10 REAL NOT NULL DEFAULT 0, kcal_p90 REAL NOT NULL DEFAULT 0, total_protein_g REAL NOT NULL DEFAULT 0, total_carbs_g REAL NOT NULL DEFAULT 0, total_fat_g REAL NOT NULL DEFAULT 0, total_fiber_g REAL NOT NULL DEFAULT 0);
    CREATE TABLE meal_items (id TEXT PRIMARY KEY, meal_id TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, food_id INTEGER, dish_label_raw TEXT NOT NULL, dish_name TEXT NOT NULL, resolution_tier TEXT NOT NULL, unit TEXT NOT NULL, unit_count REAL NOT NULL, grams_mean REAL NOT NULL, grams_sd REAL NOT NULL, mu_log REAL NOT NULL, sigma2_log REAL NOT NULL, kcal_mean REAL NOT NULL, kcal_sd REAL NOT NULL, protein_g REAL NOT NULL, carbs_g REAL NOT NULL, fat_g REAL NOT NULL, fiber_g REAL NOT NULL, sodium_mg REAL NOT NULL, oil_multiplier REAL NOT NULL DEFAULT 1.0, portion_source TEXT NOT NULL, ask_value REAL NOT NULL DEFAULT 0, is_refill INTEGER NOT NULL DEFAULT 0, is_scale_verified INTEGER NOT NULL DEFAULT 0, vlm_grams_raw REAL NOT NULL, occlusion TEXT NOT NULL DEFAULT 'none', ingredient_guess_json TEXT NOT NULL DEFAULT '[]', reason TEXT NOT NULL DEFAULT '', dish_uncertain INTEGER NOT NULL DEFAULT 0, provenance_citation TEXT NOT NULL DEFAULT '');
  `);
  rawDb.prepare(`INSERT INTO users (id, email, password_hash, created_at) VALUES ('u_old', 'old@example.com', 'h', '2026-11-20T00:00:00Z')`).run();
  rawDb.prepare(`INSERT INTO profiles (user_id, birth_year, sex) VALUES ('u_old', 1995, 'male')`).run();
  rawDb.prepare(`INSERT INTO meals (id, user_id, meal_slot, context, source, status, plate_type, captured_at, local_date, kcal_mean, total_protein_g) VALUES ('m_old', 'u_old', 'lunch', 'personal_home', 'text', 'confirmed', 'single_plate', '2026-11-26T12:00:00Z', '2026-11-26', 250, 10)`).run();
  rawDb.prepare(`INSERT INTO meal_items (id, meal_id, dish_label_raw, dish_name, resolution_tier, unit, unit_count, grams_mean, grams_sd, mu_log, sigma2_log, kcal_mean, kcal_sd, protein_g, carbs_g, fat_g, fiber_g, sodium_mg, portion_source, vlm_grams_raw) VALUES ('i_old', 'm_old', 'dal', 'dal', 'exact', 'small_bowl', 1, 150, 10, 5, 0.02, 250, 20, 10, 30, 5, 4, 200, 'prior', 150)`).run();
  rawDb.close();

  const migratedStore = new SqliteStore(legacyDb, path.join(tmpDir, 'uploads'));
  try {
    const oldMeal = migratedStore.getMealById('m_old');
    assert.ok(oldMeal);
    assert.equal(oldMeal.kcal_mean, 250);
    assert.equal(oldMeal.total_produce_g, 0);
    assert.equal(oldMeal.items[0].potassium_mg, 0);

    // Verify USDA nutrientId extraction (1092 potassium, 1258 sat fat, 1235 added sugar vs 2000 total sugar)
    const origFetch = globalThis.fetch;
    const prevKey = process.env.USDA_FDC_API_KEY;
    process.env.USDA_FDC_API_KEY = 'test-usda-key-1234';
    try {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            foods: [
              {
                fdcId: 8888,
                description: 'Fresh Blueberries',
                dataType: 'Foundation',
                foodNutrients: [
                  { nutrientId: 1008, value: 57 },
                  { nutrientId: 1003, value: 0.7 },
                  { nutrientId: 1004, value: 0.3 },
                  { nutrientId: 1005, value: 14.5 },
                  { nutrientId: 1079, value: 2.4 },
                  { nutrientId: 1093, value: 1 },
                  { nutrientId: 1092, value: 77 },
                  { nutrientId: 1258, value: 0.03 },
                  { nutrientId: 2000, value: 9.96 },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      const { lookupUsdaFdcFood } = await import('../services/usdaClient.js');
      const food = await lookupUsdaFdcFood('fresh blueberries', migratedStore);
      assert.ok(food);
      assert.equal(food.micros.potassium_mg, 77);
      assert.equal(food.micros.saturated_fat_g, 0.03);
      assert.equal(food.micros.free_sugar_g, 0, 'Fruit total sugars (2000) without 1235 must not be mislabeled as free_sugar_g');
      assert.equal(food.micros.total_sugar_g, 9.96);
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.USDA_FDC_API_KEY;
      else process.env.USDA_FDC_API_KEY = prevKey;
    }

    const { createApiRouter } = await import('./api.js');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', createApiRouter(migratedStore));
    const srv = app.listen(0);
    try {
      const addr = serverAddress(srv);
      const base = `http://127.0.0.1:${addr.port}/api/v1`;
      const { access_token, user_id } = await registerTestUser(base, 'health@example.com', {
        height_cm: 170,
        weight_kg: 70,
      });
      const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };
      const profUpd = await fetch(`${base}/me/profile`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ activity_level: 'sedentary', goal: 'maintain' }),
      });
      assert.equal(profUpd.status, 200);

      // 1. Check Tier-2/3 oil scaling isolation & health_metrics persistence
      const mId = 'tier2-oil-test-meal';
      const itemId = 'tier2-oil-test-item';
      const today = '2026-11-27';
      migratedStore.saveMeal({
        id: mId,
        user_id,
        meal_slot: 'lunch',
        context: 'personal_home',
        source: 'text',
        status: 'confirmed',
        plate_type: 'single_plate',
        captured_at: `${today}T13:00:00+05:30`,
        local_date: today,
        image_key: null,
        vessel_id: null,
        pitch_angle_deg: null,
        latency_ms: 10,
        items: [
          {
            id: itemId,
            meal_id: mId,
            food_id: null,
            dish_label_raw: 'mix sabzi curry',
            dish_name: 'mix sabzi curry',
            resolution_tier: 'fuzzy',
            unit: 'standard_bowl',
            unit_count: 1,
            grams_mean: 200,
            grams_sd: 20,
            mu_log: Math.log(200),
            sigma2_log: 0.02,
            kcal_mean: 200,
            kcal_sd: 20,
            protein_g: 5,
            carbs_g: 20,
            fat_g: 10,
            fiber_g: 4,
            sodium_mg: 300,
            potassium_mg: 400,
            saturated_fat_g: 4,
            free_sugar_g: 2,
            produce_g: 110,
            oil_multiplier: 1.0,
            portion_source: 'prior',
            ask_value: 20,
            is_refill: false,
            is_scale_verified: false,
            vlm_grams_raw: 200,
            occlusion: 'none',
            ingredient_guess: ['spinach'],
            reason: 'composite',
            dish_uncertain: false,
            provenance_citation: 'Ingredient composite',
          },
        ],
        kcal_mean: 200,
        kcal_sd: 20,
        kcal_p10: 170,
        kcal_p90: 230,
        total_protein_g: 5,
        total_carbs_g: 20,
        total_fat_g: 10,
        total_fiber_g: 4,
        total_sodium_mg: 300,
        total_potassium_mg: 400,
        total_saturated_fat_g: 4,
        total_free_sugar_g: 2,
        total_produce_g: 110,
        question: {
          id: 'q-oil-1',
          meal_id: mId,
          meal_item_id: itemId,
          question_type: 'oil_level',
          prompt: 'Oil richness?',
          options: [
            { label: 'Light', value: 'light' },
            { label: 'Normal', value: 'normal' },
            { label: 'Rich', value: 'rich' },
          ],
          ask_value: 20,
          threshold_used: null,
          budget_remaining: 2,
          policy_name: 'allocator',
          asked_at: `${today}T13:00:00+05:30`,
          answered_at: null,
          answer: null,
          skipped: false,
        },
      });

      const ansRes = await fetch(`${base}/meals/${mId}/answer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ answer: 'rich', skipped: false }),
      });
      assert.equal(ansRes.status, 200);
      const ansMeal = (await ansRes.json()) as {
        items: Array<{ fat_g: number; saturated_fat_g: number; sodium_mg: number; free_sugar_g: number; produce_g: number }>;
      };
      assert.equal(ansMeal.items[0].fat_g, 12.5);
      assert.equal(ansMeal.items[0].saturated_fat_g, 5);
      assert.equal(ansMeal.items[0].sodium_mg, 300, 'oil richness must not scale sodium');
      assert.equal(ansMeal.items[0].free_sugar_g, 2, 'oil richness must not scale free sugar');
      assert.equal(ansMeal.items[0].produce_g, 110, 'oil richness must not scale produce');

      // 2. Weight edit scales Tier-2/3 item proportionally across all nutrients
      const patchRes = await fetch(`${base}/meal-items/${itemId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ grams: 100 }),
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()) as { potassium_mg: number; saturated_fat_g: number; produce_g: number };
      assert.equal(patched.potassium_mg, 200);
      assert.equal(patched.saturated_fat_g, 2.5);
      assert.equal(patched.produce_g, 55);

      // 3. Log potato + apple on the same day -> potato adds 0g produce, apple adds 150g produce & 0g free sugar
      await fetch(`${base}/meals/text`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: '150g apple + 100g potato', meal_slot: 'snack', captured_at: `${today}T17:00:00+05:30` }),
      });

      const budRes = await fetch(`${base}/dashboard/daily-budget?date=${today}`, { headers });
      assert.equal(budRes.status, 200);
      const bud = (await budRes.json()) as {
        macro_breakdown: { protein_target_g: number; fiber_target_g: number };
        health_metrics: {
          sodium_mg: number;
          sodium_max_mg: number;
          potassium_mg: number;
          saturated_fat_g: number;
          free_sugar_g: number;
          produce_g: number;
          produce_target_g: number;
        };
      };
      // 70kg sedentary maintain -> 70 * 1.1 = 77g protein; fiber scaled by ~1970 kcal -> 27.6g
      assert.equal(bud.macro_breakdown.protein_target_g, 77);
      assert.ok(bud.macro_breakdown.fiber_target_g >= 25 && bud.macro_breakdown.fiber_target_g <= 38);
      assert.equal(bud.health_metrics.sodium_max_mg, 2000);
      assert.equal(bud.health_metrics.produce_target_g, 400);
      // 55g from mix sabzi + 150g from apple + 0g from potato = 205g
      assert.equal(bud.health_metrics.produce_g, 205);
      // Mix sabzi scaled to 1g free_sugar + 0g from fresh apple
      assert.equal(bud.health_metrics.free_sugar_g, 1);

      const wkRes = await fetch(`${base}/weeks/2026-W48`, { headers });
      assert.equal(wkRes.status, 200);
      const wk = (await wkRes.json()) as {
        avg_produce_g: number;
        avg_sodium_mg: number;
        avg_saturated_fat_g: number;
        nutrient_gaps: Array<{ nutrient: string }>;
      };
      assert.equal(wk.avg_produce_g, 205);
      assert.ok(wk.avg_saturated_fat_g >= 2.5);
      assert.ok(wk.nutrient_gaps.some((g) => g.nutrient === 'produce'));
    } finally {
      srv.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Main-Flow Regressions: parseTextMeal handles ml/kg/tsp/fractions and meal edit endpoints keep question & totals in sync', async () => {
  const { parseTextMeal, estimatePortionGrams, resolveFood } = await import('../domain/nutrition.js');

  const milkSpace = parseTextMeal('200 ml milk');
  assert.equal(milkSpace.length, 1);
  assert.equal(milkSpace[0].unit, 'ml');
  assert.equal(milkSpace[0].unit_count, 200);
  assert.equal(milkSpace[0].dish_label, 'milk');
  const milkGrams = estimatePortionGrams(milkSpace[0], resolveFood('milk').food);
  assert.ok(milkGrams >= 180 && milkGrams <= 220, `Expected 180-220g for 200ml milk, got ${milkGrams}g`);

  const milkAttached = parseTextMeal('200ml milk');
  assert.equal(milkAttached[0].unit, 'ml');
  assert.equal(milkAttached[0].unit_count, 200);

  const halfDal = parseTextMeal('1/2 bowl dal');
  assert.equal(halfDal[0].unit, 'standard_bowl');
  assert.equal(halfDal[0].unit_count, 0.5);
  assert.equal(halfDal[0].dish_label, 'dal');

  const tspGhee = parseTextMeal('1 tsp ghee');
  assert.equal(tspGhee[0].unit, 'teaspoon');
  assert.equal(tspGhee[0].dish_label, 'ghee');
  const gheeGrams = estimatePortionGrams(tspGhee[0], resolveFood('ghee').food);
  assert.ok(gheeGrams <= 10, `Expected <=10g for 1 tsp ghee, got ${gheeGrams}g`);

  const multRoti = parseTextMeal('2 x rotis (60g)');
  assert.equal(multRoti[0].dish_label, 'roti');

  const kgRice = parseTextMeal('0.5 kg rice');
  assert.equal(kgRice[0].unit, 'g');
  assert.equal(kgRice[0].unit_count, 500);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'messmate-mainflow-'));
  try {
    const store = new SqliteStore(path.join(tmpDir, 'test.db'));
    const serverMod = (await import('../../server.js')) as unknown as {
      createApp: (store?: SqliteStore) => express.Express;
    };
    const app = serverMod.createApp(store);
    const srv = app.listen(0);
    try {
      const addr = srv.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}/api/v1`;
      const reg = await registerTestUser(base, 'mainflow@messmate.test');
      const headers = {
        Authorization: `Bearer ${reg.access_token}`,
        'Content-Type': 'application/json',
      };

      const profRes = await fetch(`${base}/me/profile`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          height_cm: 174,
          weight_kg: 70,
          activity_level: 'moderate',
          goal: 'maintain',
          diet_type: 'veg',
        }),
      });
      assert.equal(profRes.status, 200);

      const vesselRes = await fetch(`${base}/vessels`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Home Katori', shape_topology: 'parabolic_bowl', rim_diameter_cm: 11.5, depth_cm: 4.5 }),
      });
      assert.equal(vesselRes.status, 201);

      const today = '2026-11-27';
      const mealRes = await fetch(`${base}/meals/text`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: '2 rotis + 200 ml milk + 1 tsp ghee',
          meal_slot: 'breakfast',
          captured_at: `${today}T08:30:00+05:30`,
        }),
      });
      assert.equal(mealRes.status, 201);
      const meal = (await mealRes.json()) as {
        meal_id: string;
        items: Array<{ id: string; dish_name: string; grams_mean: number }>;
        total: { kcal_mean: number };
      };
      assert.equal(meal.items.length, 3);
      assert.ok(meal.total.kcal_mean < 1000, `2 rotis + 200ml milk + 1 tsp ghee must not blow up kcal (got ${meal.total.kcal_mean})`);

      // Inject open dish_disambiguation question and verify relabel clears it cleanly
      const savedMeal = store.getMealById(meal.meal_id)!;
      savedMeal.question = {
        id: 'q-disambig-1',
        meal_id: meal.meal_id,
        meal_item_id: savedMeal.items[0].id,
        question_type: 'dish_disambiguation',
        prompt: 'Which roti?',
        options: [{ label: 'Phulka', value: 'phulka roti' }],
        ask_value: 18,
        threshold_used: null,
        budget_remaining: 2,
        policy_name: 'allocator',
        asked_at: `${today}T08:30:00+05:30`,
        answered_at: null,
        answer: null,
        skipped: false,
      };
      store.saveMeal(savedMeal);

      const relabelRes = await fetch(`${base}/meal-items/${savedMeal.items[0].id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ dish_label: 'phulka roti' }),
      });
      assert.equal(relabelRes.status, 200);
      const afterRelabel = (await (await fetch(`${base}/meals/${meal.meal_id}`, { headers })).json()) as {
        question: unknown;
      };
      assert.equal(afterRelabel.question, null, 'Manual dish relabel must clear open dish_disambiguation question');

      // Supplemental item + scale-sync return updated nested meal detail directly
      const suppRes = await fetch(`${base}/meals/${meal.meal_id}/supplemental-items`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ dish_name: 'curd', grams: 100 }),
      });
      assert.equal(suppRes.status, 201);
      const suppBody = (await suppRes.json()) as {
        id: string;
        meal?: { items: Array<{ id: string }> };
      };
      assert.ok(suppBody.meal && suppBody.meal.items.length === 4, 'supplemental-items must include updated meal detail');

      const refillRes = await fetch(`${base}/meals/${meal.meal_id}/refills`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ preset: 'roti' }),
      });
      assert.equal(refillRes.status, 201);

      const syncMeal = store.getMealById(meal.meal_id)!;
      syncMeal.question = {
        id: 'q-unit-1',
        meal_id: meal.meal_id,
        meal_item_id: savedMeal.items[0].id,
        question_type: 'unit_count',
        prompt: 'How many rotis?',
        options: [{ label: '2', value: '2' }],
        ask_value: 20,
        threshold_used: null,
        budget_remaining: 2,
        policy_name: 'allocator',
        asked_at: `${today}T08:31:00+05:30`,
        answered_at: null,
        answer: null,
        skipped: false,
      };
      store.saveMeal(syncMeal);

      const scaleRes = await fetch(`${base}/meals/${meal.meal_id}/scale-sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ scale_reading_grams: 82, tare_grams: 12, item_id: savedMeal.items[0].id }),
      });
      assert.equal(scaleRes.status, 200);
      const scaleBody = (await scaleRes.json()) as { grams_mean: number; meal?: { question: unknown } };
      assert.equal(scaleBody.grams_mean, 70);
      assert.ok(scaleBody.meal && scaleBody.meal.question === null, 'scale-sync must return meal with cleared unit_count question');

      const confirmRes = await fetch(`${base}/meals/${meal.meal_id}/confirm`, { method: 'POST', headers });
      assert.equal(confirmRes.status, 200);

      const budRes = await fetch(`${base}/dashboard/daily-budget?date=${today}`, { headers });
      assert.equal(budRes.status, 200);
      const gapRes = await fetch(`${base}/dashboard/gap-helper?date=${today}`, { headers });
      assert.equal(gapRes.status, 200);
      const expRes = await fetch(`${base}/me/export`, { headers });
      assert.equal(expRes.status, 200);
      const delMealRes = await fetch(`${base}/meals/${meal.meal_id}`, { method: 'DELETE', headers });
      assert.equal(delMealRes.status, 204);
      const delUserRes = await fetch(`${base}/me`, { method: 'DELETE', headers });
      assert.equal(delUserRes.status, 204);
    } finally {
      srv.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Team Review Regressions: ml prior isolation, container-unit precedence, comma foods, resolveFood guardrails, USDA relabel, and validation bounds', async () => {
  const { parseTextMeal, resolveFood, isFoodCompatibleWithDiet, loadFoodCatalog } = await import('../domain/nutrition.js');
  const catalog = loadFoodCatalog();

  // 1. Container units must NOT be overwritten by dish nouns; head-noun SELF_DISH_UNITS only when last token
  const bowlEgg = parseTextMeal('1 bowl egg curry');
  assert.equal(bowlEgg.length, 1);
  assert.equal(bowlEgg[0].unit, 'standard_bowl');
  assert.equal(bowlEgg[0].dish_label, 'egg curry');

  const plateIdli = parseTextMeal('1 plate idli');
  assert.equal(plateIdli[0].unit, 'dinner_plate');

  // 2. Fractions + all units + mixed fractions + "of" + comma-containing catalog foods + attached 2x
  const halfLitre = parseTextMeal('1/2 l milk');
  assert.equal(halfLitre[0].unit, 'ml');
  assert.equal(halfLitre[0].unit_count, 500);
  assert.equal(halfLitre[0].dish_label, 'milk');

  const mixedBowl = parseTextMeal('1 1/2 bowl dal');
  assert.equal(mixedBowl[0].unit, 'standard_bowl');
  assert.equal(mixedBowl[0].unit_count, 1.5);
  assert.equal(mixedBowl[0].dish_label, 'dal');

  const bowlOf = parseTextMeal('bowl of dal');
  assert.equal(bowlOf[0].unit, 'standard_bowl');
  assert.equal(bowlOf[0].dish_label, 'dal');

  const twoX = parseTextMeal('2x rotis');
  assert.equal(twoX[0].unit, 'slice_piece');
  assert.equal(twoX[0].unit_count, 2);
  assert.equal(twoX[0].dish_label, 'roti');

  const commaCatalog = parseTextMeal('150g tamarind leaves, tender');
  assert.equal(commaCatalog.length, 1, 'Catalog foods containing commas must stay a single item');
  assert.equal(commaCatalog[0].unit_count, 150);

  // 3. resolveFood guardrails: no meat hijacking on veg/liquid queries and no substring pollution
  assert.notEqual(resolveFood('water', catalog).food?.name_en, 'pani puri');
  assert.notEqual(resolveFood('sugar', catalog).food?.name_en, 'water melon, dark green');
  assert.notEqual(resolveFood('peanuts', catalog).food?.name_en, 'kung pao chicken');
  assert.equal(resolveFood('coconut milk', catalog).food, null);
  assert.equal(resolveFood('ghee roast', catalog).food, null);

  // 4. Allergen word-boundary check: egg allergy must not block eggplant
  const eggplantDish = {
    id: 9999,
    source: 'IFCT2017',
    source_code: 'TEST',
    name_en: 'roasted eggplant mash',
    aliases: ['baingan bharta'],
    food_group: 'Vegetables',
    density_g_per_ml: 0.9,
    kcal_per_100g: 70,
    protein_g: 1.5,
    fat_g: 2.0,
    carb_g: 11.0,
    fibre_g: 3.5,
    micros: { sodium_mg: 20 },
    default_unit: 'standard_bowl',
    pop_grams_per_unit: 150,
    provenance_note: 'Test',
  };
  assert.equal(isFoodCompatibleWithDiet(eggplantDish, 'veg', ['egg']), true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'messmate-teamreview-'));
  try {
    const store = new SqliteStore(path.join(tmpDir, 'test.db'));
    store.saveCachedFood('avocado toast', {
      id: -990001,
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

    const serverMod = (await import('../../server.js')) as unknown as {
      createApp: (store?: SqliteStore) => express.Express;
    };
    const app = serverMod.createApp(store);
    const srv = app.listen(0);
    try {
      const addr = srv.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}/api/v1`;
      const reg = await registerTestUser(base, 'teamrev@messmate.test');
      const headers = {
        Authorization: `Bearer ${reg.access_token}`,
        'Content-Type': 'application/json',
      };

      // Reject 0 rotis, negative weights, and excessive >5000kg
      for (const badText of ['0 rotis', '-100g rice', '500kg rice']) {
        const badRes = await fetch(`${base}/meals/text`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ text: badText, meal_slot: 'lunch' }),
        });
        assert.equal(badRes.status, 400, `Expected 400 for "${badText}", got ${badRes.status}`);
      }

      // ml explicit log stays immune to scale-sync unit_priors hijacking
      const today = '2026-11-27';
      const ml1Res = await fetch(`${base}/meals/text`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: '200 ml milk', meal_slot: 'breakfast', captured_at: `${today}T08:00:00+05:30` }),
      });
      assert.equal(ml1Res.status, 201);
      const ml1 = (await ml1Res.json()) as {
        meal_id: string;
        items: Array<{ id: string; grams_mean: number; portion_source: string }>;
      };
      assert.equal(ml1.items[0].portion_source, 'user');
      await fetch(`${base}/meals/${ml1.meal_id}/scale-sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ scale_reading_grams: 220, tare_grams: 0, item_id: ml1.items[0].id }),
      });
      const ml2Res = await fetch(`${base}/meals/text`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: '500 ml milk', meal_slot: 'snack', captured_at: `${today}T16:00:00+05:30` }),
      });
      assert.equal(ml2Res.status, 201);
      const ml2 = (await ml2Res.json()) as { items: Array<{ grams_mean: number }> };
      assert.ok(ml2.items[0].grams_mean > 400, `500 ml milk must remain ~460g after prior scale-sync (got ${ml2.items[0].grams_mean})`);

      // PATCH /meal-items/:itemId relabeling to cached USDA external food recalculates USDA kcal/macros
      const riceRes = await fetch(`${base}/meals/text`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: '100g cooked white rice', meal_slot: 'lunch', captured_at: `${today}T13:00:00+05:30` }),
      });
      const riceMeal = (await riceRes.json()) as { meal_id: string; items: Array<{ id: string; kcal_mean: number }> };
      const relabelUsdaRes = await fetch(`${base}/meal-items/${riceMeal.items[0].id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ dish_label: 'avocado toast' }),
      });
      assert.equal(relabelUsdaRes.status, 200);
      const relabelUsda = (await relabelUsdaRes.json()) as { dish_name: string; kcal_mean: number; fat_g: number };
      assert.equal(relabelUsda.dish_name, 'avocado toast');
      assert.equal(relabelUsda.kcal_mean, 215, 'USDA external relabel must recompute macros (215 kcal per 100g)');
      assert.equal(relabelUsda.fat_g, 12.1);

      // Confirm rejects failed meals, answer rejects invalid unit_count, custom refill preserves explicit grams, accuracy rate <= 1
      const failedMealId = 'failed-confirm-test';
      store.saveMeal({
        id: failedMealId,
        user_id: reg.user_id,
        meal_slot: 'dinner',
        context: 'personal_home',
        source: 'photo',
        status: 'failed',
        plate_type: 'unclear',
        captured_at: `${today}T20:00:00+05:30`,
        local_date: today,
        image_key: null,
        vessel_id: null,
        pitch_angle_deg: null,
        latency_ms: 50,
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
      });
      const confirmFailed = await fetch(`${base}/meals/${failedMealId}/confirm`, { method: 'POST', headers });
      assert.equal(confirmFailed.status, 400);

      // Custom refill with explicit grams ignores small_bowl prior
      store.upsertUnitPrior({
        user_id: reg.user_id,
        unit: 'small_bowl',
        context: 'personal_home',
        mu_log: Math.log(250),
        sigma2_log: 0.02,
        n_obs: 3,
        consecutive_rejects: 0,
        updated_at: new Date().toISOString(),
      });
      const customRefillRes = await fetch(`${base}/meals/${riceMeal.meal_id}/refills`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ preset: 'paneer bhurji', grams: 100 }),
      });
      assert.equal(customRefillRes.status, 201);
      const customRefill = (await customRefillRes.json()) as { item: { grams_mean: number } };
      assert.equal(customRefill.item.grams_mean, 100);

      // item_edit_rate stays <= 1 even when a snapshot item is deleted and remaining item edited
      await fetch(`${base}/meals/${riceMeal.meal_id}/items/${customRefillRes.ok ? (await (await fetch(`${base}/meals/${riceMeal.meal_id}`, { headers })).json()).items[0].id : riceMeal.items[0].id}`, {
        method: 'DELETE',
        headers,
      });
      const accRes = await fetch(`${base}/monitor/accuracy?days=30`, { headers });
      const acc = (await accRes.json()) as { item_edit_rate: number | null };
      assert.ok(acc.item_edit_rate === null || acc.item_edit_rate <= 1.0, `item_edit_rate must be <= 1 (got ${acc.item_edit_rate})`);
    } finally {
      srv.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
