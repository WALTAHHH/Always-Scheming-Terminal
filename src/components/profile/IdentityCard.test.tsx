import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import IdentityCard from "./IdentityCard";
import type { IdentityCardProps } from "./IdentityCard";

const base: Omit<IdentityCardProps, "displayName" | "status"> = {
  email: "tester@example.com",
  initials: "TE",
  avatar: {
    value: null, serverValue: null, status: "idle", error: null, dirty: false,
    canUndo: false, canRetry: false, faded: false,
    setValue: () => {}, commit: () => {}, undo: () => {}, retry: () => {},
  },
  writesDisabled: false,
  onDisplayNameChange: () => {},
  onSave: () => {},
};

function render(overrides: Partial<IdentityCardProps> = {}) {
  return renderToString(
    <IdentityCard displayName="" status="idle" {...base} {...overrides} />
  );
}

describe("IdentityCard — F4 display-name validation + feedback", () => {
  it("keeps the explicit Save button", () => {
    expect(render({ displayName: "Ada" })).toContain("Save");
  });

  it("shows an inline error and disables Save for an empty dirty value", () => {
    const html = render({ displayName: "   ", dirty: true });
    expect(html).toContain("Enter a display name.");
    expect(html).toContain('data-testid="display-name-error"');
    expect(html).toContain('aria-invalid="true"');
    // The Save button is disabled while the value is invalid.
    expect(html).toMatch(/<button[^>]*disabled=""/);
  });

  it("surfaces the length rule for an over-long value", () => {
    const html = render({ displayName: "a".repeat(41), dirty: true });
    expect(html).toContain("40 characters or fewer");
  });

  it("does not nag about a pristine empty field before any edit", () => {
    const html = render({ displayName: "", dirty: false });
    expect(html).not.toContain("Enter a display name.");
  });

  it("renders the Saving… status while a write is in flight", () => {
    expect(render({ displayName: "Ada", status: "saving" })).toContain("Saving…");
  });

  it("renders ✓ Saved on success", () => {
    const html = render({ displayName: "Ada", status: "saved" });
    expect(html).toContain("✓ Saved");
    expect(html).toContain('data-state="saved"');
  });

  it("renders Couldn't save + Retry on failure", () => {
    const html = render({
      displayName: "Ada",
      status: "error",
      error: "Display name must be 40 characters or fewer.",
      dirty: true,
    });
    expect(html).toMatch(/Couldn(?:&#x27;|')t save/);
    expect(html).toContain('data-testid="save-status-retry"');
  });

  it("keeps the email field read-only", () => {
    const html = render({ displayName: "Ada" });
    expect(html.toLowerCase()).toContain("readonly");
  });
});
