import fs from 'node:fs';
import path from 'node:path';
import { Type } from '@google/genai';
import type { VesselRecord } from '../types.js';
import { getGeminiClient, getGeminiModelName } from './geminiClient.js';

export const EXTRACT_PROMPT_VERSION = 'extract_v1';

export interface PerceivedDish {
  dish_label: string;
  ingredient_guess: string[];
  vessel_archetype: string;
  unit_count: number | null;
  grams_estimate: number | null;
  occlusion: 'none' | 'partial' | 'heavy';
  confidence: number;
}

export interface MealPerceptionResult {
  plate_type: string;
  items: PerceivedDish[];
  scene_anchors_detected: string[];
  notes: string | null;
  used_gemini: boolean;
  failed: boolean;
  model_name: string;
  prompt_version: string;
  temperature: number;
  k_samples: number;
  latency_ms: number;
  raw_responses: unknown[];
}

export interface VesselCalibrationVisionResult {
  used_gemini: boolean;
  checkerboard_detected: boolean;
  rim_detected: boolean;
  measured_rim_diameter_cm: number | null;
  measured_depth_cm: number | null;
  confidence: number;
  notes: string;
  model_name: string;
}

let cachedExtractPrompt: string | null = null;

function loadExtractPromptV1(): string {
  if (cachedExtractPrompt) return cachedExtractPrompt;
  const candidates = [
    path.resolve(process.cwd(), 'prompts', 'extract_v1.txt'),
    path.resolve(process.cwd(), '..', 'prompts', 'extract_v1.txt'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      cachedExtractPrompt = fs.readFileSync(p, 'utf8').trim();
      return cachedExtractPrompt;
    }
  }
  cachedExtractPrompt =
    'You are an expert food perception model. Return ONLY valid JSON matching the schema. NEVER estimate calories or macronutrients (Invariant I1).';
  return cachedExtractPrompt;
}

const MEAL_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    plate_type: { type: Type.STRING },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          dish_label: { type: Type.STRING },
          ingredient_guess: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          vessel_archetype: { type: Type.STRING },
          unit_count: { type: Type.NUMBER, nullable: true },
          grams_estimate: { type: Type.NUMBER, nullable: true },
          occlusion: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
        },
        required: ['dish_label', 'vessel_archetype', 'confidence'],
      },
    },
    scene_anchors_detected: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    notes: { type: Type.STRING, nullable: true },
  },
  required: ['plate_type', 'items'],
};

const VALID_ARCHETYPES = new Set([
  'small_bowl',
  'standard_bowl',
  'entree_bowl',
  'cup_mug',
  'dinner_plate',
  'tablespoon',
  'palm',
  'fist',
  'thumb',
  'slice_piece',
  'none',
]);

/**
 * Exact §9.1 K=1 Deterministic Meal Perception (temperature = 0.0, frozen extract_v1 prompt,
 * 1 retry on parse failure, full model_runs provenance for Invariant I10).
 */
