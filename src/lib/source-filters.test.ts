import { describe, it, expect } from "vitest";
import { keepForSource, keywordFilterFor } from "./source-filters";

const VERGE = "https://www.theverge.com/rss/index.xml";
const AC = "https://www.androidcentral.com/feeds/all";
const SIMON = "https://simonwillison.net/atom/everything/";

describe("keywordFilterFor", () => {
  it("applies to the three broad feeds, by host", () => {
    for (const url of [VERGE, AC, SIMON]) expect(keywordFilterFor(url)).not.toBeNull();
  });
  it("leaves other sources alone", () => {
    expect(keywordFilterFor("https://www.gamesindustry.biz/feed")).toBeNull();
    expect(keywordFilterFor("https://deepmind.google/blog/rss.xml")).toBeNull();
    expect(keywordFilterFor("not a url")).toBeNull();
  });
  it("does not match a host that only ends with the same letters", () => {
    expect(keywordFilterFor("https://nottheverge.com/feed")).toBeNull();
  });
});

describe("keepForSource", () => {
  it("keeps games and frontier-tech items from a broad feed", () => {
    const keep = [
      "Meta's new smart glasses get a display",
      "Android XR headset hands-on",
      "Google's Genie 4 world model makes playable worlds",
      "OpenAI ships a new voice mode",
      "Valve's Steam Deck 2 is coming",
      "The best games of 2026",
      "NPCs that talk back",
    ];
    for (const title of keep) expect([title, keepForSource(VERGE, title, null)]).toEqual([title, true]);
  });
  it("matches the body excerpt too", () => {
    expect(keepForSource(AC, "Hands-on with the new Pixel", "It ships with Android XR support.")).toBe(true);
  });
  it("drops everything else from a broad feed", () => {
    const drop = [
      "The best robot vacuums of 2026",
      "Senate passes a new privacy bill",
      "Samsung Galaxy S27 review",
      "Datasette 1.0 released",
      "Gameplay of politics",
    ];
    for (const title of drop) expect([title, keepForSource(VERGE, title, "A story about phones.")]).toEqual([title, false]);
  });
  it("keeps everything from a source with no filter", () => {
    expect(keepForSource("https://www.gamesindustry.biz/feed", "Senate passes a new privacy bill", null)).toBe(true);
  });
});
