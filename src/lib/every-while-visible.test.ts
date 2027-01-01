// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { everyWhileVisible } from "./every-while-visible";

let hidden = false;
const show = (visible: boolean) => {
  hidden = !visible;
  document.dispatchEvent(new Event("visibilitychange"));
};
let stop: (() => void) | undefined;

beforeEach(() => {
  hidden = false;
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});
afterEach(() => {
  stop?.();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("everyWhileVisible", () => {
  it("repeats while the tab is on screen", () => {
    const fn = vi.fn();
    stop = everyWhileVisible(fn, 1000);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("does nothing while hidden, then runs once on return and carries on", () => {
    const fn = vi.fn();
    stop = everyWhileVisible(fn, 1000);
    show(false);
    vi.advanceTimersByTime(60_000);
    expect(fn).not.toHaveBeenCalled();
    show(true);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does not run early when the reader comes back quickly", () => {
    const fn = vi.fn();
    stop = everyWhileVisible(fn, 1000);
    show(false);
    vi.advanceTimersByTime(400);
    show(true);
    expect(fn).not.toHaveBeenCalled();
  });

  it("with immediate, runs at the start, or on first showing for a tab opened in the background", () => {
    const fn = vi.fn();
    stop = everyWhileVisible(fn, 1000, { immediate: true });
    expect(fn).toHaveBeenCalledTimes(1);
    stop();
    hidden = true;
    const later = vi.fn();
    stop = everyWhileVisible(later, 1000, { immediate: true });
    expect(later).not.toHaveBeenCalled();
    show(true);
    expect(later).toHaveBeenCalledTimes(1);
  });

  it("stops for good after clean-up", () => {
    const fn = vi.fn();
    everyWhileVisible(fn, 1000)();
    vi.advanceTimersByTime(5000);
    show(false);
    show(true);
    expect(fn).not.toHaveBeenCalled();
  });
});
