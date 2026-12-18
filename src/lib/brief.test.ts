import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_SOURCES_BRIEF, synthesizeBrief } from "./brief";

const articles = [{ title: "Roblox raises guidance", body: "..." }];
const ok = (text: string) =>
  vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 }));

afterEach(() => {
  delete process.env.GOOGLE_AI_API_KEY;
});

describe("synthesizeBrief", () => {
  it("answers plainly without a model call when nothing was retrieved", async () => {
    const f = ok("x");
    expect(await synthesizeBrief("q", [], f)).toEqual({ ok: true, text: NO_SOURCES_BRIEF });
    expect(f).not.toHaveBeenCalled();
  });

  it("is a 503 failure, not answer text, when the model key is missing", async () => {
    const r = await synthesizeBrief("q", articles, ok("x"));
    expect(r).toMatchObject({ ok: false, status: 503 });
  });

  it("is a 502 failure when the model answers with an error status", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    const r = await synthesizeBrief("q", articles, vi.fn(async () => new Response("busy", { status: 503 })));
    expect(r).toEqual({ ok: false, status: 502, error: expect.stringContaining("HTTP 503") });
  });

  it("is a 502 failure when the model returns no text or cannot be reached", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    expect(await synthesizeBrief("q", articles, ok(""))).toMatchObject({ ok: false, status: 502 });
    const down = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    expect(await synthesizeBrief("q", articles, down as unknown as typeof fetch)).toMatchObject({ ok: false, status: 502 });
  });

  it("returns the model's text on success", async () => {
    process.env.GOOGLE_AI_API_KEY = "k";
    expect(await synthesizeBrief("q", articles, ok("Roblox raised guidance [1]."))).toEqual({
      ok: true,
      text: "Roblox raised guidance [1].",
    });
  });
});
