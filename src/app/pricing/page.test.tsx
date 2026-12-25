/// <reference types="vitest" />
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const getSession = vi.fn();
vi.mock("@/lib/supabase", async (original) => ({
  ...(await original<typeof import("@/lib/supabase")>()),
  createAuthBrowserClient: () => ({ auth: { getSession } }),
}));
vi.mock("@/components/HeaderAccount", () => ({ HeaderAccount: () => null }));

import { SELF_SERVE_RATE_LIMIT_RPM } from "@/lib/api-keys";
import { BRIEFS_PER_DAY } from "@/lib/api-limits";
import { FORMSPREE_ENDPOINT } from "@/lib/feedback";
import PricingPage, { metadata } from "./page";

const fetchMock = vi.fn();
const plan = (name: string) => within(screen.getByRole("region", { name }));

beforeEach(() => {
  getSession.mockResolvedValue({ data: { session: { user: { email: "reader@example.com" } } } });
  fetchMock.mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", fetchMock);
  render(<PricingPage />);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("/pricing", () => {
  it("reads as final, and stays out of search engines", () => {
    expect(document.body.textContent).not.toMatch(/not on sale|not yet|until then|coming soon|so far/i);
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("sends readers from the example questions to the API explorer", () => {
    const ask = within(screen.getByRole("region", { name: "What you can ask it" }));
    expect(ask.getByRole("link", { name: "API explorer" }).getAttribute("href")).toBe("/api-explorer");
  });

  it("shows monthly prices, then yearly ones", () => {
    expect(plan("Pro").getByText("$29")).toBeTruthy();
    expect(plan("API").getByText("$149")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Yearly/ }));
    expect(plan("Pro").getByText("$290")).toBeTruthy();
    expect(plan("API").getByText("$1,490")).toBeTruthy();
  });

  it("gives Pro the limits the code enforces", () => {
    expect(plan("Pro").getByText(`${BRIEFS_PER_DAY} cited briefs a day`)).toBeTruthy();
    expect(plan("Pro").getByText(`${SELF_SERVE_RATE_LIMIT_RPM} requests a minute`)).toBeTruthy();
  });

  it("gives Free one earnings change per report", () => {
    const row = screen.getByRole("row", { name: /Earnings changes/ });
    expect(within(row).getAllByRole("cell").map((c) => c.textContent)).toEqual(["One per report", "All", "All"]);
  });

  it("caps Free at 100 requests a day, and no paid plan", () => {
    expect(plan("Free").getByText("3 briefs and 100 requests a day")).toBeTruthy();
    const row = screen.getByRole("row", { name: /Requests a day/ });
    expect(within(row).getAllByRole("cell").map((c) => c.textContent)).toEqual(["100", "No cap", "No cap"]);
  });

  it("sends the plan and billing period, once", async () => {
    fireEvent.click(screen.getByRole("button", { name: /Yearly/ }));
    fireEvent.click(plan("Pro").getByRole("button", { name: "Get Pro" }));
    await plan("Pro").findByText("We will email reader@example.com to set up Pro.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/plan-request");
    expect(JSON.parse(init.body)).toEqual({ plan: "Pro", billing: "yearly", from: "AST pricing page" });
  });

  it("falls back to the feedback form when the request can't be emailed", async () => {
    for (const broken of [() => Promise.resolve({ ok: false, status: 502 }), () => Promise.reject(new TypeError("offline"))]) {
      cleanup();
      render(<PricingPage />);
      fetchMock.mockReset().mockImplementationOnce(broken).mockResolvedValue({ ok: true });
      fireEvent.click(plan("Pro").getByRole("button", { name: "Get Pro" }));
      await plan("Pro").findByText("We will email reader@example.com to set up Pro.");
      const [url, init] = fetchMock.mock.calls[1];
      expect(url).toBe(FORMSPREE_ENDPOINT);
      expect(init.body.get("email")).toBe("reader@example.com");
      expect(init.body.get("message")).toBe("Wants the Pro plan, monthly.");
    }
  });

  it("says so when both ways fail, and lets the person retry", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500 });
    fireEvent.click(plan("API").getByRole("button", { name: "Get API" }));
    await plan("API").findByText(/did not send/);
    expect((plan("API").getByRole("button") as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not claim success without an email to answer", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    fireEvent.click(plan("Pro").getByRole("button", { name: "Get Pro" }));
    await waitFor(() => expect(plan("Pro").getByText(/did not send/)).toBeTruthy());
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
