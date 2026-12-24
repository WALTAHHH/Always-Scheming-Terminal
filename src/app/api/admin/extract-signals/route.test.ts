import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;

const m = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  insertError: null as { message: string } | null,
  score: vi.fn(),
  fanOut: vi.fn(),
}));

/** Applies filters and writes to in-memory tables. */
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from(table: string) {
      const all = (m.tables[table] ??= []);
      let rows = [...all];
      let patch: Row | null = null;
      let asked: string[] | null = null;
      let result: { data: unknown; error: unknown } | null = null;
      const q = {
        // Only the asked-for columns come back, as in the real client.
        select: (columns = "*") => {
          if (columns !== "*") asked = columns.split(",").map((c) => c.trim());
          return q;
        },
        order: () => q,
        not: () => q,
        limit: (n: number) => ((rows = rows.slice(0, n)), q),
        is: (k: string, v: unknown) => ((rows = rows.filter((r) => (r[k] ?? null) === v)), q),
        eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
        in: (k: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[k]))), q),
        gte: (k: string, v: string) => ((rows = rows.filter((r) => String(r[k]) >= v)), q),
        update: (p: Row) => ((patch = p), q),
        insert: (row: Row) => {
          if (m.insertError) result = { data: null, error: m.insertError };
          else {
            const stored: Row = { id: `sig-${row.content_id}`, created_at: new Date().toISOString(), ...row };
            all.push(stored);
            result = { data: [stored], error: null };
          }
          return q;
        },
        then: (resolve: (v: unknown) => void) => {
          if (patch) rows.forEach((r) => Object.assign(r, patch));
          const data = rows.map((r) => (asked ? Object.fromEntries(asked.map((c) => [c, r[c]])) : r));
          resolve(result ?? { data, error: null, count: rows.length });
        },
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/alerts", () => ({ fanOutAlerts: m.fanOut, sendWeeklyDigests: async () => null }));
vi.mock("@/lib/signal-scoring", () => ({
  SCORING_MODEL: "test-model",
  SIGNAL_MIN_SCORE: 0.4,
  rawOutput: () => ({}),
  scoreArticle: m.score,
  loadCompanyContext: async () => ({ failed: false, forArticle: () => [] }),
}));

import { GET } from "./route";

const run = async () => {
  const res = await GET(new NextRequest("http://x/api/admin/extract-signals", { headers: { Authorization: "Bearer s" } }));
  return (await res.json()).summary;
};
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const story = (id: string, company: string, age = 0.1): Row => ({
  id,
  title: `${company} sued`,
  body: null,
  ingested_at: daysAgo(age),
  signals_extracted_at: null,
  tags: { company: [company], category: ["regulatory"] },
});
const scored = (summary: string) => ({
  scored: { signal_type: "regulatory", summary, investment_relevance_score: 0.7 },
});
const marked = (id: string) => m.tables.content.find((r) => r.id === id)!.signals_extracted_at !== null;
const chained = vi.fn(async () => new Response());

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s");
  vi.stubEnv("GOOGLE_AI_API_KEY", "k");
  vi.stubGlobal("fetch", chained);
  chained.mockClear();
  m.tables = { content: [story("a", "Roblox")], signals: [], content_tags: [] };
  m.insertError = null;
  m.score.mockReset().mockResolvedValue(scored("Roblox is sued"));
  m.fanOut.mockReset().mockResolvedValue({ candidates: 0, created: 0 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a story whose scoring fails", () => {
  it("stays in the queue and becomes a signal on the next run", async () => {
    m.score.mockResolvedValueOnce({ error: "Gemini 503" });
    expect(await run()).toMatchObject({ eligible: 1, processed: 0, leftForRetry: 1, extracted: 0 });
    expect(marked("a")).toBe(false);

    expect(await run()).toMatchObject({ processed: 1, leftForRetry: 0, extracted: 1 });
    expect(marked("a")).toBe(true);
    expect(m.fanOut).toHaveBeenLastCalledWith(["sig-a"]);
  });

  it("is given up 3 days after it was ingested", async () => {
    m.tables.content = [story("a", "Roblox", 3.1), story("b", "Unity", 2.9)];
    m.score.mockResolvedValue({ error: "Unreadable reply" });
    expect(await run()).toMatchObject({ processed: 1, leftForRetry: 1 });
    expect(marked("a")).toBe(true);
    expect(marked("b")).toBe(false);
  });

  it("does not start another batch when nothing else moved", async () => {
    m.score.mockResolvedValue({ error: "Gemini 503" });
    await run();
    expect(chained).not.toHaveBeenCalled();
  });

  it("is retried by the next batch when other stories moved", async () => {
    m.tables.content.push(story("b", "Unity"));
    m.score.mockResolvedValueOnce({ error: "Timed out" });
    await run();
    expect(marked("b")).toBe(true);
    expect(chained).toHaveBeenCalledTimes(1);
  });
});

it("stops scoring in time to send alerts, and leaves the rest for later", async () => {
  m.tables.content = ["a", "b", "c"].map((id) => story(id, `Company ${id}`));
  let now = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  m.score.mockImplementation(async () => {
    now += 130_000;
    return scored(`Signal at ${now}`);
  });
  expect(await run()).toMatchObject({ processed: 2, leftForRetry: 1 });
  expect(m.fanOut).toHaveBeenCalledTimes(1);
  expect(marked("c")).toBe(false);
  clock.mockRestore();
});

it("keeps a story whose signal could not be stored", async () => {
  m.insertError = { message: "connection reset" };
  expect(await run()).toMatchObject({ processed: 0, leftForRetry: 1 });
  expect(marked("a")).toBe(false);
});

it("marks a scored story that is not worth a signal", async () => {
  m.score.mockResolvedValue({ scored: { ...scored("x").scored, investment_relevance_score: 0.2 } });
  expect(await run()).toMatchObject({ processed: 1, leftForRetry: 0, extracted: 0 });
  expect(marked("a")).toBe(true);
});
