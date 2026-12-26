// @vitest-environment jsdom

// The avatar menu is on every page a signed-in reader uses, not only the ones
// with the full header.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { getSession, signOut, push } = vi.hoisted(() => ({
  getSession: vi.fn(),
  signOut: vi.fn(async () => ({})),
  push: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({ auth: { getSession, signOut } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

import { HeaderAccount } from "./HeaderAccount";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ profile: { role: "admin", display_name: "Sam" } }))
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("HeaderAccount", () => {
  it("shows the avatar menu to a signed-in reader, with Admin for admins", async () => {
    getSession.mockResolvedValue({ data: { session: { user: { email: "x@example.com" } } } });
    render(<HeaderAccount />);
    await waitFor(() => expect(screen.getByTestId("account-menu-button").textContent).toBe("SA"));
    fireEvent.click(screen.getByTestId("account-menu-button"));
    expect(screen.getByTestId("account-menu").textContent).toContain("x@example.com");
    expect(screen.getByText("Admin")).toBeTruthy();
    expect(screen.queryByText("Sign in")).toBeNull();
  });

  it("signs out and goes to the sign-in page", async () => {
    getSession.mockResolvedValue({ data: { session: { user: { email: "x@example.com" } } } });
    render(<HeaderAccount />);
    fireEvent.click(await screen.findByTestId("account-menu-button"));
    fireEvent.click(screen.getByText("Sign out"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/auth/login"));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("shows a theme switch and Sign in to a signed-out visitor, and only after the session check", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    render(<HeaderAccount />);
    expect(screen.queryByText("Sign in")).toBeNull();
    expect((await screen.findByText("Sign in")).getAttribute("href")).toBe("/auth/login");
    expect(await screen.findByLabelText("Switch to light mode")).toBeTruthy();
    expect(screen.queryByTestId("account-menu-button")).toBeNull();
  });
});

describe("Every page has the account menu", () => {
  // Sign-in steps, where an account menu would lead people away.
  const WITHOUT = ["auth/login/page.tsx", "auth/set-password/page.tsx", "connect/page.tsx"];
  const app = path.resolve(__dirname, "../app");
  const pages = readdirSync(app, { recursive: true })
    .map((f) => String(f).split(path.sep).join("/"))
    .filter((f) => /(^|\/)page\.tsx$/.test(f) && !WITHOUT.includes(f));

  it("finds the pages", () => expect(pages.length).toBeGreaterThanOrEqual(7));
  it.each(pages)("%s", (page) => {
    expect(readFileSync(path.join(app, page), "utf-8")).toMatch(/<(Header|HeaderAccount) \/>|<LegalPage /);
  });
  it("in the frame the policy pages share", () => {
    expect(readFileSync(path.join(app, "../components/LegalPage.tsx"), "utf-8")).toContain("<HeaderAccount />");
  });
});
