export type VesselTopology =
  | 'cylindrical'
  | 'conical_frustum'
  | 'parabolic_bowl'
  | 'shallow_plate'
  | 'multi_compartment_thali';

export type CalibrationStatus =
  | 'pending_angle_1'
  | 'pending_angle_2'
  | 'calibrated';

export interface FoodRecord {
  id: number;
  source: string;
  source_code: string;
  name_en: string;
  aliases: string[];
  food_group: string;
  density_g_per_ml: number;
  kcal_per_100g: number;
  protein_g: number;
  fat_g: number;
  carb_g: number;
  fibre_g: number;
  micros: Record<string, number>;
  default_unit: string;
  pop_grams_per_unit: number;
  provenance_note: string;
  diet_flags?: string[];
  allergen_tags?: string[];
  produce_fraction?: number;
}

export interface UserProfile {
  user_id: string;
  birth_year: number;
  sex: 'male' | 'female' | 'other';
  height_cm: number | null;
  weight_kg: number | null;
  activity_level: 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';
  goal: 'maintain' | 'lose' | 'gain' | 'awareness';
  target_kcal: number | null;
  diet_type: 'veg' | 'eggetarian' | 'non_veg' | 'vegan' | 'jain';
  allergies: string[];
  conditions: string[];
  region: string | null;
  locale: string;
  cafeteria_id: string | null;
}

export interface UserRecord {
  id: string;
  email: string;
  password_hash: string;
  study_arm: string;
  is_demo: boolean;
  created_at: string;
  profile: UserProfile;
}

export interface ConsentRecord {
  id: string;
  user_id: string;
  purpose: string;
  granted: boolean;
  notice_version: string;
  granted_at: string;
  revoked_at: string | null;
}

export interface VesselRecord {
  id: string;
  user_id: string;
  name: string;
  code: string;
  shape_topology: VesselTopology;
  rim_diameter_cm: number;
  base_diameter_cm: number | null;
  depth_cm: number;
  capacity_ml: number;
  surface_area_cm2: number;
  confidence_score: number;
  calibration_status: CalibrationStatus;
  image_url: string | null;
  calibration_metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface QuestionOption {
  label: string;
  value: string;
}

export interface MealQuestion {
  id: string;
  meal_id: string;
  meal_item_id: string | null;
  question_type: 'dish_disambiguation' | 'oil_level' | 'unit_size' | 'unit_count';
  prompt: string;
  options: QuestionOption[];
  ask_value: number;
  threshold_used: number | null;
  budget_remaining: number;
  policy_name: string;
  asked_at: string;
  answered_at: string | null;
  answer: string | null;
  skipped: boolean;
}

export interface MealItemRecord {
  id: string;
  meal_id: string;
  food_id: number | null;
  dish_label_raw: string;
  dish_name: string;
  resolution_tier: 'exact' | 'alias' | 'fuzzy' | 'unresolved';
  unit: string;
  unit_count: number;
  grams_mean: number;
  grams_sd: number;
  mu_log: number;
  sigma2_log: number;
  kcal_mean: number;
  kcal_sd: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  sodium_mg: number;
  potassium_mg?: number;
  saturated_fat_g?: number;
  free_sugar_g?: number;
  produce_g?: number;
  oil_multiplier: number;
  portion_source: string;
  ask_value: number;
  is_refill: boolean;
  is_scale_verified: boolean;
  vlm_grams_raw: number;
  occlusion: 'none' | 'partial' | 'heavy';
  ingredient_guess: string[];
  reason: string;
  dish_uncertain: boolean;
  provenance_citation: string;
}

export interface MealRecord {
  id: string;
  user_id: string;
  meal_slot: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  context: 'personal_home' | 'personal_office' | 'commercial';
  source: 'photo' | 'text' | 'voice' | 'manual';
  status: 'pending' | 'analyzed' | 'confirmed' | 'review_ready' | 'failed';
  plate_type: string;
  captured_at: string;
  local_date: string;
  image_key: string | null;
  vessel_id: string | null;
  pitch_angle_deg: number | null;
  latency_ms: number | null;
  items: MealItemRecord[];
  kcal_mean: number;
  kcal_sd: number;
  kcal_p10: number;
  kcal_p90: number;
  total_protein_g: number;
  total_carbs_g: number;
  total_fat_g: number;
  total_fiber_g: number;
  total_sodium_mg?: number;
  total_potassium_mg?: number;
  total_saturated_fat_g?: number;
  total_free_sugar_g?: number;
  total_produce_g?: number;
  question: MealQuestion | null;
}

export interface ModelRunRecord {
  id: string;
  meal_id: string;
  model_name: string;
  prompt_version: string;
  k_samples: number;
  temperature: number;
  raw_responses: unknown;
  latency_ms: number;
  created_at: string;
}

export interface CorrectionRecord {
  id: string;
  user_id: string;
  meal_item_id: string | null;
  field: 'dish' | 'unit' | 'unit_count' | 'grams' | 'oil_level' | 'add_item' | 'remove_item';
  old_value: unknown;
  new_value: unknown;
  source: 'question' | 'manual_edit' | 'scale';
  created_at: string;
}

export interface PredictionSnapshotRecord {
  meal_id: string;
  user_id: string;
  created_at: string;
  kcal_mean: number;
  kcal_sd: number;
  kcal_p10: number;
  kcal_p90: number;
  items: Array<{
    item_id: string;
    food_id: number | null;
    grams_mean: number;
    portion_source: string;
  }>;
}

export interface ChatMessageRecord {
  id: string;
  user_id: string;
  role: 'user' | 'assistant';
  message: string;
  created_at: string;
}

export interface UnitPriorRecord {
  user_id: string;
  unit: string;
  context: 'personal_home' | 'personal_office' | 'commercial';
  mu_log: number;
  sigma2_log: number;
  n_obs: number;
  consecutive_rejects: number;
  updated_at: string;
}

export interface UnitPriorHistoryRecord {
  id: number;
  user_id: string;
  unit: string;
  context: string;
  mu_log: number;
  sigma2_log: number;
  n_obs: number;
  triggered_by: string | null;
  created_at: string;
}

export interface DailyBudgetRecord {
  user_id: string;
  budget_date: string;
  budget_total: number;
  budget_used: number;
}

export interface TelemetryEventRecord {
  id: number;
  user_id: string;
  type: string;
  meta: Record<string, unknown>;
  created_at: string;
}
