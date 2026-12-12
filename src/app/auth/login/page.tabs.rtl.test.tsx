/// <reference types="vitest" />
// @vitest-environment jsdom

/**
 * Real-DOM (React Testing Library) coverage for the login page's Sign In /
 * Request access tab strip (WAI-ARIA Tabs pattern, card #202).
 *
 * The repo's default vitest environment is `node`; this file opts into jsdom so
 * it can actually dispatch clicks / keydowns and assert focus movement — the
 * behaviours the earlier gate flagged as inoperable. `renderToString` (the
 * convention elsewhere) cannot exercise events, so RTL is used here on purpose.
 *
 * The Supabase browser client and `next/navigation` are mocked exactly like the
 * other login tests: the page calls `createAuthBrowserClient()` during render,
 * and with no NEXT_PUBLIC_SUPABASE_* env it throws (see the companion
 * page.render-env.test.tsx). Mocking keeps these tests about the tab strip.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({}),
}));

// next/image renders an <img> in jsdom; stub it to avoid optimizer internals.
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt, width, height } = props as {
      src: string;
      alt: string;
      width: number;
      height: number;
    };
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} width={width} height={height} />;
  },
}));

import LoginPage from "./page";
import { LOGIN_TABPANEL_ID, tabDomId } from "./tabs";

afterEach(cleanup);

function renderPage() {
  const utils = render(<LoginPage />);
  const tablist = utils.getByRole("tablist");
  const tabs = within(tablist).getAllByRole("tab");
  return { ...utils, tablist, tabs };
}

describe("login tab strip (RTL): roles & structure", () => {
  it("renders a labelled tablist containing exactly two tabs", () => {
    const { tablist, tabs } = renderPage();
    expect(tablist).toHaveAttribute("aria-label", "Sign in or request access");
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveAccessibleName("Sign In");
    expect(tabs[1]).toHaveAccessibleName("Request access");
  });

  it("exposes the form as a tabpanel controlled by both tabs", () => {
    const { tabs, getByRole } = renderPage();
    const panel = getByRole("tabpanel");
    expect(panel).toHaveAttribute("id", LOGIN_TABPANEL_ID);
    for (const tab of tabs) {
      expect(tab).toHaveAttribute("aria-controls", LOGIN_TABPANEL_ID);
    }
  });

  it("defaults to Sign In: selected + roving tabindex, panel labelled by it", () => {
    const { tabs, getByRole } = renderPage();
    const [signIn, requestAccess] = tabs;
    expect(signIn).toHaveAttribute("id", tabDomId("sign-in"));
    expect(signIn).toHaveAttribute("aria-selected", "true");
    expect(signIn).toHaveAttribute("tabindex", "0");
    expect(requestAccess).toHaveAttribute("aria-selected", "false");
    expect(requestAccess).toHaveAttribute("tabindex", "-1");
    expect(getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      tabDomId("sign-in"),
    );
  });
});

describe("login tab strip (RTL): selection follows clicks", () => {
  it("clicking Request access moves selection and re-labels the panel", () => {
    const { tabs, getByRole } = renderPage();
    const [signIn, requestAccess] = tabs;

    fireEvent.click(requestAccess);

    expect(requestAccess).toHaveAttribute("aria-selected", "true");
    expect(requestAccess).toHaveAttribute("tabindex", "0");
    expect(signIn).toHaveAttribute("aria-selected", "false");
    expect(signIn).toHaveAttribute("tabindex", "-1");
    expect(getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      tabDomId("request-access"),
    );
  });

  it("clicking back to Sign In restores the initial selection", () => {
    const { tabs, getByRole } = renderPage();
    const [signIn, requestAccess] = tabs;

    fireEvent.click(requestAccess);
    fireEvent.click(signIn);

    expect(signIn).toHaveAttribute("aria-selected", "true");
    expect(requestAccess).toHaveAttribute("aria-selected", "false");
    expect(getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      tabDomId("sign-in"),
    );
  });
});

describe("login tab strip (RTL): keyboard navigation (automatic activation)", () => {
  it("ArrowRight selects and focuses the next tab (wrapping)", () => {
    const { tablist, tabs } = renderPage();
    const [signIn, requestAccess] = tabs;

    signIn.focus();
    fireEvent.keyDown(tablist, { key: "ArrowRight" });

    expect(requestAccess).toHaveAttribute("aria-selected", "true");
    expect(requestAccess).toHaveFocus();

    // Wraps forward from the last tab back to the first.
    fireEvent.keyDown(tablist, { key: "ArrowRight" });
    expect(signIn).toHaveAttribute("aria-selected", "true");
    expect(signIn).toHaveFocus();
  });

  it("ArrowLeft selects and focuses the previous tab (wrapping)", () => {
    const { tablist, tabs } = renderPage();
    const [signIn, requestAccess] = tabs;

    // From the default (sign-in), ArrowLeft wraps to the last tab.
    signIn.focus();
    fireEvent.keyDown(tablist, { key: "ArrowLeft" });
    expect(requestAccess).toHaveAttribute("aria-selected", "true");
    expect(requestAccess).toHaveFocus();

    fireEvent.keyDown(tablist, { key: "ArrowLeft" });
    expect(signIn).toHaveAttribute("aria-selected", "true");
    expect(signIn).toHaveFocus();
  });

  it("Home jumps to the first tab and End to the last", () => {
    const { tablist, tabs } = renderPage();
    const [signIn, requestAccess] = tabs;

    fireEvent.click(requestAccess); // move to the last tab
    fireEvent.keyDown(tablist, { key: "Home" });
    expect(signIn).toHaveAttribute("aria-selected", "true");
    expect(signIn).toHaveFocus();

    fireEvent.keyDown(tablist, { key: "End" });
    expect(requestAccess).toHaveAttribute("aria-selected", "true");
    expect(requestAccess).toHaveFocus();
  });

  it("leaves unrelated keys to the browser (selection unchanged)", () => {
    const { tablist, tabs } = renderPage();
    const [signIn, requestAccess] = tabs;

    signIn.focus();
    for (const key of ["ArrowUp", "ArrowDown", "Enter", "Tab", "a"]) {
      fireEvent.keyDown(tablist, { key });
    }

    expect(signIn).toHaveAttribute("aria-selected", "true");
    expect(requestAccess).toHaveAttribute("aria-selected", "false");
  });
});
