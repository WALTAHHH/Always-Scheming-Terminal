// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const nav = vi.hoisted(() => ({ query: "", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(nav.query),
  usePathname: () => "/",
}));

import { placeCard } from "./GuidedTour";
import { LAYOUT_STORAGE_KEY, LiveFeed, TOUR_DELAY_MS } from "./LiveFeed";
import { TOUR_SEEN_KEY } from "@/lib/tour";

const tour = () => screen.queryByTestId("guided-tour");
const press = (name: string) => act(() => void fireEvent.click(screen.getByRole("button", { name })));
const key = (k: string) => act(() => void fireEvent.keyDown(document.activeElement ?? document.body, { key: k }));

function visit(query = "", width = 1280) {
  nav.query = query;
  window.history.replaceState(null, "", query ? `/?${query}` : "/");
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  render(<LiveFeed initialItems={[]} initialHasMore={false} sources={[]} />);
  act(() => void vi.advanceTimersByTime(TOUR_DELAY_MS));
}

beforeEach(() => {
  vi.useFakeTimers();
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
  nav.push.mockClear();
  nav.replace.mockClear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("first-visit tour", () => {
  it("walks through feed, signals and ticker, then does not come back", () => {
    visit();
    expect(screen.getByRole("dialog", { name: "The feed" })).toBeTruthy();
    press("Next");
    expect(screen.getByRole("dialog", { name: "Signals" })).toBeTruthy();
    press("Next");
    expect(screen.getByRole("dialog", { name: "Ticker and Markets" })).toBeTruthy();
    press("Done");
    expect(tour()).toBeNull();
    expect(localStorage.getItem(TOUR_SEEN_KEY)).toBe("1");
    cleanup();
    visit();
    expect(tour()).toBeNull();
  });

  it("can be skipped from the first step, by button or Escape, for good", () => {
    visit();
    press("Skip tour");
    expect(tour()).toBeNull();
    expect(localStorage.getItem(TOUR_SEEN_KEY)).toBe("1");
    localStorage.clear();
    cleanup();
    visit();
    key("Escape");
    expect(tour()).toBeNull();
    expect(localStorage.getItem(TOUR_SEEN_KEY)).toBe("1");
  });

  it("opens Markets from the last step", () => {
    visit();
    press("Next");
    press("Next");
    press("Open Markets →");
    expect(nav.push).toHaveBeenCalledWith("/companies");
    expect(tour()).toBeNull();
  });

  it("waits when the link asks for something else", () => {
    visit("company=Roblox");
    expect(tour()).toBeNull();
    expect(localStorage.getItem(TOUR_SEEN_KEY)).toBeNull();
  });

  it("runs again from ?tour=1 after it was seen, and cleans the URL", () => {
    localStorage.setItem(TOUR_SEEN_KEY, "1");
    visit("tour=1&seg=Mobile");
    expect(tour()).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe("/?seg=Mobile");
    expect(nav.replace).not.toHaveBeenCalled(); // it would load the whole page again
  });

  it("shows a hidden column during the tour and hides it again after", () => {
    localStorage.setItem(LAYOUT_STORAGE_KEY, "feed");
    visit();
    expect(screen.getByTestId("signals-column")).toBeTruthy();
    press("Skip tour");
    expect(screen.queryByTestId("signals-column")).toBeNull();
    expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe("feed");
  });

  it("keeps keys from the page, moves with arrows and holds Tab inside", () => {
    const page = vi.fn();
    document.addEventListener("keydown", page);
    visit();
    expect(document.activeElement?.textContent).toBe("Next");
    key("ArrowRight");
    expect(screen.getByRole("dialog", { name: "Signals" })).toBeTruthy();
    key("ArrowLeft");
    expect(screen.getByRole("dialog", { name: "The feed" })).toBeTruthy();
    key("m");
    key("Tab");
    expect(document.activeElement?.textContent).toBe("Skip tour");
    key("Tab");
    expect(document.activeElement?.textContent).toBe("Next");
    document.removeEventListener("keydown", page);
    expect(page).not.toHaveBeenCalled();
  });

  it("steps through the tabs on phones and ends on Signals, or on Markets when asked", () => {
    const shown = () => (document.querySelector('[data-tour="panel"] > div') as HTMLElement).style.transform;
    visit("", 390);
    expect(shown()).toContain("-100%");
    press("Next");
    expect(shown()).toMatch(/-0%/);
    press("Next");
    expect(screen.getByRole("dialog", { name: "Markets" })).toBeTruthy();
    expect(shown()).toContain("-200%");
    press("Done");
    expect(shown()).toMatch(/-0%/);
    cleanup();
    localStorage.clear();
    visit("", 390);
    press("Next");
    press("Next");
    press("Open Markets →");
    expect(shown()).toContain("-200%");
    expect(nav.push).not.toHaveBeenCalled();
  });
});

describe("placeCard", () => {
  const card = { width: 340, height: 180 };
  const view = { width: 1440, height: 900 };
  it("sits beside a column, under a bar, and over the page when there is no room", () => {
    const col = { left: 0, top: 80, width: 720, height: 788 };
    expect(placeCard([col], card, view).left).toBe(736);
    expect(placeCard([{ ...col, left: 720 }], card, view).left).toBe(364);
    expect(placeCard([{ left: 0, top: 56, width: 1440, height: 24 }], card, view).top).toBe(96);
    expect(placeCard([{ left: 0, top: 48, width: 390, height: 760 }], card, { width: 390, height: 844 })).toEqual({ left: 25, top: 648 });
    expect(placeCard([], card, view)).toEqual({ left: 550, top: 360 });
  });
});
