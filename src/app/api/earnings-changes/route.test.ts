import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ calls: [] as unknown[][], result: { data: null as unknown, error: null as unknown } }));
vi.mock("@/lib/supabase", () => ({
  createServerClient: () => {
    const q: object = new Proxy({}, {
      get: (_, name: string) =>
        name === "then"
          ? (ok: (v: unknown) => void) => ok(m.result)
          : (...args: unknown[]) => { m.calls.push([name, ...args]); return q; },
    });
    return q;
  },
}));
import { GET } from "./route";

const get = (q: string) => GET(new NextRequest(`http://x/api/earnings-changes${q}`));
beforeEach(() => { m.calls = []; m.result = { data: null, error: null }; });

it("asks only for published rows of that ticker", async () => {
  const res = await get("?ticker=rblx");
  expect(await res.json()).toEqual({ comparison: null });
  expect(m.calls).toContainEqual(["eq", "ticker", "RBLX"]);
  expect(m.calls).toContainEqual(["not", "published_at", "is", null]);
});

it("refuses a bad ticker and hides database errors", async () => {
  expect((await get("")).status).toBe(400);
  expect((await get("?ticker=a,b")).status).toBe(400);
  m.result = { data: null, error: { message: "relation missing" } };
  const res = await get("?ticker=U");
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: "Unavailable" });
});

it("has nothing to show when the table is not there yet", async () => {
  m.result = { data: null, error: { code: "PGRST205", message: "" } };
  const res = await get("?ticker=U");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ comparison: null });
});
