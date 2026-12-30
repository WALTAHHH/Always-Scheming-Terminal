import { describe, expect, it } from "vitest";
import type { CompanyContext } from "./signal-prompt";
import { scoreArticle, SIGNAL_MIN_SCORE } from "./signal-scoring";

const company = (name: string, isPublic: boolean | null): CompanyContext => ({ name, isPublic, marketCapB: null, segment: null });
const EPIC = company("Epic Games", false);

/** The score a story gets when the model gives these ratings. */
async function score(
  ratings: { type?: string; impact?: number; scale?: number; certainty?: number; format?: string },
  { companies = [EPIC], title = "Epic refunds Fortnite players" }: { companies?: CompanyContext[]; title?: string } = {}
): Promise<number> {
  const { type = "regulatory", impact = 0, scale = 2, certainty = 2, format = "news" } = ratings;
  const text = JSON.stringify({ signal_type: type, summary: "s", companies: [], listed_impact: impact, scale, certainty, format, reasoning: "why" });
  const fetchImpl = (async () => Response.json({ candidates: [{ content: { parts: [{ text }] } }] })) as unknown as typeof fetch;
  const r = await scoreArticle({ title, body: "b", companyTags: [], categories: [] }, companies, "key", { fetchImpl });
  if ("error" in r) throw new Error(r.error);
  return r.scored.investment_relevance_score;
}

describe("news about big private companies (decision 069)", () => {
  it.each(["acquisition", "fundraising", "layoffs", "leadership", "regulatory", "shutdown"])("makes %s news a signal, at the lowest score", async (type) => {
    expect(await score({ type })).toBe(SIGNAL_MIN_SCORE);
    expect(await score({ type, certainty: 1 })).toBe(SIGNAL_MIN_SCORE);
  });

  it("counts a company AST does not track", async () => {
    expect(await score({ type: "layoffs", certainty: 1 }, { companies: [company("Playrix", null)] })).toBe(SIGNAL_MIN_SCORE);
  });

  it.each(["product_launch", "macro", "platform_change", "earnings"])("leaves %s out", async (type) => {
    expect(await score({ type })).toBe(0.37);
  });

  it("leaves out smaller companies, rumours, commentary and podcasts", async () => {
    expect(await score({ scale: 1 })).toBe(0.28);
    expect(await score({ certainty: 0 })).toBe(0.22);
    expect(await score({ format: "commentary" })).toBe(0.35);
    expect(await score({ certainty: 1 }, { title: "Podcast: Epic and the FTC" })).toBeLessThan(SIGNAL_MIN_SCORE);
  });

  it("leaves out stories that also tag a listed company, or no company", async () => {
    const zynga = [company("Zynga", null), company("Take-Two Interactive", true)];
    expect(await score({ type: "leadership" }, { companies: zynga })).toBe(0.37);
    expect(await score({}, { companies: [] })).toBe(0.37);
  });

  it("never changes a score that is already high enough", async () => {
    expect(await score({ scale: 3 })).toBe(0.45);
    expect(await score({ impact: 1 })).toBe(0.55);
  });
});
