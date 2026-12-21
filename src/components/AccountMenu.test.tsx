// @vitest-environment jsdom

// The header keeps only Markets, Alerts and the avatar. Everything else lives
// in the avatar's menu (UX audit proposal 5).

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AccountMenu } from "./AccountMenu";
import { ThemeProvider } from "./ThemeProvider";

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.classList.remove("light", "dark");
});

function open(props: Partial<Parameters<typeof AccountMenu>[0]> = {}) {
  const onSignOut = vi.fn();
  render(
    <ThemeProvider>
      <AccountMenu initials="MA" displayName="Matt" email="m@example.com" isAdmin={false} onSignOut={onSignOut} {...props} />
    </ThemeProvider>
  );
  const button = screen.getByTestId("account-menu-button");
  fireEvent.click(button);
  return { button, onSignOut };
}

describe("AccountMenu", () => {
  it("opens a menu with settings, watchlist, theme, API, RSS and sign out", () => {
    const { button } = open();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByTestId("account-menu");
    for (const label of ["Settings", "My watchlist", "Dark mode", "Developers", "API explorer", "RSS feed", "Sign out"]) {
      expect(menu.textContent).toContain(label);
    }
    expect(menu.textContent).not.toContain("Admin");
    expect(screen.getByText("My watchlist").getAttribute("href")).toBe("/?watch=1");
    expect(screen.getByText("Settings").getAttribute("href")).toBe("/profile");
    expect(screen.getByText("Developers").getAttribute("href")).toBe("/developers");
  });

  it("shows the theme as a switch that flips and keeps the menu open", () => {
    open();
    const sw = screen.getByRole("switch", { name: "Dark mode" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(sw);
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(screen.getByTestId("account-menu")).toBeTruthy();
  });

  it("shows Admin only to admins", () => {
    open({ isAdmin: true });
    expect(screen.getByText("Admin").getAttribute("href")).toBe("/admin");
  });

  it("signs out and closes", () => {
    const { onSignOut } = open();
    fireEvent.click(screen.getByText("Sign out"));
    expect(onSignOut).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("account-menu")).toBeNull();
  });

  it("closes on Escape and returns focus to the avatar", () => {
    const { button } = open();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("account-menu")).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe("AccountMenu outside taps", () => {
  it("closes when the reader taps anywhere outside it", () => {
    open();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("account-menu")).toBeNull();
  });

  it("stays open for taps inside the menu", () => {
    open();
    fireEvent.pointerDown(screen.getByTestId("account-menu"));
    expect(screen.getByTestId("account-menu")).toBeTruthy();
  });

  it("tells the header when it opens, so the alerts list can close", () => {
    const onOpen = vi.fn();
    open({ onOpen });
    expect(onOpen).toHaveBeenCalledOnce();
  });
});

describe("Header top bar", () => {
  const header = readFileSync(path.resolve(__dirname, "Header.tsx"), "utf-8");
  it("no longer puts Sign out, Admin or RSS in the bar for signed-in users", () => {
    expect(header).not.toContain('title="Sign out"');
    expect(header).not.toContain("⚙ Admin");
    expect(header).not.toContain('href="/api/feed.xml"');
    expect(header).toContain("<AccountMenu");
  });
});
