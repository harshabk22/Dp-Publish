import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import type {
  ChatMessageRecord,
  ConsentRecord,
  CorrectionRecord,
  DailyBudgetRecord,
  FoodRecord,
  MealItemRecord,
  MealQuestion,
  MealRecord,
  ModelRunRecord,
  PredictionSnapshotRecord,
  TelemetryEventRecord,
  UnitPriorHistoryRecord,
  UnitPriorRecord,
  UserProfile,
  UserRecord,
  VesselRecord,
} from '../types.js';
import { round1 } from '../domain/bmr.js';
import { extensionToMime, mimeToExtension } from '../domain/media.js';
import {
  computeMacrosForFood,
  fitConformalQHat,
  recalculateMealTotals,
  resolveFood,
} from '../domain/nutrition.js';
import { DEFAULT_DAILY_QUESTION_BUDGET, getBudgetDate } from '../domain/allocator.js';

export const STANDARD_VESSEL_ARCHETYPES: Array<{
  name: string;
  code: string;
  shape_topology: VesselRecord['shape_topology'];
  rim_diameter_cm: number;
  base_diameter_cm: number;
  depth_cm: number;
  capacity_ml: number;
  surface_area_cm2: number;
}> = [
  {
    name: 'Ceramic Katori',
    code: 'KB-118',
    shape_topology: 'parabolic_bowl',
    rim_diameter_cm: 11.5,
    base_diameter_cm: 5.0,
    depth_cm: 4.5,
    capacity_ml: 233.7,
    surface_area_cm2: 103.9,
  },
  {
    name: 'Classic Ceramic Dinner Plate',
    code: 'DP-204',
    shape_topology: 'shallow_plate',
    rim_diameter_cm: 26.0,
    base_diameter_cm: 20.0,
    depth_cm: 2.2,
    capacity_ml: 875.0,
    surface_area_cm2: 530.9,
  },
  {
    name: 'Glass Tumbler',
    code: 'GT-085',
    shape_topology: 'cylindrical',
    rim_diameter_cm: 7.5,
    base_diameter_cm: 6.5,
    depth_cm: 12.0,
    capacity_ml: 530.1,
    surface_area_cm2: 44.2,
  },
  {
    name: 'Stainless Steel Thali',
    code: 'TH-310',
    shape_topology: 'multi_compartment_thali',
    rim_diameter_cm: 32.0,
    base_diameter_cm: 30.0,
    depth_cm: 3.0,
    capacity_ml: 1180.0,
    surface_area_cm2: 804.2,
  },
];

