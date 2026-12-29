/**
 * Auth gates on the routes that run with the service-role key.
 *
 * Every case asserts two things: the response status, and that the route's
 * work (ingest, LLM tagging, DB client) was NOT reached when the caller was
 * rejected.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const SECRET = "test-secret-0123456789";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createClient: vi.fn(),
  ingestAll: vi.fn(),
  ingestOne: vi.fn(),
  tagItemWithAI: vi.fn(),
  fanOutAlerts: vi.fn(),
  sendWeeklyDigests: vi.fn(),
}));

vi.mock("@/lib/admin-auth", () => ({ requireAdmin: () => mocks.requireAdmin() }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (...args: unknown[]) => mocks.createClient(...args),
}));
vi.mock("@/lib/ingest", () => ({
  ingestAll: () => mocks.ingestAll(),
  ingestOne: (id: string) => mocks.ingestOne(id),
}));
vi.mock("@/lib/tagger", () => ({ tagItemWithAI: () => mocks.tagItemWithAI() }));
vi.mock("@/lib/custom-tags", () => ({ getActiveTaxonomy: async () => ({ themes: {}, categories: {} }) }));
vi.mock("@/lib/alerts", () => ({
  fanOutAlerts: () => mocks.fanOutAlerts(),
  sendWeeklyDigests: () => mocks.sendWeeklyDigests(),
}));

import * as ingest from "@/app/api/ingest/route";
import * as ingestSource from "@/app/api/ingest/source/route";
import * as extractSignals from "@/app/api/admin/extract-signals/route";
import * as retag from "@/app/api/admin/retag-untagged/route";
import * as sources from "@/app/api/sources/route";
import * as triggerIngest from "@/app/api/admin/trigger-ingest/route";
import * as entityAliases from "@/app/api/v1/entity-aliases/route";

function request(path: string, method: string, headers: Record<string, string> = {}, body?: unknown) {
  return new NextRequest(`https://example.test${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const spoofed = { "x-vercel-cron": "1" };
const withSecret = { authorization: `Bearer ${SECRET}` };
const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

function expectNoWork() {
  expect(mocks.createClient).not.toHaveBeenCalled();
  expect(mocks.ingestAll).not.toHaveBeenCalled();
  expect(mocks.ingestOne).not.toHaveBeenCalled();
  expect(mocks.tagItemWithAI).not.toHaveBeenCalled();
}

const originalSecret = process.env.CRON_SECRET;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
  process.env.CRON_SECRET = SECRET;
  // Signed-out by default: the admin gate rejects.
  mocks.requireAdmin.mockImplementation(async () => unauthorized());
  // Any DB client use is a failure unless a test opts in.
  mocks.createClient.mockImplementation(() => {
    throw new Error("createClient reached");
  });
  mocks.ingestAll.mockResolvedValue([]);
  mocks.ingestOne.mockResolvedValue({ errors: [] });
  globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200 })) as typeof fetch;
});

afterAll(() => {
  if (originalSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalSecret;
  globalThis.fetch = originalFetch;
});

describe("/api/ingest", () => {
  for (const method of ["GET", "POST"] as const) {
    it(`${method}: rejects a caller that only sends x-vercel-cron`, async () => {
      const res = await ingest[method](request("/api/ingest", method, spoofed));
      expect(res.status).toBe(401);
      expectNoWork();
    });

    it(`${method}: rejects an anonymous caller`, async () => {
      const res = await ingest[method](request("/api/ingest", method));
      expect(res.status).toBe(401);
      expectNoWork();
    });

    it(`${method}: rejects everyone when CRON_SECRET is unset`, async () => {
      delete process.env.CRON_SECRET;
      for (const headers of [{}, spoofed, { authorization: "Bearer undefined" }, { authorization: "Bearer " }]) {
        const res = await ingest[method](request("/api/ingest", method, headers));
        expect(res.status).toBe(401);
      }
      expectNoWork();
    });

    it(`${method}: runs for the cron secret`, async () => {
      const res = await ingest[method](request("/api/ingest", method, withSecret));
      expect(res.status).toBe(200);
      expect(mocks.ingestAll).toHaveBeenCalledTimes(1);
    });
  }
});

describe("/api/ingest/source", () => {
  it("rejects anonymous and spoofed callers", async () => {
    for (const headers of [{}, spoofed]) {
      const res = await ingestSource.POST(request("/api/ingest/source", "POST", headers, { source_id: "s1" }));
      expect(res.status).toBe(401);
    }
    expectNoWork();
  });

  it("rejects everyone when CRON_SECRET is unset", async () => {
    delete process.env.CRON_SECRET;
    const res = await ingestSource.POST(request("/api/ingest/source", "POST", {}, { source_id: "s1" }));
    expect(res.status).toBe(401);
    expectNoWork();
  });

  it("runs for the cron secret", async () => {
    const res = await ingestSource.POST(request("/api/ingest/source", "POST", withSecret, { source_id: "s1" }));
    expect(res.status).toBe(200);
    expect(mocks.ingestOne).toHaveBeenCalledWith("s1");
  });
});

describe("/api/admin/extract-signals", () => {
  it("POST: a spoofed x-vercel-cron header falls through to the admin gate and is rejected", async () => {
    const res = await extractSignals.POST(request("/api/admin/extract-signals", "POST", spoofed));
    expect(res.status).toBe(401);
    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
    expectNoWork();
  });

  it("POST: the cron secret skips the admin gate and reaches the work", async () => {
    await expect(
      extractSignals.POST(request("/api/admin/extract-signals", "POST", withSecret))
    ).rejects.toThrow("createClient reached");
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
  });

  it("POST: an admin session reaches the work", async () => {
    mocks.requireAdmin.mockImplementation(async () => ({ userId: "admin" }));
    await expect(
      extractSignals.POST(request("/api/admin/extract-signals", "POST"))
    ).rejects.toThrow("createClient reached");
  });

  it("GET: exists for Vercel cron and accepts the secret", async () => {
    await expect(
      extractSignals.GET(request("/api/admin/extract-signals", "GET", withSecret))
    ).rejects.toThrow("createClient reached");
  });

  it("GET: an admin session alone is not enough", async () => {
    mocks.requireAdmin.mockImplementation(async () => ({ userId: "admin" }));
    const res = await extractSignals.GET(request("/api/admin/extract-signals", "GET"));
    expect(res.status).toBe(401);
    expectNoWork();
  });

  it("GET: rejects a spoofed header and an unset secret", async () => {
    let res = await extractSignals.GET(request("/api/admin/extract-signals", "GET", spoofed));
    expect(res.status).toBe(401);
    delete process.env.CRON_SECRET;
    res = await extractSignals.GET(request("/api/admin/extract-signals", "GET", { authorization: "Bearer undefined" }));
    expect(res.status).toBe(401);
    expectNoWork();
  });
});

describe("/api/admin/retag-untagged", () => {
  it("a spoofed x-vercel-cron header is rejected by the admin gate", async () => {
    const res = await retag.POST(request("/api/admin/retag-untagged", "POST", spoofed));
    expect(res.status).toBe(401);
    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
    expectNoWork();
  });

  it("the cron secret reaches the work", async () => {
    await expect(
      retag.POST(request("/api/admin/retag-untagged", "POST", withSecret))
    ).rejects.toThrow("createClient reached");
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
  });
});

/**
 * A DB client that answers every query with the same rows and "5 remaining",
 * so a run finishes its batch and reaches the code that chains the next one.
 */
