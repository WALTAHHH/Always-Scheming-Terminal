import { describe, it, expect } from "vitest";
import { cleanTitle, rawTitlesByExternalId } from "./title-clean";
import { titleFormat } from "./signal-prompt";

describe("cleanTitle strips feed boilerplate", () => {
  const cases: [string, string, string][] = [
    ["sponsor line", "Steam hits a new peak | GameDev Reports is powered by Mellow", "Steam hits a new peak"],
    ["sponsored by", "Krafton results - Sponsored by Acme", "Krafton results"],
    ["| Opinion", "Why live service is not dead | Opinion", "Why live service is not dead"],
    ["| Year in Review", "Mobile in 2026 | Year in Review", "Mobile in 2026"],
    ["| Week in Views", "Switch 2 sales, Valve and more | Week in Views", "Switch 2 sales, Valve and more"],
    ["| DD/MM/YY", "Krafton buyback update | 18/12/26", "Krafton buyback update"],
    ["| DD/MM/YYYY", "Krafton buyback update | 18/12/2026", "Krafton buyback update"],
    ["- November YYYY", "Top grossing games - November 2026", "Top grossing games"],
    ["- December DD (YYYY)", "Earnings calendar - December 18 (2026)", "Earnings calendar"],
    ["- December DD, YYYY", "News roundup - December 18, 2026", "News roundup"],
    ["two suffixes", "Hot take | Opinion | 18/12/26", "Hot take"],
  ];
  for (const [name, raw, clean] of cases) {
    it(name, () => expect(cleanTitle(raw)).toBe(clean));
  }

  it("never changes how signal scoring reads a title's format", () => {
    // Signal scoring caps roundups and commentary by the stored title
    // (titleFormat). Cleaning must not turn either into "news".
    const titles = [
      ...cases.map(([, raw]) => raw),
      "Supercell's new bet | Week in Mobile Games podcast",
      "Weekly recap | GameDev Reports is powered by Mellow",
      "Podcast | The state of mobile - December 2026",
    ];
    for (const raw of titles) expect([raw, titleFormat(cleanTitle(raw))]).toEqual([raw, titleFormat(raw)]);
  });
});

describe("cleanTitle keeps what matters", () => {
  it("keeps Part N", () => {
    expect(cleanTitle("Inside the Unity pricing saga | Part 2")).toBe("Inside the Unity pricing saga | Part 2");
  });
  it("keeps a month inside the title", () => {
    expect(cleanTitle("Nintendo sets March date for Switch 2 Direct")).toBe(
      "Nintendo sets March date for Switch 2 Direct"
    );
  });
  it("keeps a dash phrase that is not a date", () => {
    expect(cleanTitle("Krafton buys studio - report")).toBe("Krafton buys studio - report");
  });
  it("keeps a title that starts with a month", () => {
    expect(cleanTitle("December 2026")).toBe("December 2026");
  });
  it("keeps a hyphenated May in a name", () => {
    expect(cleanTitle("Tencent invests in Mayday Games")).toBe("Tencent invests in Mayday Games");
  });
  it("skips a cut that would make a roundup title read as news", () => {
    // "The week in games - ..." reads as a roundup only with the separator.
    expect(cleanTitle("The week in games - Sponsored by Acme")).toBe("The week in games - Sponsored by Acme");
  });
  it("keeps the date on a roundup title, which reads as a roundup only with it", () => {
    expect(cleanTitle("Daily roundup | 18/12/26")).toBe("Daily roundup | 18/12/26");
  });
  it("keeps the podcast suffix that marks an episode as commentary", () => {
    const raw = "Supercell's new bet | Week in Mobile Games podcast";
    expect(cleanTitle(raw)).toBe(raw);
  });
  it("keeps words after a dash that only mention powered by", () => {
    expect(cleanTitle("New console - powered by AMD Zen 6")).toBe("New console - powered by AMD Zen 6");
  });
  it("keeps a bare month that names an event", () => {
    expect(cleanTitle("Ubisoft Forward - June")).toBe("Ubisoft Forward - June");
  });
  it("never empties a title", () => {
    expect(cleanTitle("| Opinion")).toBe("| Opinion");
  });
});

describe("rawTitlesByExternalId", () => {
  it("keys by guid, then link, then title, and keeps the first of a repeated key", () => {
    const map = rawTitlesByExternalId([
      { guid: "g1", link: "https://x/1", title: "Hot take | Opinion" },
      { link: "https://x/2", title: "Second" },
      { title: "Only title" },
      { guid: "g1", title: "Duplicate" },
    ]);
    expect(map.get("g1")).toBe("Hot take | Opinion");
    expect(map.get("https://x/2")).toBe("Second");
    expect(map.get("Only title")).toBe("Only title");
  });
});
