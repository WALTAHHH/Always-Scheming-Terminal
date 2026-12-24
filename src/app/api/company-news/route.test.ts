import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ user: null as string | null, load: vi.fn() }));
vi.mock("@/lib/current-user", () => ({ currentUserId: async () => m.user }));
vi.mock("@/lib/supabase", () => ({ createServerClient: () => "db" }));
vi.mock("@/lib/company-news", () => ({ loadCompanyNews: m.load }));
import { GET } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const get = (q: string) => GET(new NextRequest(`http://x/api/company-news${q}`));
beforeEach(() => { m.user = "u1"; m.load.mockReset().mockResolvedValue({ signals: [], stories: [] }); });

it("needs a signed-in reader before reading anything", async () => {
  m.user = null;
  expect((await get(`?entity_id=${ID}`)).status).toBe(401);
  expect(m.load).not.toHaveBeenCalled();
});

it("refuses anything but a company id", async () => {
  for (const q of ["", "?entity_id=Unity", `?entity_id=${ID},x`]) expect((await get(q)).status).toBe(400);
  expect(m.load).not.toHaveBeenCalled();
});

it("answers privately, and hides why a read failed", async () => {
  const res = await get(`?entity_id=${ID}`);
  expect(await res.json()).toEqual({ signals: [], stories: [] });
  expect(res.headers.get("Cache-Control")).toContain("private");
  expect(m.load).toHaveBeenCalledWith("db", ID);
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.load.mockRejectedValue(new Error("secret table"));
  const bad = await get(`?entity_id=${ID}`);
  expect(bad.status).toBe(503);
  expect(await bad.json()).toEqual({ error: "Unavailable" });
});
