/// <reference types="vitest" />
/// @vitest-environment node

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";

/**
 * Source-assertion tests (no jsdom/RTL in this repo — see CompanyDrawer.test.tsx)
 * pinning the post-login redirect contract: the login page must honour the
 * middleware's `?next=` deep link (e.g. the weekly digest's `/?company=<name>`)
 * and guard it against open redirection.
 */
const source = readFileSync("src/app/auth/login/page.tsx", "utf-8");
const panel = readFileSync("src/app/auth/login/RequestAccessPanel.tsx", "utf-8");

describe("login page redirect-after-login", () => {
  it("navigates to the (validated) next target instead of hard-coding the feed", () => {
    expect(source).toContain("router.push(postLoginRedirect())");
    expect(source).not.toContain('router.push("/")');
  });

  it("reads the next param from the current URL", () => {
    expect(source).toContain('new URLSearchParams(window.location.search).get("next")');
  });

  it("delegates open-redirect validation to the shared safe-redirect guard", () => {
    // The guard itself is unit-tested in src/lib/safe-redirect.test.ts; here we
    // just pin that the login page routes `next` through it rather than trusting
    // the raw value.
    expect(source).toContain(
      'import { safeRedirectTarget } from "@/lib/safe-redirect"'
    );
    expect(source).toContain("return safeRedirectTarget(next);");
  });
});

describe("login page invite copy (A7/A8)", () => {
  it("Request access tab names where else to ask for an invite (A7)", () => {
    // The tab offers a request form, with the contact address as a fallback.
    // It must not send the user to the Request access tab they are already on.
    expect(panel).toContain('export const CONTACT_EMAIL = "matt@always-scheming.com"');
    expect(panel).toContain("Or email {CONTACT_EMAIL}.");
    expect(panel).not.toContain("Request one on the Request access tab");
    expect(panel).not.toContain("Private beta — invite required");
  });

  it("footer points each tab at the other one, never at itself (A8)", () => {
    expect(source).toContain(
      "Private beta · Invite only — no account? Use the Request access tab above."
    );
    expect(source).toContain(
      "Private beta · Invite only. Already have an account? Use the Sign In tab."
    );
    expect(source).not.toContain("no code? Request access above.");
  });

  it("error path still names the Request access fallback contact", () => {
    expect(panel).toContain(
      "This email is not on the beta invite list. Use the address your invite was sent to, or request access at ${CONTACT_EMAIL}"
    );
  });
});
