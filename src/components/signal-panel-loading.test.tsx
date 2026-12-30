// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { SIGNAL_RETRY_DELAYS_MS, SignalPanel } from "./SignalPanel";

const NONE = "No signals extracted yet";
const signal = { id: "s1", signal_type: "earnings", summary: "Take-Two lifts guidance", investment_relevance_score: 0.7, companies: [], title: "", url: "https://example.com/1", published_at: null, created_at: null };
const ok = (signals: unknown[]) => async () => new Response(JSON.stringify({ signals }));
const dropped = async () => {
  throw new TypeError("network error");
};
let answers: Array<() => Promise<Response>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const [first, second] = SIGNAL_RETRY_DELAYS_MS;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn((url: string) =>
    String(url).startsWith("/api/v1/signals") ? answers.shift()!() : Promise.resolve(new Response("{}", { status: 404 }))
  ));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("SignalPanel while signals load", () => {
  it("says loading, not none, until the server answers", async () => {
    answers = [() => new Promise((r) => setTimeout(() => r(new Response(JSON.stringify({ signals: [] }))), 5_000))];
    render(<SignalPanel items={[]} />);
    await wait(4_000);
    expect(screen.getByRole("status", { name: "Loading signals" })).toBeTruthy();
    expect(screen.queryByText(NONE)).toBeNull();
    await wait(2_000);
    expect(screen.getByText(NONE)).toBeTruthy();
  });

  it("tries again after a dropped connection or an error answer", async () => {
    answers = [dropped, async () => new Response("{}", { status: 500 }), ok([signal])];
    render(<SignalPanel items={[]} />);
    await wait(first + second);
    expect(screen.getByText("Take-Two lifts guidance")).toBeTruthy();
  });

  it("says it failed after three tries, and Try again loads them", async () => {
    answers = [dropped, dropped, dropped, ok([signal])];
    render(<SignalPanel items={[]} />);
    await wait(first + second);
    expect(screen.queryByText(NONE)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await wait(0);
    expect(screen.getByText("Take-Two lifts guidance")).toBeTruthy();
  });
});
