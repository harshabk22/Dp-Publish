import type { UnitPriorRecord } from '../types.js';
import { round1 } from './bmr.js';

/**
 * Exact Universal Vessel Archetypes & Somatic Hand Rulers from MESSMATE_SPEC.md §6.2
 */
export const VOLUME_UNIT_DEFAULTS_ML: Record<string, number> = {
  small_bowl: 150.0,
  standard_bowl: 350.0,
  entree_bowl: 650.0,
  cup_mug: 240.0,
  dinner_plate: 500.0,
  tablespoon: 15.0,
  teaspoon: 5.0,
};

export const MASS_UNIT_DEFAULTS_G: Record<string, number> = {
  palm: 85.0,
  fist: 200.0,
  thumb: 15.0,
  slice_piece: 40.0,
  piece: 40.0,
  slice: 40.0,
  none: 120.0,
};

export const PRIOR_DEFAULT_SIGMA2 = 0.09; // ~30% initial CV before calibration
export const PRIOR_VARIANCE_FLOOR = 0.01; // §6.2 prevent false mathematical certainty
export const MEAL_SERVING_NOISE = 0.02; // §6.2 serving-to-serving variation
export const OUTLIER_SIGMA_MULTIPLIER = 2.8; // §6.2 dynamic 2.8-sigma residual gate
export const OUTLIER_RESET_STRIKES = 3; // §6.2 3-strike outlier reset
export const OUTLIER_RESET_SIGMA2 = 0.15;

export function isVolumeUnit(unit: string): boolean {
  return unit in VOLUME_UNIT_DEFAULTS_ML;
}

export function getPopulationPrior(unit: string, popGramsPerUnit?: number | null): {
  mu_log: number;
  sigma2_log: number;
} {
  if (unit in VOLUME_UNIT_DEFAULTS_ML) {
    return {
      mu_log: Math.log(VOLUME_UNIT_DEFAULTS_ML[unit]),
      sigma2_log: PRIOR_DEFAULT_SIGMA2,
    };
  }
  const baseMass =
    unit === 'slice_piece' && popGramsPerUnit && popGramsPerUnit > 0
      ? popGramsPerUnit
      : MASS_UNIT_DEFAULTS_G[unit] ?? popGramsPerUnit ?? 150.0;
  return {
    mu_log: Math.log(Math.max(5.0, baseMass)),
    sigma2_log: PRIOR_DEFAULT_SIGMA2,
  };
}

export interface PriorUpdateInput {
  priorMu: number;
  priorS2: number;
  gObs: number;
  nUser: number | null;
  rhoDish: number;
  isHome: boolean;
  isVolume: boolean;
  consecutiveRejects?: number;
}

export interface PriorUpdateResult {
  mu_log: number;
  sigma2_log: number;
  consecutive_rejects: number;
  updated: boolean;
  rejected: boolean;
  reset_triggered: boolean;
}

/**
 * Exact Discretization & Context-Gated Conjugate Normal-Normal Update Rule (MESSMATE_SPEC.md §6.2)
 *
 * - Rule 1 (Asymmetric Dining Gate §6.1.2): Never update personal prior on commercial / dining-out meals.
 * - Observation in log-space:
 *     Volume units: x = ln((g_obs / rho_dish) / n_user)
 *     Mass units:   x = ln(g_obs / n_user)
 * - Observation variance + tap discretization error:
 *     tau2_eff = 0.04 + 1 / (12 * n_user^2)
 * - Dynamic 2.8-sigma residual gate with 3-strike outlier variance inflation reset.
 * - Conjugate Normal-Normal update with variance floor 0.01.
 */
export function updateUnitPrior(input: PriorUpdateInput): PriorUpdateResult {
  const prevRejects = input.consecutiveRejects ?? 0;

  if (!input.isHome || input.nUser === null || !Number.isFinite(input.nUser) || input.nUser < 0.5) {
    return {
      mu_log: input.priorMu,
      sigma2_log: input.priorS2,
      consecutive_rejects: prevRejects,
      updated: false,
      rejected: false,
      reset_triggered: false,
    };
  }

  const rawG = Number(input.gObs);
  const gEff = Number.isFinite(rawG) ? Math.max(rawG, 1.0) : 100.0;
  const rawRho = Number(input.rhoDish);
  const rhoEff = Number.isFinite(rawRho) && rawRho > 0 ? Math.max(rawRho, 0.1) : 1.0;
  const perUnitMeasure = input.isVolume ? gEff / rhoEff : gEff;
  const x = Math.log(Math.max(1.0, perUnitMeasure / input.nUser));

  const tau2Eff = 0.04 + 1.0 / (12.0 * input.nUser * input.nUser);
  const sigmaPred = Math.sqrt(Math.max(1e-6, input.priorS2) + tau2Eff);
  const residual = Math.abs(x - input.priorMu);

  if (residual > OUTLIER_SIGMA_MULTIPLIER * sigmaPred) {
    let nextRejects = prevRejects + 1;
    let nextS2 = input.priorS2;
    let resetTriggered = false;
    if (nextRejects >= OUTLIER_RESET_STRIKES) {
      nextS2 = Math.max(input.priorS2, OUTLIER_RESET_SIGMA2);
      nextRejects = 0;
      resetTriggered = true;
    }
    return {
      mu_log: input.priorMu,
      sigma2_log: nextS2,
      consecutive_rejects: nextRejects,
      updated: false,
      rejected: true,
      reset_triggered: resetTriggered,
    };
  }

  const precPrior = 1.0 / Math.max(1e-6, input.priorS2);
  const precObs = 1.0 / tau2Eff;
  const s2New = Math.max(PRIOR_VARIANCE_FLOOR, 1.0 / (precPrior + precObs));
  const muNew = (1.0 / (precPrior + precObs)) * (input.priorMu * precPrior + x * precObs);

  return {
    mu_log: muNew,
    sigma2_log: s2New,
    consecutive_rejects: 0,
    updated: true,
    rejected: false,
    reset_triggered: false,
  };
}

