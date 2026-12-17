/// <reference types="vitest" />
// @vitest-environment jsdom

/**
 * Behaviour of the login page's sign-up preflight (src/app/auth/login/page.tsx).
 *
 * On the Request access tab, "I have a code" reveals the code field. A matching
 * code opens account creation; there the page asks /api/auth/check-invite
 * whether the email is on the allowlist and only calls supabase.auth.signUp
 * when the answer is `allowed: true`. These tests drive the real forms and
 * assert what reached the network and Supabase.
 *
 * Lives beside the other invite-flow tests in api/__test__ (the login page
 * folder is a code-owned path).
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({
    auth: { signUp: mocks.signUp, signInWithPassword: mocks.signInWithPassword },
  }),
}));

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt } = props as { src: string; alt: string };
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} />;
  },
}));

import LoginPage from "@/app/auth/login/page";

const CODE = "BETA-CODE";
const originalCode = process.env.NEXT_PUBLIC_BETA_INVITE_CODE;
const originalFetch = globalThis.fetch;
let fetchMock: ReturnType<typeof vi.fn>;

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

function enterCode(code = CODE) {
  render(<LoginPage />);
  fireEvent.click(screen.getByRole("tab", { name: /request access/i }));
  fireEvent.click(screen.getByRole("button", { name: /i have a code/i }));
  fireEvent.change(screen.getByLabelText(/invite code/i), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: /continue/i }));
}

function requestAccess(email: string, code = CODE) {
  enterCode(code);
  if (screen.queryByLabelText(/^email$/i) === null) return; // code was refused
  fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: email } });
  fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "hunter22" } });
  fireEvent.click(screen.getByRole("button", { name: /create account/i }));
}

const checkInviteCalls = () =>
  fetchMock.mock.calls.filter(([url]) => String(url) === "/api/auth/check-invite");

beforeEach(() => {
  mocks.signUp.mockReset().mockResolvedValue({ error: null });
  mocks.signInWithPassword.mockReset();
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

describe("login sign-up preflight", () => {
  it("an invited email is checked lowercased and then signed up", async () => {
    answer(200, { allowed: true });
    // The email input is type="email", so the browser (and jsdom) already strip
    // surrounding spaces; only the lowercasing is the page's own work here.
    requestAccess("Invited@Example.com");

    await waitFor(() => expect(mocks.signUp).toHaveBeenCalledTimes(1));
    const calls = checkInviteCalls();
    expect(calls).toHaveLength(1);
    const init = calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ email: "invited@example.com" });
    expect(await screen.findByText(/check your email/i)).toBeInTheDocument();
  });

  it("an email not on the list is rejected without calling signUp", async () => {
    answer(200, { allowed: false });
    requestAccess("random@example.com");

    expect(await screen.findByText(/not on the beta invite list/i)).toBeInTheDocument();
    expect(checkInviteCalls()).toHaveLength(1);
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it("a failed or rate-limited check fails closed", async () => {
    for (const status of [429, 500]) {
      answer(status, { error: "nope" });
      requestAccess("invited@example.com");
      expect(await screen.findByText(/could not verify your invite/i)).toBeInTheDocument();
      cleanup();
    }
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it("a response without `allowed` is treated as not allowed", async () => {
    answer(200, {});
    requestAccess("invited@example.com");
    expect(await screen.findByText(/not on the beta invite list/i)).toBeInTheDocument();
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it("a wrong invite code never reaches the preflight", async () => {
    answer(200, { allowed: true });
    requestAccess("invited@example.com", "WRONG");
    expect(await screen.findByText(/invalid invite code/i)).toBeInTheDocument();
    // Still on the code step: account creation never opened.
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument();
    expect(checkInviteCalls()).toHaveLength(0);
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it("sign-in does not call the preflight", async () => {
    mocks.signInWithPassword.mockResolvedValue({ error: null });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: "anyone@example.com" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "hunter22" } });
    fireEvent.submit(screen.getByLabelText(/^email$/i).closest("form")!);
    await waitFor(() => expect(mocks.signInWithPassword).toHaveBeenCalledTimes(1));
    expect(checkInviteCalls()).toHaveLength(0);
  });
});
