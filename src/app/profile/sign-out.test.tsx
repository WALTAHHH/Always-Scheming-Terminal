/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { router, signOut } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  signOut: vi.fn(async () => ({})),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/profile",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1", email: "tester@example.com" } } } }),
      signOut,
    },
  }),
}));

import ProfilePage from "./page";

afterEach(cleanup);

it("signing out from the profile page removes this browser's copy of the profile", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true,
    json: async () => ({
      profile: { display_name: "tester", subscription_tier: "free" },
      preferences: { interests: [], segments: [] },
    }),
  })));
  render(<ProfilePage />);
  await waitFor(() => expect(localStorage.getItem("ast-account-profile")).toContain("tester"));
  fireEvent.click(screen.getAllByRole("button", { name: "Sign out" }).at(-1)!);
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/auth/login"));
  expect(signOut).toHaveBeenCalledOnce();
  expect(localStorage.getItem("ast-account-profile")).toBeNull();
});
