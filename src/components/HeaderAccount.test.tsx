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
import { announceProfile } from "./useAccount";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ profile: { role: "admin", display_name: "Sam" } }))
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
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

describe("The avatar while the profile loads", () => {
  const signIn = (id: string) =>
    getSession.mockResolvedValue({ data: { session: { user: { id, email: "x@example.com" } } } });
  const answer = (profile: object) => vi.fn(async () => Response.json({ profile }));
  const pending = () => vi.fn(() => new Promise<Response>(() => {}));
  const avatar = async () => {
    const button = await screen.findByTestId("account-menu-button");
    return button.querySelector("[data-avatar-icon]")?.getAttribute("data-avatar-icon") ?? button.textContent;
  };
  const visitOnce = async () => {
    signIn("u1");
    vi.stubGlobal("fetch", answer({ display_name: "Sam", avatar_url: "icon:rocket" }));
    render(<HeaderAccount />);
    await waitFor(async () => expect(await avatar()).toBe("rocket"));
  };

  it("is a blank circle on a first visit, not initials", async () => {
    signIn("u1");
    vi.stubGlobal("fetch", pending());
    render(<HeaderAccount />);
    expect(await avatar()).toBe("");
  });

  it("is the picked icon at once on the next page", async () => {
    await visitOnce();
    cleanup();
    vi.stubGlobal("fetch", pending());
    render(<HeaderAccount />);
    expect(await avatar()).toBe("rocket");
  });

  it("is never another account's", async () => {
    await visitOnce();
    cleanup();
    signIn("u2");
    vi.stubGlobal("fetch", pending());
    render(<HeaderAccount />);
    expect(await avatar()).toBe("");
  });

  it("is forgotten on sign-out", async () => {
    await visitOnce();
    fireEvent.click(screen.getByTestId("account-menu-button"));
    fireEvent.click(screen.getByText("Sign out"));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(localStorage.getItem("ast-account-profile")).toBeNull();
  });

  it("falls back to the email's initials when the profile does not load", async () => {
    signIn("u1");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 500 })));
    render(<HeaderAccount />);
    await waitFor(async () => expect(await avatar()).toBe("X@"));
  });

  it("keeps a pick saved before the first answer arrives", async () => {
    signIn("u1");
    let reply = (_: Response) => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (reply = r))));
    render(<HeaderAccount />);
    await avatar();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    announceProfile({ avatarIcon: "star" });
    reply(Response.json({ profile: { display_name: "Sam", avatar_url: null } }));
    await waitFor(async () => expect(await avatar()).toBe("star"));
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
    expect(readFileSync(path.join(app, page), "utf-8")).toMatch(/<(Header|HeaderAccount)( page="[^"]+")? \/>|<LegalPage /);
  });
  it("in the frame the policy pages share", () => {
    expect(readFileSync(path.join(app, "../components/LegalPage.tsx"), "utf-8")).toContain("<HeaderAccount />");
  });
});