/**
 * Factored Latent Portion Inference (MESSMATE_SPEC.md §6.2):
 *   ln(grams) ~ Normal(theta_{u,m} + ln(rho_d) + ln(n), sigma2_log + meal_noise)
 *   grams_mean = exp(mu + sigma2 / 2)
 *   grams_sd   = grams_mean * sqrt(exp(sigma2) - 1)
 */
export function inferPortionDistribution(params: {
  unit: string;
  unitCount: number;
  rhoDish: number;
  prior: UnitPriorRecord | null;
  context: 'personal_home' | 'personal_office' | 'commercial';
  vlmGrams?: number | null;
  popGramsPerUnit?: number | null;
  calibratedVesselMl?: number | null;
}): {
  grams_mean: number;
  grams_sd: number;
  mu_log: number;
  sigma2_log: number;
  portion_source: string;
} {
  const n = Math.max(0.25, params.unitCount || 1.0);
  const rho = Math.max(0.1, params.rhoDish || 1.0);
  // If explicit gram or milliliter measurement
  const volUnit = isVolumeUnit(params.unit);
  const explicitGrams =
    params.vlmGrams && params.vlmGrams > 0
      ? params.vlmGrams
      : params.unit === 'g' && Number.isFinite(params.unitCount) && params.unitCount > 0
        ? params.unitCount
        : params.unit === 'ml' && Number.isFinite(params.unitCount) && params.unitCount > 0
          ? params.unitCount * rho
          : null;
  if ((params.unit === 'g' || params.unit === 'ml') && explicitGrams && explicitGrams > 0) {
    const g = Math.max(5.0, explicitGrams);
    const s2 = 0.015;
    const mu = Math.log(g) - s2 / 2;
    const sd = g * Math.sqrt(Math.exp(s2) - 1);
    return {
      grams_mean: round1(g),
      grams_sd: Math.max(2.0, round1(sd)),
      mu_log: mu,
      sigma2_log: s2,
      portion_source: 'user',
    };
  }

  // Asymmetric Dining Gate (§6.1.2): Commercial meals never use personal home prior
  const usePersonalPrior = params.context !== 'commercial' && params.prior !== null && params.prior.n_obs > 0;

  // Priority 1: User-selected calibrated physical vessel for bowl archetypes
  if (volUnit && params.calibratedVesselMl && params.calibratedVesselMl > 0) {
    const theta = Math.log(params.calibratedVesselMl * 0.8); // typical 80% fill factor
    const mu = theta + Math.log(rho) + Math.log(n);
    const s2 = 0.025 + MEAL_SERVING_NOISE;
    const mean = Math.exp(mu + s2 / 2);
    const sd = mean * Math.sqrt(Math.exp(s2) - 1);
    return {
      grams_mean: Math.max(5.0, round1(mean)),
      grams_sd: Math.max(3.0, round1(sd)),
      mu_log: mu,
      sigma2_log: s2,
      portion_source: 'prior',
    };
  }

  // Priority 2: Learned Bayesian personal tableware prior
  if (usePersonalPrior && params.prior) {
    const mu = volUnit
      ? params.prior.mu_log + Math.log(rho) + Math.log(n)
      : params.prior.mu_log + Math.log(n);
    const s2 = params.prior.sigma2_log + MEAL_SERVING_NOISE;
    const mean = Math.exp(mu + s2 / 2);
    const sd = mean * Math.sqrt(Math.exp(s2) - 1);
    return {
      grams_mean: Math.max(5.0, round1(mean)),
      grams_sd: Math.max(3.0, round1(sd)),
      mu_log: mu,
      sigma2_log: s2,
      portion_source: 'prior',
    };
  }

  // Priority 3: VLM visual gram estimate fused with population variance
  if (params.vlmGrams && params.vlmGrams > 0) {
    const s2 = PRIOR_DEFAULT_SIGMA2 + MEAL_SERVING_NOISE;
    const mu = Math.log(Math.max(5.0, params.vlmGrams)) - s2 / 2;
    const mean = Math.exp(mu + s2 / 2);
    const sd = mean * Math.sqrt(Math.exp(s2) - 1);
    return {
      grams_mean: Math.max(5.0, round1(mean)),
      grams_sd: Math.max(4.0, round1(sd)),
      mu_log: mu,
      sigma2_log: s2,
      portion_source: 'model',
    };
  }

  // Priority 4: Population archetype prior
  const pop = getPopulationPrior(params.unit, params.popGramsPerUnit);
  const mu = volUnit
    ? pop.mu_log + Math.log(rho) + Math.log(n)
    : pop.mu_log + Math.log(n);
  const s2 = pop.sigma2_log + MEAL_SERVING_NOISE;
  const mean = Math.exp(mu + s2 / 2);
  const sd = mean * Math.sqrt(Math.exp(s2) - 1);
  return {
    grams_mean: Math.max(5.0, round1(mean)),
    grams_sd: Math.max(4.0, round1(sd)),
    mu_log: mu,
    sigma2_log: s2,
    portion_source: 'prior',
  };
}
