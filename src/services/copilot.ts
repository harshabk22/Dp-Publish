import type { ChatMessageRecord, MealRecord, UserProfile } from '../types.js';
import {
  calculateBmr,
  effectiveAnthropometrics,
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
  if (ai) {
    try {
      const model = getGeminiModelName();
      const systemInstruction = [
        'You are MessMate, an empathetic and clinically grounded nutrition helper.',
        `CRITICAL RULE: Never recommend eating below the user's safe BMR floor (${bmrFloor} kcal). Never use guilt, shame, "cheat meal", or "over budget" phrasing.`,
        'Keep replies concise, practical, and conversational (2-4 sentences).',
        `User profile: diet=${profile.diet_type}, allergies=${profile.allergies.join(', ') || 'none'}.`,
        `Daily goals: ${Math.round(macros.target_kcal)} kcal, ${Math.round(targets.target_protein_g)}g protein, ${Math.round(targets.target_carb_g)}g carbs, ${Math.round(targets.target_fat_g)}g fat.`,
        `Logged today: ${Math.round(macros.consumed_kcal)} kcal eaten (${Math.round(macros.remaining_kcal)} kcal remaining), ${Math.round(macros.protein_g)}g protein (${proteinLeft}g remaining), ${Math.round(macros.carb_g)}g carbs, ${Math.round(macros.fat_g)}g fat.`,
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
      console.warn('[MessMate Copilot] Falling back to grounded rule engine:', err instanceof Error ? err.message : err);
    }
  }

  const q = message.toLowerCase();
  const diet = (profile.diet_type || 'veg').toLowerCase();

  if (q.includes('protein')) {
    const suggestion =
      diet === 'vegan'
        ? 'a bowl of chana masala or roasted tofu with dal'
        : diet === 'non_veg'
          ? 'grilled chicken tikka or 2 boiled eggs with dal'
          : 'paneer bhurji, rajma with 1 roti, or Greek curd';
    return proteinLeft > 0
      ? `You've had ${Math.round(macros.protein_g)}g of protein so far today, with about ${proteinLeft}g left toward your ${Math.round(targets.target_protein_g)}g goal. Adding ${suggestion} will comfortably close that gap within your remaining ${Math.round(macros.remaining_kcal)} kcal.`
      : `Great balance today — you've already reached ${Math.round(macros.protein_g)}g of your ${Math.round(targets.target_protein_g)}g protein target, with ${Math.round(macros.remaining_kcal)} kcal remaining for the rest of the day.`;
  }

  if (q.includes('dinner') || q.includes('idea') || q.includes('suggest') || q.includes('eat')) {
    const idea =
      diet === 'vegan'
        ? 'Rajma bowl with 1 roti (~380 kcal, 22g protein) or Chana Masala with quinoa (~350 kcal, 18g protein)'
        : diet === 'jain'
          ? 'Moong Dal Khichdi with curd (~310 kcal, 16g protein) or Palak Paneer with 1 roti (~340 kcal, 20g protein)'
          : 'Rajma bowl with 1 roti (~380 kcal, 22g protein) or Paneer Bhurji with cucumber salad (~340 kcal, 24g protein)';
    return `You have around ${Math.round(macros.remaining_kcal)} kcal and ${proteinLeft}g of protein left today. For a satisfying, balanced dinner, try ${idea}.`;
  }

  if (q.includes('summary') || q.includes('today') || q.includes('intake') || q.includes('calorie')) {
    const dishNote = loggedDishes.length
      ? `Dishes logged so far: ${loggedDishes.slice(0, 5).join(', ')}. `
      : 'No meals have been logged yet today. ';
    return `${dishNote}You are at ${Math.round(macros.consumed_kcal)} of ${Math.round(macros.target_kcal)} kcal (${Math.round(macros.remaining_kcal)} kcal left), with ${Math.round(macros.protein_g)}g protein, ${Math.round(macros.carb_g)}g carbs, and ${Math.round(macros.fat_g)}g fat. Your safe daily minimum is ${bmrFloor} kcal.`;
  }

  return `So far today you've logged ${Math.round(macros.consumed_kcal)} kcal (${Math.round(macros.remaining_kcal)} kcal remaining) with ${Math.round(macros.protein_g)}g protein, ${Math.round(macros.carb_g)}g carbs, and ${Math.round(macros.fat_g)}g fat. Ask me about protein left, dinner ideas, or your daily summary anytime.`;
}
