// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));

import { LiveFeed, LAYOUT_STORAGE_KEY } from "./LiveFeed";
import { PANEL_SIDE_KEY } from "@/lib/panel-side";

// The two desktop columns, found by their contents.
const feedColumn = () => screen.queryByTestId("feed-column");
const signalsColumn = () => screen.queryByTestId("signals-column");

beforeEach(() => {
  Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("null", { status: 200 })));
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function renderFeed() {
  return render(<LiveFeed initialItems={[]} initialHasMore={false} sources={[]} />);
}

describe("arranging the desktop feed and signals", () => {
  it("puts the feed on the left by default", () => {
    renderFeed();
    expect(feedColumn()!.style.order).toBe("0");
    expect(signalsColumn()!.style.order).toBe("2");
    expect(screen.getByTitle("Open filters")).toBeTruthy();
    expect(screen.getByTitle("Toggle filters")).toBeTruthy();
  });

  it("Swap moves signals to the left, remembers it, and swaps back", () => {
    renderFeed();
    act(() => fireEvent.click(screen.getByLabelText("Swap sides with the feed")));
    expect(localStorage.getItem(PANEL_SIDE_KEY)).toBe("signals-left");
    expect(signalsColumn()!.style.order).toBe("0");
    expect(feedColumn()!.style.order).toBe("2");
    expect(screen.getByLabelText("Hide signals").textContent).toBe("⇤ Hide");
    // The filter drawer's left-edge tab would cover signals, so it goes;
    // the feed toolbar's Filter button stays.
    expect(screen.queryByTitle("Open filters")).toBeNull();
    expect(screen.queryByTitle("Toggle filters")).toBeNull();
    expect(screen.getByTestId("feed-filter-button")).toBeTruthy();

    act(() => fireEvent.click(screen.getByLabelText("Swap sides with the feed")));
    expect(localStorage.getItem(PANEL_SIDE_KEY)).toBe("feed-left");
    expect(feedColumn()!.style.order).toBe("0");
  });

  it("reads a saved side on load", () => {
    localStorage.setItem(PANEL_SIDE_KEY, "signals-left");
    renderFeed();
    expect(signalsColumn()!.style.order).toBe("0");
  });

  it("Hide feed leaves signals full width with a Show feed tab, and it comes back", () => {
    renderFeed();
    act(() => fireEvent.click(screen.getByLabelText("Hide feed")));
    expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe("signals");
    expect(feedColumn()).toBeNull();
    expect(signalsColumn()!.style.width).toBe("100%");
    // Signals cannot be hidden too, and Swap has nothing to swap with.
    expect(screen.queryByLabelText("Hide signals")).toBeNull();
    expect(screen.queryByLabelText("Swap sides with the feed")).toBeNull();

    act(() => fireEvent.click(screen.getByLabelText("Show feed")));
    expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe("split");
    expect(feedColumn()).not.toBeNull();
  });

  it("the hidden column's tab sits on that column's side", () => {
    localStorage.setItem(PANEL_SIDE_KEY, "signals-left");
    renderFeed();
    act(() => fireEvent.click(screen.getByLabelText("Hide signals")));
    const tab = screen.getByLabelText("Show signals");
    expect(tab.style.order).toBe("-1");
    expect(tab.textContent).toBe("Signals ⇥");
    expect(signalsColumn()).toBeNull();
    expect(screen.queryByTestId("feed-hide-button")).toBeNull();
    expect(feedColumn()!.style.width).toBe("100%");
  });
});
