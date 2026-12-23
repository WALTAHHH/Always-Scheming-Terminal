import { describe, expect, it } from "vitest";
import { parseDraft, parsePublished, toPublic, type ComparisonRow } from "./earnings-comparisons";

const found = [{ kind: "New", title: "T", before: "b", after: "a", quote_before: null, quote_after: "secret quote" }];
const doc = (date: string) => ({ period: "Q3 2026", date, url: "https://example.com/a" });
const draft = { ticker: "rblx", document: "shareholder letter", earlier: doc("2026-07-30"), later: doc("2026-10-29"), model: "gemini-4-carbon", found };

describe("parseDraft", () => {
  it("builds a row with an upper-case ticker", () => {
    expect(parseDraft(draft)).toMatchObject({ ticker: "RBLX", earlier_date: "2026-07-30", later_date: "2026-10-29", found });
  });

  it.each([
    ["no body", null, /JSON/],
    ["a bad ticker", { ...draft, ticker: "a b" }, /ticker/],
    ["a bad document type", { ...draft, document: "call" }, /document type/],
    ["a script link", { ...draft, later: { ...doc("2026-10-29"), url: "javascript:alert(1)" } }, /https/],
    ["an http link", { ...draft, later: { ...doc("2026-10-29"), url: "http://example.com" } }, /https/],
    ["a date that does not exist", { ...draft, later: doc("2026-02-31") }, /date/],
    ["documents in the wrong order", { ...draft, earlier: doc("2026-11-01") }, /earlier date/],
    ["an unknown model", { ...draft, model: "x" }, /model/],
    ["no changes", { ...draft, found: [] }, /no changes/],
    ["changes of the wrong shape", { ...draft, found: [{ title: "T" }] }, /no changes/],
  ])("refuses %s", (_, body, message) => {
    expect(parseDraft(body)).toMatch(message);
  });
});

describe("parsePublished", () => {
  const change = { kind: "New", title: "T", before: "b", after: "a" };
  it("keeps the order and drops anything else, quotes included", () => {
    expect(parsePublished([{ ...change, title: "Z", quote_after: "q" }, change])).toEqual([{ ...change, title: "Z" }, change]);
  });
  it.each([[[]], [null], [[{ ...change, after: " " }]], [[change, change]], [[{ ...change, before: "x".repeat(401) }]], [Array(11).fill(change)]])(
    "refuses %#",
    (value) => expect(parsePublished(value)).toBeNull()
  );
});

describe("toPublic", () => {
  const row = {
    id: "1", ticker: "RBLX", document: "shareholder letter", model: "m", found, changes: null, published_at: null, created_at: "",
    earlier_period: "Q2", earlier_date: "2026-07-30", earlier_url: "https://e", later_period: "Q3", later_date: "2026-10-29", later_url: "https://l",
  } as unknown as ComparisonRow;
  it("gives nothing for a draft, and never the model's list or quotes", () => {
    expect(toPublic(row)).toBeNull();
    const changes = [{ kind: "New", title: "T", before: "b", after: "a" }];
    const out = toPublic({ ...row, changes, published_at: "2026-12-23" });
    expect(out).toMatchObject({ changes, current: { period: "Q3" } });
    expect(JSON.stringify(out)).not.toContain("secret quote");
  });
});
