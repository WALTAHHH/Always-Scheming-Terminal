/** The Gemini models behind scoring, briefs and tagging, and the settings each kind needs. */

/** Scoring and briefs (decision 046). */
export const HELIUM = "gemini-helium";
/** Tagging. */
export const FLASH_LITE_2_5 = "gemini-2.5-flash-lite";

/** Newer models count thinking against the answer's limit, so a limited answer gets this much room. */
const LIMIT_WITH_THINKING = 2_000;

/**
 * Settings for one call. `answerTokens` caps the answer; leave it out for no cap.
 * Newer models take a thinking level and no temperature: Google advises against
 * setting one, so their answers can vary a little between runs.
 */
export function generationConfig(model: string, { answerTokens, thinking = "minimal" }: { answerTokens?: number; thinking?: "minimal" | "low" } = {}) {
  if (model === FLASH_LITE_2_5) return { temperature: 0, ...(answerTokens ? { maxOutputTokens: answerTokens } : {}) };
  return { thinkingConfig: { thinkingLevel: thinking }, ...(answerTokens ? { maxOutputTokens: LIMIT_WITH_THINKING } : {}) };
}
