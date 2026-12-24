/// <reference types="vitest" />
// @vitest-environment jsdom

/**
 * Admin > Invites: clicking Resend (or Approve) shows its progress on that
 * row: the button reads "Sending…" and is disabled while the request runs,
 * then the row says the invite was resent, or shows the error.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

vi.mock("@/components/HeaderAccount", () => ({ HeaderAccount: () => null }));

import AdminPage from "./page";

const INVITES = [
  { email: "invited@example.com", created_at: "2026-12-01T00:00:00Z", status: "invited" },
  { email: "asker@example.com", created_at: "2026-12-02T00:00:00Z", status: "requested" },
];

let resendReply: () => Promise<Response>;
let approveReply: () => Promise<Response>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  resendReply = async () => json({ ok: true, sent: "invite" });
  approveReply = async () => json({ ok: true, invite_sent: true });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/user/preferences") return json({ profile: { role: "admin" } });
    if (url === "/api/admin/invites/resend") return resendReply();
    if (url === "/api/admin/invites" && init?.method === "POST") return approveReply();
    if (url === "/api/admin/invites") return json({ invites: INVITES });
    return json({});
  }) as unknown as typeof fetch;
});
afterEach(cleanup);

async function openInvites() {
  render(<AdminPage />);
  fireEvent.click(screen.getByRole("tab", { name: "Invites" }));
  return screen.findByText("invited@example.com");
}

function rowOf(email: string) {
  return screen.getByText(email).closest("li") as HTMLElement;
}

describe("Admin invites: Resend feedback", () => {
  it("shows Sending… on the button while the resend runs", async () => {
    await openInvites();
    resendReply = () => new Promise(() => {});
    const row = rowOf("invited@example.com");
    fireEvent.click(within(row).getByRole("button", { name: "Resend" }));
    const button = within(row).getByRole("button", { name: "Sending…" });
    expect(button).toBeDisabled();
  });

  it("says the invite was resent on that row", async () => {
    await openInvites();
    const row = rowOf("invited@example.com");
    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "Resend" }));
    });
    expect(within(row).getByRole("status")).toHaveTextContent(/Invite resent at/);
    expect(within(row).getByRole("button", { name: "Sent ✓" })).toBeEnabled();
    // The other row is untouched.
    expect(within(rowOf("asker@example.com")).getByRole("status")).toHaveTextContent("");
  });

  it("shows the server's error on that row and re-enables Resend", async () => {
    await openInvites();
    resendReply = async () => json({ error: "Email rate limit exceeded" }, 429);
    const row = rowOf("invited@example.com");
    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "Resend" }));
    });
    expect(within(row).getByRole("status")).toHaveTextContent("Email rate limit exceeded");
    expect(within(row).getByRole("button", { name: "Resend" })).toBeEnabled();
  });

  it("Approve also reports on its row", async () => {
    await openInvites();
    const row = rowOf("asker@example.com");
    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "Approve" }));
    });
    expect(within(row).getByRole("status")).toHaveTextContent("Invite sent");
  });
});
