/// <reference types="vitest" />
/// @vitest-environment node

import { describe, it, expect } from "vitest";
import { LOGIN_TABS, LOGIN_TABPANEL_ID, nextTab, tabDomId } from "./tabs";

/**
 * Unit tests for the login tab strip's keyboard model. This repo has no
 * jsdom/RTL (see CompanyDrawer.test.tsx), so the arrow-key behaviour is pinned
 * here as pure logic and the rendered ARIA wiring is checked in
 * page.tabs.test.tsx via renderToString.
 */
describe("login tab strip: nextTab", () => {
  it("moves forward on ArrowRight and backward on ArrowLeft", () => {
    expect(nextTab("sign-in", "ArrowRight")).toBe("request-access");
    expect(nextTab("request-access", "ArrowLeft")).toBe("sign-in");
  });

  it("wraps around at both ends", () => {
    expect(nextTab("request-access", "ArrowRight")).toBe("sign-in");
    expect(nextTab("sign-in", "ArrowLeft")).toBe("request-access");
  });

  it("jumps to the first tab on Home and the last on End", () => {
    expect(nextTab("request-access", "Home")).toBe(LOGIN_TABS[0]);
    expect(nextTab("sign-in", "End")).toBe(LOGIN_TABS[LOGIN_TABS.length - 1]);
  });

  it("ignores keys it does not handle", () => {
    for (const key of ["Enter", " ", "Tab", "ArrowUp", "ArrowDown", "a", "Escape"]) {
      expect(nextTab("sign-in", key)).toBeNull();
    }
  });

  it("exposes stable DOM ids for tab <-> panel relationships", () => {
    expect(tabDomId("sign-in")).toBe("tab-sign-in");
    expect(tabDomId("request-access")).toBe("tab-request-access");
    expect(LOGIN_TABPANEL_ID).toBe("auth-panel");
  });
});
