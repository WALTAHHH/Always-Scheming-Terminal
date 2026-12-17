/// <reference types="vitest" />
// @vitest-environment jsdom

/**
 * "Forgot password?" must ask for the reset email through the implicit-flow
 * client, not the PKCE sign-in client. A PKCE link only works in the browser
 * that holds its code-verifier cookie, so opening the email anywhere else
 * showed "expired or already used".
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const pkceReset = vi.fn();
const implicitReset = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({ auth: { resetPasswordForEmail: pkceReset } }),
  createEmailLinkClient: () => ({ auth: { resetPasswordForEmail: implicitReset } }),
}));

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt } = props as { src: string; alt: string };
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} />;
  },
}));

import LoginPage from "./page";

beforeEach(() => {
  pkceReset.mockReset();
  implicitReset.mockReset();
});
afterEach(cleanup);

describe("forgot password", () => {
  it("sends the reset email through the implicit-flow client, back to /auth/set-password", async () => {
    implicitReset.mockResolvedValue({ error: null });
    const { getByLabelText, getByText } = render(<LoginPage />);
    fireEvent.change(getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.click(getByText("Forgot password?"));
    await act(async () => {});

    expect(pkceReset).not.toHaveBeenCalled();
    expect(implicitReset).toHaveBeenCalledWith("a@b.co", {
      redirectTo: `${window.location.origin}/auth/set-password`,
    });
    expect(getByText(/Password reset email sent/)).toBeInTheDocument();
  });

  it("shows the error when Supabase refuses", async () => {
    implicitReset.mockResolvedValue({ error: new Error("Email rate limit exceeded") });
    const { getByLabelText, getByText } = render(<LoginPage />);
    fireEvent.change(getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.click(getByText("Forgot password?"));
    await act(async () => {});
    expect(getByText("Email rate limit exceeded")).toBeInTheDocument();
  });
});
