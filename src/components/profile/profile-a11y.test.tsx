import { describe, it, expect, vi } from "vitest";
import { renderToString } from "react-dom/server";

// The page renders Next's router + the Supabase browser client. Stub both so a
// node-environment render never touches a router or a real client.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
}));
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signOut: async () => {},
    },
  }),
}));

// Render the page in its fully-populated (error-banner) state so the h1, the
// anchor rail and every card section are actually in the markup — the skeleton
// branch would otherwise be the only thing we could assert on.
vi.mock("@/app/profile/load-state", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/profile/load-state")>();
  return { ...actual, getInitialLoadState: () => "error" as const };
});

import IdentityCard from "./IdentityCard";
import type { IdentityCardProps } from "./IdentityCard";
import NotificationsCard from "./NotificationsCard";
import type { SaveField } from "./useSaveField";
import type { AvatarIconId } from "@/lib/avatar-icons";
import ProfilePage from "@/app/profile/page";

/**
 * Axe regressions on /profile (audit/profile/q3/axe-*.json):
 *   - `label` (critical)          — read-only email input had no accessible name
 *   - `landmark-one-main`+`region` — no <main>; 20 nodes outside any landmark
 *   - `link-in-text-block` (serious) — hint link distinguished by colour only
 *
 * The repo's component tests render through `react-dom/server` (no jsdom /
 * RTL dependency), so the accessible-name checks resolve the explicit
 * `<label for>` → `<input id>` association — exactly what
 * `getByLabelText` matches — from the rendered markup.
 */

/** Text of the `<label for="inputId">` that names an input, or null. */
function accessibleNameFromLabel(html: string, inputId: string): string | null {
  const input = new RegExp(`<input[^>]*id="${inputId}"[^>]*>`).exec(html);
  if (!input) return null;
  const label = new RegExp(
    `<label[^>]*for="${inputId}"[^>]*>([\\s\\S]*?)</label>`
  ).exec(html);
  if (!label) return null;
  const text = label[1].replace(/<[^>]*>/g, "").replace(/&#x27;/g, "'").trim();
  return text.length > 0 ? text : null;
}

function renderIdentity(overrides: Partial<IdentityCardProps> = {}) {
  const base: Omit<IdentityCardProps, "displayName" | "status"> = {
    email: "tester@example.com",
    initials: "TE",
    avatar: saveField<AvatarIconId | null>(null),
    writesDisabled: false,
    onDisplayNameChange: () => {},
    onSave: () => {},
  };
  return renderToString(
    <IdentityCard displayName="tester" status="idle" {...base} {...overrides} />
  );
}

function saveField<T>(value: T): SaveField<T> {
  return {
    value,
    serverValue: value,
    status: "idle",
    error: null,
    dirty: false,
    canUndo: false,
    canRetry: false,
    faded: false,
    setValue: () => {},
    commit: () => {},
    undo: () => {},
    retry: () => {},
  };
}

describe("a11y — Identity card form fields have accessible names", () => {
  it("names the read-only email input (axe `label`, critical)", () => {
    const html = renderIdentity();
    // The field that axe flagged: bg-ast-bg/50 read-only email input.
    expect(html).toContain('bg-ast-bg/50');
    expect(accessibleNameFromLabel(html, "identity-email")).toBe("Email");
  });

  it("uses the shared terminal field-label style", () => {
    const html = renderIdentity();
    expect(html).toMatch(
      /<label[^>]*for="identity-email"[^>]*class="block text-\[10px\] font-mono uppercase tracking-wider text-ast-muted mb-1\.5"/
    );
  });

  it("also associates the display-name label instead of relying on placeholder", () => {
    const html = renderIdentity();
    expect(accessibleNameFromLabel(html, "identity-display-name")).toBe(
      "Display name"
    );
  });
});

describe("a11y — hint link inside a paragraph is always underlined", () => {
  const renderNotifications = (hasFollowing: boolean) =>
    renderToString(
      <NotificationsCard
        digest={saveField(false)}
        relevance={saveField(0.75)}
        hasFollowing={hasFollowing}
        writesDisabled={false}
      />
    );

  it("adds a permanent underline utility to the 'Companies you follow' link", () => {
    const html = renderNotifications(false);
    const anchor = /<a[^>]*href="#following"[^>]*>/.exec(html);
    expect(anchor).not.toBeNull();
    const classes = /class="([^"]*)"/.exec(anchor![0])![1].split(/\s+/);
    expect(classes).toContain("underline");
    // Not hover-only: the base class list carries the underline itself.
    expect(classes).not.toContain("hover:underline");
    // The rule colour comes from the theme accent token.
    expect(classes).toContain("decoration-ast-accent/60");
  });

  it("keeps the hint copy and its spacing intact", () => {
    const html = renderNotifications(false);
    // React delimits the explicit `{" "}` text node with a comment; the rendered
    // text is still "alerts. Companies you follow" with the space intact.
    expect(html).toMatch(
      /Hint: Follow at least one company to receive alerts\.(?:<!-- -->)?\s*<a[^>]*href="#following"/
    );
  });

  it("renders no hint link when the user already follows companies", () => {
    expect(renderNotifications(true)).not.toContain('href="#following"');
  });
});

describe("a11y — exactly one <main> landmark wrapping the profile content", () => {
  it("renders one <main id=\"main\"> and no content outside a landmark", () => {
    const html = renderToString(<ProfilePage />);
    const mains = html.match(/<main[\s>]/g) ?? [];
    expect(mains).toHaveLength(1);
    expect(html).toContain('<main id="main"');

    // The anchor rail (the only nav landmark) sits INSIDE <main>, so the h1,
    // the rail and every card section are contained by a landmark (axe
    // `region` was flagging 20 nodes outside one).
    const mainStart = html.indexOf('<main id="main"');
    const mainEnd = html.indexOf("</main>");
    const rail = html.indexOf('data-testid="profile-nav-rail"');
    expect(rail).toBeGreaterThan(mainStart);
    expect(rail).toBeLessThan(mainEnd);
  });
});