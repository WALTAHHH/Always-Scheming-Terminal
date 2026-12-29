import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ feedUrl: "", logs: [] as Record<string, unknown>[] }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async () => ({ error: null }),
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { id: "s1", name: "DeepMind", url: "https://deepmind.google", feed_url: mocks.feedUrl, source_type: "news" },
            error: null,
          }),
          // Stories added by hand: none.
          like: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }),
        }),
      }),
      insert: async (row: Record<string, unknown>) => {
        mocks.logs.push(row);
        return { error: null };
      },
      update: () => ({ eq: async () => ({ error: null }) }),
      // Stop after the feed is read: storing is not under test.
      upsert: () => ({ select: async () => ({ data: [], error: null }) }),
    }),
  }),
}));

vi.mock("./feed-text", async (original) => ({
  ...(await original<typeof import("./feed-text")>()),
  fillMissingBodies: async () => 0,
}));

import { ingestOne } from "./ingest";

const FEED = `<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title>
<item><title>Génie 4</title><link>https://deepmind.google/blog/genie-4</link></item></channel></rss>`;

// A real server and the real rss-parser: the fault is in how the body is read.
let server: Server;
let base = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "application/rss+xml; charset=utf-8");
    if (req.url === "/plain") return void res.end(FEED);
    if (req.url === "/labelled") res.setHeader("content-encoding", "gzip");
    res.end(gzipSync(FEED));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((done) => server.close(done)));
beforeEach(() => {
  mocks.logs.length = 0;
});

describe("reading a feed", () => {
  it.each(["/plain", "/labelled", "/unlabelled"])("reads the items from %s", async (path) => {
    mocks.feedUrl = base + path;
    const result = await ingestOne("s1");
    expect(result.errors).toEqual([]);
    expect(result.fetched).toBe(1);
    expect(mocks.logs[0]).toMatchObject({ success: true, fetched: 1 });
  });
});
