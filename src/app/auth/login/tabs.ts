/**
 * ARIA tabs keyboard model for the login page's Sign In / Request access strip
 * (WAI-ARIA Tabs pattern with automatic activation).
 *
 * Kept free of React/DOM so the key handling can be exercised in this repo's
 * node-environment vitest setup — the project deliberately has no jsdom/RTL
 * (see `src/app/auth/login/page.test.ts` and `CompanyDrawer.test.tsx`).
 */

/** Tab values in visual order (left → right). */
export const LOGIN_TABS = ["sign-in", "request-access"] as const;

export type LoginTab = (typeof LOGIN_TABS)[number];

/** The shared id of the single panel the tabs control. */
export const LOGIN_TABPANEL_ID = "auth-panel";

/** DOM id of the tab button for a given tab value. */
export function tabDomId(tab: LoginTab): string {
  return `tab-${tab}`;
}

/**
 * Resolve the tab that should become active after a keydown on the tab strip.
 * Returns `null` for keys the strip does not handle (so the caller can let the
 * browser keep its default behaviour). Arrow keys wrap around; Home/End jump to
 * the first/last tab.
 */
export function nextTab(current: LoginTab, key: string): LoginTab | null {
  const count = LOGIN_TABS.length;
  const index = LOGIN_TABS.indexOf(current);
  switch (key) {
    case "ArrowRight":
      return LOGIN_TABS[(index + 1) % count];
    case "ArrowLeft":
      return LOGIN_TABS[(index - 1 + count) % count];
    case "Home":
      return LOGIN_TABS[0];
    case "End":
      return LOGIN_TABS[count - 1];
    default:
      return null;
  }
}
