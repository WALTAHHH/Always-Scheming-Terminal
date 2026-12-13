import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getSession: vi.fn(),
  role: null as string | null,
  profileLookups: [] as string[],
}));

vi.mock("@/lib/supabase-server", () => ({
  createAuthServerClient: async () => ({
    auth: { getUser: mocks.getUser, getSession: mocks.getSession },
  }),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_col: string, id: string) => ({
          single: async () => {
            mocks.profileLookups.push(id);
            return { data: mocks.role ? { role: mocks.role } : null };
          },
        }),
      }),
    }),
  }),
}));

import { requireAdmin } from "./admin-auth";

beforeEach(() => {
  mocks.getUser.mockReset();
  mocks.getSession.mockReset();
  mocks.role = null;
  mocks.profileLookups.length = 0;
  // A cookie that decodes to an admin's id but is not a real session:
  // getSession() would hand it back, getUser() rejects it.
  mocks.getSession.mockResolvedValue({
    data: { session: { user: { id: "admin-id" } } },
    error: null,
  });
});

describe("requireAdmin", () => {
  it("rejects when the auth server does not verify the user, even if the cookie decodes to a session", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid JWT" } });
    mocks.role = "admin";
    const res = await requireAdmin();
    expect(res).toBeInstanceOf(NextResponse);
    expect((res as NextResponse).status).toBe(401);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.profileLookups).toEqual([]);
  });

  it("rejects a verified user who is not an admin", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    mocks.role = "member";
    const res = await requireAdmin();
    expect((res as NextResponse).status).toBe(403);
    expect(mocks.profileLookups).toEqual(["user-1"]);
  });

  it("rejects a verified user with no profile row", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-2" } }, error: null });
    const res = await requireAdmin();
    expect((res as NextResponse).status).toBe(403);
  });

  it("returns the verified user's id for an admin", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "admin-id" } }, error: null });
    mocks.role = "admin";
    expect(await requireAdmin()).toEqual({ userId: "admin-id" });
    expect(mocks.profileLookups).toEqual(["admin-id"]);
  });
});
