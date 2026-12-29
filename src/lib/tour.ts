/** The first-visit tour's steps and its "seen" mark (decision 066). */

export type TourEnd = "finished" | "skipped" | "markets";

export interface TourStep {
  title: string;
  text: string;
  /** `data-tour` names of the parts that stay lit. */
  targets: readonly string[];
  /** Phones: the tab to show during the step. */
  tab: "feed" | "signal" | "companies";
}

const FEED = {
  title: "The feed",
  text: "Gaming news from dozens of sources, refreshed twice a day. TOP puts the biggest stories first, LATEST the newest, and FILTER narrows it to what you care about.",
  tab: "feed",
} as const;
const SIGNALS = {
  title: "Signals",
  text: "The stories most likely to matter to investors, picked and ranked by AI. The top cards say why they matter. Follow a company with ★ and its news ranks a little higher.",
  tab: "signal",
} as const;

export const DESKTOP_STEPS: readonly TourStep[] = [
  { ...FEED, targets: ["feed"] },
  { ...SIGNALS, targets: ["signals"] },
  {
    title: "Ticker and Markets",
    text: "Share prices for the listed companies AST covers. Click one for its chart and news, or open Markets for the whole list.",
    targets: ["ticker", "markets"],
    tab: "companies",
  },
];

/** Phones have no ticker, and one tab shows at a time. */
export const PHONE_STEPS: readonly TourStep[] = [
  { ...FEED, targets: ["tab-feed", "panel"] },
  { ...SIGNALS, targets: ["tab-signal", "panel"] },
  {
    title: "Markets",
    text: "Share prices for the listed companies AST covers. Tap one for its chart and news.",
    targets: ["tab-companies", "panel"],
    tab: "companies",
  },
];

export const TOUR_SEEN_KEY = "ast.tour-seen";

/** True when this browser has seen the tour, or cannot remember that it has. */
export function tourSeen(): boolean {
  try {
    return localStorage.getItem(TOUR_SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function markTourSeen(): void {
  try {
    localStorage.setItem(TOUR_SEEN_KEY, "1");
  } catch {}
}
