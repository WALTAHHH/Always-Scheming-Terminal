import { SELF_SERVE_RATE_LIMIT_RPM } from "@/lib/api-keys";
import { RECENT_DAYS } from "@/lib/api-keys-shared";
import { BRIEFS_PER_DAY, VISITOR_REQUESTS_PER_MINUTE } from "@/lib/api-limits";

/**
 * What the /pricing page says (decision 026). The copy is final, but plans
 * are set up by hand, and today every account has the same agent limits
 * (decision 020). The one thing that follows the plan is earnings changes
 * (decision 031). Pro's numbers are read from the enforced limits; Free's and
 * API's are planned.
 */
const FREE_BRIEFS_PER_DAY = 3;
const FREE_REQUESTS_PER_DAY = 100;
const API_BRIEFS_PER_DAY = 250;
const API_REQUESTS_PER_MINUTE = 300;

export interface Plan {
  id: "free" | "pro" | "api";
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
      `${FREE_BRIEFS_PER_DAY} briefs and ${FREE_REQUESTS_PER_DAY} requests a day`,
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
      `${BRIEFS_PER_DAY} cited briefs a day`,
      "Your agent runs your saved filters",
      `${SELF_SERVE_RATE_LIMIT_RPM} requests a minute`,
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
      `${API_BRIEFS_PER_DAY} briefs a day`,
      `${API_REQUESTS_PER_MINUTE} requests a minute`,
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
  ["Briefs a day", String(FREE_BRIEFS_PER_DAY), String(BRIEFS_PER_DAY), String(API_BRIEFS_PER_DAY)],
  ["Requests a day", String(FREE_REQUESTS_PER_DAY), "No cap", "No cap"],
  ["Requests a minute", String(VISITOR_REQUESTS_PER_MINUTE), String(SELF_SERVE_RATE_LIMIT_RPM), String(API_REQUESTS_PER_MINUTE)],
  ["Saved filters for your agent", "No", "Yes", "Yes"],
  ["Use in your own product", "No", "No", "Yes"],
];

export const FAQ: [string, string][] = [
  ["Which agents work?", "Claude Code, Claude Desktop, Cursor, and anything else that speaks MCP or REST."],
  ["How fresh is the data?", "News and signals refresh once a day, in the morning UTC."],
  ["How do I subscribe?", "Press the button on the plan you want. We email you to set it up."],
  ["Is this investment advice?", "No. It is news and data about the games industry, with sources you can check."],
];
