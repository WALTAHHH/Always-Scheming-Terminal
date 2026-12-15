/// <reference types="vitest" />
// @vitest-environment jsdom

/**
 * The Create key button must work without typing a name: a blank name falls
 * back to a dated default instead of leaving the button disabled.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ApiKeysCard, { defaultKeyName } from "./ApiKeysCard";

function mockFetch() {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (init?.method === "POST") {
      return new Response(JSON.stringify({ key: "ast_test_key" }), { status: 201 });
    }
    return new Response(JSON.stringify({ keys: [], max_active: 3 }), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ApiKeysCard create", () => {
  it("names the default key after the date", () => {
    expect(defaultKeyName(new Date("2026-12-15T04:00:00Z"))).toBe("API key 2026-12-15");
  });

  it("enables Create with an empty name and sends the default name", async () => {
    const calls = mockFetch();
    render(<ApiKeysCard />);
    await screen.findByText("No keys yet.");

    const button = screen.getByRole("button", { name: "Create key" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    fireEvent.click(button);
    await screen.findByTestId("new-api-key");

    const post = calls.find((c) => c.init?.method === "POST");
    expect(post).toBeDefined();
    expect(JSON.parse(String(post!.init!.body))).toEqual({ name: defaultKeyName() });
  });

  it("sends the typed name when there is one", async () => {
    const calls = mockFetch();
    render(<ApiKeysCard />);
    await screen.findByText("No keys yet.");

    fireEvent.change(screen.getByLabelText(/Key name/), { target: { value: "  Claude Code  " } });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "POST")).toBe(true));

    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init!.body))).toEqual({ name: "Claude Code" });
  });
});
