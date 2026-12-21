import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./entity-resolver", () => ({ resolveCompanyNamesToEntityIds: async () => new Map() }));
import {
  AI_CATEGORY_MEANINGS,
  AI_PLATFORM_MEANINGS,
  ALL_CATEGORIES,
  ALL_PLATFORMS,
  buildAITagPrompt,
  keepKnown,
  tagItemWithAIDetailed,
} from "./tagger";
import { mergeAITags } from "./ai-tagging";

describe("AI platforms and categories", () => {
  it("cover exactly the platforms and categories the feed filters know", () => {
    expect(Object.keys(AI_PLATFORM_MEANINGS).sort()).toEqual([...ALL_PLATFORMS].sort());
    expect(Object.keys(AI_CATEGORY_MEANINGS).sort()).toEqual([...ALL_CATEGORIES].sort());
  });

  it("go to the model with their meanings and in the answer format", () => {
    const prompt = buildAITagPrompt("Paint interiors in Blender", "excerpt");
    for (const [slug, meaning] of Object.entries({ ...AI_PLATFORM_MEANINGS, ...AI_CATEGORY_MEANINGS })) {
      expect(prompt).toContain(`- ${slug}: ${meaning}`);
    }
    expect(prompt).toContain('"platforms":["platform"],"categories":["category"]');
  });

  it("keepKnown drops values not on the list", () => {
    expect(keepKnown(["PC", "pc", "switch", 1], ALL_PLATFORMS)).toEqual(["pc"]);
    expect(keepKnown("pc", ALL_PLATFORMS)).toEqual([]);
  });
});

describe("tagItemWithAIDetailed", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("returns the platforms and categories the model gives, known values only", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    const answer = {
      companies: ["Sega"],
      themes: [],
      platforms: ["console", "PC", "smart-fridge"],
      categories: ["opinion", "gossip"],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }),
      }))
    );
    const res = await tagItemWithAIDetailed("RGG Studio boss on Like a Dragon fans", null);
    expect(res).toEqual({ company: ["Sega"], theme: [], platform: ["console", "pc"], category: ["opinion"], error: null });
  });
});

describe("mergeAITags", () => {
  it("adds AI platforms and categories to the rule tags without duplicates", () => {
    const merged = mergeAITags(
      { category: ["release"], platform: ["pc"], theme: [], company: [] },
      { company: [], theme: [], platform: ["pc", "console"], category: ["opinion"] }
    );
    expect(merged).toEqual({ category: ["release", "opinion"], platform: ["pc", "console"], theme: [], company: [] });
  });
});