function clientWithBacklog(rows: unknown[]) {
  const result = { data: rows, error: null, count: 5 };
  const builder: unknown = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve(result);
      return () => builder;
    },
  });
  return { from: () => builder, rpc: () => builder };
}

describe("self-chaining batch calls", () => {
  // One row each route treats as work: tagged for extraction, untagged for retag.
  // (The fake client returns the same rows for every table, so the row also
  // carries the content_tags columns the dedup step reads.)
  const taggedItem = {
    id: "c1", title: "Acme raises a round", body: "text",
    tags: { company: ["Acme"], category: ["fundraising"] },
    value: "Acme", dimension: "company", entity_id: null,
  };
  const untaggedItem = { id: "c2", title: "Untagged story", body: "text", tags: { company: [], category: [], platform: [], theme: [] } };

  // Rows each route reads but skips: no category for extraction, a company
  // already present for retag.
  const uncategorisedItem = { ...taggedItem, id: "c3", tags: { company: ["Acme"], category: [] } };
  const alreadyTaggedItem = { ...untaggedItem, id: "c4", tags: { company: ["Acme"], category: [], platform: [], theme: [] } };

  const cases = [
    { name: "extract-signals", path: "/api/admin/extract-signals", handler: extractSignals.POST, work: [taggedItem], ineligible: [uncategorisedItem] },
    { name: "retag-untagged", path: "/api/admin/retag-untagged", handler: retag.POST, work: [untaggedItem], ineligible: [alreadyTaggedItem] },
  ];

  const chainedCalls = (path: string) =>
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) => String(url).endsWith(path));

  for (const c of cases) {
    const call = (headers: Record<string, string>) => c.handler(request(c.path, "POST", headers));

    beforeEach(() => {
      mocks.tagItemWithAI.mockResolvedValue({ theme: [], company: ["Acme"] });
    });

    it(`${c.name}: chains when the batch made progress, with the secret and the next depth`, async () => {
      mocks.createClient.mockImplementation(() => clientWithBacklog(c.work));
      const res = await call(withSecret);
      expect(res.status).toBe(200);

      const chained = chainedCalls(c.path);
      expect(chained).toHaveLength(1);
      const init = chained[0][1] as RequestInit;
      expect(init.method).toBe("POST");
      expect(init.headers).toEqual({ Authorization: `Bearer ${SECRET}`, "x-chain-depth": "1" });

      // The receiving handler accepts exactly what was sent.
      mocks.createClient.mockImplementation(() => {
        throw new Error("createClient reached");
      });
      mocks.requireAdmin.mockClear();
      const replay = new NextRequest(`https://example.test${c.path}`, { method: "POST", headers: init.headers as Record<string, string> });
      await expect(c.handler(replay)).rejects.toThrow("createClient reached");
      expect(mocks.requireAdmin).not.toHaveBeenCalled();
    });

    it(`${c.name}: does NOT chain when the batch made no progress, even with a backlog`, async () => {
      mocks.createClient.mockImplementation(() => clientWithBacklog([]));
      const res = await call(withSecret);
      expect(res.status).toBe(200);
      expect(chainedCalls(c.path)).toHaveLength(0);
    });

    it(`${c.name}: does NOT chain when rows are present but none are eligible`, async () => {
      mocks.createClient.mockImplementation(() => clientWithBacklog(c.ineligible));
      const res = await call(withSecret);
      expect(res.status).toBe(200);
      // The tagger check only bites for retag; extract-signals calls its model via fetch,
      // so for that route the chained-call check below is what matters.
      expect(mocks.tagItemWithAI).not.toHaveBeenCalled();
      expect(chainedCalls(c.path)).toHaveLength(0);
    });

    if (c.name === "retag-untagged") {
      it("retag-untagged: does NOT chain when the tagger found no company for any row", async () => {
        mocks.tagItemWithAI.mockResolvedValue({ theme: ["mobile"], company: [] });
        mocks.createClient.mockImplementation(() => clientWithBacklog(c.work));
        const res = await call(withSecret);
        expect(res.status).toBe(200);
        expect(mocks.tagItemWithAI).toHaveBeenCalled();
        expect(chainedCalls(c.path)).toHaveLength(0);
      });

      // Real tagger failures (no key, bad response, timeout) resolve to
      // { company: [] } and are covered by the test above. This one guards the
      // catch path if the tagger ever throws.
      it("retag-untagged: does NOT chain when the tagger throws", async () => {
        mocks.tagItemWithAI.mockRejectedValue(new Error("model down"));
        mocks.createClient.mockImplementation(() => clientWithBacklog(c.work));
        const res = await call(withSecret);
        expect(res.status).toBe(200);
        expect(chainedCalls(c.path)).toHaveLength(0);
      });

      it("retag-untagged: does NOT chain when saving the new company tags fails", async () => {
        // Same backlog client, but every .update() write reports an error.
        const result = { data: c.work, error: null, count: 5 };
        const failed = { data: null, error: { message: "write failed" } };
        const make = (res: unknown): unknown =>
          new Proxy(function () {}, {
            get(_t, prop) {
              if (prop === "then") return (resolve: (v: unknown) => void) => resolve(res);
              if (prop === "update") return () => make(failed);
              return () => make(res);
            },
          });
        mocks.createClient.mockImplementation(() => ({ from: () => make(result), rpc: () => make(result) }));
        const res = await call(withSecret);
        expect(res.status).toBe(200);
        expect(mocks.tagItemWithAI).toHaveBeenCalled();
        expect(chainedCalls(c.path)).toHaveLength(0);
      });
    }

    it(`${c.name}: stops at the per-trigger batch cap`, async () => {
      mocks.createClient.mockImplementation(() => clientWithBacklog(c.work));
      // depth 1 -> one more batch allowed
      await call({ ...withSecret, "x-chain-depth": "1" });
      const afterDepth1 = chainedCalls(c.path);
      expect(afterDepth1).toHaveLength(1);
      expect((afterDepth1[0][1] as RequestInit).headers).toMatchObject({ "x-chain-depth": "2" });
      // depth 2 is the last batch of a trigger
      (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockClear();
      await call({ ...withSecret, "x-chain-depth": "2" });
      expect(chainedCalls(c.path)).toHaveLength(0);
    });

    it(`${c.name}: an admin session cannot smuggle a chain depth`, async () => {
      mocks.requireAdmin.mockImplementation(async () => ({ userId: "admin" }));
      mocks.createClient.mockImplementation(() => clientWithBacklog(c.work));
      // Depth 2 is the last batch of a trigger: if the route honoured it here,
      // nothing would chain. A clamped value (e.g. -5) would not tell the two apart.
      await call({ "x-chain-depth": "2" });
      const chained = chainedCalls(c.path);
      expect(chained).toHaveLength(1);
      expect((chained[0][1] as RequestInit).headers).toMatchObject({ "x-chain-depth": "1" });
    });
  }
});

