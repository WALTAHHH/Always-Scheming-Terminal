// @vitest-environment jsdom

// Picking an avatar on /profile saves it and changes the header's avatar too.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const { router } = vi.hoisted(() => ({
  router: { push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/profile",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { email: "ada@example.com" } } } }) },
  }),
}));

import ProfilePage from "@/app/profile/page";
import { AVATAR_ICONS, avatarIconFromStored, avatarIconToStored } from "@/lib/avatar-icons";

let stored: string | null;
let patchOk: boolean;
const patches: unknown[] = [];

beforeEach(() => {
  stored = null;
  patchOk = true;
  patches.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes("/api/user/preferences")) {
        return Response.json({ data: [], entity_ids: [], count: 0 });
      }
      if (init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
        return Response.json({}, { status: patchOk ? 200 : 500 });
      }
      return Response.json({
        preferences: { interests: [], segments: [] },
        profile: { display_name: "Ada", avatar_url: stored },
      });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const shown = (el: HTMLElement) =>
  el.querySelector("[data-avatar-icon]")?.getAttribute("data-avatar-icon") ?? el.textContent;
const header = () => shown(screen.getByTestId("account-menu-button"));
const preview = () => shown(screen.getByTestId("avatar-preview"));

async function openPage() {
  render(<ProfilePage />);
  const group = await screen.findByRole("group", { name: "Avatar" });
  await screen.findByTestId("account-menu-button");
  return within(group);
}

describe("Avatar picker", () => {
  it("offers initials and every icon, with initials picked by default", async () => {
    const group = await openPage();
    expect(group.getAllByRole("radio")).toHaveLength(AVATAR_ICONS.length + 1);
    expect((group.getByRole("radio", { name: "Initials" }) as HTMLInputElement).checked).toBe(true);
    expect([preview(), header()]).toEqual(["AD", "AD"]);
  });

  it("shows the stored icon on the page and in the header", async () => {
    stored = "icon:trophy";
    const group = await openPage();
    await waitFor(() => expect([preview(), header()]).toEqual(["trophy", "trophy"]));
    expect((group.getByRole("radio", { name: "Trophy" }) as HTMLInputElement).checked).toBe(true);
  });

  it("saves a pick, updates the header, and can be undone", async () => {
    const group = await openPage();
    fireEvent.click(group.getByRole("radio", { name: "Rocket" }));
    await waitFor(() => expect(header()).toBe("rocket"));
    fireEvent.click(await group.findByText("Undo"));
    await waitFor(() => expect(header()).toBe("AD"));
    expect(patches).toEqual([{ avatar_icon: "rocket" }, { avatar_icon: null }]);
  });

  it("goes back to the saved avatar when the save fails", async () => {
    patchOk = false;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const group = await openPage();
    fireEvent.click(group.getByRole("radio", { name: "Rocket" }));
    expect(await group.findByText("Retry")).toBeTruthy();
    expect([preview(), header()]).toEqual(["AD", "AD"]);
  });
});

describe("Stored avatar", () => {
  it("round-trips every icon", () => {
    for (const { id } of AVATAR_ICONS) expect(avatarIconFromStored(avatarIconToStored(id))).toBe(id);
    expect(avatarIconToStored(null)).toBeNull();
  });
  it.each([null, undefined, "", "rocket", "icon:nope", "https://example.com/a.png"])("reads %j as initials", (v) => {
    expect(avatarIconFromStored(v)).toBeNull();
  });
});
