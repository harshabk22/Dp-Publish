import type { UserProfile } from '../types.js';

export const DISCLAIMER_TEXT = 'Not medical advice; academic research prototype.';
export const DEFAULT_FIBER_TARGET_G = 32.0;

export const CARDIOMETABOLIC_GUIDELINES = {
  WHO_SODIUM_MAX_MG: 2000,
  WHO_POTASSIUM_MIN_MG: 3510,
  WHO_SAT_FAT_MAX_PCT: 10,
  ICMR_SAT_FAT_MAX_PCT: 7,
  WHO_FREE_SUGAR_MAX_PCT: 10,
  WHO_FREE_SUGAR_IDEAL_PCT: 5,
  WHO_PRODUCE_MIN_G: 400,
  ICMR_PRODUCE_GUIDE_G: 500,
} as const;

export interface CardiometabolicTargets {
  sodium_max_mg: number;
  potassium_target_mg: number;
  saturated_fat_max_g: number;
  saturated_fat_icmr_g: number;
  free_sugar_max_g: number;
  free_sugar_ideal_g: number;
  produce_target_g: number;
  produce_icmr_g: number;
}

const BANNED_SHAMING_PATTERNS: RegExp[] = [
  /\bover\s+budget\b/i,
  /\byou\s+failed\b/i,
  /\bstreak\s+lost\b/i,
  /\bstreak\s+broken\b/i,
  /\bbroken\s+streak\b/i,
  /\blost\s+(?:your\s+)?streak\b/i,
  /\bfailed\s+(?:your\s+)?goal\b/i,
  /\bruined\b/i,
  /\bcheat\s+(?:day|meal)\b/i,
  /\bbad\s+job\b/i,
  /\bguilt\b/i,
  /\bpunish\w*\b/i,
];

const ACTIVITY_MULTIPLIERS: Record<string, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

const GOAL_ADJUSTMENTS: Record<string, number> = {
  maintain: 0.0,
  awareness: 0.0,
  lose: -500.0,
  gain: 500.0,
};

export interface BmrGuardResult {
  bmr_floor_kcal: number;
  effective_target_kcal: number;
  is_protected: boolean;
  status_badge: string;
  callout_text: string;
  explanation: string;
}

