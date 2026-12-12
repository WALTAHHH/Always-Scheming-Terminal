/// <reference types="vitest" />
// @vitest-environment jsdom

/**
 * Deterministic proof for card #202's gate FAIL cause.
 *
 * The gate (t_58284c5a) reported the login tab strip as inoperable in a browser
 * because `createAuthBrowserClient()` halts render when NEXT_PUBLIC_SUPABASE_* is
 * unset. This file shows that halt is caused by the *environment* (missing env
 * vars), not by the tab-strip change: the call site `const supabase =
 * createAuthBrowserClient();` is present verbatim on origin/main (see
 * `git show origin/main:src/app/auth/login/page.tsx`, line 41) and its position
 * is untouched by #202's diff. With the env vars present (as in a normal dev
 * server with `.env.local`) the page renders fine — the mocked-supabase RTL
 * suite (page.tabs.rtl.test.tsx) exercises the strip in that state.
 *
 * NOTE: this file deliberately does NOT mock `@/lib/supabase`, so it exercises
 * the real client factory.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

// Only the router is mocked; `@/lib/supabase` is intentionally left real.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));
vi.mock("next/image", () => ({
  default: () => <img alt="" />,
}));

import LoginPage from "./page";
import { createAuthBrowserClient } from "@/lib/supabase";

const URL_KEY = "NEXT_PUBLIC_SUPABASE_URL";
const ANON_KEY = "NEXT_PUBLIC_SUPABASE_ANON_KEY";

const savedUrl = process.env[URL_KEY];
const savedAnon = process.env[ANON_KEY];

function unsetEnv() {
  delete process.env[URL_KEY];
  delete process.env[ANON_KEY];
}

beforeEach(() => {
  unsetEnv();
  // React logs the render throw; silence it so the suite output stays clean.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (savedUrl === undefined) delete process.env[URL_KEY];
  else process.env[URL_KEY] = savedUrl;
  if (savedAnon === undefined) delete process.env[ANON_KEY];
  else process.env[ANON_KEY] = savedAnon;
});

describe("login page render with Supabase env unset (gate #202 root cause)", () => {
  it("createAuthBrowserClient() throws when the env vars are missing", () => {
    expect(() => createAuthBrowserClient()).toThrow(
      /URL and API key are required/,
    );
  });

  it("rendering the page halts (throws) — same call site as origin/main", () => {
    expect(() => render(<LoginPage />)).toThrow();
  });
});
