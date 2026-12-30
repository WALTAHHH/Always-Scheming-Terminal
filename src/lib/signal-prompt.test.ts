import { describe, expect, it } from "vitest";
import { buildSignalPrompt, computeRelevance, parseScoredSignal, RELEVANCE_RUBRIC, SECONDHAND_CAP, titleFormat, withFormatBackstop } from "./signal-prompt";

describe("buildSignalPrompt", () => {
  const prompt = buildSignalPrompt({
    title: "Krafton buys studio for $210M",
    body: "x".repeat(5000),
    companies: [
      { name: "Krafton", isPublic: true, marketCapB: 11, segment: "Major Asian Publishers" },
      { name: "Tiny Studio", isPublic: false, marketCapB: null, segment: null },
    ],
    categories: ["m-and-a"],
  });

  it("includes the rubric with its factors and asks for ratings, not a score", () => {
    expect(prompt).toContain(RELEVANCE_RUBRIC);
    for (const f of ["listed_impact (0-3)", "scale (0-3)", "certainty (0-2)", "format:"]) expect(prompt).toContain(f);
    expect(prompt).not.toContain("investment_relevance_score");
  });

  it("tells the model that film and TV trailers are never signals, and what stays news", () => {
    expect(prompt).toContain('A trailer, teaser or first look for a film, TV series or streaming special is always "commentary"');
    expect(prompt).toContain("a film or TV deal, or box office or viewing results, is news");
    expect(prompt).toContain("a trailer for a game is judged like any other news");
  });

  it("gives company context: listed or private, market cap, segment", () => {
    expect(prompt).toContain("Krafton (listed, market cap about $11B, Major Asian Publishers)");
    expect(prompt).toContain("Tiny Studio (private)");
  });

  it("caps the article text at 2,000 characters", () => {
    expect(prompt).toContain("x".repeat(2000));
    expect(prompt).not.toContain("x".repeat(2001));
  });

  it("says so when no tracked company matched", () => {
    const p = buildSignalPrompt({ title: "t", body: null, companies: [], categories: [] });
    expect(p).toContain("none matched in our database");
    expect(p).toContain("(no body)");
  });
});

describe("computeRelevance", () => {
  it("runs from 0.05 to 1.00 and is capped for roundups and commentary", () => {
    expect(computeRelevance({ listed_impact: 3, scale: 3, certainty: 2, format: "commentary" })).toBe(SECONDHAND_CAP);
    expect(computeRelevance({ listed_impact: 0, scale: 0, certainty: 0, format: "news" as const })).toBe(0.05);
    expect(computeRelevance({ listed_impact: 3, scale: 3, certainty: 2, format: "news" as const })).toBe(1);
    expect(computeRelevance({ listed_impact: 3, scale: 3, certainty: 2, format: "roundup" as const })).toBe(SECONDHAND_CAP);
  });

  it("gives many distinct values, so scores don't bunch", () => {
    const values = new Set<number>();
    for (let li = 0; li <= 3; li++) for (let sc = 0; sc <= 3; sc++) for (let ce = 0; ce <= 2; ce++)
      values.add(computeRelevance({ listed_impact: li, scale: sc, certainty: ce, format: "news" as const }));
    expect(values.size).toBeGreaterThanOrEqual(40);
  });

  it("ranks a listed-company share-price story above a private-studio one", () => {
    const listed = computeRelevance({ listed_impact: 3, scale: 2, certainty: 2, format: "news" as const });
    const privateCut = computeRelevance({ listed_impact: 0, scale: 2, certainty: 1, format: "news" as const });
    expect(listed).toBeGreaterThan(0.85);
    expect(privateCut).toBeLessThan(0.4);
  });
});