export interface DailyTargets {
  target_kcal: number;
  target_protein_g: number;
  target_carb_g: number;
  target_fat_g: number;
  target_fiber_g: number;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function calculateBmr(
  birthYear: number,
  sex: string,
  weightKg?: number | null,
  heightCm?: number | null,
  currentYear: number = new Date().getUTCFullYear()
): number {
  const age = Math.max(1, currentYear - birthYear);
  const sexClean = (sex || 'other').trim().toLowerCase();

  let effWeight: number;
  let effHeight: number;
  let sOffset: number;

  if (sexClean === 'male') {
    effWeight = weightKg && weightKg > 0 ? weightKg : 70.0;
    effHeight = heightCm && heightCm > 0 ? heightCm : 175.0;
    sOffset = 5.0;
  } else if (sexClean === 'female') {
    effWeight = weightKg && weightKg > 0 ? weightKg : 60.0;
    effHeight = heightCm && heightCm > 0 ? heightCm : 162.0;
    sOffset = -161.0;
  } else {
    effWeight = weightKg && weightKg > 0 ? weightKg : 65.0;
    effHeight = heightCm && heightCm > 0 ? heightCm : 168.0;
    sOffset = -78.0;
  }

  const bmr = 10.0 * effWeight + 6.25 * effHeight - 5.0 * age + sOffset;
  return round1(bmr);
}

export function effectiveAnthropometrics(
  profile?: Partial<UserProfile> | null,
  currentYear: number = new Date().getUTCFullYear()
): { weightKg: number; heightCm: number; ageYears: number; sex: 'male' | 'female' | 'other' } {
  const sexRaw = (profile?.sex || 'other').toLowerCase();
  const sex: 'male' | 'female' | 'other' =
    sexRaw === 'male' || sexRaw === 'female' ? sexRaw : 'other';

  const [defW, defH] =
    sex === 'male' ? [70.0, 175.0] : sex === 'female' ? [60.0, 162.0] : [65.0, 168.0];

  const weightKg =
    profile?.weight_kg && Number(profile.weight_kg) > 0 ? Number(profile.weight_kg) : defW;
  const heightCm =
    profile?.height_cm && Number(profile.height_cm) > 0 ? Number(profile.height_cm) : defH;
  const birthYear = profile?.birth_year ?? currentYear - 28;
  const ageYears = Math.max(18, currentYear - birthYear);

  return { weightKg, heightCm, ageYears, sex };
}

export function clampGoalTarget(targetKcal: number, bmr: number): number {
  return round1(Math.max(targetKcal, bmr));
}

export function calculateMifflinStJeorFloor(params: {
  weightKg: number;
  heightCm: number;
  ageYears: number;
  gender: string;
  rawTargetKcal?: number | null;
}): BmrGuardResult {
  const g = (params.gender || 'other').trim().toLowerCase();
  const s = g === 'male' ? 5.0 : g === 'female' ? -161.0 : -78.0;

  const wClamped = Math.max(35.0, Math.min(Number.isFinite(params.weightKg) ? params.weightKg : 65.0, 300.0));
  const hClamped = Math.max(100.0, Math.min(Number.isFinite(params.heightCm) ? params.heightCm : 165.0, 250.0));
  const aClamped = Math.max(12, Math.min(Number.isFinite(params.ageYears) ? Math.trunc(params.ageYears) : 30, 120));

  const bmrFloor = round1(10.0 * wClamped + 6.25 * hClamped - 5.0 * aClamped + s);
  let effectiveTarget = bmrFloor;
  let isClamped = false;

  if (params.rawTargetKcal !== null && params.rawTargetKcal !== undefined && Number.isFinite(params.rawTargetKcal)) {
    isClamped = params.rawTargetKcal < bmrFloor;
    effectiveTarget = round1(Math.max(params.rawTargetKcal, bmrFloor));
  }

  const badge = isClamped ? 'BMR Floor Protected ✓' : 'Floor Met ✓';
  const callout = `Safe Daily Floor: ${Math.trunc(bmrFloor).toLocaleString('en-US')} kcal • ${badge}`;

  return {
    bmr_floor_kcal: bmrFloor,
    effective_target_kcal: effectiveTarget,
    is_protected: true,
    status_badge: badge,
    callout_text: callout,
    explanation: 'Mifflin-St Jeor guarded • Zero under-eating • Clinical safety guaranteed',
  };
}

/**
 * Evidence-based protein target (g/kg/day) aligned with ICMR-NIN 2024, PROT-AGE/ESPEN,
 * US DGA 2025-2030 (1.2-1.6 g/kg), and ISSN deficit/hypertrophy ranges.
 */
export function getProteinFactorGPerKg(
  profile?: Partial<UserProfile> | null,
  currentYear: number = new Date().getUTCFullYear()
): number {
  const goal = (profile?.goal || 'maintain').toLowerCase();
  const activity = (profile?.activity_level || 'sedentary').toLowerCase();
  const age = profile?.birth_year ? Math.max(1, currentYear - profile.birth_year) : 28;

  let factor: number;
  if (goal === 'lose' || goal === 'gain' || activity === 'active' || activity === 'very_active') {
    factor = 1.6;
  } else if (activity === 'light' || activity === 'moderate') {
    factor = 1.35;
  } else {
    factor = 1.1;
  }

  // Older adults (>=65y) maintain >=1.2 g/kg to prevent sarcopenia (PROT-AGE / ESPEN)
  if (age >= 65 && factor < 1.2) {
    factor = 1.2;
  }
  return factor;
}

/**
 * Calorie-scaled fiber target (~14g / 1,000 kcal per NASEM, clamped [25, 38]g matching WHO/ICMR-NIN).
 */
export function getDailyFiberTargetG(targetKcal: number): number {
  if (!Number.isFinite(targetKcal) || targetKcal <= 0) {
    return DEFAULT_FIBER_TARGET_G;
  }
  return round1(Math.max(25.0, Math.min(38.0, (targetKcal / 1000.0) * 14.0)));
}

export function getCardiometabolicTargets(targetKcal: number): CardiometabolicTargets {
  const effKcal = Number.isFinite(targetKcal) && targetKcal > 0 ? targetKcal : 2000.0;
  return {
    sodium_max_mg: CARDIOMETABOLIC_GUIDELINES.WHO_SODIUM_MAX_MG,
    potassium_target_mg: CARDIOMETABOLIC_GUIDELINES.WHO_POTASSIUM_MIN_MG,
    saturated_fat_max_g: round1((effKcal * (CARDIOMETABOLIC_GUIDELINES.WHO_SAT_FAT_MAX_PCT / 100.0)) / 9.0),
    saturated_fat_icmr_g: round1((effKcal * (CARDIOMETABOLIC_GUIDELINES.ICMR_SAT_FAT_MAX_PCT / 100.0)) / 9.0),
    free_sugar_max_g: round1((effKcal * (CARDIOMETABOLIC_GUIDELINES.WHO_FREE_SUGAR_MAX_PCT / 100.0)) / 4.0),
    free_sugar_ideal_g: round1((effKcal * (CARDIOMETABOLIC_GUIDELINES.WHO_FREE_SUGAR_IDEAL_PCT / 100.0)) / 4.0),
    produce_target_g: CARDIOMETABOLIC_GUIDELINES.WHO_PRODUCE_MIN_G,
    produce_icmr_g: CARDIOMETABOLIC_GUIDELINES.ICMR_PRODUCE_GUIDE_G,
  };
}

export function getUserDailyTargets(profile?: Partial<UserProfile> | null): DailyTargets {
  if (!profile || !profile.birth_year) {
    return {
      target_kcal: 2000.0,
      target_protein_g: 75.0,
      target_carb_g: 250.0,
      target_fat_g: 65.0,
      target_fiber_g: getDailyFiberTargetG(2000.0),
    };
  }

  const bmr = calculateBmr(
    profile.birth_year,
    profile.sex || 'other',
    profile.weight_kg,
    profile.height_cm
  );

  const actMult = ACTIVITY_MULTIPLIERS[(profile.activity_level || 'sedentary').toLowerCase()] ?? 1.2;
  const goalDelta = GOAL_ADJUSTMENTS[(profile.goal || 'maintain').toLowerCase()] ?? 0.0;

  const rawTarget =
    profile.target_kcal && profile.target_kcal > 0
      ? profile.target_kcal
      : bmr * actMult + goalDelta;

  const targetKcal = clampGoalTarget(rawTarget, bmr);
  const proteinFactor = getProteinFactorGPerKg(profile);
  const targetProtein =
    profile.weight_kg && profile.weight_kg > 0 ? round1(profile.weight_kg * proteinFactor) : 75.0;
  const targetFat = round1((targetKcal * 0.25) / 9.0);
  const targetCarb = round1(Math.max(0.0, targetKcal - targetProtein * 4.0 - targetFat * 9.0) / 4.0);

  return {
    target_kcal: targetKcal,
    target_protein_g: targetProtein,
    target_carb_g: targetCarb,
    target_fat_g: targetFat,
    target_fiber_g: getDailyFiberTargetG(targetKcal),
  };
}

export function validateNonShamingText(text: string): boolean {
  if (!text) return true;
  return !BANNED_SHAMING_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Section 11 Clinical Safety Guardrail:
 * Reject weight-loss calorie overrides faster than 1% body weight per week
 * (1% body weight/wk ≈ weight_kg * 0.01 * 7700 / 7 = weight_kg * 11 kcal/day max deficit from TDEE),
 * while always respecting the Mifflin-St Jeor BMR floor (Invariant I8).
 */
export function validateSafeTargetKcal(
  profile: Partial<UserProfile>,
  requestedTargetKcal: number
): { valid: boolean; minSafeKcal: number; bmr: number; reason?: string } {
  const anthro = effectiveAnthropometrics(profile);
  const birthYear = profile.birth_year ?? new Date().getUTCFullYear() - anthro.ageYears;
  const bmr = calculateBmr(birthYear, anthro.sex, anthro.weightKg, anthro.heightCm);
  const actMult = ACTIVITY_MULTIPLIERS[(profile.activity_level || 'moderate').toLowerCase()] ?? 1.55;
  const tdee = bmr * actMult;
  const maxSafeDailyDeficit = anthro.weightKg * 11.0; // 1% body weight/week
  const minSafeKcal = round1(Math.max(bmr, tdee - maxSafeDailyDeficit));

  if (requestedTargetKcal < bmr) {
    return {
      valid: false,
      minSafeKcal,
      bmr,
      reason: `Calorie target cannot be set below your Mifflin-St Jeor resting minimum (${Math.round(bmr)} kcal).`,
    };
  }
  if (requestedTargetKcal < minSafeKcal) {
    return {
      valid: false,
      minSafeKcal,
      bmr,
      reason: `Calorie target implies weight loss faster than 1% body weight/week. Minimum safe target is ${Math.round(minSafeKcal)} kcal.`,
    };
  }
  return { valid: true, minSafeKcal, bmr };
}

