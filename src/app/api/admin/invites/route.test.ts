import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

type Row = { id: string; email: string; created_at: string | null };

const db = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  allowed: [] as { id: string; email: string; created_at: string | null }[],
  requests: [] as { id: string; email: string; created_at: string | null }[],
  users: [] as { email: string; confirmed_at: string | null }[],
  requestsTableMissing: false,
  inviteError: null as null | { message: string; code?: string },
  invited: [] as string[],
  resetError: null as null | { message: string },
  resets: [] as { email: string; redirectTo?: string }[],
  clientsCreated: 0,
}));

vi.mock("@/lib/admin-auth", () => ({ requireAdmin: () => db.requireAdmin() }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => {
    db.clientsCreated++;
    const table = (name: string) => {
      const missing = name === "access_requests" && db.requestsTableMissing;
      const rows = () => (name === "allowed_emails" ? db.allowed : db.requests);
      const setRows = (next: Row[]) => {
        if (name === "allowed_emails") db.allowed = next;
        else db.requests = next;
      };
      const missingError = { message: 'relation "access_requests" does not exist' };
      let op: "select" | "delete" | "insert" = "select";
      let eq: string | null = null;
      let inserted: Row | null = null;

      const run = () => {
        if (missing) return { data: null, error: missingError };
        if (op === "insert") return { data: inserted, error: null };
        const match = rows().filter((r) => eq === null || r.email === eq);
        if (op === "delete") setRows(rows().filter((r) => !match.includes(r)));
        return { data: match, error: null };
      };
      const one = () => {
        const { data, error } = run();
        if (error) return { data: null, error };
        const list = Array.isArray(data) ? data : data ? [data] : [];
        return { data: list[0] ?? null, error: null };
      };

      const builder: Record<string, unknown> = {
        select: () => builder,
        order: () => builder,
        eq: (_col: string, value: string) => {
          eq = value;
          return builder;
        },
        delete: () => {
          op = "delete";
          return builder;
        },
        insert: (row: { email: string }) => {
          op = "insert";
          if (!missing) {
            inserted = { id: `id-${rows().length + 1}`, email: row.email, created_at: "2026-12-12T00:00:00Z" };
            setRows([...rows(), inserted]);
          }
          return builder;
        },
        single: async () => one(),
        maybeSingle: async () => one(),
        then: (resolve: (v: unknown) => void) => resolve(run()),
      };
      return builder;
    };
    return {
      from: table,
      auth: {
        resetPasswordForEmail: async (email: string, opts?: { redirectTo?: string }) => {
          db.resets.push({ email, redirectTo: opts?.redirectTo });
          return { data: null, error: db.resetError };
        },
        admin: {
          listUsers: async () => ({ data: { users: db.users }, error: null }),
          inviteUserByEmail: async (email: string) => {
            db.invited.push(email);
            return { data: null, error: db.inviteError };
          },
        },
      },
    };
  },
}));

import { GET, POST, DELETE } from "./route";
import { POST as RESEND } from "./resend/route";

const url = "https://example.test/api/admin/invites";
const get = () => GET(new NextRequest(url));
const post = (email: unknown) =>
  POST(new NextRequest(url, { method: "POST", body: JSON.stringify({ email }), headers: { "content-type": "application/json" } }));
const del = (email: string) => DELETE(new NextRequest(`${url}?email=${encodeURIComponent(email)}`, { method: "DELETE" }));
const resend = (email: string) =>
  RESEND(new NextRequest(`${url}/resend`, { method: "POST", body: JSON.stringify({ email }), headers: { "content-type": "application/json" } }));

const row = (email: string): Row => ({ id: `id-${email}`, email, created_at: "2026-12-01T00:00:00Z" });

beforeEach(() => {
  db.requireAdmin.mockReset();
  db.requireAdmin.mockImplementation(async () => ({ userId: "admin" }));
  db.allowed = [];
  db.requests = [];
  db.users = [];
  db.requestsTableMissing = false;
  db.inviteError = null;
  db.invited = [];
  db.resetError = null;
  db.resets = [];
  db.clientsCreated = 0;
});

describe("admin invites: auth", () => {
  it("every verb rejects a non-admin before creating a DB client", async () => {
    db.requireAdmin.mockImplementation(async () => NextResponse.json({ error: "Forbidden" }, { status: 403 }));
    db.allowed = [row("a@example.com")];
    const responses = [await get(), await post("b@example.com"), await del("a@example.com"), await resend("a@example.com")];
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    expect(db.clientsCreated).toBe(0);
    expect(db.allowed).toHaveLength(1);
    expect(db.invited).toEqual([]);
  });
});

