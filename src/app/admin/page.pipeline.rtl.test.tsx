/// <reference types="vitest" />
// @vitest-environment jsdom

/**
 * Admin > Pipeline: the page shows before its numbers arrive, and a refresh or
 * a failed load never takes the page away.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));
vi.mock("@/components/HeaderAccount", () => ({ HeaderAccount: () => null }));
vi.mock("@/components/admin/EarningsDiffPreview", () => ({ default: () => null }));

import AdminPage from "./page";

const STATS = {
  articles: { total: 13319, tagged: 13000, taggedPct: 97.6 },
  tagsByDimension: [{ dimension: "company", count: 75 }, { dimension: "theme", count: 25 }],
  signals: { total: 119, byType: [{ signal_type: "layoffs", count: 23 }], lastCreatedAt: "2026-12-24T09:00:00Z" },
  importanceGate: { cleared: 0, clearedNoSignal: 0 },
  entityResolution: { total: 100, resolved: 75, resolvedPct: 75, topUnresolved: [] },
  articleTimeSeries: [{ date: "2026-12-24", count: 51 }],
  signalTimeSeries: [{ date: "2026-12-24", count: 6 }],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

let answer: (res: Response) => void;

beforeEach(() => {
  globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
    if (String(input) === "/api/admin/pipeline") return new Promise<Response>((resolve) => (answer = resolve));
    if (String(input) === "/api/user/preferences") return Promise.resolve(json({ profile: { role: "admin" } }));
    return Promise.resolve(json({}));
  }) as unknown as typeof fetch;
});
afterEach(cleanup);

describe("Admin pipeline tab", () => {
  it("shows the page while the numbers load, then fills them in", async () => {
    render(<AdminPage />);
    expect(screen.getByText("Total articles")).toBeInTheDocument();
    expect(screen.getByText("Total signals")).toBeInTheDocument();
    expect(screen.queryByText("13,319")).not.toBeInTheDocument();
    await act(async () => answer(json(STATS)));
    expect(screen.getByText("13,319")).toBeInTheDocument();
    expect(screen.getByText("75 (75.0%)")).toBeInTheDocument();
  });

  it("keeps the last numbers on screen during a refresh, and if it fails", async () => {
    render(<AdminPage />);
    await act(async () => answer(json(STATS)));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();
    expect(screen.getByText("13,319")).toBeInTheDocument();
    await act(async () => answer(json({}, 500)));
    expect(screen.getByRole("alert")).toHaveTextContent("The numbers below are from the last load.");
    expect(screen.getByText("13,319")).toBeInTheDocument();
  });

  it("says so when the first load fails, and can try again", async () => {
    render(<AdminPage />);
    await act(async () => answer(json({}, 500)));
    expect(screen.getByRole("alert")).toHaveTextContent("Press Refresh to try again.");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(async () => answer(json(STATS)));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("13,319")).toBeInTheDocument();
  });
});
