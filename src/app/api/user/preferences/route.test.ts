import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  authFrom: vi.fn(),
  capturedPrefsUpdate: null as Record<string, unknown> | null,
  capturedProfileUpdate: null as Record<string, unknown> | null,
  serviceClient: { rpc: vi.fn(), from: vi.fn() } as {
    rpc: ReturnType<typeof vi.fn>;
    from: ReturnType<typeof vi.fn>;
  },
}));

vi.mock("@/lib/supabase-server", () => ({
  createAuthServerClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.authFrom,
  })),
}));

vi.mock("@/lib/supabase", () => ({
  createServerClient: vi.fn(() => mocks.serviceClient),
}));

import { PATCH } from "./route";

/**
 * Wire the auth-scoped client. `select(...)…maybeSingle()` returns the
 * currently-stored preferences row (interests plus any `extra` columns the
 * route reads — `segments`, `notification_prefs`); every `update(...).eq(...)`
 * resolves clean and records the user_preferences payload it was handed.
 */
function wireAuthClient(
  storedInterests: string[] | null,
  extra: { segments?: string[]; notification_prefs?: unknown } = {},
) {
  const hasExtra = Object.keys(extra).length > 0;
  mocks.authFrom.mockImplementation((table: string) => ({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn(() =>
          Promise.resolve({
            data:
              table === "user_preferences" && (storedInterests || hasExtra)
                ? {
                    ...(storedInterests ? { interests: storedInterests } : {}),
                    ...extra,
                  }
                : null,
            error: null,
          })
        ),
      })),
    })),
    update: vi.fn((payload: Record<string, unknown>) => ({
      eq: vi.fn(() => {
        if (table === "user_preferences") mocks.capturedPrefsUpdate = payload;
        if (table === "profiles") mocks.capturedProfileUpdate = payload;
        return Promise.resolve({ data: null, error: null });
      }),
    })),
  }));
}

function patchRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/user/preferences", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }) as never;
}

const signedIn = () => ({
  data: { user: { id: "u1", email: "u@example.com" } },
  error: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.capturedPrefsUpdate = null;
  mocks.capturedProfileUpdate = null;
  mocks.getUser.mockResolvedValue(signedIn());
  // Happy path: catalogue contains "mobile" and "AI".
  mocks.serviceClient.rpc.mockResolvedValue({
    data: [
      { value: "mobile", count: 5 },
      { value: "AI", count: 2 },
    ],
    error: null,
  });
});

describe("PATCH /api/user/preferences — interest validation", () => {
  it("returns 401 when unauthenticated", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    wireAuthClient(null);

    const res = await PATCH(patchRequest({ interests: ["mobile"] }));
    expect(res.status).toBe(401);
  });

  it("rejects a non-string-array interests payload with 400", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ interests: "mobile" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/array of strings/);
  });

  it("rejects a free-text interest that matches no known tag (400 + list)", async () => {
    wireAuthClient(null);
    const res = await PATCH(
      patchRequest({ interests: ["mobile", "totally-made-up"] })
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Unknown interests");
    expect(body.unknown).toEqual(["totally-made-up"]);
  });

  it("accepts interests drawn from the existing catalogue", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ interests: ["mobile", "AI"] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  it("keeps previously-saved legacy interests that are no longer in the catalogue", async () => {
    // "retired-theme" was saved earlier but is not in the live catalogue.
    wireAuthClient(["retired-theme"]);
    const res = await PATCH(
      patchRequest({ interests: ["mobile", "retired-theme"] })
    );
    expect(res.status).toBe(200);
    // Still rejects a genuinely unknown value even alongside a legacy one...
    const res2 = await PATCH(
      patchRequest({ interests: ["retired-theme", "brand-new"] })
    );
    expect(res2.status).toBe(400);
    expect((await res2.json()).unknown).toEqual(["brand-new"]);
  });

  it("validates via the paginated fallback when the RPC is missing", async () => {
    wireAuthClient(null);
    mocks.serviceClient.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    mocks.serviceClient.from.mockImplementation(() => {
      const builder: Record<string, unknown> = {};
      const self = () => builder;
      builder.select = vi.fn(self);
      builder.eq = vi.fn(self);
      builder.order = vi.fn(self);
      builder.range = vi.fn(() =>
        Promise.resolve({ data: [{ value: "mobile" }], error: null })
      );
      return builder;
    });

    const ok = await PATCH(patchRequest({ interests: ["mobile"] }));
    expect(ok.status).toBe(200);

    const bad = await PATCH(patchRequest({ interests: ["nope"] }));
    expect(bad.status).toBe(400);
  });
});

describe("PATCH /api/user/preferences — display-name validation (F4 / #34)", () => {
  it("accepts a valid display name and PATCHes the profile", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ display_name: "Ada Lovelace" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    // The profiles UPDATE ran (authFrom was called with the profiles table).
    expect(mocks.authFrom).toHaveBeenCalledWith("profiles");
  });

  it("rejects an empty display name with 400 before touching the DB", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ display_name: "   " }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.field).toBe("display_name");
    expect(body.error).toMatch(/enter a display name/i);
    expect(mocks.authFrom).not.toHaveBeenCalled();
  });

  it("rejects an over-long display name with 400", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ display_name: "a".repeat(41) }));
    expect(res.status).toBe(400);
    expect((await res.json()).field).toBe("display_name");
  });

  it("rejects a non-string display name with 400", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ display_name: 42 }));
    expect(res.status).toBe(400);
  });
});

