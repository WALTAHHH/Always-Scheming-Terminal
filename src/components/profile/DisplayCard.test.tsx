// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import DisplayCard from "./DisplayCard";
import { TickerBar } from "../TickerBar";
import { TICKER_SPEED_KEY } from "@/lib/ticker-speed";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [] }))));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("DisplayCard ticker speed", () => {
  it("offers Off to Faster with Normal chosen by default", () => {
    render(<DisplayCard />);
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual(["Off", "Slow", "Normal", "Fast", "Faster"]);
    expect(screen.getByRole("radio", { name: "Normal" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radiogroup", { name: "Ticker speed" })).toBeTruthy();
  });

  it("saves the choice and the ticker on the same page follows at once", () => {
    render(
      <>
        <TickerBar />
        <DisplayCard />
      </>
    );
    const track = () => document.querySelector<HTMLElement>('[style*="max-content"]')!;
    expect(track().style.getPropertyValue("--ticker-scroll-duration")).toBe("72s");

    act(() => fireEvent.click(screen.getByRole("radio", { name: "Fast" })));
    expect(localStorage.getItem(TICKER_SPEED_KEY)).toBe("fast");
    expect(screen.getByRole("radio", { name: "Fast" }).getAttribute("aria-checked")).toBe("true");
    expect(track().style.getPropertyValue("--ticker-scroll-duration")).toBe("45s");

    act(() => fireEvent.click(screen.getByRole("radio", { name: "Off" })));
    expect(track().style.getPropertyValue("--ticker-scroll-duration")).toBe("");
    expect(track().className).not.toContain("animate-ticker-scroll");
  });

  it("reads a saved choice on load", () => {
    localStorage.setItem(TICKER_SPEED_KEY, "slow");
    render(<DisplayCard />);
    expect(screen.getByRole("radio", { name: "Slow" }).getAttribute("aria-checked")).toBe("true");
  });

  it("is one Tab stop and arrow keys change the speed", () => {
    render(<DisplayCard />);
    const tabbable = screen.getAllByRole("radio").filter((r) => r.tabIndex === 0);
    expect(tabbable.map((r) => r.textContent)).toEqual(["Normal"]);
    fireEvent.keyDown(screen.getByRole("radiogroup"), { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Fast" }).getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Fast");
    fireEvent.keyDown(screen.getByRole("radiogroup"), { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByRole("radiogroup"), { key: "ArrowLeft" });
    expect(localStorage.getItem(TICKER_SPEED_KEY)).toBe("slow");
  });
});
