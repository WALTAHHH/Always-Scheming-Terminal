import { describe, expect, it, vi } from "vitest";
import {
  buildSuggestPrompt,
  parseSuggestions,
  requestSuggestions,
  loadSuggestInput,
  MAX_SUGGESTIONS,
  type SuggestInputItem,
} from "./tag-suggestions";

const item = (id: string, title: string, tags: string[] = []): SuggestInputItem => ({ id, title, body: `${title} body`, tags });
const untagged = [item("u1", "Blender add-on paints interiors"), item("u2", "Houdini plugin for terrain"), item("u3", "New Substance tool"), item("u4", "Actor obituary")];
const tagged = [item("t1", "Copilot for Unity scripts", ["ai"]), item("t2", "Cursor writes shaders", ["ai"]), item("t3", "LLM refactors C++", ["ai"])];
const noTaken = { theme: new Set<string>(["ai"]), category: new Set<string>(["earnings"]) };

describe("buildSuggestPrompt", () => {
  it("numbers the items, shows current tags, the taxonomy and rejected names", () => {
    const prompt = buildSuggestPrompt(untagged, tagged, { themes: { "dev-tools": "Tools for developers" }, categories: {} }, ["gossip"]);
    expect(prompt).toContain("U1: Blender add-on paints interiors — Blender add-on paints interiors body");
    expect(prompt).toContain("T2: Cursor writes shaders — Cursor writes shaders body [tags: ai]");
    expect(prompt).toContain("world-models (");
    expect(prompt).toContain("dev-tools (Tools for developers)");
    expect(prompt).toContain("do not propose again: gossip");
    expect(prompt).toMatch(/at least 3 items/);
  });
});

describe("parseSuggestions", () => {
  const reply = (suggestions: unknown[]) => JSON.stringify({ suggestions });

  it("maps refs back to items and normalizes names", () => {
    const out = parseSuggestions(
      reply([
        { dimension: "theme", slug: "3D Art Tools", meaning: "Tools for making 3D art", kind: "untagged", refs: ["U1", "u2", "U3", "U99"] },
        { dimension: "theme", slug: "ai-coding", meaning: "AI that writes code", kind: "loose-fit", narrows: "ai", refs: ["T1", "T2", "T3"] },
      ]),
      untagged,
      tagged,
      noTaken
    );
    expect(out).toEqual([
      {
        dimension: "theme",
        slug: "3d-art-tools",
        meaning: "Tools for making 3D art",
        kind: "untagged",
        narrows: null,
        items: [
          { id: "u1", title: "Blender add-on paints interiors" },
          { id: "u2", title: "Houdini plugin for terrain" },
          { id: "u3", title: "New Substance tool" },
        ],
      },
      expect.objectContaining({ slug: "ai-coding", kind: "loose-fit", narrows: "ai" }),
    ]);
  });

  it("drops taken names, duplicates, unknown dimensions and tags with too few items", () => {
    const out = parseSuggestions(
      reply([
        { dimension: "theme", slug: "AI", meaning: "x", kind: "untagged", refs: ["U1", "U2", "U3"] },
        { dimension: "category", slug: "earnings", meaning: "x", kind: "untagged", refs: ["U1", "U2", "U3"] },
        { dimension: "platform", slug: "fridge", meaning: "x", kind: "untagged", refs: ["U1", "U2", "U3"] },
        { dimension: "theme", slug: "two-only", meaning: "x", kind: "untagged", refs: ["U1", "U2", "U2"] },
        { dimension: "theme", slug: "tools", meaning: "Tools", kind: "untagged", refs: ["U1", "U2", "U3"] },
        { dimension: "theme", slug: "Tools", meaning: "Again", kind: "untagged", refs: ["U1", "U2", "U3"] },
        { dimension: "theme", slug: "no-meaning", meaning: " ", kind: "untagged", refs: ["U1", "U2", "U3"] },
      ]),
      untagged,
      tagged,
      noTaken
    );
    expect(out!.map((s) => s.slug)).toEqual(["tools"]);
  });

  it("keeps at most the maximum and sorts by item count", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      dimension: "theme",
      slug: `tag-${i}`,
      meaning: "m",
      kind: "untagged",
      refs: i === 3 ? ["U1", "U2", "U3", "U4"] : ["U1", "U2", "U3"],
    }));
    const out = parseSuggestions(reply(many), untagged, tagged, noTaken)!;
    expect(out).toHaveLength(MAX_SUGGESTIONS);
    expect(out[0].slug).toBe("tag-3");
  });

  it("returns null for a reply it cannot read", () => {
    expect(parseSuggestions("not json", untagged, tagged, noTaken)).toBeNull();
    expect(parseSuggestions("{}", untagged, tagged, noTaken)).toBeNull();
  });
});

describe("requestSuggestions", () => {
  it("returns the reply text without thinking parts", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: "x", thought: true }, { text: '{"suggestions":[]}' }] } }] }),
    })) as unknown as typeof fetch;
    expect(await requestSuggestions("p", "k", { fetchImpl })).toEqual({ text: '{"suggestions":[]}' });
  });

  it("returns a short error on HTTP failure", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 429 })) as unknown as typeof fetch;
    expect(await requestSuggestions("p", "k", { fetchImpl })).toEqual({ error: "Gemini 429" });
  });
});

describe("loadSuggestInput", () => {
  it("splits items into untagged and tagged, with theme and category values", async () => {
    const rows = [
      { id: "a", title: "A", body: null, content_tags: [] },
      { id: "b", title: "B", body: null, content_tags: [{ dimension: "theme", value: "ai" }, { dimension: "company", value: "Unity" }] },
      { id: "c", title: "C", body: null, content_tags: null },
    ];
    const chain: Record<string, unknown> = {};
    for (const n of ["select", "gte", "order", "range"]) chain[n] = () => chain;
    chain.then = (ok: (v: unknown) => void) => ok({ data: rows, error: null });
    const db = { from: () => chain };
    const out = await loadSuggestInput(db, { random: () => 0 });
    expect(out.untagged.map((i) => i.id)).toEqual(["a", "c"]);
    expect(out.tagged).toEqual([{ id: "b", title: "B", body: null, tags: ["ai"] }]);
  });
});
