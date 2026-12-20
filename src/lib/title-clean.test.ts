import { describe, it, expect } from "vitest";
import { cleanTitle } from "./title-clean";

describe("cleanTitle strips feed boilerplate", () => {
  const cases: [string, string, string][] = [
    ["sponsor line", "Steam hits a new peak | GameDev Reports is powered by Mellow", "Steam hits a new peak"],
    ["sponsored by", "The week in games - Sponsored by Acme", "The week in games"],
    ["| Opinion", "Why live service is not dead | Opinion", "Why live service is not dead"],
    ["| Year in Review", "Mobile in 2026 | Year in Review", "Mobile in 2026"],
    ["| Week in Views", "Switch 2 sales, Valve and more | Week in Views", "Switch 2 sales, Valve and more"],
    ["| DD/MM/YY", "Daily roundup | 18/12/26", "Daily roundup"],
    ["| DD/MM/YYYY", "Daily roundup | 18/12/2026", "Daily roundup"],
    ["| Week in Mobile Games podcast", "Supercell's new bet | Week in Mobile Games podcast", "Supercell's new bet"],
    ["- November YYYY", "Top grossing games - November 2026", "Top grossing games"],
    ["- December DD (YYYY)", "Earnings calendar - December 18 (2026)", "Earnings calendar"],
    ["- December DD, YYYY", "News roundup - December 18, 2026", "News roundup"],
    ["two suffixes", "Hot take | Opinion | 18/12/26", "Hot take"],
  ];
  for (const [name, raw, clean] of cases) {
    it(name, () => expect(cleanTitle(raw)).toBe(clean));
  }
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
  it("never empties a title", () => {
    expect(cleanTitle("| Opinion")).toBe("| Opinion");
  });
});