describe("titleFormat", () => {
  const cases: [string, "news" | "roundup" | "commentary"][] = [
    // Roundups
    ["Hot Five: Xbox layoffs, AppLovin's growing ad spend", "roundup"],
    ["This week in games: layoffs and deals", "roundup"],
    ["The Week in Games: layoffs and deals", "roundup"],
    ["Weekly recap: layoffs and deals", "roundup"],
    ["Weekly digest: Xbox, Krafton", "roundup"],
    ["5 biggest stories this week", "roundup"],
    ["Mobile deals and layoffs | Weekly roundup", "roundup"],
    // Commentary
    ["Apple's $2,000+ iPhone Duo and the backlash against new EU App Store rules | Week in Mobile Games podcast", "commentary"],
    ["Podcast: GTA 6 smashed records, but will other games benefit?", "commentary"],
    ["The big GTA 6 interview: how Rockstar Games made a modern classic", "commentary"],
    ["Opinion: Game Pass is a trap", "commentary"],
    ["Analysis | What Take-Two's guidance means", "commentary"],
    ["Interview with Shuhei Yoshida on indie publishing", "commentary"],
    ["Krafton CEO on PUBG's future | Interview", "commentary"],
    ["Ep. 212: the console war is over", "commentary"],
    ["GI Microcast: Switch 2 sales", "commentary"],
    // News, even with roundup- or commentary-ish words
    ["Activision acquires Methodical Games", "news"],
    ["Nintendo investor briefing raises guidance", "news"],
    ["Nintendo will report earnings this week in Kyoto", "news"],
    ["Sony to hold State of Play this week in place of showcase", "news"],
    ["Ubisoft shuts down newsletter team", "news"],
    ["3 things investors should know about EA's buyout", "news"],
    ["Take-Two CEO says in interview GTA 6 is on track", "news"],
    ["Review board approves Microsoft deal", "news"],
    ["Spotify acquires gaming podcast network", "news"],
    ["Life is Strange: Episode 1 tops charts", "news"],
    ["Episode Interactive owner Pocket Gems acquired", "news"],
    ["Daily Telegraph: Sony to cut 900 jobs", "news"],
    ["Weekly active users at Roblox hit record", "news"],
    ["Roundup Studios acquired by Tencent", "news"],
    ["Nintendo Switch 2 sells 10m units | GamesIndustry.biz", "news"],
    ["Feature-length Zelda film dated", "news"],
  ];
  it.each(cases)("%s → %s", (title, expected) => {
    expect(titleFormat(title)).toBe(expected);
  });
});

describe("withFormatBackstop", () => {
  const base = { signal_type: "acquisition", summary: "s", companies: [], reasoning: "r" };
  const scored = (certainty: number) => {
    const factors = { listed_impact: 3, scale: 2, certainty, format: "news" as const };
    return { ...base, factors, investment_relevance_score: computeRelevance(factors) };
  };
  it("caps a podcast the model called news", () => {
    const r = withFormatBackstop(scored(1), "Podcast: GTA 6 smashed records");
    expect(r.factors.format).toBe("commentary");
    expect(r.investment_relevance_score).toBe(SECONDHAND_CAP);
  });
  it("keeps confirmed news behind an interview-style title", () => {
    const r = withFormatBackstop(scored(2), "Interview: Krafton CEO confirms $500m buyback");
    expect(r.factors.format).toBe("news");
    expect(r.investment_relevance_score).toBeGreaterThan(0.8);
  });
  it("always caps roundups by title", () => {
    expect(withFormatBackstop(scored(2), "Hot Five: Xbox layoffs").investment_relevance_score).toBe(SECONDHAND_CAP);
  });
});

describe("parseScoredSignal", () => {
  const ok = { signal_type: "acquisition", summary: "Krafton buys studio", companies: ["Krafton"], listed_impact: 2, scale: 1, certainty: 2, format: "news", reasoning: "Mid-size deal." };

  it("reads a plain or fenced JSON reply and computes the score from the factors", () => {
    const r = parseScoredSignal(JSON.stringify(ok));
    expect(r?.factors).toEqual({ listed_impact: 2, scale: 1, certainty: 2, format: "news" as const });
    expect(r?.investment_relevance_score).toBe(computeRelevance(r!.factors));
    expect(parseScoredSignal("```json\n" + JSON.stringify(ok) + "\n```")?.signal_type).toBe("acquisition");
  });

  it("accepts numeric strings, an old-style roundup flag, and defaults unknown formats to news", () => {
    expect(parseScoredSignal(JSON.stringify({ ...ok, listed_impact: "2" }))?.factors.listed_impact).toBe(2);
    expect(parseScoredSignal(JSON.stringify({ ...ok, format: undefined, roundup: "true" }))?.factors.format).toBe("roundup");
    expect(parseScoredSignal(JSON.stringify({ ...ok, format: "commentary" }))?.factors.format).toBe("commentary");
    expect(parseScoredSignal(JSON.stringify({ ...ok, format: "blog" }))?.factors.format).toBe("news");
    expect(parseScoredSignal(JSON.stringify({ ...ok, format: " Commentary " }))?.factors.format).toBe("commentary");
    expect(parseScoredSignal(JSON.stringify({ ...ok, format: "Podcast" }))?.factors.format).toBe("commentary");
  });

  it("clamps and rounds ratings into range", () => {
    expect(parseScoredSignal(JSON.stringify({ ...ok, listed_impact: 7, certainty: 1.6 }))?.factors).toEqual({ listed_impact: 3, scale: 1, certainty: 2, format: "news" as const });
  });

  it("rejects unknown types, missing summary, missing ratings and bad JSON", () => {
    expect(parseScoredSignal(JSON.stringify({ ...ok, signal_type: "rumour" }))).toBeNull();
    expect(parseScoredSignal(JSON.stringify({ ...ok, summary: "" }))).toBeNull();
    expect(parseScoredSignal(JSON.stringify({ ...ok, scale: "big" }))).toBeNull();
    expect(parseScoredSignal("not json")).toBeNull();
    expect(parseScoredSignal(null)).toBeNull();
  });
});
