import { expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ title: "" }));
vi.mock("@/lib/api-auth", () => ({ requireSignalAccess: async () => ({ ok: true, recentOnly: false }) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        in: async () => ({ data: [], error: null }),
        single: async () => ({
          data: { id: "s1", signal_type: "macro", summary: "s", investment_relevance_score: 0.48, created_at: "2026-12-24T09:10:25Z", content: { id: "c1", title: m.title, url: "u", published_at: "2026-12-23T15:15:42Z" } },
          error: null,
        }),
      };
      return q;
    },
  }),
}));

import { GET } from "./route";

const get = async (title: string) => {
  m.title = title;
  return GET(new Request("https://x/api/v1/signals/s1") as never, { params: Promise.resolve({ id: "s1" }) });
};

it("serves a signal, and answers 404 for a stored store deal", async () => {
  const news = await get("Console sales fall 12% in November");
  expect(news.status).toBe(200);
  expect((await news.json()).id).toBe("s1");
  expect((await get("Pikmin 4 is $20 off")).status).toBe(404);
});
