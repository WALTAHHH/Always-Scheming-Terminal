/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

const ph = vi.hoisted(() => ({
  init: vi.fn(),
  capture: vi.fn(),
  register: vi.fn(),
  identify: vi.fn(),
  reset: vi.fn(),
  setPersonProperties: vi.fn(),
}));
const auth = vi.hoisted(() => ({ change: null as null | ((event: string, session: unknown) => void), unsubscribe: vi.fn() }));

vi.mock("posthog-js", () => ({ default: ph }));
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      onAuthStateChange: (fn: (event: string, session: unknown) => void) => {
        auth.change = fn;
        return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
      },
    },
  }),
}));

/** PostHog arrives in its own file, a moment after the page. */
const loaded = () => act(async () => { await vi.waitFor(() => expect(ph.init).toHaveBeenCalled()); });

const stories = () => ph.capture.mock.calls.filter(([name]) => name === "story_opened");

async function load() {
  vi.resetModules();
  return {
    analytics: await import("./analytics"),
    Provider: (await import("@/components/PostHogProvider")).PostHogProvider,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false });
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("site analytics", () => {
  it("sends nothing without a key", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    const { analytics, Provider } = await load();
    analytics.track("company_opened", { company: "Roblox" });
    render(<Provider>x</Provider>);
    await new Promise((done) => setTimeout(done, 20));
    expect(ph.init).not.toHaveBeenCalled();
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it("holds events sent before PostHog starts, then sends each once", async () => {
    const { analytics, Provider } = await load();
    analytics.track("company_opened", { company: "Roblox" });
    analytics.markAdmin(true);
    expect(ph.capture).not.toHaveBeenCalled();
    render(<Provider>x</Provider>);
    expect(ph.capture).not.toHaveBeenCalled();
    await loaded();
    expect(ph.capture.mock.calls).toEqual([["company_opened", { company: "Roblox" }]]);
    expect(ph.setPersonProperties).toHaveBeenCalledWith({ is_admin: true });
    analytics.track("filter_applied", {});
    expect(ph.capture).toHaveBeenCalledTimes(2);
  });

  it("counts page moves and cleans addresses", async () => {
    const { Provider } = await load();
    render(<Provider>x</Provider>);
    await loaded();
    const options = ph.init.mock.calls[0][1];
    expect(options.capture_pageview).toBe("history_change");
    expect(options.before_send({ properties: { $current_url: "https://x.test/?code=abc" } })).toEqual({
      properties: { $current_url: "https://x.test/?code=removed" },
    });
  });

  it("ties events to an account when it signs in and lets go when it signs out", async () => {
    const { Provider } = await load();
    render(<Provider>x</Provider>);
    await loaded();
    auth.change!("INITIAL_SESSION", null);
    expect(ph.identify).not.toHaveBeenCalled();
    expect(ph.reset).not.toHaveBeenCalled();
    auth.change!("SIGNED_IN", { user: { id: "u1", email: "a@x.test" } });
    expect(ph.identify).toHaveBeenCalledWith("u1", { email: "a@x.test" });
    auth.change!("SIGNED_OUT", null);
    expect(ph.reset).toHaveBeenCalledTimes(1);
  });

  it("counts a story link on a click or a middle click, even when the card stops the click", async () => {
    const { Provider } = await load();
    const { getByText } = render(
      <Provider>
        <div onClick={(e) => e.stopPropagation()}>
          <a href="#s" data-story="feed" onClick={(e) => e.stopPropagation()}>
            <span>title</span>
            <button type="button">Roblox tag</button>
          </a>
          <a href="#o">other link</a>
        </div>
      </Provider>
    );
    // A click before PostHog has arrived is kept.
    fireEvent.click(getByText("title"));
    await loaded();
    expect(stories()).toEqual([["story_opened", { from: "feed" }]]);
    fireEvent(getByText("title"), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(stories()).toHaveLength(2);
    fireEvent(getByText("title"), new MouseEvent("auxclick", { bubbles: true, button: 2 }));
    fireEvent.click(getByText("Roblox tag"));
    fireEvent.click(getByText("other link"));
    expect(stories()).toHaveLength(2);
  });
});
