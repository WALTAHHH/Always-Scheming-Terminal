/**
 * Shared class recipes for the /profile and /admin cards, so every card uses the same
 * terminal look as the sign-in screen and the feed: mono, uppercase tracked
 * labels, thin borders, one accent.
 */

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent focus-visible:ring-offset-2 focus-visible:ring-offset-ast-surface";

/** Filled accent button for the one main action in a card. */
export const BTN_PRIMARY = `inline-flex items-center justify-center px-4 py-2 rounded border border-ast-accent bg-ast-accent text-ast-bg text-xs font-mono font-semibold uppercase tracking-wider hover:bg-ast-accent/90 transition-colors ${FOCUS_RING} disabled:bg-transparent disabled:border-ast-border disabled:text-ast-muted disabled:cursor-not-allowed`;

const OUTLINE_BASE = `inline-flex items-center justify-center rounded border border-ast-border text-ast-text text-xs font-mono uppercase tracking-wider transition-colors ${FOCUS_RING} disabled:opacity-50 disabled:cursor-not-allowed`;

/** Outline button for secondary actions (Copy, Sign out). */
export const BTN_SECONDARY = `${OUTLINE_BASE} px-3 py-1.5 hover:border-ast-accent hover:text-ast-accent`;

/** Secondary button at primary size, for a Save with nothing to save yet. */
export const BTN_SECONDARY_LG = `${OUTLINE_BASE} px-4 py-2 hover:border-ast-accent hover:text-ast-accent`;

/** Outline button for destructive actions (Revoke). */
export const BTN_DANGER = `${OUTLINE_BASE} px-3 py-1.5 hover:border-red-400 hover:text-red-400`;

/** Field label, as on the sign-in form. */
export const FIELD_LABEL = "block text-[10px] font-mono uppercase tracking-wider text-ast-muted mb-1.5";

/** Text input, as on the sign-in form. */
export const TEXT_INPUT =
  "w-full px-3 py-2 bg-ast-bg border border-ast-border rounded text-sm font-mono text-ast-text placeholder:text-ast-muted/70 focus:outline-none focus:border-ast-accent focus:ring-1 focus:ring-ast-accent disabled:opacity-50 disabled:cursor-not-allowed";

/** Native checkbox and radio, tinted with the accent and dark in dark mode. */
export const CHOICE_INPUT = `accent-ast-accent dark:[color-scheme:dark] ${FOCUS_RING}`;