describe("PATCH /api/user/preferences — avatar icon", () => {
  it("stores a known icon and leaves the name alone", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ avatar_icon: "rocket" }));
    expect(res.status).toBe(200);
    expect(mocks.capturedProfileUpdate?.avatar_url).toBe("icon:rocket");
    expect(mocks.capturedProfileUpdate).not.toHaveProperty("display_name");
  });

  it("goes back to initials with null", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ avatar_icon: null }));
    expect(res.status).toBe(200);
    expect(mocks.capturedProfileUpdate?.avatar_url).toBeNull();
  });

  it.each(["https://example.com/a.png", "icon:rocket", "", 3, ["rocket"]])(
    "refuses %j before touching the DB",
    async (avatar_icon) => {
      wireAuthClient(null);
      const res = await PATCH(patchRequest({ avatar_icon, display_name: "Ada" }));
      expect(res.status).toBe(400);
      expect((await res.json()).field).toBe("avatar_icon");
      expect(mocks.authFrom).not.toHaveBeenCalled();
    }
  );
});

describe("PATCH /api/user/preferences — segments validation (R7)", () => {
  it("accepts segments drawn from the canonical catalogue", async () => {
    wireAuthClient(null);
    const res = await PATCH(
      patchRequest({
        segments: ["Platform Holders & Big Tech", "Major Asian Publishers"],
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  it("rejects a non-string-array segments payload with 400", async () => {
    wireAuthClient(null);
    const res = await PATCH(
      patchRequest({ segments: "Platform Holders & Big Tech" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/array of strings/);
  });

  it("rejects a segment not in the catalogue (400 + offending list)", async () => {
    wireAuthClient(null);
    const res = await PATCH(
      patchRequest({
        segments: ["Platform Holders & Big Tech", "Imaginary Segment"],
      })
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Unknown segments");
    expect(body.unknown).toEqual(["Imaginary Segment"]);
  });

  it("keeps a previously-saved segment string that is no longer canonical", async () => {
    // "Legacy Renamed Segment" is already stored for this user (e.g. a value
    // persisted before the catalogue was pinned). It must survive a re-save...
    wireAuthClient(null, { segments: ["Legacy Renamed Segment"] });
    const ok = await PATCH(
      patchRequest({
        segments: ["Platform Holders & Big Tech", "Legacy Renamed Segment"],
      })
    );
    expect(ok.status).toBe(200);

    // ...but a genuinely unknown value is still rejected next to it.
    const bad = await PATCH(
      patchRequest({ segments: ["Legacy Renamed Segment", "Nope"] })
    );
    expect(bad.status).toBe(400);
    expect((await bad.json()).unknown).toEqual(["Nope"]);
  });
});

describe("PATCH /api/user/preferences — notification_prefs server-side merge (R7)", () => {
  it("rejects a non-object notification_prefs with 400", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ notification_prefs: ["x"] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/must be an object/);
  });

  it("merges over the stored blob instead of replacing it", async () => {
    wireAuthClient(null, {
      notification_prefs: { watchlist_email: false, digest: true },
    });
    const res = await PATCH(
      patchRequest({ notification_prefs: { watchlist_email: true } })
    );
    expect(res.status).toBe(200);
    // The client's key wins; the unrelated stored key survives the save.
    expect(mocks.capturedPrefsUpdate?.notification_prefs).toEqual({
      watchlist_email: true,
      digest: true,
    });
  });

  it("merges into an empty blob for a user with no stored prefs", async () => {
    wireAuthClient(null);
    const res = await PATCH(
      patchRequest({ notification_prefs: { watchlist_email: true } })
    );
    expect(res.status).toBe(200);
    expect(mocks.capturedPrefsUpdate?.notification_prefs).toEqual({
      watchlist_email: true,
    });
  });
});

describe("PATCH /api/user/preferences — watchlist_min_score clamp (R7)", () => {
  it("clamps a value above 1 down to 1", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ watchlist_min_score: 5 }));
    expect(res.status).toBe(200);
    expect(mocks.capturedPrefsUpdate?.watchlist_min_score).toBe(1);
  });

  it("clamps a negative value up to 0", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ watchlist_min_score: -3 }));
    expect(res.status).toBe(200);
    expect(mocks.capturedPrefsUpdate?.watchlist_min_score).toBe(0);
  });

  it("stores an in-range value unchanged", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ watchlist_min_score: 0.75 }));
    expect(res.status).toBe(200);
    expect(mocks.capturedPrefsUpdate?.watchlist_min_score).toBe(0.75);
  });

  it("ignores a non-numeric value (no column written)", async () => {
    wireAuthClient(null);
    const res = await PATCH(patchRequest({ watchlist_min_score: "nope" }));
    expect(res.status).toBe(200);
    expect(mocks.capturedPrefsUpdate?.watchlist_min_score).toBeUndefined();
  });
});

