import { describe, expect, it } from "vitest";
import { isStoreDeal } from "./store-deal";
import { withFormatBackstop, type ScoredSignal } from "./signal-prompt";
import { SIGNAL_MIN_SCORE } from "./signal-scoring";
import { shapeSignals, type RawSignalRow } from "./signals-api";

const PIKMIN = "Pikmin 4 is one of Nintendo’s best Switch games, and it’s $20 off";

describe("isStoreDeal", () => {
  it.each([
    PIKMIN,
    "Fanatical’s Winter Sale continues this week, with discounts of up to 63% off PlayStation games on PC",
    "PS5 Pro hits a record-low price at $100 off",
    "Physical copies of Zelda: Tears of the Kingdom are $20 off",
    "Steam Winter Sales up to 90% off",
    "Capcom classics are half off this weekend",
    "Save $50 on the Meta Quest 3S",
    "The best Black Friday Switch 2 deals",
    "Metroid Prime 4 drops to its lowest price ever",
    "Meta Quest 3S returns to its all-time low price",
  ])("is a deal: %s", (title) => expect(isStoreDeal(title)).toBe(true));

  it.each([
    // Sales figures
    "GTA 6 tops Newzoo's November console revenue and MAU charts after 12 days on sale",
    "Console sales fall 12% in November",
    "Valve reports Steam sales up 20% after discounts",
    "PS5 discount drives record Black Friday console sales",
    "Pokémon TCG Pocket revenue drops 60% off peak",
    "Black Friday deals lift PS5 to top US console, Circana says",
    "PlayStation Black Friday sale helps PS5 outsell Xbox 3 to 1",
    "Holiday sale season weakest since 1995 for consoles, Circana says",
    "Steam Winter Sale drives 30% jump in spending",
    // Cost cuts, deals between companies, share prices
    "Epic lays off 1,000 staff in bid to save $500 million",
    "EA expects to save $700 million a year after $55bn buyout",
    "Unity to save 10% of costs in restructuring",
    "Early-stage gaming deals fall 30% in Q4",
    "Best year for gaming M&A deals since 2022",
    "UK filings reveal VC payday from $2.4bn Dream Games stake sale",
    "Ubisoft puts its Toronto studio up for sale",
    "Unity shares hit an all-time low of $11",
    "Take-Two falls 8% off its highs after GTA 6 delay",
    "Roblox trades 40% off its peak",
    "Ubisoft market cap falls to all-time low of €600 million",
    "CD Projekt falls to lowest price in two years",
    // Launches, platform prices and regulators
    "Steam Machine goes on sale for $799",
    "Nintendo Switch 2 goes on sale at $449.99",
    "Grand Theft Auto 6 is now on sale",
    "Sony takes $50 off PS5 in permanent US price cut",
    "Microsoft cuts Xbox Series X price by $100",
    "Epic takes 12% off its store fees for developers",
    "UK's CMA probes Nintendo over discounts on eShop",
    "Valve sued over discounts on Steam keys",
    "Nintendo fined over fake 50% off eShop offers",
    "Google's Project Genie wipes 24% off Unity",
    "Sony takes $50 off PS5 in US as console demand slows",
    "Microsoft knocks $100 off Xbox Series X as sales slump",
    "CD Projekt sinks to lowest price ever",
    "Roblox now 40% off 52-week high",
    "Best quarter for gaming deals since 2021, says InvestGame",
  ])("is news: %s", (title) => expect(isStoreDeal(title)).toBe(false));
});

describe("a store deal is never a signal", () => {
  // What the model answered for the Pikmin deal on 2026-12-24.
  const scored: ScoredSignal = {
    signal_type: "macro",
    summary: "Pikmin 4 digital version is on sale for $39.99, down from $59.99.",
    companies: ["Nintendo"],
    factors: { listed_impact: 1, scale: 2, certainty: 1, format: "news" },
    investment_relevance_score: 0.48,
    reasoning: "",
  };

  it("scores below the threshold, however sure the model is", () => {
    const sure = { ...scored, factors: { ...scored.factors, listed_impact: 3, certainty: 2 } };
    for (const s of [scored, sure]) {
      expect(withFormatBackstop(s, PIKMIN).investment_relevance_score).toBeLessThan(SIGNAL_MIN_SCORE);
    }
    expect(withFormatBackstop(scored, "Pikmin 4 sells 5 million copies")).toEqual(scored);
  });

  it("is left out of signals that are already stored", () => {
    const row = (id: string, title: string): RawSignalRow => ({
      id,
      signal_type: "macro",
      summary: title,
      investment_relevance_score: 0.48,
      created_at: "2026-12-24T09:10:25Z",
      content: { id: `c-${id}`, title, url: "https://x.test", published_at: "2026-12-23T15:15:42Z", content_tags: [] },
    });
    const shown = shapeSignals([row("deal", PIKMIN), row("news", "Console sales fall 12% in November")]);
    expect(shown.map((s) => s.id)).toEqual(["news"]);
  });
});
