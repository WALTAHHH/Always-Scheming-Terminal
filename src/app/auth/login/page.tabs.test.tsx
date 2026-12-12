/// <reference types="vitest" />
/// @vitest-environment node

import { describe, it, expect, vi } from "vitest";
import React from "react";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";

// The page uses the App Router + a Supabase browser client at render time; stub
// both so it can be server-rendered in this repo's node-environment setup
// (no jsdom/RTL — see CompanyDrawer.test.tsx for the convention).
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({}),
}));

import LoginPage from "./page";

const source = readFileSync("src/app/auth/login/page.tsx", "utf-8");

describe("login page tab strip: ARIA roles", () => {
  const html = renderToString(React.createElement(LoginPage));

  it("renders the tab strip as a labelled tablist", () => {
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Sign in or request access"');
  });

  it("renders both tabs with role=tab and shared aria-controls", () => {
    const tabCount = (html.match(/role="tab"/g) || []).length;
    expect(tabCount).toBe(2);
    expect(html).toContain('id="tab-sign-in"');
    expect(html).toContain('id="tab-request-access"');
    expect((html.match(/aria-controls="auth-panel"/g) || []).length).toBe(2);
  });

  it("marks Sign In selected by default and grounds the panel on it", () => {
    // Exactly one tab is selected; the freshly-rendered page defaults to Sign In.
    expect((html.match(/aria-selected="true"/g) || []).length).toBe(1);
    expect(html).toMatch(/id="tab-sign-in"[^>]*aria-selected="true"/);
    expect(html).toMatch(/id="tab-request-access"[^>]*aria-selected="false"/);
    // The form panel is labelled by the active tab.
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('id="auth-panel"');
    expect(html).toMatch(/id="auth-panel"[^>]*aria-labelledby="tab-sign-in"/);
  });

  it("uses a roving tabindex: only the active tab is tabbable", () => {
    expect(html).toMatch(/id="tab-sign-in"[^>]*tabindex="0"/);
    expect(html).toMatch(/id="tab-request-access"[^>]*tabindex="-1"/);
  });

  it("wires the tablist keydown handler through the shared tab model", () => {
    // renderToString cannot dispatch events; pin the wiring at the source level.
    expect(source).toContain("onKeyDown={handleTabKeyDown}");
    expect(source).toContain("nextTab(isSignUp ? \"request-access\" : \"sign-in\", event.key)");
    expect(source).toContain("tabRefs.current[target]?.focus()");
    expect(source).toContain("event.preventDefault()");
  });
});
