/** The Gemini models behind scoring, briefs and tagging, and the settings each kind needs. */

/** Scoring and briefs (decision 046). */
export const HELIUM = "gemini-helium";
/** Tagging. */
export const FLASH_LITE_2_5 = "gemini-2.5-flash-lite";

/** Output limits for a short JSON answer. Newer models count thinking against theirs. */
const SHORT_ANSWER = 400;
const SHORT_ANSWER_WITH_THINKING = 2_000;

/**
 * Settings for one call. `short` caps the output, for scores and tags.
 * Newer models take a thinking level and no temperature: Google advises against
 * setting one, so their answers can vary a little between runs.
 */
export function generationConfig(model: string, { short = false, thinking = "minimal" }: { short?: boolean; thinking?: "minimal" | "low" } = {}) {
  if (model === FLASH_LITE_2_5) return { temperature: 0, ...(short ? { maxOutputTokens: SHORT_ANSWER } : {}) };
  return { thinkingConfig: { thinkingLevel: thinking }, ...(short ? { maxOutputTokens: SHORT_ANSWER_WITH_THINKING } : {}) };
}
