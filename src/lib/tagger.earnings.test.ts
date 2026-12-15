import { describe, expect, it } from "vitest";
import { tagItem } from "./tagger";

describe("earnings category", () => {
  it("tags a real earnings report even when the body mentions outlook and analysts' forecasts", () => {
    const tags = tagItem(
      "Take-Two reports second quarter fiscal year 2027 results",
      "Net income rose 12% year-over-year. The company raised its full-year outlook, beating analyst forecast. Management's analysis of bookings follows.",
      "news"
    );
    expect(tags.category).toContain("earnings");
  });

  it("still skips opinion and analysis headlines", () => {
    const tags = tagItem(
      "Analysis: what Take-Two's earnings mean for GTA 6",
      "Net income rose year-over-year and quarterly results beat expectations.",
      "news"
    );
    expect(tags.category).not.toContain("earnings");
  });

  it("still needs two earnings keywords", () => {
    const tags = tagItem("Ubisoft earnings call scheduled", "The call is next week.", "news");
    expect(tags.category).not.toContain("earnings");
  });
});
