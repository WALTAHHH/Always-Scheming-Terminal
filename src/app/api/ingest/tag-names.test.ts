import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The two background jobs that re-tag stored items must read the tags as an
 * admin named them. Until 2026-12-29 they did not, and gave items the names
 * of renamed and folded tags.
 */
const m = vi.hoisted(() => ({
  tag: vi.fn(async () => ({ company: [], theme: ["ai-voice"] })),
  taxonomy: { themes: {}, categories: {}, builtins: { theme: { "voice-ai": { slug: "ai-voice", meaning: null, off: false } } } },
  upserts: [] as unknown[],
}));
vi.mock("@/lib/ingest", () => ({ ingestAll: async () => [] }));
vi.mock("@/lib/tagger", async (original) => ({ ...(await original<typeof import("@/lib/tagger")>()), tagItemWithAI: m.tag }));
vi.mock("@/lib/custom-tags", () => ({ getActiveTaxonomy: async () => m.taxonomy }));
vi.mock("@/lib/cron-auth", async (original) => ({ ...(await original<typeof import("@/lib/cron-auth")>()), hasValidCronSecret: () => true, shouldChain: () => false }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const name of ["select", "gte", "order", "limit", "update", "eq", "or"]) chain[name] = () => chain;
      chain.upsert = (rows: unknown) => {
        m.upserts.push(rows);
        return chain;
      };
      chain.then = (ok: (v: unknown) => void) => ok({ data: [{ id: "a", title: "Voice agents", body: "b", tags: null }], error: null });
      return chain;
    },
  }),
}));

import { POST as ingest } from "./route";
import { POST as retag } from "../admin/retag-untagged/route";

beforeEach(() => {
  m.tag.mockClear();
  m.upserts = [];
});

describe("background re-tagging uses the names an admin chose", () => {
  for (const [name, run] of [["the sweep after ingest", ingest], ["the retag job", retag]] as const) {
    it(name, async () => {
      await run(new NextRequest("http://x/api", { method: "POST" }));
      await vi.waitFor(() => expect(m.upserts).toHaveLength(1));
      expect(m.tag).toHaveBeenCalledWith("Voice agents", "b", m.taxonomy);
      expect(m.upserts[0]).toEqual([{ content_id: "a", dimension: "theme", value: "ai-voice", manual: false }]);
    });
  }
});
