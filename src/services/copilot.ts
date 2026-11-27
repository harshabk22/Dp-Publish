import type { ChatMessageRecord, MealRecord, UserProfile } from '../types.js';
import {
  calculateBmr,
  effectiveAnthropometrics,
  getCardiometabolicTargets,
  getUserDailyTargets,
  validateNonShamingText,
} from '../domain/bmr.js';
import { getGeminiClient, getGeminiModelName } from './geminiClient.js';

export interface MacroOverview {
  target_kcal: number;
  consumed_kcal: number;
  remaining_kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
  fiber_g?: number;
  sodium_mg?: number;
  potassium_mg?: number;
  saturated_fat_g?: number;
  free_sugar_g?: number;
  produce_g?: number;
}

export async function generateCopilotReply(params: {
  message: string;
  macros: MacroOverview;
  profile: UserProfile;
  meals: MealRecord[];
  history: ChatMessageRecord[];
}): Promise<string> {
  const { message, macros, profile, meals, history } = params;
  const targets = getUserDailyTargets(profile);
  const cardio = getCardiometabolicTargets(macros.target_kcal);
  const anthro = effectiveAnthropometrics(profile);
  const bmrFloor = Math.round(
    calculateBmr(
      profile.birth_year,
      anthro.sex,
      anthro.weightKg,
      anthro.heightCm
    )
  );
  const proteinLeft = Math.max(0, Math.round(targets.target_protein_g - macros.protein_g));
  const loggedDishes = meals
    .flatMap((m) => m.items.map((it) => `${it.dish_name} (${Math.round(it.grams_mean)}g)`))
    .slice(0, 12);

  const ai = getGeminiClient();
  let geminiErrored = false;
  if (ai) {
    try {
      const model = getGeminiModelName();
      const systemInstruction = [
        'You are MessMate, an empathetic and clinically grounded nutrition helper.',
        `CRITICAL RULE: Never recommend eating below the user's safe BMR floor (${bmrFloor} kcal). Never use guilt, shame, "cheat meal", or "over budget" phrasing.`,
        'Keep replies concise, practical, and conversational (2-4 sentences).',
        `User profile: diet=${profile.diet_type}, allergies=${profile.allergies.join(', ') || 'none'}.`,
        `Daily goals: ${Math.round(macros.target_kcal)} kcal, ${Math.round(targets.target_protein_g)}g protein, ${Math.round(targets.target_carb_g)}g carbs, ${Math.round(targets.target_fat_g)}g fat, ${Math.round(targets.target_fiber_g)}g fiber, >=${cardio.produce_target_g}g fruits/veg, <${cardio.sodium_max_mg}mg sodium, <${cardio.saturated_fat_max_g}g sat fat, <${cardio.free_sugar_max_g}g free sugar.`,
        `Logged today: ${Math.round(macros.consumed_kcal)} kcal eaten (${Math.round(macros.remaining_kcal)} kcal remaining), ${Math.round(macros.protein_g)}g protein (${proteinLeft}g remaining), ${Math.round(macros.carb_g)}g carbs, ${Math.round(macros.fat_g)}g fat, ${Math.round(macros.fiber_g ?? 0)}g fiber, ${Math.round(macros.produce_g ?? 0)}g fruits/veg, ~${Math.round(macros.sodium_mg ?? 0)}mg sodium, ${Math.round((macros.saturated_fat_g ?? 0) * 10) / 10}g sat fat, ${Math.round((macros.free_sugar_g ?? 0) * 10) / 10}g free sugar.`,
        `Dishes today: ${loggedDishes.length ? loggedDishes.join(', ') : 'none yet'}.`,
      ].join('\n');

      const recentTurns = history.slice(-4).map((h) => ({
        role: h.role === 'user' ? 'user' : 'model',
        parts: [{ text: h.message }],
      }));

      const res = await ai.models.generateContent({
        model,
        contents: [
          ...recentTurns,
          { role: 'user', parts: [{ text: message }] },
        ],
        config: { systemInstruction },
      });
      const reply = res.text?.trim();
      if (reply && validateNonShamingText(reply)) {
        return reply;
      }
    } catch (err) {
      geminiErrored = true;
      console.warn('[MessMate Copilot] Gemini reply error:', err instanceof Error ? err.message : err);
    }
  }

  const dishNote = loggedDishes.length
    ? `Logged dishes today: ${loggedDishes.slice(0, 5).join(', ')}.`
    : 'No meals logged yet today.';
  const statusNote = !ai
    ? 'AI coaching replies require GEMINI_API_KEY in .env.'
    : geminiErrored
      ? 'AI helper could not reach Gemini right now; check your API key or try again shortly.'
      : 'Use the Dinner Ideas card or Ask again for personalized ideas.';

  return `${dishNote} Today's totals from your log: ${Math.round(macros.consumed_kcal)} of ${Math.round(macros.target_kcal)} kcal (${Math.round(macros.remaining_kcal)} kcal remaining), ${Math.round(macros.protein_g)}g protein (${proteinLeft}g left toward ${Math.round(targets.target_protein_g)}g), ${Math.round(macros.carb_g)}g carbs, and ${Math.round(macros.fat_g)}g fat; safe minimum ${bmrFloor} kcal. ${statusNote}`;
}
