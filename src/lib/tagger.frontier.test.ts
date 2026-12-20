import { describe, it, expect } from "vitest";
import { AI_THEMES, FRONTIER_THEMES, KNOWN_THEMES, buildAITagPrompt, keepKnownAIThemes, tagItem } from "./tagger";

const FRONTIER = ["world-models", "voice-ai", "smart-glasses", "xr-input", "ai-dev-tools", "ai-game-creation", "generative-npcs", "patents"];

describe("frontier themes", () => {
  it("are the eight Field Notes themes, each with a meaning", () => {
    expect(Object.keys(FRONTIER_THEMES)).toEqual(FRONTIER);
    for (const meaning of Object.values(FRONTIER_THEMES)) expect(meaning.length).toBeGreaterThan(10);
  });

  it("are themes the AI tagger may return and the API knows", () => {
    for (const t of FRONTIER) {
      expect(AI_THEMES).toContain(t);
      expect(KNOWN_THEMES).toContain(t);
    }
  });

  it("go to the model with their meanings", () => {
    const prompt = buildAITagPrompt("Genie 4 builds playable worlds", "excerpt");
    for (const [slug, meaning] of Object.entries(FRONTIER_THEMES)) expect(prompt).toContain(`- ${slug}: ${meaning}`);
    expect(prompt).toContain("Valid themes: ai, ugc,");
    expect(prompt).toContain("Title: Genie 4 builds playable worlds");
  });

  it("are never set by keyword rules", () => {
    const tags = tagItem("A world model for procedural art", "voice AI, smart glasses and a patent", "news");
    for (const t of FRONTIER) expect(tags.theme).not.toContain(t);
  });
});

describe("keepKnownAIThemes", () => {
  it("keeps known slugs, lowercased and deduplicated, and drops the rest", () => {
    expect(keepKnownAIThemes(["World-Models", "world-models", "metaverse-stuff", 3, "ai"])).toEqual(["world-models", "ai"]);
  });
  it("returns nothing for a non-array", () => {
    expect(keepKnownAIThemes("ai")).toEqual([]);
  });
});