describe("/api/sources", () => {
  const calls = {
    GET: () => sources.GET(),
    POST: () => sources.POST(request("/api/sources", "POST", {}, { name: "n", feed_url: "https://f.test/rss", source_type: "news" })),
    PATCH: () => sources.PATCH(request("/api/sources", "PATCH", {}, { id: "s1", active: false })),
    DELETE: () => sources.DELETE(request("/api/sources?id=s1", "DELETE")),
  };

  for (const [method, call] of Object.entries(calls)) {
    it(`${method}: rejects a signed-out caller before touching the database`, async () => {
      const res = await call();
      expect(res.status).toBe(401);
      expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
      expectNoWork();
    });

    it(`${method}: rejects a signed-in non-admin`, async () => {
      mocks.requireAdmin.mockImplementation(async () =>
        NextResponse.json({ error: "Forbidden" }, { status: 403 })
      );
      const res = await call();
      expect(res.status).toBe(403);
      expectNoWork();
    });

    it(`${method}: an admin reaches the database`, async () => {
      mocks.requireAdmin.mockImplementation(async () => ({ userId: "admin" }));
      await expect(call()).rejects.toThrow("createClient reached");
    });
  }

  it("the cron secret does not open source management", async () => {
    const res = await sources.DELETE(request("/api/sources?id=s1", "DELETE", withSecret));
    expect(res.status).toBe(401);
    expectNoWork();
  });
});

