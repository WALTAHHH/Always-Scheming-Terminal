/**
 * Stored earnings comparisons: drafts written by a model, published once an
 * admin picks from them (decision 027). Server only.
 */

import type { Database, Json } from "@/lib/database.types";
import type { EarningsChange, EarningsComparison, EarningsDocument } from "@/lib/earnings-changes";
import { EARNINGS_DIFF_MODELS, parseChanges, type FoundChange } from "@/lib/earnings-diff";

export type ComparisonRow = Database["public"]["Tables"]["earnings_comparisons"]["Row"];
export type ComparisonInsert = Database["public"]["Tables"]["earnings_comparisons"]["Insert"];

export const MAX_PUBLISHED_CHANGES = 10;

export const MISSING_TABLE = "The drafts table is missing. Run migration 041.";

/** PostgREST's code for a table it does not know, and Postgres's own. */
export const isMissingTable = (error: { code?: string }) => error.code === "PGRST205" || error.code === "42P01";

/** A draft or published comparison as the admin page sees it. */
export interface AdminComparison {
  id: string;
  ticker: string;
  document: string;
  previous: EarningsDocument;
  current: EarningsDocument;
  model: string;
  found: FoundChange[];
  changes: EarningsChange[] | null;
  publishedAt: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function text(value: unknown, max: number): string | null {
  const t = typeof value === "string" ? value.trim() : "";
  return t && t.length <= max ? t : null;
}

function date(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value) ? value : null;
}

function httpsUrl(value: unknown): string | null {
  const t = text(value, 500);
  if (!t) return null;
  try {
    return new URL(t).protocol === "https:" ? new URL(t).href : null;
  } catch {
    return null;
  }
}

function parseDocument(value: unknown): EarningsDocument | null {
  if (!isRecord(value)) return null;
  const doc = { period: text(value.period, 20), date: date(value.date), url: httpsUrl(value.url) };
  return doc.period && doc.date && doc.url ? (doc as EarningsDocument) : null;
}

/** A row to insert, or a sentence saying what is wrong. */
export function parseDraft(body: unknown): ComparisonInsert | string {
  if (!isRecord(body)) return "Send a JSON object";
  const ticker = text(body.ticker, 12)?.toUpperCase();
  if (!ticker || !/^[A-Z0-9.-]+$/.test(ticker)) return "Enter the company's ticker";
  if (body.document !== "shareholder letter" && body.document !== "earnings release") return "Unknown document type";
  const earlier = parseDocument(body.earlier);
  const later = parseDocument(body.later);
  if (!earlier || !later) return "Each document needs a period, a date and an https link";
  if (earlier.date >= later.date) return "The earlier document must have the earlier date";
  if (!EARNINGS_DIFF_MODELS.some((m) => m === body.model)) return "Unknown model";
  const found = parseChanges(JSON.stringify(body.found ?? null));
  if (!found?.length) return "There are no changes to save";
  return {
    ticker,
    document: body.document,
    earlier_period: earlier.period,
    earlier_date: earlier.date,
    earlier_url: earlier.url,
    later_period: later.period,
    later_date: later.date,
    later_url: later.url,
    model: body.model as string,
    found: found as unknown as Json,
  };
}

/** The changes to publish, in the order given, or null if any is unusable. */
export function parsePublished(value: unknown): EarningsChange[] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_PUBLISHED_CHANGES) return null;
  const changes: EarningsChange[] = [];
  for (const v of value) {
    if (!isRecord(v)) return null;
    const c = { kind: text(v.kind, 40), title: text(v.title, 120), before: text(v.before, 400), after: text(v.after, 400) };
    if (!c.kind || !c.title || !c.before || !c.after) return null;
    changes.push(c as EarningsChange);
  }
  // The drawer keys its list on the title.
  return new Set(changes.map((c) => c.title)).size === changes.length ? changes : null;
}

const documents = (row: ComparisonRow) => ({
  previous: { period: row.earlier_period, date: row.earlier_date, url: row.earlier_url },
  current: { period: row.later_period, date: row.later_date, url: row.later_url },
});

export function toAdmin(row: ComparisonRow): AdminComparison {
  return {
    id: row.id,
    ticker: row.ticker,
    document: row.document,
    ...documents(row),
    model: row.model,
    found: row.found as unknown as FoundChange[],
    changes: row.changes as unknown as EarningsChange[] | null,
    publishedAt: row.published_at,
  };
}

/** What readers may see: the picked changes only, never the draft or its quotes. */
export function toPublic(row: ComparisonRow): EarningsComparison | null {
  const changes = parsePublished(row.changes);
  if (!changes || !row.published_at) return null;
  return { document: row.document as EarningsComparison["document"], ...documents(row), changes };
}