export function formatLocalDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function extractLocalDate(isoOrDate?: string | null): string {
  if (isoOrDate) {
    const match = isoOrDate.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
  }
  return formatLocalDate(new Date());
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class SqliteStore {
  readonly db: DatabaseSync;
  private readonly isMemory: boolean;
  private readonly mediaRoot: string;
  private readonly memMedia = new Map<string, { buffer: Buffer; mimeType: string; userId: string }>();

  constructor(dbPath?: string, mediaRoot?: string) {
    const envDbPath = process.env.MESSMATE_DB_PATH?.trim();
    const resolvedDb = dbPath ?? (envDbPath || path.resolve(process.cwd(), 'data', 'messmate.db'));
    this.isMemory = resolvedDb === ':memory:';
    const envMediaDir = process.env.MESSMATE_MEDIA_DIR?.trim();
    this.mediaRoot = mediaRoot ?? (envMediaDir || path.resolve(process.cwd(), 'data', 'uploads'));

    if (!this.isMemory) {
      fs.mkdirSync(path.dirname(resolvedDb), { recursive: true });
      fs.mkdirSync(this.mediaRoot, { recursive: true });
    }

    this.db = new DatabaseSync(resolvedDb);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (!this.isMemory) {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        study_arm TEXT NOT NULL DEFAULT 'B_adaptive',
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS profiles (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        birth_year INTEGER NOT NULL,
        sex TEXT NOT NULL,
        height_cm REAL,
        weight_kg REAL,
        activity_level TEXT NOT NULL DEFAULT 'moderate',
        goal TEXT NOT NULL DEFAULT 'maintain',
        target_kcal REAL,
        diet_type TEXT NOT NULL DEFAULT 'veg',
        allergies_json TEXT NOT NULL DEFAULT '[]',
        conditions_json TEXT NOT NULL DEFAULT '[]',
        region TEXT,
        locale TEXT NOT NULL DEFAULT 'en-IN',
        cafeteria_id TEXT
      );

      CREATE TABLE IF NOT EXISTS consents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL,
        granted INTEGER NOT NULL,
        notice_version TEXT NOT NULL,
        granted_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_consents_user ON consents(user_id, granted_at);

      CREATE TABLE IF NOT EXISTS vessels (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        shape_topology TEXT NOT NULL,
        rim_diameter_cm REAL NOT NULL,
        base_diameter_cm REAL,
        depth_cm REAL NOT NULL,
        capacity_ml REAL NOT NULL,
        surface_area_cm2 REAL NOT NULL,
        confidence_score REAL NOT NULL DEFAULT 0,
        calibration_status TEXT NOT NULL DEFAULT 'pending_angle_1',
        image_url TEXT,
        calibration_metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_vessels_user ON vessels(user_id);

      CREATE TABLE IF NOT EXISTS meals (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        meal_slot TEXT NOT NULL,
        context TEXT NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL,
        plate_type TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        local_date TEXT NOT NULL,
        image_key TEXT,
        vessel_id TEXT,
        pitch_angle_deg REAL,
        latency_ms INTEGER,
        kcal_mean REAL NOT NULL DEFAULT 0,
        kcal_sd REAL NOT NULL DEFAULT 0,
        kcal_p10 REAL NOT NULL DEFAULT 0,
        kcal_p90 REAL NOT NULL DEFAULT 0,
        total_protein_g REAL NOT NULL DEFAULT 0,
        total_carbs_g REAL NOT NULL DEFAULT 0,
        total_fat_g REAL NOT NULL DEFAULT 0,
        total_fiber_g REAL NOT NULL DEFAULT 0,
        total_sodium_mg REAL NOT NULL DEFAULT 0,
        total_potassium_mg REAL NOT NULL DEFAULT 0,
        total_saturated_fat_g REAL NOT NULL DEFAULT 0,
        total_free_sugar_g REAL NOT NULL DEFAULT 0,
        total_produce_g REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_meals_user_date ON meals(user_id, local_date);

      CREATE TABLE IF NOT EXISTS meal_items (
        id TEXT PRIMARY KEY,
        meal_id TEXT NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        food_id INTEGER,
        dish_label_raw TEXT NOT NULL,
        dish_name TEXT NOT NULL,
        resolution_tier TEXT NOT NULL,
        unit TEXT NOT NULL,
        unit_count REAL NOT NULL,
        grams_mean REAL NOT NULL,
        grams_sd REAL NOT NULL,
        mu_log REAL NOT NULL,
        sigma2_log REAL NOT NULL,
        kcal_mean REAL NOT NULL,
        kcal_sd REAL NOT NULL,
        protein_g REAL NOT NULL,
        carbs_g REAL NOT NULL,
        fat_g REAL NOT NULL,
        fiber_g REAL NOT NULL,
        sodium_mg REAL NOT NULL,
        potassium_mg REAL NOT NULL DEFAULT 0,
        saturated_fat_g REAL NOT NULL DEFAULT 0,
        free_sugar_g REAL NOT NULL DEFAULT 0,
        produce_g REAL NOT NULL DEFAULT 0,
        oil_multiplier REAL NOT NULL DEFAULT 1.0,
        portion_source TEXT NOT NULL,
        ask_value REAL NOT NULL DEFAULT 0,
        is_refill INTEGER NOT NULL DEFAULT 0,
        is_scale_verified INTEGER NOT NULL DEFAULT 0,
        vlm_grams_raw REAL NOT NULL,
        occlusion TEXT NOT NULL DEFAULT 'none',
        ingredient_guess_json TEXT NOT NULL DEFAULT '[]',
        reason TEXT NOT NULL DEFAULT '',
        dish_uncertain INTEGER NOT NULL DEFAULT 0,
        provenance_citation TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_meal_items_meal ON meal_items(meal_id);

      CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY,
        meal_id TEXT UNIQUE NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
        meal_item_id TEXT,
        question_type TEXT NOT NULL,
        prompt TEXT NOT NULL,
        options_json TEXT NOT NULL,
        ask_value REAL NOT NULL DEFAULT 0,
        threshold_used REAL,
        budget_remaining INTEGER NOT NULL DEFAULT 0,
        policy_name TEXT NOT NULL DEFAULT 'allocator',
        asked_at TEXT NOT NULL,
        answered_at TEXT,
        answer TEXT,
        skipped INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS model_runs (
        id TEXT PRIMARY KEY,
        meal_id TEXT NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
        model_name TEXT NOT NULL,
        prompt_version TEXT NOT NULL,
        k_samples INTEGER NOT NULL,
        temperature REAL NOT NULL,
        raw_responses_json TEXT NOT NULL,
        latency_ms INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_model_runs_meal ON model_runs(meal_id);

      -- Invariant I5: APPEND-ONLY corrections log
      CREATE TABLE IF NOT EXISTS corrections (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        meal_item_id TEXT,
        field TEXT NOT NULL,
        old_value_json TEXT,
        new_value_json TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_corrections_user ON corrections(user_id, created_at);

      CREATE TRIGGER IF NOT EXISTS trg_corrections_no_update
      BEFORE UPDATE ON corrections
      BEGIN
        SELECT RAISE(ABORT, 'Invariant I5 violation: corrections table is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_corrections_no_delete
      BEFORE DELETE ON corrections
      WHEN NOT EXISTS (
        SELECT 1 FROM app_settings WHERE key = 'hard_delete_user_id' AND value = OLD.user_id
      )
      BEGIN
        SELECT RAISE(ABORT, 'Invariant I5 violation: corrections table is append-only');
      END;

      CREATE TABLE IF NOT EXISTS unit_priors (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        unit TEXT NOT NULL,
        context TEXT NOT NULL DEFAULT 'personal_home',
        mu_log REAL NOT NULL,
        sigma2_log REAL NOT NULL,
        n_obs INTEGER NOT NULL DEFAULT 0,
        consecutive_rejects INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, unit, context)
      );

      CREATE TABLE IF NOT EXISTS unit_prior_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        unit TEXT NOT NULL,
        context TEXT NOT NULL,
        mu_log REAL NOT NULL,
        sigma2_log REAL NOT NULL,
        n_obs INTEGER NOT NULL,
        triggered_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_prior_hist_user ON unit_prior_history(user_id, created_at);

      CREATE TABLE IF NOT EXISTS daily_budgets (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        budget_date TEXT NOT NULL,
        budget_total INTEGER NOT NULL DEFAULT 3,
        budget_used INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, budget_date)
      );

      CREATE TABLE IF NOT EXISTS prediction_snapshots (
        meal_id TEXT PRIMARY KEY REFERENCES meals(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        kcal_mean REAL NOT NULL,
        kcal_sd REAL NOT NULL,
        kcal_p10 REAL NOT NULL,
        kcal_p90 REAL NOT NULL,
        items_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_user ON chat_messages(user_id, created_at);

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_user ON events(user_id, type, created_at);

      CREATE TABLE IF NOT EXISTS food_cache (
        query_key TEXT PRIMARY KEY,
        food_json TEXT NOT NULL,
        cached_at TEXT NOT NULL
      );
    `);

    this.ensureColumn('meals', 'total_sodium_mg', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('meals', 'total_potassium_mg', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('meals', 'total_saturated_fat_g', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('meals', 'total_free_sugar_g', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('meals', 'total_produce_g', 'REAL NOT NULL DEFAULT 0');

    this.ensureColumn('meal_items', 'potassium_mg', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('meal_items', 'saturated_fat_g', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('meal_items', 'free_sugar_g', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('meal_items', 'produce_g', 'REAL NOT NULL DEFAULT 0');
  }

  private ensureColumn(tableName: 'meals' | 'meal_items', columnName: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name?: string }>;
    if (!cols.some((c) => c.name === columnName)) {
      this.db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition};`);
    }
  }

  // ---- External Certified Food Cache (Tier-3 USDA FDC) ----

  saveCachedFood(query: string, food: FoodRecord): void {
    const key = query.trim().toLowerCase();
    if (!key) return;
    this.db
      .prepare(
        `INSERT INTO food_cache (query_key, food_json, cached_at)
         VALUES (?, ?, ?)
         ON CONFLICT(query_key) DO UPDATE SET
           food_json = excluded.food_json,
           cached_at = excluded.cached_at`
      )
      .run(key, JSON.stringify(food), new Date().toISOString());
  }

  getCachedFood(query: string): FoodRecord | null {
    const key = query.trim().toLowerCase();
    if (!key) return null;
    const row = this.db
      .prepare('SELECT food_json FROM food_cache WHERE query_key = ?')
      .get(key) as { food_json?: string } | undefined;
    if (!row?.food_json) return null;
    return safeJsonParse<FoodRecord | null>(row.food_json, null);
  }

  // ---- App Settings ----

  getOrCreateSetting(key: string, defaultFactory: () => string): string {
    const existing = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value?: string } | undefined;
    if (existing?.value) {
      return String(existing.value);
    }
    const created = defaultFactory();
    this.db
      .prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)')
      .run(key, created);
    const row = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value?: string } | undefined;
    return row?.value ? String(row.value) : created;
  }

  // ---- Users & Profiles ----

  private hydrateUserRow(row: Record<string, unknown> | undefined): UserRecord | null {
    if (!row) return null;
    const pRow = this.db
      .prepare('SELECT * FROM profiles WHERE user_id = ?')
      .get(String(row.id)) as Record<string, unknown> | undefined;

    const profile: UserProfile = {
      user_id: String(row.id),
      birth_year: Number(pRow?.birth_year ?? 1998),
      sex: (String(pRow?.sex ?? 'other') as UserProfile['sex']),
      height_cm: pRow?.height_cm !== null && pRow?.height_cm !== undefined ? Number(pRow.height_cm) : null,
      weight_kg: pRow?.weight_kg !== null && pRow?.weight_kg !== undefined ? Number(pRow.weight_kg) : null,
      activity_level: String(pRow?.activity_level ?? 'moderate') as UserProfile['activity_level'],
      goal: String(pRow?.goal ?? 'maintain') as UserProfile['goal'],
      target_kcal: pRow?.target_kcal !== null && pRow?.target_kcal !== undefined ? Number(pRow.target_kcal) : null,
      diet_type: String(pRow?.diet_type ?? 'veg') as UserProfile['diet_type'],
      allergies: safeJsonParse<string[]>(pRow?.allergies_json, []),
      conditions: safeJsonParse<string[]>(pRow?.conditions_json, []),
      region: pRow?.region ? String(pRow.region) : null,
      locale: String(pRow?.locale ?? 'en-IN'),
      cafeteria_id: pRow?.cafeteria_id ? String(pRow.cafeteria_id) : null,
    };

    return {
      id: String(row.id),
      email: String(row.email),
      password_hash: String(row.password_hash),
      study_arm: String(row.study_arm),
      is_demo: Boolean(row.is_demo),
      created_at: String(row.created_at),
      profile,
    };
  }

  getUserById(userId: string): UserRecord | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | Record<string, unknown>
      | undefined;
    return this.hydrateUserRow(row);
  }

  getUserByEmail(email: string): UserRecord | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE lower(email) = lower(?)')
      .get(email.trim()) as Record<string, unknown> | undefined;
    return this.hydrateUserRow(row);
  }

  createUser(user: UserRecord): UserRecord {
    this.db
      .prepare(
        `INSERT INTO users (id, email, password_hash, study_arm, is_demo, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.id,
        user.email.toLowerCase(),
        user.password_hash,
        user.study_arm,
        user.is_demo ? 1 : 0,
        user.created_at
      );

    const p = user.profile;
    this.db
      .prepare(
        `INSERT INTO profiles
          (user_id, birth_year, sex, height_cm, weight_kg, activity_level, goal, target_kcal, diet_type, allergies_json, conditions_json, region, locale, cafeteria_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.id,
        p.birth_year,
        p.sex,
        p.height_cm,
        p.weight_kg,
        p.activity_level,
        p.goal,
        p.target_kcal,
        p.diet_type,
        JSON.stringify(p.allergies),
        JSON.stringify(p.conditions),
        p.region,
        p.locale,
        p.cafeteria_id
      );

    return user;
  }

  updateProfile(profile: UserProfile): void {
    this.db
      .prepare(
        `UPDATE profiles SET
          birth_year = ?, sex = ?, height_cm = ?, weight_kg = ?,
          activity_level = ?, goal = ?, target_kcal = ?, diet_type = ?,
          allergies_json = ?, conditions_json = ?, region = ?, locale = ?, cafeteria_id = ?
         WHERE user_id = ?`
      )
      .run(
        profile.birth_year,
        profile.sex,
        profile.height_cm,
        profile.weight_kg,
        profile.activity_level,
        profile.goal,
        profile.target_kcal,
        profile.diet_type,
        JSON.stringify(profile.allergies),
        JSON.stringify(profile.conditions),
        profile.region,
        profile.locale,
        profile.cafeteria_id,
        profile.user_id
      );
  }

  getOrCreateDemoUser(): UserRecord {
    const existing = this.getUserByEmail('demo@messmate.app');
    if (existing) return existing;

    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    const user: UserRecord = {
      id: userId,
      email: 'demo@messmate.app',
      password_hash: bcrypt.hashSync('demo1234', 8),
      study_arm: 'B_adaptive',
      is_demo: true,
      created_at: now,
      profile: {
        user_id: userId,
        birth_year: 2000,
        sex: 'male',
        height_cm: 175,
        weight_kg: 68,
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
    this.createUser(user);

    this.addConsent({
      id: crypto.randomUUID(),
      user_id: userId,
      purpose: 'core_logging',
      granted: true,
      notice_version: 'v1.0',
      granted_at: now,
      revoked_at: null,
    });
    this.addConsent({
      id: crypto.randomUUID(),
      user_id: userId,
      purpose: 'model_improvement',
      granted: true,
      notice_version: 'v1.0',
      granted_at: now,
      revoked_at: null,
    });

    this.seedVesselsIfEmpty(userId, true);
    this.seedDemoMeals(userId);
    return user;
  }

  private seedDemoMeals(userId: string): void {
    const now = new Date();
    const localDate = formatLocalDate(now);
    const breakfastAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 30, 0).toISOString();
    const lunchAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 13, 15, 0).toISOString();

    const makeItem = (mealId: string, label: string, grams: number, unit: string, count: number): MealItemRecord => {
      const match = resolveFood(label);
      const macros = computeMacrosForFood(label, grams, match.food);
      const s2 = 0.025;
      const mu = Math.log(grams) - s2 / 2;
      const sd = Math.max(4.0, round1(grams * Math.sqrt(Math.exp(s2) - 1)));
      const kcalPerG = grams > 0 ? macros.kcal / grams : 1.2;
      const kcalSd = round1(sd * kcalPerG);
      return {
        id: crypto.randomUUID(),
        meal_id: mealId,
        food_id: match.food?.id ?? null,
        dish_label_raw: label,
        dish_name: match.food?.name_en ?? label,
        resolution_tier: match.resolution_tier,
        unit,
        unit_count: count,
        grams_mean: grams,
        grams_sd: sd,
        mu_log: mu,
        sigma2_log: s2,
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
        portion_source: 'prior',
        ask_value: kcalSd,
        is_refill: false,
        is_scale_verified: false,
        vlm_grams_raw: grams,
        occlusion: 'none',
        ingredient_guess: [],
        reason: match.food ? `${match.food.source} table match` : 'Unverified portion estimate',
        dish_uncertain: false,
        provenance_citation: match.food
          ? `${match.food.source} ${match.food.source_code}`
          : 'Unverified proximate estimate (not in IFCT/USDA)',
      };
    };

    const bId = crypto.randomUUID();
    const breakfast: MealRecord = {
      id: bId,
      user_id: userId,
      meal_slot: 'breakfast',
      context: 'personal_home',
      source: 'text',
      status: 'confirmed',
      plate_type: 'single_plate',
      captured_at: breakfastAt,
      local_date: localDate,
      image_key: null,
      vessel_id: null,
      pitch_angle_deg: null,
      latency_ms: 12,
      items: [
        makeItem(bId, 'idli', 150, 'slice_piece', 3),
        makeItem(bId, 'sambar', 150, 'small_bowl', 1),
      ],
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
    recalculateMealTotals(breakfast);
    this.saveMeal(breakfast);
    this.recordSnapshot(breakfast);

    const lId = crypto.randomUUID();
    const dalItem = makeItem(lId, 'dal makhani', 180, 'small_bowl', 1);
    const rotiItem = makeItem(lId, 'roti', 70, 'slice_piece', 2);
    const paneerItem = makeItem(lId, 'palak paneer', 140, 'small_bowl', 1);
    const lunch: MealRecord = {
      id: lId,
      user_id: userId,
      meal_slot: 'lunch',
      context: 'personal_office',
      source: 'photo',
      status: 'confirmed',
      plate_type: 'thali',
      captured_at: lunchAt,
      local_date: localDate,
      image_key: null,
      vessel_id: null,
      pitch_angle_deg: 46,
      latency_ms: 480,
      items: [dalItem, rotiItem, paneerItem],
      kcal_mean: 0,
      kcal_sd: 0,
      kcal_p10: 0,
      kcal_p90: 0,
      total_protein_g: 0,
      total_carbs_g: 0,
      total_fat_g: 0,
      total_fiber_g: 0,
      question: {
        id: crypto.randomUUID(),
        meal_id: lId,
        meal_item_id: dalItem.id,
        question_type: 'oil_level',
        prompt: 'How rich or oily did the dal makhani look?',
        options: [
          { label: 'Light / Home-style', value: 'light' },
          { label: 'Normal', value: 'normal' },
          { label: 'Rich / Buttered', value: 'rich' },
        ],
        ask_value: dalItem.kcal_sd,
        threshold_used: null,
        budget_remaining: 2,
        policy_name: 'allocator',
        asked_at: lunchAt,
        answered_at: null,
        answer: null,
        skipped: false,
      },
    };
    recalculateMealTotals(lunch);
    this.saveMeal(lunch);
    this.recordSnapshot(lunch);
    this.incrementDailyBudgetUsed(userId, getBudgetDate(now));
  }

  // ---- Consents ----

  getConsents(userId: string): ConsentRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM consents WHERE user_id = ? ORDER BY granted_at DESC, rowid DESC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      purpose: String(r.purpose),
      granted: Boolean(r.granted),
      notice_version: String(r.notice_version),
      granted_at: String(r.granted_at),
      revoked_at: r.revoked_at ? String(r.revoked_at) : null,
    }));
  }

  addConsent(c: ConsentRecord): void {
    this.db
      .prepare(
        `INSERT INTO consents (id, user_id, purpose, granted, notice_version, granted_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(c.id, c.user_id, c.purpose, c.granted ? 1 : 0, c.notice_version, c.granted_at, c.revoked_at);
  }

  hasActiveConsent(userId: string, purpose: string): boolean {
    const row = this.db
      .prepare(
        'SELECT granted FROM consents WHERE user_id = ? AND purpose = ? ORDER BY granted_at DESC, rowid DESC LIMIT 1'
      )
      .get(userId, purpose) as { granted?: number } | undefined;
    return row ? Number(row.granted) === 1 : false;
  }

  // ---- Vessels ----

  private hydrateVessel(r: Record<string, unknown>): VesselRecord {
    return {
      id: String(r.id),
      user_id: String(r.user_id),
      name: String(r.name),
      code: String(r.code),
      shape_topology: String(r.shape_topology) as VesselRecord['shape_topology'],
      rim_diameter_cm: Number(r.rim_diameter_cm),
      base_diameter_cm: r.base_diameter_cm !== null && r.base_diameter_cm !== undefined ? Number(r.base_diameter_cm) : null,
      depth_cm: Number(r.depth_cm),
      capacity_ml: Number(r.capacity_ml),
      surface_area_cm2: Number(r.surface_area_cm2),
      confidence_score: Number(r.confidence_score),
      calibration_status: String(r.calibration_status) as VesselRecord['calibration_status'],
      image_url: r.image_url ? String(r.image_url) : null,
      calibration_metadata: safeJsonParse<Record<string, unknown>>(r.calibration_metadata_json, {}),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    };
  }

  getVessels(userId: string): VesselRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM vessels WHERE user_id = ? ORDER BY created_at ASC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.hydrateVessel(r));
  }

  getVesselById(vesselId: string): VesselRecord | null {
    const row = this.db.prepare('SELECT * FROM vessels WHERE id = ?').get(vesselId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.hydrateVessel(row) : null;
  }

  saveVessel(v: VesselRecord): void {
    this.db
      .prepare(
        `INSERT INTO vessels
          (id, user_id, name, code, shape_topology, rim_diameter_cm, base_diameter_cm, depth_cm, capacity_ml, surface_area_cm2, confidence_score, calibration_status, image_url, calibration_metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          code = excluded.code,
          shape_topology = excluded.shape_topology,
          rim_diameter_cm = excluded.rim_diameter_cm,
          base_diameter_cm = excluded.base_diameter_cm,
          depth_cm = excluded.depth_cm,
          capacity_ml = excluded.capacity_ml,
          surface_area_cm2 = excluded.surface_area_cm2,
          confidence_score = excluded.confidence_score,
          calibration_status = excluded.calibration_status,
          image_url = excluded.image_url,
          calibration_metadata_json = excluded.calibration_metadata_json,
          updated_at = excluded.updated_at`
      )
      .run(
        v.id,
        v.user_id,
        v.name,
        v.code,
        v.shape_topology,
        v.rim_diameter_cm,
        v.base_diameter_cm,
        v.depth_cm,
        v.capacity_ml,
        v.surface_area_cm2,
        v.confidence_score,
        v.calibration_status,
        v.image_url,
        JSON.stringify(v.calibration_metadata),
        v.created_at,
        v.updated_at
      );
  }

  deleteVessel(vesselId: string): void {
    this.db.prepare('DELETE FROM vessels WHERE id = ?').run(vesselId);
  }

  seedVesselsIfEmpty(userId: string, calibrateFirst = false): VesselRecord[] {
    const existing = this.getVessels(userId);
    if (existing.length > 0) return existing;

    const now = new Date().toISOString();
    const created: VesselRecord[] = [];
    STANDARD_VESSEL_ARCHETYPES.forEach((arch, idx) => {
      const calibrated = calibrateFirst && idx === 0;
      const vessel: VesselRecord = {
        id: crypto.randomUUID(),
        user_id: userId,
        name: arch.name,
        code: arch.code,
        shape_topology: arch.shape_topology,
        rim_diameter_cm: arch.rim_diameter_cm,
        base_diameter_cm: arch.base_diameter_cm,
        depth_cm: arch.depth_cm,
        capacity_ml: arch.capacity_ml,
        surface_area_cm2: arch.surface_area_cm2,
        confidence_score: calibrated ? 0.94 : 0.0,
        calibration_status: calibrated ? 'calibrated' : 'pending_angle_1',
        image_url: null,
        calibration_metadata: calibrated ? { rim_detected: true, checkerboard_detected: true } : {},
        created_at: now,
        updated_at: now,
      };
      this.saveVessel(vessel);
      created.push(vessel);
    });
    return created;
  }

  // ---- Meals & Items ----

  private hydrateMealRow(row: Record<string, unknown>): MealRecord {
    const mealId = String(row.id);
    const itemRows = this.db
      .prepare('SELECT * FROM meal_items WHERE meal_id = ? ORDER BY sort_order ASC')
      .all(mealId) as Array<Record<string, unknown>>;

    const items: MealItemRecord[] = itemRows.map((it) => ({
      id: String(it.id),
      meal_id: mealId,
      food_id: it.food_id !== null && it.food_id !== undefined ? Number(it.food_id) : null,
      dish_label_raw: String(it.dish_label_raw),
      dish_name: String(it.dish_name),
      resolution_tier: String(it.resolution_tier) as MealItemRecord['resolution_tier'],
      unit: String(it.unit),
      unit_count: Number(it.unit_count),
      grams_mean: Number(it.grams_mean),
      grams_sd: Number(it.grams_sd),
      mu_log: Number(it.mu_log),
      sigma2_log: Number(it.sigma2_log),
      kcal_mean: Number(it.kcal_mean),
      kcal_sd: Number(it.kcal_sd),
      protein_g: Number(it.protein_g),
      carbs_g: Number(it.carbs_g),
      fat_g: Number(it.fat_g),
      fiber_g: Number(it.fiber_g),
      sodium_mg: Number(it.sodium_mg),
      potassium_mg: Number(it.potassium_mg ?? 0),
      saturated_fat_g: Number(it.saturated_fat_g ?? 0),
      free_sugar_g: Number(it.free_sugar_g ?? 0),
      produce_g: Number(it.produce_g ?? 0),
      oil_multiplier: Number(it.oil_multiplier),
      portion_source: String(it.portion_source),
      ask_value: Number(it.ask_value),
      is_refill: Boolean(it.is_refill),
      is_scale_verified: Boolean(it.is_scale_verified),
      vlm_grams_raw: Number(it.vlm_grams_raw),
      occlusion: (String(it.occlusion || 'none') as MealItemRecord['occlusion']),
      ingredient_guess: safeJsonParse<string[]>(it.ingredient_guess_json, []),
      reason: String(it.reason || ''),
      dish_uncertain: Boolean(it.dish_uncertain),
      provenance_citation: String(it.provenance_citation || ''),
    }));

    const qRow = this.db.prepare('SELECT * FROM questions WHERE meal_id = ?').get(mealId) as
      | Record<string, unknown>
      | undefined;
    const question: MealQuestion | null = qRow
      ? {
          id: String(qRow.id),
          meal_id: mealId,
          meal_item_id: qRow.meal_item_id ? String(qRow.meal_item_id) : null,
          question_type: String(qRow.question_type) as MealQuestion['question_type'],
          prompt: String(qRow.prompt),
          options: safeJsonParse(qRow.options_json, []),
          ask_value: Number(qRow.ask_value ?? 0),
          threshold_used: qRow.threshold_used !== null && qRow.threshold_used !== undefined ? Number(qRow.threshold_used) : null,
          budget_remaining: Number(qRow.budget_remaining ?? 0),
          policy_name: String(qRow.policy_name ?? 'allocator'),
          asked_at: String(qRow.asked_at),
          answered_at: qRow.answered_at ? String(qRow.answered_at) : null,
          answer: qRow.answer ? String(qRow.answer) : null,
          skipped: Boolean(qRow.skipped),
        }
      : null;

    return {
      id: mealId,
      user_id: String(row.user_id),
      meal_slot: String(row.meal_slot) as MealRecord['meal_slot'],
      context: String(row.context) as MealRecord['context'],
      source: String(row.source) as MealRecord['source'],
      status: String(row.status) as MealRecord['status'],
      plate_type: String(row.plate_type),
      captured_at: String(row.captured_at),
      local_date: String(row.local_date),
      image_key: row.image_key ? String(row.image_key) : null,
      vessel_id: row.vessel_id ? String(row.vessel_id) : null,
      pitch_angle_deg: row.pitch_angle_deg !== null && row.pitch_angle_deg !== undefined ? Number(row.pitch_angle_deg) : null,
      latency_ms: row.latency_ms !== null && row.latency_ms !== undefined ? Number(row.latency_ms) : null,
      items,
      kcal_mean: Number(row.kcal_mean),
      kcal_sd: Number(row.kcal_sd),
      kcal_p10: Number(row.kcal_p10),
      kcal_p90: Number(row.kcal_p90),
      total_protein_g: Number(row.total_protein_g),
      total_carbs_g: Number(row.total_carbs_g),
      total_fat_g: Number(row.total_fat_g),
      total_fiber_g: Number(row.total_fiber_g),
      total_sodium_mg: Number(row.total_sodium_mg ?? 0),
      total_potassium_mg: Number(row.total_potassium_mg ?? 0),
      total_saturated_fat_g: Number(row.total_saturated_fat_g ?? 0),
      total_free_sugar_g: Number(row.total_free_sugar_g ?? 0),
      total_produce_g: Number(row.total_produce_g ?? 0),
      question,
    };
  }

  saveMeal(meal: MealRecord): void {
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO meals
            (id, user_id, meal_slot, context, source, status, plate_type, captured_at, local_date, image_key, vessel_id, pitch_angle_deg, latency_ms, kcal_mean, kcal_sd, kcal_p10, kcal_p90, total_protein_g, total_carbs_g, total_fat_g, total_fiber_g, total_sodium_mg, total_potassium_mg, total_saturated_fat_g, total_free_sugar_g, total_produce_g)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
            meal_slot = excluded.meal_slot,
            context = excluded.context,
            status = excluded.status,
            plate_type = excluded.plate_type,
            image_key = excluded.image_key,
            vessel_id = excluded.vessel_id,
            pitch_angle_deg = excluded.pitch_angle_deg,
            latency_ms = excluded.latency_ms,
            kcal_mean = excluded.kcal_mean,
            kcal_sd = excluded.kcal_sd,
            kcal_p10 = excluded.kcal_p10,
            kcal_p90 = excluded.kcal_p90,
            total_protein_g = excluded.total_protein_g,
            total_carbs_g = excluded.total_carbs_g,
            total_fat_g = excluded.total_fat_g,
            total_fiber_g = excluded.total_fiber_g,
            total_sodium_mg = excluded.total_sodium_mg,
            total_potassium_mg = excluded.total_potassium_mg,
            total_saturated_fat_g = excluded.total_saturated_fat_g,
            total_free_sugar_g = excluded.total_free_sugar_g,
            total_produce_g = excluded.total_produce_g`
        )
        .run(
          meal.id,
          meal.user_id,
          meal.meal_slot,
          meal.context,
          meal.source,
          meal.status,
          meal.plate_type,
          meal.captured_at,
          meal.local_date,
          meal.image_key,
          meal.vessel_id,
          meal.pitch_angle_deg,
          meal.latency_ms,
          meal.kcal_mean,
          meal.kcal_sd,
          meal.kcal_p10,
          meal.kcal_p90,
          meal.total_protein_g,
          meal.total_carbs_g,
          meal.total_fat_g,
          meal.total_fiber_g,
          meal.total_sodium_mg ?? 0,
          meal.total_potassium_mg ?? 0,
          meal.total_saturated_fat_g ?? 0,
          meal.total_free_sugar_g ?? 0,
          meal.total_produce_g ?? 0
        );

      this.db.prepare('DELETE FROM meal_items WHERE meal_id = ?').run(meal.id);
      const insertItem = this.db.prepare(
        `INSERT INTO meal_items
          (id, meal_id, sort_order, food_id, dish_label_raw, dish_name, resolution_tier, unit, unit_count, grams_mean, grams_sd, mu_log, sigma2_log, kcal_mean, kcal_sd, protein_g, carbs_g, fat_g, fiber_g, sodium_mg, potassium_mg, saturated_fat_g, free_sugar_g, produce_g, oil_multiplier, portion_source, ask_value, is_refill, is_scale_verified, vlm_grams_raw, occlusion, ingredient_guess_json, reason, dish_uncertain, provenance_citation)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      meal.items.forEach((it, idx) => {
        insertItem.run(
          it.id,
          meal.id,
          idx,
          it.food_id,
          it.dish_label_raw,
          it.dish_name,
          it.resolution_tier,
          it.unit,
          it.unit_count,
          it.grams_mean,
          it.grams_sd,
          it.mu_log,
          it.sigma2_log,
          it.kcal_mean,
          it.kcal_sd,
          it.protein_g,
          it.carbs_g,
          it.fat_g,
          it.fiber_g,
          it.sodium_mg,
          it.potassium_mg ?? 0,
          it.saturated_fat_g ?? 0,
          it.free_sugar_g ?? 0,
          it.produce_g ?? 0,
          it.oil_multiplier,
          it.portion_source,
          it.ask_value,
          it.is_refill ? 1 : 0,
          it.is_scale_verified ? 1 : 0,
          it.vlm_grams_raw,
          it.occlusion,
          JSON.stringify(it.ingredient_guess),
          it.reason,
          it.dish_uncertain ? 1 : 0,
          it.provenance_citation
        );
      });

      if (meal.question) {
        const q = meal.question;
        this.db
          .prepare(
            `INSERT INTO questions
              (id, meal_id, meal_item_id, question_type, prompt, options_json, ask_value, threshold_used, budget_remaining, policy_name, asked_at, answered_at, answer, skipped)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(meal_id) DO UPDATE SET
              meal_item_id = excluded.meal_item_id,
              question_type = excluded.question_type,
              prompt = excluded.prompt,
              options_json = excluded.options_json,
              ask_value = excluded.ask_value,
              threshold_used = excluded.threshold_used,
              budget_remaining = excluded.budget_remaining,
              policy_name = excluded.policy_name,
              answered_at = excluded.answered_at,
              answer = excluded.answer,
              skipped = excluded.skipped`
          )
          .run(
            q.id,
            meal.id,
            q.meal_item_id,
            q.question_type,
            q.prompt,
            JSON.stringify(q.options),
            q.ask_value,
            q.threshold_used,
            q.budget_remaining,
            q.policy_name,
            q.asked_at,
            q.answered_at,
            q.answer,
            q.skipped ? 1 : 0
          );
      } else {
        this.db.prepare('DELETE FROM questions WHERE meal_id = ?').run(meal.id);
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getMealById(mealId: string): MealRecord | null {
    const row = this.db.prepare('SELECT * FROM meals WHERE id = ?').get(mealId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.hydrateMealRow(row) : null;
  }

  getMealsByDate(userId: string, dateStr: string, includeFailed = false): MealRecord[] {
    const sql = includeFailed
      ? 'SELECT * FROM meals WHERE user_id = ? AND local_date = ? ORDER BY captured_at ASC'
      : "SELECT * FROM meals WHERE user_id = ? AND local_date = ? AND status != 'failed' ORDER BY captured_at ASC";
    const rows = this.db.prepare(sql).all(userId, dateStr) as Array<Record<string, unknown>>;
    return rows.map((r) => this.hydrateMealRow(r));
  }

  getMealsForUser(userId: string, includeFailed = false): MealRecord[] {
    const sql = includeFailed
      ? 'SELECT * FROM meals WHERE user_id = ? ORDER BY captured_at ASC'
      : "SELECT * FROM meals WHERE user_id = ? AND status != 'failed' ORDER BY captured_at ASC";
    const rows = this.db.prepare(sql).all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.hydrateMealRow(r));
  }

  findMealByItemId(userId: string, itemId: string): MealRecord | null {
    const row = this.db
      .prepare(
        `SELECT m.* FROM meals m
         JOIN meal_items mi ON mi.meal_id = m.id
         WHERE m.user_id = ? AND mi.id = ?`
      )
      .get(userId, itemId) as Record<string, unknown> | undefined;
    return row ? this.hydrateMealRow(row) : null;
  }

  deleteMeal(mealId: string): void {
    const meal = this.getMealById(mealId);
    const result = this.db.prepare('DELETE FROM meals WHERE id = ?').run(mealId);
    if (result.changes > 0 && meal?.image_key) {
      this.deleteMealMedia(meal.image_key);
    }
  }

  // ---- Model Runs (Invariant I10) ----

  recordModelRun(run: ModelRunRecord): void {
    this.db
      .prepare(
        `INSERT INTO model_runs
          (id, meal_id, model_name, prompt_version, k_samples, temperature, raw_responses_json, latency_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        run.id,
        run.meal_id,
        run.model_name,
        run.prompt_version,
        run.k_samples,
        run.temperature,
        JSON.stringify(run.raw_responses),
        run.latency_ms,
        run.created_at
      );
  }

  getModelRunsForUser(userId: string): ModelRunRecord[] {
    const rows = this.db
      .prepare(
        `SELECT mr.* FROM model_runs mr
         JOIN meals m ON m.id = mr.meal_id
         WHERE m.user_id = ?
         ORDER BY mr.created_at ASC`
      )
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      meal_id: String(r.meal_id),
      model_name: String(r.model_name),
      prompt_version: String(r.prompt_version),
      k_samples: Number(r.k_samples),
      temperature: Number(r.temperature),
      raw_responses: safeJsonParse(r.raw_responses_json, []),
      latency_ms: Number(r.latency_ms),
      created_at: String(r.created_at),
    }));
  }

  // ---- Append-Only Corrections (Invariant I5) ----

  appendCorrection(c: Omit<CorrectionRecord, 'id' | 'created_at'>): CorrectionRecord {
    const record: CorrectionRecord = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      ...c,
    };
    this.db
      .prepare(
        `INSERT INTO corrections (id, user_id, meal_item_id, field, old_value_json, new_value_json, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.user_id,
        record.meal_item_id,
        record.field,
        record.old_value !== undefined ? JSON.stringify(record.old_value) : null,
        JSON.stringify(record.new_value),
        record.source,
        record.created_at
      );
    return record;
  }

  getCorrectionsForUser(userId: string): CorrectionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM corrections WHERE user_id = ? ORDER BY created_at ASC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      meal_item_id: r.meal_item_id ? String(r.meal_item_id) : null,
      field: String(r.field) as CorrectionRecord['field'],
      old_value: safeJsonParse(r.old_value_json, null),
      new_value: safeJsonParse(r.new_value_json, null),
      source: String(r.source) as CorrectionRecord['source'],
      created_at: String(r.created_at),
    }));
  }

  // ---- Unit Priors & History (§6.2) ----

  getUnitPrior(
    userId: string,
    unit: string,
    context: 'personal_home' | 'personal_office' | 'commercial'
  ): UnitPriorRecord | null {
    const row = this.db
      .prepare('SELECT * FROM unit_priors WHERE user_id = ? AND unit = ? AND context = ?')
      .get(userId, unit, context) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      user_id: String(row.user_id),
      unit: String(row.unit),
      context: String(row.context) as UnitPriorRecord['context'],
      mu_log: Number(row.mu_log),
      sigma2_log: Number(row.sigma2_log),
      n_obs: Number(row.n_obs),
      consecutive_rejects: Number(row.consecutive_rejects),
      updated_at: String(row.updated_at),
    };
  }

  getUnitPriorsForUser(userId: string): UnitPriorRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM unit_priors WHERE user_id = ? ORDER BY n_obs DESC, unit ASC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      user_id: String(row.user_id),
      unit: String(row.unit),
      context: String(row.context) as UnitPriorRecord['context'],
      mu_log: Number(row.mu_log),
      sigma2_log: Number(row.sigma2_log),
      n_obs: Number(row.n_obs),
      consecutive_rejects: Number(row.consecutive_rejects),
      updated_at: String(row.updated_at),
    }));
  }

  upsertUnitPrior(prior: UnitPriorRecord, triggeredBy: string | null = null): void {
    this.db
      .prepare(
        `INSERT INTO unit_priors (user_id, unit, context, mu_log, sigma2_log, n_obs, consecutive_rejects, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, unit, context) DO UPDATE SET
          mu_log = excluded.mu_log,
          sigma2_log = excluded.sigma2_log,
          n_obs = excluded.n_obs,
          consecutive_rejects = excluded.consecutive_rejects,
          updated_at = excluded.updated_at`
      )
      .run(
        prior.user_id,
        prior.unit,
        prior.context,
        prior.mu_log,
        prior.sigma2_log,
        prior.n_obs,
        prior.consecutive_rejects,
        prior.updated_at
      );

    this.db
      .prepare(
        `INSERT INTO unit_prior_history (user_id, unit, context, mu_log, sigma2_log, n_obs, triggered_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        prior.user_id,
        prior.unit,
        prior.context,
        prior.mu_log,
        prior.sigma2_log,
        prior.n_obs,
        triggeredBy,
        prior.updated_at
      );
  }

  getUnitPriorHistory(userId: string): UnitPriorHistoryRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM unit_prior_history WHERE user_id = ? ORDER BY id ASC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      user_id: String(r.user_id),
      unit: String(r.unit),
      context: String(r.context),
      mu_log: Number(r.mu_log),
      sigma2_log: Number(r.sigma2_log),
      n_obs: Number(r.n_obs),
      triggered_by: r.triggered_by ? String(r.triggered_by) : null,
      created_at: String(r.created_at),
    }));
  }

  // ---- Daily Question Budget (§6.3, Invariant I3) ----

  getOrCreateDailyBudget(userId: string, budgetDate = getBudgetDate()): DailyBudgetRecord {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO daily_budgets (user_id, budget_date, budget_total, budget_used)
         VALUES (?, ?, ?, 0)`
      )
      .run(userId, budgetDate, DEFAULT_DAILY_QUESTION_BUDGET);
    const row = this.db
      .prepare('SELECT * FROM daily_budgets WHERE user_id = ? AND budget_date = ?')
      .get(userId, budgetDate) as Record<string, unknown>;
    return {
      user_id: userId,
      budget_date: budgetDate,
      budget_total: Number(row.budget_total),
      budget_used: Number(row.budget_used),
    };
  }

  incrementDailyBudgetUsed(userId: string, budgetDate = getBudgetDate()): DailyBudgetRecord {
    this.getOrCreateDailyBudget(userId, budgetDate);
    this.db
      .prepare(
        'UPDATE daily_budgets SET budget_used = budget_used + 1 WHERE user_id = ? AND budget_date = ? AND budget_used < budget_total'
      )
      .run(userId, budgetDate);
    return this.getOrCreateDailyBudget(userId, budgetDate);
  }

  getAskValueHistory(userId: string, limit = 60): number[] {
    const rows = this.db
      .prepare(
        `SELECT MAX(mi.ask_value) as max_v
         FROM meal_items mi
         JOIN meals m ON m.id = mi.meal_id
         WHERE m.user_id = ? AND mi.ask_value > 0
         GROUP BY mi.meal_id
         ORDER BY m.captured_at DESC
         LIMIT ?`
      )
      .all(userId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => Number(r.max_v)).filter((v) => Number.isFinite(v) && v > 0);
  }

  // ---- Snapshots & Dynamic Conformal Calibration (§13.3) ----

  recordSnapshot(meal: MealRecord): void {
    this.db
      .prepare(
        `INSERT INTO prediction_snapshots (meal_id, user_id, created_at, kcal_mean, kcal_sd, kcal_p10, kcal_p90, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(meal_id) DO NOTHING`
      )
      .run(
        meal.id,
        meal.user_id,
        meal.captured_at,
        meal.kcal_mean,
        meal.kcal_sd,
        meal.kcal_p10,
        meal.kcal_p90,
        JSON.stringify(
          meal.items.map((it) => ({
            item_id: it.id,
            food_id: it.food_id,
            grams_mean: it.grams_mean,
            portion_source: it.portion_source,
          }))
        )
      );
  }

  getSnapshot(mealId: string): PredictionSnapshotRecord | null {
    const row = this.db
      .prepare('SELECT * FROM prediction_snapshots WHERE meal_id = ?')
      .get(mealId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      meal_id: String(row.meal_id),
      user_id: String(row.user_id),
      created_at: String(row.created_at),
      kcal_mean: Number(row.kcal_mean),
      kcal_sd: Number(row.kcal_sd),
      kcal_p10: Number(row.kcal_p10),
      kcal_p90: Number(row.kcal_p90),
      items: safeJsonParse(row.items_json, []),
    };
  }

  getSnapshotsForUser(userId: string): Map<string, PredictionSnapshotRecord> {
    const rows = this.db
      .prepare('SELECT * FROM prediction_snapshots WHERE user_id = ?')
      .all(userId) as Array<Record<string, unknown>>;
    const map = new Map<string, PredictionSnapshotRecord>();
    for (const row of rows) {
      const mealId = String(row.meal_id);
      map.set(mealId, {
        meal_id: mealId,
        user_id: String(row.user_id),
        created_at: String(row.created_at),
        kcal_mean: Number(row.kcal_mean),
        kcal_sd: Number(row.kcal_sd),
        kcal_p10: Number(row.kcal_p10),
        kcal_p90: Number(row.kcal_p90),
        items: safeJsonParse(row.items_json, []),
      });
    }
    return map;
  }

  getConformalCalibrationForUser(userId: string): {
    qHat: number;
    fittedMeals: number;
    provisional: boolean;
  } {
    const meals = this.getMealsForUser(userId);
    const snapshots = this.getSnapshotsForUser(userId);
    const verifiedPairs: Array<{ yTrue: number; yHat: number; sigmaHat: number }> = [];
    for (const m of meals) {
      const snap = snapshots.get(m.id);
      if (!snap || snap.kcal_sd <= 0 || snap.items.length === 0) continue;
      const snapIds = new Set(snap.items.map((s) => s.item_id));
      const origItems = m.items.filter((it) => snapIds.has(it.id));
      if (origItems.length !== snap.items.length || !origItems.every((it) => it.is_scale_verified)) {
        continue;
      }
      verifiedPairs.push({
        yTrue: origItems.reduce((sum, it) => sum + it.kcal_mean, 0),
        yHat: snap.kcal_mean,
        sigmaHat: snap.kcal_sd,
      });
    }
    return fitConformalQHat(verifiedPairs);
  }

  // ---- Chat & Events ----

  getChatHistory(userId: string, limit = 30): ChatMessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT rowid AS _rid, * FROM chat_messages WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
         ) ORDER BY created_at ASC, _rid ASC`
      )
      .all(userId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      role: String(r.role) as ChatMessageRecord['role'],
      message: String(r.message),
      created_at: String(r.created_at),
    }));
  }

  addChatMessage(userId: string, role: 'user' | 'assistant', message: string): ChatMessageRecord {
    const rec: ChatMessageRecord = {
      id: crypto.randomUUID(),
      user_id: userId,
      role,
      message,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare('INSERT INTO chat_messages (id, user_id, role, message, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(rec.id, rec.user_id, rec.role, rec.message, rec.created_at);
    return rec;
  }

  logEvent(userId: string, type: string, meta: Record<string, unknown> = {}): void {
    this.db
      .prepare('INSERT INTO events (user_id, type, meta_json, created_at) VALUES (?, ?, ?, ?)')
      .run(userId, type, JSON.stringify(meta), new Date().toISOString());
  }

  getEventsForUser(userId: string): TelemetryEventRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM events WHERE user_id = ? ORDER BY id ASC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      user_id: String(r.user_id),
      type: String(r.type),
      meta: safeJsonParse<Record<string, unknown>>(r.meta_json, {}),
      created_at: String(r.created_at),
    }));
  }

  // ---- Media Storage (Disk-backed when persistent, RAM when :memory:) ----

  private isSafeMediaSegment(seg: string): boolean {
    if (!seg || seg === '.' || seg === '..') return false;
    return !/[\/\\\0]/.test(seg) && !seg.includes('..');
  }

  private resolveSafeMediaPath(...segments: string[]): string | null {
    const baseRoot = path.resolve(this.mediaRoot);
    const cleaned = segments.map((s) => String(s || '').trim());
    if (cleaned.some((s) => !this.isSafeMediaSegment(s))) {
      return null;
    }
    const targetPath = path.resolve(baseRoot, ...cleaned);
    if (!targetPath.startsWith(baseRoot + path.sep)) {
      return null;
    }
    return targetPath;
  }

  saveMealMedia(userId: string, mealId: string, buffer: Buffer, mimeType: string): string {
    const safeUser = String(userId || '').trim();
    const safeMeal = String(mealId || '').trim();
    const ext = mimeToExtension(mimeType);
    const filename = `${safeMeal}.${ext}`;
    if (!this.isSafeMediaSegment(safeUser) || !this.isSafeMediaSegment(filename)) {
      throw new Error('Invalid media path segments');
    }
    const key = `${safeUser}/${filename}`;
    if (this.isMemory) {
      this.memMedia.set(key, { buffer, mimeType: extensionToMime(ext), userId: safeUser });
      return key;
    }
    const fullPath = this.resolveSafeMediaPath(safeUser, filename);
    if (!fullPath) {
      throw new Error('Invalid media path segments');
    }
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, buffer);
    return key;
  }

  readMealMedia(userId: string, filename: string): { buffer: Buffer; mimeType: string } | null {
    const safeUser = String(userId || '').trim();
    const safeFile = String(filename || '').trim();
    if (!this.isSafeMediaSegment(safeUser) || !this.isSafeMediaSegment(safeFile)) {
      return null;
    }
    const key = `${safeUser}/${safeFile}`;
    if (this.isMemory) {
      const m = this.memMedia.get(key);
      return m ? { buffer: m.buffer, mimeType: m.mimeType } : null;
    }
    const fullPath = this.resolveSafeMediaPath(safeUser, safeFile);
    if (!fullPath || !fs.existsSync(fullPath)) return null;
    const ext = path.extname(safeFile).toLowerCase();
    const mimeType = extensionToMime(ext);
    return { buffer: fs.readFileSync(fullPath), mimeType };
  }

  deleteMealMedia(imageKey: string): void {
    if (this.isMemory) {
      this.memMedia.delete(imageKey);
      return;
    }
    const parts = String(imageKey || '').split('/');
    if (parts.length !== 2) return;
    const fullPath = this.resolveSafeMediaPath(parts[0], parts[1]);
    if (fullPath && fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        // ignore missing file
      }
    }
  }

  // ---- Full Account Erasure (§12 + Invariant I5 authorized hard delete) ----

  deleteUserAndData(userId: string): void {
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('hard_delete_user_id', ?)")
        .run(userId);
      this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      this.db.prepare("DELETE FROM app_settings WHERE key = 'hard_delete_user_id'").run();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    if (this.isMemory) {
      for (const [key, m] of this.memMedia.entries()) {
        if (m.userId === userId) this.memMedia.delete(key);
      }
    } else {
      const userDir = this.resolveSafeMediaPath(userId);
      if (userDir && fs.existsSync(userDir)) {
        try {
          fs.rmSync(userDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }
}

export const store = new SqliteStore();