export async function analyzeMealImage(
  imageBuffer: Buffer,
  mimeType: string,
  mealSlot: string,
  vessel?: VesselRecord | null
): Promise<MealPerceptionResult> {
  const startedAt = Date.now();
  const ai = getGeminiClient();
  const modelName = getGeminiModelName();
  const rawResponses: unknown[] = [];

  if (ai) {
    const basePrompt = loadExtractPromptV1();
    const vesselContext = vessel
      ? `\n\nOptional physical reference: the user indicated their saved vessel "${vessel.name}" (${vessel.shape_topology}, rim diameter ${vessel.rim_diameter_cm} cm, depth ${vessel.depth_cm} cm, capacity ${vessel.capacity_ml} ml) may be in this ${mealSlot} photo. Use it as a geometric scale anchor if visible. Never estimate calories or macros.`
      : `\n\nMeal slot context: ${mealSlot}.`;

    // Spec §9.1: Retry once on parse/schema failure; after two failures mark failed
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: mimeType || 'image/jpeg',
                    data: imageBuffer.toString('base64'),
                  },
                },
                {
                  text: `${basePrompt}${vesselContext}`,
                },
              ],
            },
          ],
          config: {
            temperature: 0.0,
            responseMimeType: 'application/json',
            responseSchema: MEAL_RESPONSE_SCHEMA,
          },
        });

        const rawText = response.text?.trim() || '';
        rawResponses.push({ attempt, rawText });
        if (!rawText) continue;

        const parsed = JSON.parse(rawText) as {
          plate_type?: string;
          items?: Array<Partial<PerceivedDish>>;
          scene_anchors_detected?: unknown[];
          notes?: string | null;
        };

        if (Array.isArray(parsed.items) && parsed.items.length > 0) {
          const validItems: PerceivedDish[] = parsed.items
            .filter((it) => typeof it.dish_label === 'string' && it.dish_label.trim().length > 0)
            .map((it) => {
              const arch = String(it.vessel_archetype || 'standard_bowl').toLowerCase();
              const occ = String(it.occlusion || 'none').toLowerCase();
              return {
                dish_label: String(it.dish_label).trim().toLowerCase(),
                ingredient_guess: Array.isArray(it.ingredient_guess)
                  ? it.ingredient_guess.map((g) => String(g).trim()).filter(Boolean)
                  : [],
                vessel_archetype: VALID_ARCHETYPES.has(arch) ? arch : 'standard_bowl',
                unit_count:
                  it.unit_count !== null && it.unit_count !== undefined && Number(it.unit_count) > 0
                    ? Number(it.unit_count)
                    : null,
                grams_estimate:
                  it.grams_estimate !== null &&
                  it.grams_estimate !== undefined &&
                  Number(it.grams_estimate) > 0
                    ? Math.max(10, Math.min(1500, Number(it.grams_estimate)))
                    : null,
                occlusion: occ === 'partial' || occ === 'heavy' ? occ : 'none',
                confidence: Math.max(0.1, Math.min(1.0, Number(it.confidence) || 0.8)),
              };
            });

          if (validItems.length > 0) {
            return {
              plate_type: parsed.plate_type || 'single_plate',
              items: validItems,
              scene_anchors_detected: Array.isArray(parsed.scene_anchors_detected)
                ? parsed.scene_anchors_detected.map((s) => String(s))
                : [],
              notes: typeof parsed.notes === 'string' ? parsed.notes.slice(0, 200) : null,
              used_gemini: true,
              failed: false,
              model_name: modelName,
              prompt_version: EXTRACT_PROMPT_VERSION,
              temperature: 0.0,
              k_samples: 1,
              latency_ms: Date.now() - startedAt,
              raw_responses: rawResponses,
            };
          }
        }
      } catch (err) {
        rawResponses.push({
          attempt,
          error: err instanceof Error ? err.message : String(err),
        });
        console.warn(`[MessMate Vision] Attempt ${attempt} failed:`, err instanceof Error ? err.message : err);
      }
    }

    // Both live Gemini attempts failed -> mark failed honestly (spec §9.1)
    return {
      plate_type: 'unclear',
      items: [],
      scene_anchors_detected: [],
      notes: 'Vision model could not parse dishes after retry.',
      used_gemini: true,
      failed: true,
      model_name: modelName,
      prompt_version: EXTRACT_PROMPT_VERSION,
      temperature: 0.0,
      k_samples: 1,
      latency_ms: Date.now() - startedAt,
      raw_responses: rawResponses,
    };
  }

  // Offline / no-key preview fallback (clearly marked used_gemini: false in model_runs)
  const slotFallbacks: Record<string, PerceivedDish[]> = {
    breakfast: [
      {
        dish_label: 'idli',
        ingredient_guess: ['rice', 'urad dal'],
        vessel_archetype: 'slice_piece',
        unit_count: 3,
        grams_estimate: 150,
        occlusion: 'none',
        confidence: 0.88,
      },
      {
        dish_label: 'sambar',
        ingredient_guess: ['toor dal', 'tamarind', 'vegetables'],
        vessel_archetype: 'small_bowl',
        unit_count: 1,
        grams_estimate: 150,
        occlusion: 'none',
        confidence: 0.85,
      },
    ],
    dinner: [
      {
        dish_label: 'rajma',
        ingredient_guess: ['kidney beans', 'tomato', 'spices'],
        vessel_archetype: 'small_bowl',
        unit_count: 1,
        grams_estimate: 180,
        occlusion: 'none',
        confidence: 0.87,
      },
      {
        dish_label: 'roti',
        ingredient_guess: ['whole wheat flour'],
        vessel_archetype: 'slice_piece',
        unit_count: 2,
        grams_estimate: 70,
        occlusion: 'none',
        confidence: 0.91,
      },
    ],
    snack: [
      {
        dish_label: 'oatmeal',
        ingredient_guess: ['oats', 'milk'],
        vessel_archetype: 'standard_bowl',
        unit_count: 1,
        grams_estimate: 200,
        occlusion: 'none',
        confidence: 0.84,
      },
    ],
    lunch: [
      {
        dish_label: 'dal makhani',
        ingredient_guess: ['black lentils', 'butter', 'cream'],
        vessel_archetype: 'small_bowl',
        unit_count: 1,
        grams_estimate: 160,
        occlusion: 'none',
        confidence: 0.89,
      },
      {
        dish_label: 'roti',
        ingredient_guess: ['whole wheat flour'],
        vessel_archetype: 'slice_piece',
        unit_count: 2,
        grams_estimate: 70,
        occlusion: 'none',
        confidence: 0.92,
      },
      {
        dish_label: 'palak paneer',
        ingredient_guess: ['spinach', 'paneer'],
        vessel_archetype: 'small_bowl',
        unit_count: 1,
        grams_estimate: 130,
        occlusion: 'none',
        confidence: 0.85,
      },
    ],
  };

  return {
    plate_type: mealSlot === 'lunch' ? 'thali' : 'single_plate',
    items: slotFallbacks[mealSlot] ?? slotFallbacks.lunch,
    scene_anchors_detected: ['plate_rim'],
    notes: 'Offline fallback (GEMINI_API_KEY not configured)',
    used_gemini: false,
    failed: false,
    model_name: 'offline-deterministic-fallback',
    prompt_version: EXTRACT_PROMPT_VERSION,
    temperature: 0.0,
    k_samples: 1,
    latency_ms: Date.now() - startedAt,
    raw_responses: [{ fallback: true, mealSlot }],
  };
}

