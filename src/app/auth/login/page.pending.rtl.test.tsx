/// <reference types="vitest" />
// @vitest-environment jsdom

/**
 * Pending feedback on the Sign In button. After a correct password the page
 * keeps the button busy ("Opening terminal…") while the router loads the feed,
 * instead of snapping back to "Sign In →" during the navigation gap. A slow
 * submit also shows a "Still working" status line. A failed sign-in re-enables
 * the button and shows the error.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const push = vi.fn();
const signInWithPassword = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: () => {}, refresh: () => {} }),
}));

vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({ auth: { signInWithPassword } }),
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
  push.mockReset();
  signInWithPassword.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function fillAndSubmit() {
  const utils = render(<LoginPage />);
  fireEvent.change(utils.getByLabelText("Email"), { target: { value: "a@b.co" } });
  fireEvent.change(utils.getByLabelText("Password"), { target: { value: "secret1" } });
  const button = utils.container.querySelector('button[type="submit"]') as HTMLButtonElement;
  fireEvent.submit(button.form!);
  return { ...utils, button };
}

describe("login pending feedback", () => {
  it("shows Signing in while the password check is in flight", async () => {
    signInWithPassword.mockReturnValue(new Promise(() => {}));
    const { button } = fillAndSubmit();
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Signing in…");
  });

  it("stays busy with Opening terminal after a successful sign-in", async () => {
    signInWithPassword.mockResolvedValue({ error: null });
    const { button } = fillAndSubmit();
    await act(async () => {});
    expect(push).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Opening terminal…");
  });

  it("re-enables the button and shows the error when sign-in fails", async () => {
    signInWithPassword.mockResolvedValue({ error: new Error("Invalid login credentials") });
    const { button, getByText } = fillAndSubmit();
    await act(async () => {});
    expect(push).not.toHaveBeenCalled();
    expect(button).toBeEnabled();
    expect(button).toHaveTextContent("Sign In →");
    expect(getByText("Invalid login credentials")).toBeInTheDocument();
  });

  it("says it is still working when a submit is slow", async () => {
    vi.useFakeTimers();
    signInWithPassword.mockReturnValue(new Promise(() => {}));
    const { getByRole } = fillAndSubmit();
    expect(getByRole("status")).toHaveTextContent("");
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(getByRole("status")).toHaveTextContent("Still working");
  });
});
