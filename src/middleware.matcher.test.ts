import { describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config } from "@/middleware";

// Which requests start the middleware, by Next's own matching rules.
const runs = (path: string) =>
  unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: `https://terminal.always-scheming.com${path}` });

describe("middleware matcher", () => {
  it.each(["/", "/companies", "/watch", "/profile", "/admin", "/auth/login", "/connect", "/pricing", "/api-explorer", "/api-explorer/schema", "/apis", "/x/api/y", "/.well-known/oauth-protected-resource/api/mcp"])(
    "runs on the page %s",
    (path) => expect(runs(path)).toBe(true)
  );

  it.each(["/api/stock/TTWO?range=1d", "/api/feed", "/api/mcp", "/api/v1/items", "/api/admin/pipeline"])(
    "leaves out the API route %s, which checks access itself (decision 073)",
    (path) => expect(runs(path)).toBe(false)
  );
});
