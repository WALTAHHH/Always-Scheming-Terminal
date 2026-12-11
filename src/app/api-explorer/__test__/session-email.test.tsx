import { describe, test, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import fs from "fs";
import path from "path";

// M9 / issue #106. The page is a Next App Router client component that renders
// Next's Link + useRouter and imports the Supabase browser client. Stub both so
// a node-environment render never touches a router or a real client.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  usePathname: () => "/api-explorer",
  useSearchParams: () => new URLSearchParams(),
}));

// Logged-out client (the render smoke test runs with no session).
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signOut: async () => {},
    },
  }),
}));

import {
  prefillRequestEmail,
  readSessionEmail,
} from "../session-email";
import ApiExplorerPage from "../page";

// ---------------------------------------------------------------------------
// The seeding logic itself (extracted so it is observable in a DOM-less env).
// ---------------------------------------------------------------------------

describe("prefillRequestEmail (M9 / #106)", () => {
  test("prefills from the session email when the field is empty", () => {
    expect(prefillRequestEmail("", "ada@example.com")).toBe("ada@example.com");
    expect(prefillRequestEmail("   ", "ada@example.com")).toBe("ada@example.com");
  });

  test("stays empty when there is no session (logged out keeps the placeholder)", () => {
    expect(prefillRequestEmail("", null)).toBe("");
    expect(prefillRequestEmail("", undefined)).toBe("");
    expect(prefillRequestEmail("", "")).toBe("");
    expect(prefillRequestEmail("   ", "   ")).toBe("");
  });

  test("never clobbers a value the user already typed", () => {
    expect(prefillRequestEmail("typed@foo.com", "ada@example.com")).toBe(
      "typed@foo.com"
    );
  });

  test("trims the session email before seeding", () => {
    expect(prefillRequestEmail("", "  ada@example.com  ")).toBe("ada@example.com");
  });
});

describe("readSessionEmail (M9 / #106)", () => {
  test("returns the signed-in user's email", async () => {
    const client = {
      auth: {
        getSession: async () => ({ data: { session: { user: { email: "ada@example.com" } } } }),
      },
    } as any;
    expect(await readSessionEmail(client)).toBe("ada@example.com");
  });

  test("returns null when logged out", async () => {
    const client = { auth: { getSession: async () => ({ data: { session: null } }) } } as any;
    expect(await readSessionEmail(client)).toBeNull();
  });

  test("returns null instead of throwing when the client fails", async () => {
    const client = {
      auth: {
        getSession: async () => {
          throw new Error("missing env");
        },
      },
    } as any;
    expect(await readSessionEmail(client)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Wiring: the page must actually seed the field from the session on mount, and
// must not seed anything for a logged-out visitor.
// ---------------------------------------------------------------------------

describe("ApiExplorerPage session prefill wiring (M9 / #106)", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../page.tsx"), "utf-8");

  test("memoises the auth client so the seed effect is stable", () => {
    expect(src).toContain("const supabase = useMemo(() => createAuthBrowserClient(), [])");
  });

  test("seeds requestEmail from the session exactly once, without clobbering edits", () => {
    expect(src).toContain("readSessionEmail(supabase)");
    expect(src).toContain(
      "setRequestEmail((prev) => prefillRequestEmail(prev, email))"
    );
  });

  test("the request-email input keeps its static placeholder for logged-out users", () => {
    expect(src).toContain('placeholder="your@email.com"');
    expect(src).toContain("setRequestEmail(e.target.value)");
  });

  test("renders without a session (logged-out smoke test)", () => {
    const html = renderToString(React.createElement(ApiExplorerPage));
    expect(html).toContain('placeholder="your@email.com"');
  });
});
