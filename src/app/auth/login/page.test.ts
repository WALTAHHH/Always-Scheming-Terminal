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
  it("invite-code hint tells the user where to get a code (A7)", () => {
    // The hint under the Invite Code field must answer "where do I get one?"
    // with the same contact the post-submit error path uses. It sits on the
    // Request access tab, so it must not send the user to that same tab.
    expect(source).toContain("No code yet? Email matt@always-scheming.com to ask for one.");
    expect(source).not.toContain("Request one on the Request access tab");
    expect(source).not.toContain("Private beta — invite required");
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
    expect(source).toContain(
      "This email is not on the beta invite list. Request access at matt@always-scheming.com"
    );
  });
});
