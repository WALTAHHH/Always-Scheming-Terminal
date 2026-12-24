import { describe, expect, it, vi } from "vitest";
import {
  buildEarningsDiffPrompt,
  checkChanges,
  compareEarningsDocuments,
  parseChanges,
  type FoundChange,
} from "./earnings-diff";

const earlier = "Net bookings grew 8% to $1.39 billion. We still expect 20%+ growth over time. “Payers” rose 15%.";
const later = "Net bookings fell 12.5% to $1,601.3 million. Payers fell 16%, and spend rose. Playground Everywherein which creators publish games. In Q3ʼ26, ˮUniversal Playerˮ launched. Strategic 596,581 and cash 2,651.";

const change = (over: Partial<FoundChange> = {}): FoundChange => ({
  kind: "Direction changed",
  title: "Bookings turned down",
  before: "Up 8%.",
  after: "Down 12.5%.",
  quote_before: "Net bookings grew 8% to $1.39 billion.",
  quote_after: "Net bookings fell 12.5% to $1,601.3 million.",
  ...over,
});
const reason = (over: Partial<FoundChange>) => checkChanges([change(over)], earlier, later).rejected[0]?.reason ?? null;

describe("checkChanges", () => {
  it("keeps a change whose quotes and numbers are in the documents", () => {
    expect(checkChanges([change()], earlier, later)).toEqual({ changes: [change()], rejected: [] });
  });

  it.each([
    ["a full stop where the source has a comma", { quote_after: "Payers fell 16%." }],
    ["a space the PDF text lost", { quote_after: "Playground Everywhere in which creators publish games." }],
    ["quote marks a PDF stores as letters", { quote_after: 'In Q3’26, "Universal Player" launched.' }],
    ["straight quote marks", { quote_before: '"Payers" rose 15%.' }],
    ["a number written without its thousands comma", { after: "Now 1601.3 million." }],
    ["billions where the source has millions", { after: "Now $1.6013 billion." }],
    ["millions where the source has billions", { before: "Was $1,390M." }],
    ["millions rounded from a table in thousands", { after: "Now $596.6M." }],
    ["the three-digit rounding the prompt asks for", { after: "Now $597 million and $1.60 billion." }],
    ["billions rounded from a table in millions", { after: "Now $2.65 billion." }],
    ["a zero, which tables print as a dash", { after: "Guided to $0 million." }],
    ["extra zeros after the decimal point", { after: "Down 12.50%." }],
    ["a number that is only in the other document", { after: "Down from 8%." }],
  ])("accepts %s", (_, over) => {
    expect(reason(over)).toBeNull();
  });

  it.each([
    ["a changed number in a quote", { quote_after: "Net bookings fell 13.5% to $1,601.3 million." }, "Quote not found in the later document"],
    ["a moved decimal point", { quote_after: "Net bookings fell 1.25% to $1,601.3 million." }, "Quote not found in the later document"],
    ["a quote from the wrong document", { quote_before: "Payers fell 16%" }, "Quote not found in the earlier document"],
    ["a quote with no words", { quote_before: "..." }, "Quote not found in the earlier document"],
    ["a made-up number in the description", { after: "Down 14%." }, "Number not in either document: 14"],
    ["a wrong number in billions", { after: "Now $1.7013 billion." }, "Number not in either document: 1.7013"],
    ["a shifted number with no unit", { after: "Now 1.6013." }, "Number not in either document: 1.6013"],
    ["a wrongly rounded number", { after: "Now $596.5M." }, "Number not in either document: 596.5"],
    ["a table number rounded to two digits", { after: "Now 2.7 billion." }, "Number not in either document: 2.7"],
    ["a missing earlier quote", { quote_before: null }, "No quote from the earlier document"],
    ["a missing later quote", { quote_after: null }, "No quote from the later document"],
  ])("rejects %s", (_, over, expected) => {
    expect(reason(over)).toBe(expected);
  });

  it("needs only one quote for a new or dropped topic", () => {
    expect(reason({ kind: "New", quote_before: null })).toBeNull();
    expect(reason({ kind: "Dropped", quote_after: null })).toBeNull();
    expect(reason({ kind: "Dropped", quote_before: null })).toBe("No quote from the earlier document");
  });
});

describe("parseChanges", () => {
  it("reads a list and turns an empty quote into null", () => {
    expect(parseChanges(JSON.stringify([change({ quote_before: " " })]))?.[0].quote_before).toBeNull();
    expect(parseChanges("[]")).toEqual([]);
  });

  it.each([["not JSON"], ['{"kind":"New"}'], ['[{"kind":"Other","title":"a","before":"b","after":"c"}]'], ['[{"kind":"New","title":"a"}]'], [undefined]])(
    "refuses %s",
    (text) => expect(parseChanges(text)).toBeNull()
  );
});

describe("compareEarningsDocuments", () => {
  const reply = (body: unknown, status = 200) =>
    vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(JSON.stringify(body), { status }));
  const run = (fetchImpl: typeof fetch) => compareEarningsDocuments(earlier, later, "gemini-3.8-flash", "key", { fetchImpl });

  it("sends both documents, keeps the key out of the URL, and checks the reply", async () => {
    const f = reply({ candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: JSON.stringify([change(), change({ after: "Down 99%." })]) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, thoughtsTokenCount: 4 } });
    const result = await run(f);
    expect(result).toMatchObject({ changes: [change()], rejected: [{ reason: "Number not in either document: 99" }], tokens: { input: 10, output: 7 } });
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toContain("gemini-3.8-flash:generateContent");
    expect(String(url)).not.toContain("key");
    expect(JSON.parse(String(init?.body)).contents[0].parts[0].text).toBe(buildEarningsDiffPrompt(earlier, later));
  });

  it("reports a failed call, a reply it cannot read and a network error", async () => {
    expect(await run(reply({}, 429))).toEqual({ error: "Gemini 429" });
    expect(await run(reply({ candidates: [] }))).toEqual({ error: "Unreadable reply" });
    expect(await run(vi.fn(async () => { throw new Error("x"); }))).toEqual({ error: "Request failed" });
  });
});
