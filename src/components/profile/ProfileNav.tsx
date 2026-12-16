"use client";

import { useEffect, useState, type MouseEvent } from "react";

/**
 * /profile information architecture (spec §2 + wireframes §6a/§6b).
 *
 * One vertical page of grouped cards, same order on every viewport. Desktop
 * (lg+, ≥1024px) gets a sticky anchor rail; mobile gets a horizontal anchor
 * strip sticky under the site Header. Links only — no panes, no tabs, no
 * accordions — so section dependencies (Following → digest, relevance →
 * what you see) stay visible in a single scroll.
 *
 * The `id` values must match the `id` attributes of the page's sections
 * (`page.tsx`); the nav is a pure table of contents over them.
 */

export interface ProfileNavItem {
  /** DOM id of the section this anchor points at (no leading `#`). */
  id: string;
  /** Visible anchor label. */
  label: string;
}

export interface ProfileNavGroup {
  /** Group label rendered above the rail items (matches the card groups). */
  label: string;
  items: ProfileNavItem[];
}

export const PROFILE_NAV_GROUPS: ProfileNavGroup[] = [
  { label: "Account", items: [{ id: "basics", label: "Basics" }] },
  {
    label: "Coverage",
    items: [
      { id: "interests", label: "Interests" },
      { id: "segments", label: "Segments" },
      { id: "companies", label: "Companies" },
    ],
  },
  { label: "Notifications", items: [{ id: "digest", label: "Digest" }] },
  { label: "Display", items: [{ id: "display", label: "Ticker" }] },
  { label: "Plan", items: [{ id: "plan", label: "Plan & API" }] },
  { label: "Session", items: [{ id: "account", label: "Account" }] },
];

/** Flat, ordered list of every anchor — the mobile strip and scroll-spy use it. */
export const PROFILE_NAV_ITEMS: ProfileNavItem[] =
  PROFILE_NAV_GROUPS.flatMap((group) => group.items);

/** The section ids in page order; exported so tests can assert they match. */
export const PROFILE_SECTION_IDS: string[] = PROFILE_NAV_ITEMS.map(
  (item) => item.id
);

/**
 * Minimal structural view of the two DOM APIs the focus helper touches, so the
 * behaviour is unit-testable in the repo's node-only vitest environment (no
 * jsdom). A real `Document`/`HTMLElement` satisfies both.
 */
export interface FocusTargetLike {
  focus: (options?: FocusOptions) => void;
}
export interface FocusDocumentLike {
  getElementById: (id: string) => FocusTargetLike | null;
}

/**
 * Move keyboard focus to the section a rail anchor points at (a11y bug: the
 * page scrolled but focus stayed on `<body>`). `preventScroll` keeps the
 * browser's native anchor scroll — and therefore each section's `scroll-mt-28`
 * scroll-margin — in charge, so we don't add a second, competing scroll.
 *
 * Returns true when a target existed and was focused, so the caller can fall
 * back to the browser's default hash navigation when it did not.
 */
export function focusSection(
  id: string,
  doc: FocusDocumentLike | null = typeof document === "undefined"
    ? null
    : document
): boolean {
  const target = doc?.getElementById(id) ?? null;
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}

/**
 * Scroll-spy: reports the id of the topmost section currently in the viewport
 * band so the matching anchor can be highlighted. SSR/test-safe — it does
 * nothing when `IntersectionObserver` or `document` are unavailable.
 */
function useActiveSection(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  // Serialise the id list so the effect re-runs only if the set actually changes.
  const key = ids.join(",");

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }

    const sections = key
      .split(",")
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      // A band just below the sticky header; the topmost section inside it wins.
      { rootMargin: "-96px 0px -55% 0px", threshold: 0 }
    );

    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [key]);

  return active;
}

/**
 * Anchor navigation for /profile. Renders two things and is placed once, as
 * the first child of the page's `lg:flex` layout container:
 *   - the desktop rail (`hidden lg:block`, sticky, 200px) — a flex sibling of
 *     the content column; and
 *   - the mobile strip (`lg:hidden`, sticky under the Header) — a full-bleed
 *     row above the content on small viewports.
 */
export default function ProfileNav() {
  const active = useActiveSection(PROFILE_SECTION_IDS);

  // Move focus to the target section on activation. We do NOT preventDefault:
  // the native hash jump still runs after this handler, so the section's
  // scroll-margin and the URL hash keep working — we only add the focus move
  // the browser never did. Modified/middle clicks (new tab, …) are left alone.
  const handleAnchorClick = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    focusSection(id);
  };

  return (
    <>
      {/* Mobile: horizontal scroll strip of anchors, sticky under the Header. */}
      <nav
        aria-label="Profile sections"
        data-testid="profile-nav-strip"
        className="lg:hidden sticky top-12 sm:top-20 z-30 -mx-4 mb-6 border-b border-ast-border bg-ast-bg/95 backdrop-blur-sm"
      >
        <ul className="flex items-stretch gap-1 overflow-x-auto px-4 [mask-image:linear-gradient(to_right,black_85%,transparent)]">
          {PROFILE_NAV_ITEMS.map((item) => (
            <li key={item.id} className="shrink-0">
              <a
                href={`#${item.id}`}
                onClick={(event) => handleAnchorClick(event, item.id)}
                aria-current={active === item.id ? "true" : undefined}
                className={`inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-xs font-mono uppercase tracking-wider transition-colors ${
                  active === item.id
                    ? "border-ast-accent text-ast-accent"
                    : "border-transparent text-ast-muted hover:text-ast-text"
                }`}
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {/* Desktop (lg+): sticky anchor rail beside the content column. */}
      <nav
        aria-label="Profile sections"
        data-testid="profile-nav-rail"
        className="hidden lg:block sticky top-24 w-[200px] shrink-0 self-start"
      >
        <ul className="space-y-4">
          {PROFILE_NAV_GROUPS.map((group) => (
            <li key={group.label}>
              <p className="mb-2 text-[10px] font-mono uppercase tracking-wider text-ast-accent">
                {group.label}
              </p>
              <ul className="space-y-1">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <a
                      href={`#${item.id}`}
                      onClick={(event) => handleAnchorClick(event, item.id)}
                      aria-current={active === item.id ? "true" : undefined}
                      className={`block border-l-2 px-2 py-1 text-xs font-mono transition-colors ${
                        active === item.id
                          ? "border-ast-accent text-ast-accent"
                          : "border-transparent text-ast-muted hover:border-ast-border hover:text-ast-text"
                      }`}
                    >
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
