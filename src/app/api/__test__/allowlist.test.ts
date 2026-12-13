/**
 * The public request-access form must never add to the signup allowlist, and
 * the signup preflight must answer with a bare boolean.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

type Call = { table: string; op: string; args: unknown[] };

const state = vi.hoisted(() => ({
  calls: [] as { table: string; op: string; args: unknown[] }[],
  allowed: [] as string[],
  failWith: null as null | { message: string },
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      let eqValue: unknown;
      const record = (op: string, args: unknown[]) => state.calls.push({ table, op, args });
      const builder: Record<string, unknown> = {
        insert: (...args: unknown[]) => {
          record("insert", args);
          return Promise.resolve({ error: state.failWith });
        },
        upsert: (...args: unknown[]) => {
          record("upsert", args);
          return Promise.resolve({ error: state.failWith });
        },
        select: (...args: unknown[]) => {
          record("select", args);
          return builder;
        },
        eq: (_col: string, value: unknown) => {
          eqValue = value;
          return builder;
        },
        maybeSingle: async () => {
          if (state.failWith) return { data: null, error: state.failWith };
          const hit = table === "allowed_emails" && state.allowed.includes(String(eqValue));
          return { data: hit ? { id: "row" } : null, error: null };
        },
      };
      return builder;
    },
  }),
}));

import { POST as requestAccess } from "@/app/api/request-access/route";
import { POST as checkInvite } from "@/app/api/auth/check-invite/route";

let ipCounter = 0;
function post(path: string, body: unknown, ip?: string) {
  return new Request(`https://example.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip ?? `10.0.0.${++ipCounter}` },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  state.calls.length = 0;
  state.allowed = [];
  state.failWith = null;
});

describe("POST /api/request-access", () => {
  it("records the request in access_requests and never touches allowed_emails", async () => {
    const res = await requestAccess(post("/api/request-access", { email: "  New.Person@Example.com " }));
    expect(res.status).toBe(200);
    const writes = state.calls.filter((c: Call) => c.op === "insert" || c.op === "upsert");
    expect(writes).toHaveLength(1);
    expect(writes[0].table).toBe("access_requests");
    expect(writes[0].args[0]).toEqual({ email: "new.person@example.com" });
    expect(state.calls.some((c: Call) => c.table === "allowed_emails")).toBe(false);
  });

  it("rejects malformed input without writing", async () => {
    for (const body of [{}, { email: 42 }, { email: "no-at-sign" }, { email: "a@b" }, "not json"]) {
      const res = await requestAccess(post("/api/request-access", body));
      expect(res.status).toBe(400);
    }
    expect(state.calls).toHaveLength(0);
  });

  it("returns the same body when the write fails (table missing before the migration)", async () => {
    state.failWith = { message: 'relation "access_requests" does not exist' };
    const res = await requestAccess(post("/api/request-access", { email: "a@example.com" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("rate limits repeated requests from one client", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await requestAccess(post("/api/request-access", { email: `u${i}@example.com` }, "203.0.113.9"));
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses.slice(5)).toEqual([429, 429]);
  });
});

describe("POST /api/auth/check-invite", () => {
  it("returns allowed:true only for an address on the allowlist", async () => {
    state.allowed = ["invited@example.com"];
    let res = await checkInvite(post("/api/auth/check-invite", { email: " Invited@Example.com " }));
    expect(await res.json()).toEqual({ allowed: true });
    res = await checkInvite(post("/api/auth/check-invite", { email: "stranger@example.com" }));
    expect(await res.json()).toEqual({ allowed: false });
  });

  it("only reads, and returns nothing beyond the boolean", async () => {
    state.allowed = ["invited@example.com"];
    const res = await checkInvite(post("/api/auth/check-invite", { email: "invited@example.com" }));
    expect(Object.keys(await res.json())).toEqual(["allowed"]);
    expect(state.calls.every((c: Call) => c.op === "select")).toBe(true);
  });

  it("rejects malformed input", async () => {
    for (const body of [{}, { email: null }, { email: "nope" }, "not json"]) {
      const res = await checkInvite(post("/api/auth/check-invite", body));
      expect(res.status).toBe(400);
    }
  });

  it("returns 500, not allowed:false, when the lookup errors", async () => {
    state.failWith = { message: "boom" };
    const res = await checkInvite(post("/api/auth/check-invite", { email: "a@example.com" }));
    expect(res.status).toBe(500);
  });

  it("rate limits repeated checks from one client", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await checkInvite(post("/api/auth/check-invite", { email: `u${i}@example.com` }, "203.0.113.10"));
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(10);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });
});
