import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ listFilings: vi.fn(), latestReport: vi.fn(), reportBefore: vi.fn() }));
vi.mock("./earnings-filings", () => f);

import { checkAll, checkCompany, lookbackDate, type CheckDeps } from "./earnings-check";
import { parseDraft } from "./earnings-comparisons";
import { FILING_COMPANIES } from "./filing-companies";

const doc = (period: string, date: string) => ({ period, date, url: `https://www.sec.gov/${date}`, text: `text ${period}` });
const change = { kind: "New" as const, title: "T", before: "b", after: "a", quote_before: null, quote_after: "a" };
const NOW = Date.parse("2026-11-06T08:30:00Z");
const deps = (over: Partial<CheckDeps> = {}) => ({
  sec: vi.fn(),
  apiKey: "k",
  hasComparison: vi.fn(async () => false),
  save: vi.fn(async (_draft: Parameters<CheckDeps["save"]>[0]) => true),
  deadline: NOW + 300_000,
  now: () => NOW,
  compare: vi.fn(async (..._args: unknown[]) => ({ changes: [change], rejected: [], tokens: { input: 1, output: 2 } })),
  ...over,
}) as unknown as CheckDeps & { compare: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> };
const unity = FILING_COMPANIES.find((c) => c.ticker === "U")!;

beforeEach(() => {
  f.listFilings.mockReset().mockResolvedValue([]);
  f.latestReport.mockReset().mockResolvedValue(doc("Q3 2026", "2026-11-05"));
  f.reportBefore.mockReset().mockResolvedValue(doc("Q2 2026", "2026-08-06"));
});

describe("checkCompany", () => {
  it("drafts the new report against the one before it, unpublished", async () => {
    const d = deps();
    expect(await checkCompany(unity, "2026-11-01", d)).toMatchObject({ ticker: "U", status: "drafted", period: "Q3 2026", changes: 1 });
    expect(d.compare.mock.calls[0].slice(0, 2)).toEqual(["text Q2 2026", "text Q3 2026"]);
    const row = d.save.mock.calls[0][0];
    expect(row).toMatchObject({ ticker: "U", earlier_period: "Q2 2026", later_date: "2026-11-05", found: [change] });
    expect(row).not.toHaveProperty("published_at");
    // The same rules as a draft saved by hand.
    expect(parseDraft({
      ticker: row.ticker, document: row.document, model: row.model, found: row.found,
      earlier: { period: row.earlier_period, date: row.earlier_date, url: row.earlier_url },
      later: { period: row.later_period, date: row.later_date, url: row.later_url },
    })).toEqual(row);
  });

  it("spends nothing when there is no new report, a draft exists, or time is short", async () => {
    const seen = deps({ hasComparison: async () => true });
    expect((await checkCompany(unity, "", seen)).status).toBe("already drafted");
    const late = deps({ now: vi.fn().mockReturnValueOnce(NOW).mockReturnValue(NOW + 250_000) });
    expect((await checkCompany(unity, "", late)).status).toBe("waiting");
    f.latestReport.mockResolvedValue(null);
    const none = deps();
    expect((await checkCompany(unity, "", none)).status).toBe("nothing new");
    for (const d of [seen, late, none]) expect(d.compare).not.toHaveBeenCalled();
  });

  it("reports failures without saving", async () => {
    const d = deps({ compare: vi.fn(async () => ({ error: "Gemini 429" })) });
    expect(await checkCompany(unity, "", d)).toMatchObject({ status: "failed", error: "Gemini 429" });
    const empty = deps({ compare: vi.fn(async () => ({ changes: [], rejected: [] })) });
    expect(await checkCompany(unity, "", empty)).toMatchObject({ status: "failed", error: "No usable changes" });
    f.reportBefore.mockResolvedValue(null);
    expect(await checkCompany(unity, "", deps())).toMatchObject({ status: "failed", error: "The report before it was not found" });
    for (const x of [d, empty]) expect(x.save).not.toHaveBeenCalled();
  });

  it("does not even read the SEC once time is short", async () => {
    expect(await checkCompany(unity, "", deps({ deadline: NOW + 60_000 }))).toEqual({ ticker: "U", status: "waiting" });
    expect(f.listFilings).not.toHaveBeenCalled();
  });

  it("reports a US results filing it could not read, but not a foreign notice", async () => {
    f.latestReport.mockResolvedValue(null);
    f.listFilings.mockResolvedValue([{ date: "2026-11-05", url: "", items: "" }]);
    expect((await checkCompany(unity, "2026-11-01", deps())).status).toBe("failed");
    expect((await checkCompany(unity, "2026-11-06", deps())).status).toBe("nothing new");
    const netease = FILING_COMPANIES.find((c) => c.ticker === "NTES")!;
    expect((await checkCompany(netease, "2026-11-01", deps())).status).toBe("nothing new");
  });

  it("treats a draft saved meanwhile as done", async () => {
    expect((await checkCompany(unity, "", deps({ save: async () => false }))).status).toBe("already drafted");
  });
});

describe("checkAll", () => {
  it("covers every company, carries on after a failure and starts with another one each day", async () => {
    f.listFilings.mockRejectedValueOnce(new Error("SEC 503"));
    const first = await checkAll(FILING_COMPANIES, deps());
    expect(first.map((o) => o.ticker).sort()).toEqual(FILING_COMPANIES.map((c) => c.ticker).sort());
    expect(first.map((o) => o.status)).toEqual(["failed", ...Array(FILING_COMPANIES.length - 1).fill("drafted")]);
    const next = await checkAll(FILING_COMPANIES, deps({ now: () => NOW + 86_400_000, deadline: NOW + 2 * 86_400_000 }));
    expect(next[0].ticker).toBe(first[1].ticker);
  });

  it("looks back five days", () => {
    expect(lookbackDate(NOW)).toBe("2026-11-01");
  });
});
