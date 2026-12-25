/// <reference types="vitest" />
// @vitest-environment jsdom
import { readFileSync } from "fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("@/components/HeaderAccount", () => ({ HeaderAccount: () => null }));

import PrivacyPage, { metadata as privacy } from "@/app/privacy/page";
import RefundsPage, { metadata as refunds } from "@/app/refunds/page";
import TermsPage, { metadata as terms } from "@/app/terms/page";
import { CONTACT_EMAIL } from "@/lib/contact";

afterEach(cleanup);

const PAGES = [
  ["/privacy", "Privacy policy", PrivacyPage, privacy],
  ["/terms", "Terms of service", TermsPage, terms],
  ["/refunds", "Refund policy", RefundsPage, refunds],
] as const;

describe("policy pages", () => {
  it.each(PAGES)("%s is complete, dated, unlisted, and says who to write to", (path, title, Page, metadata) => {
    const { container } = render(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(container.textContent).not.toMatch(/\[[a-z ]+\]/i);
    expect(container.textContent).toMatch(/Effective [A-Z][a-z]+ \d{1,2}, 20\d\d/);
    expect(screen.getAllByRole("link", { name: CONTACT_EMAIL })[0].getAttribute("href")).toBe(`mailto:${CONTACT_EMAIL}`);
    expect(metadata.robots).toEqual({ index: false, follow: false });
    const nav = within(screen.getByRole("navigation", { name: "Policies" }));
    expect(nav.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(PAGES.map(([p]) => p));
    expect(nav.getByRole("link", { current: "page" }).getAttribute("href")).toBe(path);
  });

  it("names the company that runs AST", () => {
    render(<PrivacyPage />);
    render(<TermsPage />);
    expect(screen.getAllByText(/Always Scheming LLC, a California company/)).toHaveLength(2);
  });

  it.each(["login", "set-password"])("are linked from %s, where people start an account", (step) => {
    const page = readFileSync(`src/app/auth/${step}/page.tsx`, "utf8");
    expect(page).toContain('href="/privacy"');
    expect(page).toContain('href="/terms"');
  });
});
