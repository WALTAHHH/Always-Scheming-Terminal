import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./entity-resolver", () => ({ resolveCompanyNamesToEntityIds: async () => new Map() }));
import { shouldExtractSignal } from "./signal-extractor";
import { scoreItem } from "./importance";
import { buildSignalPrompt } from "./signal-prompt";
import { tagItem, tagItemWithAIDetailed } from "./tagger";

const category = (title: string, body: string | null = null) => tagItem(title, body, "news").category;

/** Real headlines from December 2026 that got no category, so no signal. */
const MISSED: [string, string | null, string][] = [
  ["FTC sues Roblox over alleged deception about child safety", null, "regulatory"],
  [
    "Italy investigates Microsoft over Xbox Game Pass cloud gaming limits",
    "Italy’s competition authority has opened an investigation into Microsoft over changes to Xbox Game Pass.",
    "regulatory",
  ],
  ["Sony doesn’t have to pay back PlayStation customers for tariff refunds from the US government, judge rules", null, "regulatory"],
  ["GTA 6 smashes US sales records, fuelling the games industry’s biggest November on record", null, "sales"],
  ["GTA 6 and Ocarina of Time boost US video game spending 31% to $7.14bn in November 2026", null, "sales"],
  ["NC to acquire rewards platform Scrambly for $126m", null, "m-and-a"],
  ["GameMaker lays off staff as it changes its business model", null, "layoffs"],
  ["Studio raises $12m to build co-op games", null, "fundraising"],
];

describe("big stories get a category", () => {
  it.each(MISSED)("%s", (title, body, expected) => {
    expect(category(title, body)).toContain(expected);
  });

  it("opens the signal gate once a company is known, and lifts the importance score", () => {
    const title = "FTC sues Roblox over alleged deception about child safety";
    const tags = { ...tagItem(title, null, "news"), company: ["Roblox"] };
    const item = { id: "1", title, body: null, tags, sources: { source_type: "news" } };
    const score = scoreItem(item as unknown as Parameters<typeof scoreItem>[0]);
    expect(score).toBeGreaterThanOrEqual(0.4);
    expect(shouldExtractSignal(item, score, false)).toBe(true);
    expect(shouldExtractSignal({ ...item, tags: { ...tags, category: [] } }, score, true)).toBe(false);
  });
});

describe("signal extraction", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("lets a sales story through on its category alone", () => {
    const item = { id: "1", title: "t", body: null, tags: { company: ["Rockstar"], category: ["sales"] } };
    expect(shouldExtractSignal(item, 0.1, false)).toBe(true);
  });

  it("keeps game sales apart from earnings, whose repeats are skipped for a week", () => {
    const prompt = buildSignalPrompt({ title: "t", body: null, companies: [], categories: [] });
    expect(prompt).toMatch(/numbers for a game or a market are macro; earnings is only for a company's own/);
  });

  it("does not tag a regulator as a company", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    const text = JSON.stringify({ companies: ["Roblox", "FTC"], categories: ["regulatory"] });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) })));
    const res = await tagItemWithAIDetailed("FTC sues Roblox", null);
    expect(res.company).toEqual(["Roblox"]);
    expect(res.category).toEqual(["regulatory"]);
  });
});

describe("everyday stories do not", () => {
  it.each([
    "Steam’s Winter Sale is a great chance to grab some of our favorite games of 2026",
    "Fanatical’s Winter Sale continues this week, with discounts of up to 63% off PlayStation games on PC",
    "GTA 6 Fastest Cars: Truffade Thrax vehicle location",
    "Create Realistic Grass in Unity That Sways & Gets Trampled",
  ])("%s", (title) => {
    expect(category(title)).toEqual([]);
  });

  it("ignores deal and funding words that only appear in the text", () => {
    expect(category("Moonblade guide", "How to acquire the Moonblade. The charity stream raised $2 million.")).toEqual([]);
  });
});
