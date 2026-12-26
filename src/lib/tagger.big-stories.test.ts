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
  [
    "Tencent puts $487m more into Ubisoft and keeps Vantage valued at EUR 3.8B",
    "China-based internet and technology company Tencent (SEHK: 700) is investing $486.7m (EUR 448m) in France-based Ubisoft.",
    "fundraising",
  ],
  ["Unity to lay off 1,800 staff", null, "layoffs"],
  ["Xbox to cut 1,900 jobs", null, "layoffs"],
  ["Microsoft buys Activision for $69bn", null, "m-and-a"],
  ["EA goes private in $55bn deal", null, "m-and-a"],
  ["Tencent takes 25% stake in new Ubisoft subsidiary", null, "m-and-a"],
  ["Liftoff acquires user acquisition platform Vungle", null, "m-and-a"],
  ["Bungie shuts down Marathon test servers", null, "shutdown"],
  ["Destiny: Rising to shut down in February 2027", null, "shutdown"],
  ["NetEase-Bungie collab Destiny: Rising is shutting down", null, "shutdown"],
  ["Myst creator Rand Miller retires, Cyan Worlds taps new CEO", null, "leadership"],
  ["Halo Studios head Pierre Hintze departs, exec producer Damon Conn appointed as co-head", null, "leadership"],
  ["UK filings reveal VC payday from $2.4bn Dream Games stake sale", null, "m-and-a"],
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
    expect(prompt).toContain("A game, service or online store closing down for good is shutdown");
    expect(prompt).toContain("a studio closing is layoffs");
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

describe("store discounts the AI calls sales", () => {
  const aiCategories = async (title: string) => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    const text = JSON.stringify({ companies: [], categories: ["sales", "release"] });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) })));
    return (await tagItemWithAIDetailed(title, null)).category;
  };

  it.each([
    "Pikmin 4 is one of Nintendo’s best Switch games, and it’s $20 off",
    "Fanatical’s Winter Sale continues this week, with discounts of up to 63% off PlayStation games on PC",
    "PS5 Pro hits a record-low price at $100 off",
    "Physical copies of Zelda: Tears of the Kingdom are $20 off",
  ])("lose the label: %s", async (title) => {
    expect(await aiCategories(title)).toEqual(["release"]);
  });

  it.each([
    "GTA 6 tops Newzoo's November console revenue and MAU charts after 12 days on sale",
    "Console sales fall 12% in November",
    "Valve reports Steam sales up 20% after discounts",
    "PS5 sales surge after discount",
    "PS5 discount drives record Black Friday console sales",
    "Pokémon TCG Pocket revenue drops 60% off peak",
  ])("real sales stories keep it: %s", async (title) => {
    expect(await aiCategories(title)).toEqual(["sales", "release"]);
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

  it.each([
    ["Zynga's Scott Koenigsberg to speak at PGC London", "He led the $12.7 billion acquisition by Take-Two Interactive in 2022."],
    ["Doom studio head shoots down talk of a Fallout FPS", "id Software was heavily impacted by recent mass layoffs."],
    ["Mobile gaming’s next growth era: Why acquisition, retention and AI must work together", null],
  ])("is not misled by a passing mention: %s", (title, body) => {
    expect(category(title, body)).toEqual([]);
  });

  it.each([
    "Sony shuts down rumours of a PS5 price rise",
    "Why players have a stake in game preservation",
    "The best games to buy this Christmas",
    "Best Switch 2 games to buy under $50",
    "PS5 Pro price: where to buy it for $599",
    "Gaming laptops to buy in 2027 for under $1,000",
    "How to buy a studio in GTA Online",
  ])("reads lookalike wording correctly: %s", (title) => {
    expect(category(title)).toEqual([]);
  });

  it.each(["leadership", "shutdown", "sales"])("%s opens the gate and lifts importance", (cat) => {
    const item = { id: "1", title: "t", body: null, tags: { company: ["X"], category: [cat] }, sources: { source_type: "news" } };
    const score = (tags: object) => scoreItem({ ...item, tags } as unknown as Parameters<typeof scoreItem>[0]);
    expect(shouldExtractSignal(item, 0.1, false)).toBe(true);
    expect(score(item.tags)).toBeGreaterThan(score({ company: ["X"], category: ["release"] }) + 0.1);
  });

  it("does not call a game closing a layoff", () => {
    expect(category("NetEase-Bungie collab Destiny: Rising is shutting down")).toEqual(["shutdown"]);
  });

  it("ignores deal and funding words that only appear in the text", () => {
    expect(category("Moonblade guide", "How to acquire the Moonblade. The charity stream raised $2 million.")).toEqual([]);
  });
});
