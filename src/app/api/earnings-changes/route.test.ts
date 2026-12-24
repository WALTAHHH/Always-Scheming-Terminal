import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { earningsComparisonFor } from "@/lib/earnings-written";

const m = vi.hoisted(() => ({ calls: [] as unknown[][], result: { data: null as unknown, error: null as unknown }, pro: vi.fn() }));
vi.mock("@/lib/entitlements", () => ({ readerHasPro: m.pro }));
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => {
    const q: object = new Proxy({}, {
      get: (_, name: string) =>
        name === "then"
          ? (ok: (v: unknown) => void) => ok(m.result)
          : (...args: unknown[]) => { m.calls.push([name, ...args]); return q; },
    });
    return q;
  },
}));
import { GET } from "./route";

const get = (q: string) => GET(new NextRequest(`http://x/api/earnings-changes${q}`));
const row = (laterDate: string) => ({
  ticker: "RBLX", document: "shareholder letter", published_at: "2026-12-24T00:00:00Z", found: [{ quote: "private draft" }],
  earlier_period: "Q3 2026", earlier_date: "2026-01-01", earlier_url: "https://e.com/a",
  later_period: "Q4 2026", later_date: laterDate, later_url: "https://e.com/b",
  changes: [{ kind: "New", title: "First", before: "b1", after: "a1" }, { kind: "Slower", title: "Second", before: "b2", after: "a2" }],
});
beforeEach(() => { m.calls = []; m.result = { data: null, error: null }; m.pro.mockReset().mockResolvedValue(false); });

describe("who gets what", () => {
  it("gives a Pro reader every change", async () => {
    m.pro.mockResolvedValue(true);
    const body = await (await get("?ticker=rblx")).json();
    expect(body).toEqual({ comparison: earningsComparisonFor("RBLX"), locked: null });
  });

  it("gives anyone else one change, and never the text of the others", async () => {
    m.result = { data: row("2027-02-04"), error: null };
    const text = await (await get("?ticker=RBLX")).text();
    expect(JSON.parse(text)).toMatchObject({ comparison: { changes: [{ title: "First" }] }, locked: { count: 1, kinds: [{ kind: "Slower", count: 1 }] } });
    expect(text).not.toMatch(/Second|b2|a2|private draft/);
  });

  it("is never kept by a shared cache", async () => {
    for (const q of ["?ticker=RBLX", "?ticker=EA"]) expect((await get(q)).headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("answers 503, not the full list, when the plan can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.pro.mockRejectedValue(new Error("secret"));
    const res = await get("?ticker=RBLX");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Unavailable" });
  });
});

describe("which comparison", () => {
  it("takes the published one unless the hand-written one is newer", async () => {
    m.pro.mockResolvedValue(true);
    m.result = { data: row("2027-02-04"), error: null };
    expect((await (await get("?ticker=RBLX")).json()).comparison.changes[0].title).toBe("First");
    m.result = { data: row("2026-05-01"), error: null };
    expect((await (await get("?ticker=RBLX")).json()).comparison).toEqual(earningsComparisonFor("RBLX"));
  });

  it("asks only for published rows of that ticker", async () => {
    expect(await (await get("?ticker=ea")).json()).toEqual({ comparison: null, locked: null });
    expect(m.calls).toContainEqual(["eq", "ticker", "EA"]);
    expect(m.calls).toContainEqual(["not", "published_at", "is", null]);
  });

  it("refuses a bad ticker and hides database errors", async () => {
    for (const q of ["", "?ticker=a,b"]) expect((await get(q)).status).toBe(400);
    m.result = { data: null, error: { message: "relation missing" } };
    const res = await get("?ticker=U");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Unavailable" });
  });

  it("uses the hand-written ones when the table is not there", async () => {
    m.result = { data: null, error: { code: "PGRST205", message: "" } };
    expect((await (await get("?ticker=U")).json()).comparison.document).toBe("earnings release");
    expect(await (await get("?ticker=EA")).json()).toEqual({ comparison: null, locked: null });
  });
});
