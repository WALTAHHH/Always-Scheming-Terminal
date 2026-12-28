import { RECENT_DAYS } from "@/lib/api-keys-shared";
import { PLAN_LIMITS, type PlanId } from "@/lib/plan-limits";

/**
 * What the /pricing page says (decision 026). The copy is final, but plans
 * are set up by hand. Agent limits are read from the ones the API enforces
 * (decision 049); Free's are on since 2026-12-26 (FREE_LIMITS_ON). Earnings
 * changes follow the plan too (decision 031).
 */
const { free: FREE, pro: PRO, api: API } = PLAN_LIMITS;

export interface Plan {
  id: PlanId;
  name: string;
  pitch: string;
  monthly: number;
  yearly: number;
  /** Button that records interest. Free has none: every account already has it. */
  cta?: string;
  features: string[];
}

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free",
    pitch: "Read the terminal.",
    monthly: 0,
    yearly: 0,
    features: [
      "The full feed and daily signals",
      "Company pages, watchlist and markets, with one earnings change per report",
      "Weekly email digest",
      `Your agent: the last ${RECENT_DAYS} days`,
      `${FREE.briefsPerDay} briefs and ${FREE.requestsPerDay} requests a day`,
    ],
  },
  {
    id: "pro",
    name: "Pro",
    pitch: "Put your agent on it.",
    monthly: 29,
    yearly: 290,
    cta: "Get Pro",
    features: [
      "Everything in Free",
      "Every earnings change we publish",
      "Your agent: the full archive",
      `${PRO.briefsPerDay} cited briefs a day`,
      "Your agent runs your saved filters",
      `${PRO.requestsPerMinute} requests a minute`,
    ],
  },
  {
    id: "api",
    name: "API",
    pitch: "Build it into your product.",
    monthly: 149,
    yearly: 1490,
    cta: "Get API",
    features: [
      "Everything in Pro",
      "Use signals and scores in your own product",
      `${API.briefsPerDay} briefs a day`,
      `${API.requestsPerMinute} requests a minute`,
      "Email support",
    ],
  },
];

export const ROWS: [string, string, string, string][] = [
  ["Feed, signals, companies", "Yes", "Yes", "Yes"],
  ["Watchlist and weekly digest", "Yes", "Yes", "Yes"],
  ["Earnings changes", "One per report", "All", "All"],
  ["Agent access (MCP and REST)", "Yes", "Yes", "Yes"],
  ["How far back your agent sees", `${RECENT_DAYS} days`, "All", "All"],
  ["Briefs a day", String(FREE.briefsPerDay), String(PRO.briefsPerDay), String(API.briefsPerDay)],
  ["Requests a day", String(FREE.requestsPerDay), "No cap", "No cap"],
  ["Requests a minute", String(FREE.requestsPerMinute), String(PRO.requestsPerMinute), String(API.requestsPerMinute)],
  ["Saved filters for your agent", "No", "Yes", "Yes"],
  ["Use in your own product", "No", "No", "Yes"],
];

export const FAQ: [string, string][] = [
  ["Which agents work?", "Claude Code, Claude Desktop, Cursor, and anything else that speaks MCP or REST."],
  ["How fresh is the data?", "News and signals refresh twice a day, around 10:00 and 22:00 UTC."],
  ["How do I subscribe?", "Press the button on the plan you want. We email you to set it up."],
  ["Is this investment advice?", "No. It is news and data about the games industry, with sources you can check."],
];
