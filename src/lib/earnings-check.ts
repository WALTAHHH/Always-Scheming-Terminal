/**
 * Finds new earnings reports at the SEC and drafts a comparison of each with
 * the report before it (decision 028). Drafts wait for an admin to publish.
 */

import { EARNINGS_DIFF_MODELS, compareEarningsDocuments } from "@/lib/earnings-diff";
import type { ComparisonInsert } from "@/lib/earnings-comparisons";
import type { Json } from "@/lib/database.types";
import { latestReport, listFilings, reportBefore, type Report, type SecFetch } from "@/lib/earnings-filings";
import type { FilingCompany } from "@/lib/filing-companies";

/**
 * How far back the daily check looks. It bounds retries, and so the cost, when
 * a comparison keeps failing: at most this many paid tries per report.
 */
export const LOOKBACK_DAYS = 5;

/** Do not start a comparison with less time than this left. */
const MIN_COMPARE_MS = 100_000;
/** Kept back to save the draft and answer. */
const RESERVE_MS = 10_000;

export interface CheckOutcome {
  ticker: string;
  /** "waiting" means out of time this run; the next one takes it. */
  status: "nothing new" | "already drafted" | "drafted" | "waiting" | "failed";
  period?: string;
  changes?: number;
  rejected?: number;
  tokens?: { input: number; output: number };
  error?: string;
}

export interface CheckDeps {
  sec: SecFetch;
  apiKey: string;
  /** Is there a comparison for this company and quarter already? */
  hasComparison: (ticker: string, later: Report) => Promise<boolean>;
  /** Saves a draft. False when another run saved it first. */
  save: (draft: ComparisonInsert) => Promise<boolean>;
  /** Clock time, in ms, by which the work must be done. */
  deadline: number;
  now?: () => number;
  compare?: typeof compareEarningsDocuments;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const lookbackDate = (now: number) => day(now - LOOKBACK_DAYS * 86_400_000);

/** Check one company. Never throws. */
export async function checkCompany(company: FilingCompany, since: string, deps: CheckDeps): Promise<CheckOutcome> {
  const { ticker } = company;
  const { sec, now = Date.now, compare = compareEarningsDocuments } = deps;
  const timeLeft = () => deps.deadline - now() - RESERVE_MS;
  // Before reading the SEC too: a slow comparison can leave no time for that.
  if (timeLeft() < MIN_COMPARE_MS) return { ticker, status: "waiting" };
  let period: string | undefined;
  try {
    const filings = await listFilings(company, sec);
    const later = await latestReport(company, filings, since, sec);
    if (!later) {
      // An 8-K listed here says it holds results, so not finding them is a miss.
      const missed = company.form === "8-K" && filings.some((f) => f.date >= since);
      return missed
        ? { ticker, status: "failed", error: "A results filing holds no report the check can read" }
        : { ticker, status: "nothing new" };
    }
    period = later.period;
    if (await deps.hasComparison(ticker, later)) return { ticker, status: "already drafted", period };
    const earlier = await reportBefore(company, filings, later, sec);
    if (!earlier) return { ticker, status: "failed", period, error: "The report before it was not found" };

    const left = timeLeft();
    if (left < MIN_COMPARE_MS) return { ticker, status: "waiting", period };
    const model = EARNINGS_DIFF_MODELS[0];
    const result = await compare(earlier.text, later.text, model, deps.apiKey, { timeoutMs: left });
    if ("error" in result) return { ticker, status: "failed", period, error: result.error };
    const counts = { period, changes: result.changes.length, rejected: result.rejected.length, tokens: result.tokens };
    if (!result.changes.length) return { ticker, status: "failed", ...counts, error: "No usable changes" };

    const saved = await deps.save({
      ticker,
      document: company.document,
      earlier_period: earlier.period,
      earlier_date: earlier.date,
      earlier_url: earlier.url,
      later_period: later.period,
      later_date: later.date,
      later_url: later.url,
      model,
      found: result.changes as unknown as Json,
    });
    return { ticker, status: saved ? "drafted" : "already drafted", ...counts };
  } catch (e: unknown) {
    return { ticker, status: "failed", period, error: e instanceof Error ? e.message : "Failed" };
  }
}

/**
 * Check every company, one at a time. The starting company moves on each day,
 * so one that keeps using up the time cannot hold back the others.
 */
export async function checkAll(companies: readonly FilingCompany[], deps: CheckDeps): Promise<CheckOutcome[]> {
  const now = (deps.now ?? Date.now)();
  const start = Math.floor(now / 86_400_000) % companies.length;
  const outcomes: CheckOutcome[] = [];
  for (const company of [...companies.slice(start), ...companies.slice(0, start)]) {
    outcomes.push(await checkCompany(company, lookbackDate(now), deps));
  }
  return outcomes;
}