describe("GET /api/admin/invites", () => {
  it("lists allowlist rows with status, then requests that are not on the allowlist", async () => {
    db.allowed = [row("active@example.com"), row("invited@example.com"), row("pending@example.com")];
    db.users = [
      { email: "active@example.com", confirmed_at: "2026-12-02T00:00:00Z" },
      { email: "invited@example.com", confirmed_at: null },
    ];
    db.requests = [row("new@example.com"), row("active@example.com")];
    const body = await (await get()).json();
    expect(body.invites.map((i: { email: string; status: string }) => [i.email, i.status])).toEqual([
      ["active@example.com", "activated"],
      ["invited@example.com", "invited"],
      ["pending@example.com", "pending"],
      ["new@example.com", "requested"],
    ]);
  });

  it("matches auth users regardless of the stored case", async () => {
    db.allowed = [row("Mixed@Example.com")];
    db.users = [{ email: "mixed@example.com", confirmed_at: "2026-12-02T00:00:00Z" }];
    const body = await (await get()).json();
    expect(body.invites[0].status).toBe("activated");
  });

  it("still returns the allowlist when access_requests does not exist yet", async () => {
    db.requestsTableMissing = true;
    db.allowed = [row("a@example.com")];
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).invites).toHaveLength(1);
  });
});

describe("POST /api/admin/invites (add or approve)", () => {
  it("stores the address lowercased, clears the request, sends the invite", async () => {
    db.requests = [row("new@example.com")];
    const res = await post("  New@Example.com ");
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ email: "new@example.com", invite_sent: true });
    expect(db.allowed.map((r) => r.email)).toEqual(["new@example.com"]);
    expect(db.requests).toEqual([]);
    expect(db.invited).toEqual(["new@example.com"]);
  });

  it("treats a different-case duplicate as already on the allowlist", async () => {
    db.allowed = [row("dup@example.com")];
    const res = await post("Dup@Example.com");
    expect(res.status).toBe(409);
    expect(db.allowed).toHaveLength(1);
    expect(db.invited).toEqual([]);
  });

  it("reports invite_sent:false when Supabase returns an error", async () => {
    db.inviteError = { message: "Error sending invite email" };
    const res = await post("x@example.com");
    expect(res.status).toBe(201);
    expect((await res.json()).invite_sent).toBe(false);
    expect(db.allowed.map((r) => r.email)).toEqual(["x@example.com"]);
  });

  it("sends a set-password link when the address already has an account", async () => {
    db.inviteError = { message: "A user with this email address has already been registered", code: "email_exists" };
    const res = await post("back@example.com");
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ invite_sent: true, sent: "password_link" });
    expect(db.resets).toEqual([
      { email: "back@example.com", redirectTo: "https://terminal.always-scheming.com/auth/set-password" },
    ]);
  });

  it("works when access_requests does not exist yet", async () => {
    db.requestsTableMissing = true;
    const res = await post("x@example.com");
    expect(res.status).toBe(201);
    expect(db.allowed.map((r) => r.email)).toEqual(["x@example.com"]);
  });

  it("rejects malformed addresses without writing", async () => {
    for (const bad of [undefined, 42, "nope", "a@b"]) {
      expect((await post(bad)).status).toBe(400);
    }
    expect(db.allowed).toEqual([]);
  });
});

describe("DELETE /api/admin/invites", () => {
  it("removes an allowlist row", async () => {
    db.allowed = [row("a@example.com")];
    const res = await del("A@Example.com");
    expect(res.status).toBe(200);
    expect(db.allowed).toEqual([]);
  });

  it("declines a request that is not on the allowlist", async () => {
    db.requests = [row("new@example.com")];
    const res = await del("new@example.com");
    expect(res.status).toBe(200);
    expect(db.requests).toEqual([]);
  });

  it("returns 404 when the address is in neither table", async () => {
    expect((await del("ghost@example.com")).status).toBe(404);
  });

  it("returns 404, not 500, for an unknown address before access_requests exists", async () => {
    db.requestsTableMissing = true;
    expect((await del("ghost@example.com")).status).toBe(404);
  });
});

describe("POST /api/admin/invites/resend", () => {
  it("only resends to an allowlisted address, and surfaces a Supabase error", async () => {
    expect((await resend("ghost@example.com")).status).toBe(404);
    db.allowed = [row("a@example.com")];
    expect((await resend("A@Example.com")).status).toBe(200);
    expect(db.invited).toEqual(["a@example.com"]);
    db.inviteError = { message: "rate limited" };
    expect((await resend("a@example.com")).status).toBe(500);
  });
});

describe("POST /api/admin/invites/resend to an existing account", () => {
  it("falls back to a set-password link when the invite is refused as already registered", async () => {
    db.allowed = [row("a@example.com")];
    db.inviteError = { message: "A user with this email address has already been registered" };
    const res = await resend("a@example.com");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, sent: "password_link" });
    expect(db.resets.map((r) => r.email)).toEqual(["a@example.com"]);
  });

  it("does not send a reset for other invite errors", async () => {
    db.allowed = [row("a@example.com")];
    db.inviteError = { message: "rate limited" };
    expect((await resend("a@example.com")).status).toBe(500);
    expect(db.resets).toEqual([]);
  });

  it("surfaces a failed reset email", async () => {
    db.allowed = [row("a@example.com")];
    db.inviteError = { message: "already been registered", code: "email_exists" };
    db.resetError = { message: "Email rate limit exceeded" };
    const res = await resend("a@example.com");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Email rate limit exceeded");
  });

  it("reports a fresh invite as sent: invite", async () => {
    db.allowed = [row("a@example.com")];
    expect(await (await resend("a@example.com")).json()).toEqual({ ok: true, sent: "invite" });
  });
});