describe("/api/v1/entity-aliases", () => {
  const post = (headers: Record<string, string> = {}) =>
    entityAliases.POST(request("/api/v1/entity-aliases", "POST", headers, { alias: "Acme Co", canonical_name: "Acme" }));

  it("POST: rejects a signed-out caller before touching the database", async () => {
    const res = await post();
    expect(res.status).toBe(401);
    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
    expectNoWork();
  });

  it("POST: rejects a signed-in non-admin", async () => {
    mocks.requireAdmin.mockImplementation(async () =>
      NextResponse.json({ error: "Forbidden" }, { status: 403 })
    );
    const res = await post();
    expect(res.status).toBe(403);
    expectNoWork();
  });

  it("POST: the cron secret and a spoofed cron header do not open it", async () => {
    for (const headers of [withSecret, spoofed]) {
      const res = await post(headers);
      expect(res.status).toBe(401);
    }
    expectNoWork();
  });

  it("POST: an admin reaches the database", async () => {
    mocks.requireAdmin.mockImplementation(async () => ({ userId: "admin" }));
    await expect(post()).rejects.toThrow("createClient reached");
  });

  it("GET: stays public (no admin gate)", async () => {
    await expect(
      entityAliases.GET(request("/api/v1/entity-aliases", "GET"))
    ).rejects.toThrow("createClient reached");
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
  });
});

describe("/api/admin/trigger-ingest", () => {
  it("forwards the secret as a bearer token", async () => {
    mocks.requireAdmin.mockImplementation(async () => ({ userId: "admin" }));
    await triggerIngest.POST(request("/api/admin/trigger-ingest", "POST"));
    const [, init] = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect((init as RequestInit).headers).toMatchObject({ Authorization: `Bearer ${SECRET}` });
  });

  it("reports a clear error when CRON_SECRET is unset, without calling ingest", async () => {
    mocks.requireAdmin.mockImplementation(async () => ({ userId: "admin" }));
    delete process.env.CRON_SECRET;
    const res = await triggerIngest.POST(request("/api/admin/trigger-ingest", "POST"));
    expect(res.status).toBe(503);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects a signed-out caller", async () => {
    const res = await triggerIngest.POST(request("/api/admin/trigger-ingest", "POST"));
    expect(res.status).toBe(401);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