/**
 * Gemini Vision A4 Checkerboard-Referenced Tableware Calibration
 * Inspects uploaded Angle 2 (overhead rim) and Angle 3 (side depth) photos against the
 * known ISO 216 A4 15.0 mm checkerboard grid & 100.0 mm verification ruler.
 */
export async function calibrateVesselPhoto(params: {
  imageBuffer: Buffer;
  mimeType: string;
  vessel: VesselRecord;
  angleIndex: number;
  pitchAngleDeg: number | null;
}): Promise<VesselCalibrationVisionResult> {
  const ai = getGeminiClient();
  const modelName = getGeminiModelName();

  if (!ai) {
    return {
      used_gemini: false,
      checkerboard_detected: false,
      rim_detected: false,
      measured_rim_diameter_cm: null,
      measured_depth_cm: null,
      confidence: params.angleIndex >= 3 ? 0.86 : 0.78,
      notes: 'Offline mode: saved nominal bowl dimensions retained (set GEMINI_API_KEY for optical measurement).',
      model_name: 'offline-fallback',
    };
  }

  const prompt = [
    'You are a precision tableware metrology inspector.',
    'The user is calibrating a bowl, plate, or glass next to the MessMate ISO 216 A4 Calibration Card.',
    'Known physical reference on the printed card: a 10 x 7 checkerboard where EACH square is EXACTLY 15.0 mm (1.5 cm) wide, and a bottom verification ruler that is EXACTLY 100.0 mm (10.0 cm) long.',
    `Current vessel metadata: name="${params.vessel.name}", shape="${params.vessel.shape_topology}", nominal rim=${params.vessel.rim_diameter_cm} cm, nominal depth=${params.vessel.depth_cm} cm.`,
    `Capture step: Angle ${params.angleIndex} (${params.angleIndex >= 3 ? 'side/oblique view for depth and rim check' : 'top-down/overhead view for rim diameter measurement'}), camera pitch=${params.pitchAngleDeg ?? 'unknown'} deg.`,
    'Return ONLY JSON matching the schema:',
    '- checkerboard_detected: true only if a black-and-white calibration checkerboard or printed ruler is clearly visible.',
    '- rim_detected: true only if the vessel rim contour is clearly visible.',
    '- measured_rim_diameter_cm: estimated outer rim diameter in cm using the 15.0 mm squares as scale (or null if undetectable).',
    '- measured_depth_cm: estimated interior vertical depth in cm if visible from this angle (or null if top-down/undetectable).',
    '- confidence: float 0.0 to 1.0 representing measurement reliability.',
    '- notes: concise 1-sentence metrology observation.',
  ].join('\n');

  try {
    const response = await ai.models.generateContent({
      model: modelName,
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: params.mimeType || 'image/jpeg',
                data: params.imageBuffer.toString('base64'),
              },
            },
            { text: prompt },
          ],
        },
      ],
      config: {
        temperature: 0.0,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            checkerboard_detected: { type: Type.BOOLEAN },
            rim_detected: { type: Type.BOOLEAN },
            measured_rim_diameter_cm: { type: Type.NUMBER, nullable: true },
            measured_depth_cm: { type: Type.NUMBER, nullable: true },
            confidence: { type: Type.NUMBER },
            notes: { type: Type.STRING },
          },
          required: ['checkerboard_detected', 'rim_detected', 'confidence', 'notes'],
        },
      },
    });

    const text = response.text?.trim();
    if (text) {
      const parsed = JSON.parse(text) as {
        checkerboard_detected?: boolean;
        rim_detected?: boolean;
        measured_rim_diameter_cm?: number | null;
        measured_depth_cm?: number | null;
        confidence?: number;
        notes?: string;
      };
      const rawRim =
        parsed.measured_rim_diameter_cm !== null && parsed.measured_rim_diameter_cm !== undefined
          ? Number(parsed.measured_rim_diameter_cm)
          : null;
      const rawDepth =
        parsed.measured_depth_cm !== null && parsed.measured_depth_cm !== undefined
          ? Number(parsed.measured_depth_cm)
          : null;

      return {
        used_gemini: true,
        checkerboard_detected: Boolean(parsed.checkerboard_detected),
        rim_detected: Boolean(parsed.rim_detected),
        measured_rim_diameter_cm:
          rawRim !== null && Number.isFinite(rawRim) && rawRim >= 4.0 && rawRim <= 45.0
            ? Math.round(rawRim * 10) / 10
            : null,
        measured_depth_cm:
          rawDepth !== null && Number.isFinite(rawDepth) && rawDepth >= 0.5 && rawDepth <= 30.0
            ? Math.round(rawDepth * 10) / 10
            : null,
        confidence: Math.max(0.3, Math.min(0.98, Number(parsed.confidence) || 0.85)),
        notes: String(parsed.notes || 'Optical calibration completed.'),
        model_name: modelName,
      };
    }
  } catch (err) {
    console.warn('[MessMate Calibration] Gemini vision calibration error:', err instanceof Error ? err.message : err);
  }

  return {
    used_gemini: true,
    checkerboard_detected: false,
    rim_detected: false,
    measured_rim_diameter_cm: null,
    measured_depth_cm: null,
    confidence: 0.72,
    notes: 'Could not cleanly extract checkerboard scale from image; kept saved dimensions.',
    model_name: modelName,
  };
}
