/// <reference types="vitest" />
// @vitest-environment jsdom

/**
 * The Request access tab starts with two choices and no sign-up form:
 * "Request access" (one email field, posted to /api/request-access) and
 * "I have a code" (reveals the code field; a valid code opens account
 * creation). Code checks and the allowlist preflight are covered in
 * api/__test__/login-preflight.test.tsx.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({ auth: { signUp: vi.fn() } }),
}));

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt } = props as { src: string; alt: string };
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} />;
  },
}));

import LoginPage from "./page";

const CODE = "BETA-CODE";
const originalCode = process.env.NEXT_PUBLIC_BETA_INVITE_CODE;
const originalFetch = globalThis.fetch;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  process.env.NEXT_PUBLIC_BETA_INVITE_CODE = CODE;
  fetchMock = vi.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(cleanup);
afterAll(() => {
  if (originalCode === undefined) delete process.env.NEXT_PUBLIC_BETA_INVITE_CODE;
  else process.env.NEXT_PUBLIC_BETA_INVITE_CODE = originalCode;
  globalThis.fetch = originalFetch;
});

function openTab() {
  render(<LoginPage />);
  fireEvent.click(screen.getByRole("tab", { name: /request access/i }));
}

describe("Request access tab: first view", () => {
  it("shows the two choices and no email, password or code field", () => {
    openTab();
    expect(screen.getByRole("button", { name: /request access/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /i have a code/i })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/invite code/i)).not.toBeInTheDocument();
  });

  it('"I have a code" turns into the code field', () => {
    openTab();
    fireEvent.click(screen.getByRole("button", { name: /i have a code/i }));
    expect(screen.getByLabelText(/invite code/i)).toHaveFocus();
    expect(screen.queryByRole("button", { name: /i have a code/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
  });

  it("a valid code goes straight to account creation", () => {
    openTab();
    fireEvent.click(screen.getByRole("button", { name: /i have a code/i }));
    fireEvent.change(screen.getByLabelText(/invite code/i), { target: { value: ` ${CODE} ` } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(screen.getByText(/code accepted/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^email$/i)).toHaveFocus();
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create account/i })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Request access tab: request form", () => {
  function sendRequest(email: string) {
    openTab();
    fireEvent.click(screen.getByRole("button", { name: /request access/i }));
    fireEvent.change(screen.getByLabelText(/your email/i), { target: { value: email } });
    fireEvent.click(screen.getByRole("button", { name: /send request/i }));
  }

  it("posts the lowercased email to /api/request-access and confirms", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    sendRequest("New@Example.com");
    expect(await screen.findByText(/request sent/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/request-access");
    expect(JSON.parse(String(init.body))).toEqual({ email: "new@example.com" });
  });

  it("says so when rate limited, and keeps the form", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 429 }));
    sendRequest("new@example.com");
    expect(await screen.findByText(/too many requests/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /send request/i })).toBeEnabled();
  });

  it("falls back to the contact address when the request cannot be sent", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    sendRequest("new@example.com");
    expect(await screen.findByText(/email matt@always-scheming.com instead/i)).toBeInTheDocument();
  });
});
