import type { PostHog } from "posthog-js";

/**
 * Named events for what people do on the site (decision 029). Page views and
 * clicks are recorded by PostHog itself; these are the actions worth counting
 * by name. Properties never carry what someone typed, an email or a key.
 */
export type AnalyticsEvents = {
  access_requested: { from: "sign-in" | "api-explorer" };
  account_created: { how: "code" | "invite" };
  story_opened: { from: StoryPlace };
  company_opened: { company: string };
  filter_saved: { saved_count: number };
  filter_applied: Record<string, never>;
  watchlist_changed: { action: "added" | "removed" };
  tour_closed: { how: "finished" | "skipped" | "markets"; step: number };
  api_key_created: Record<string, never>;
  plan_interest: { plan: string; billing: "monthly" | "yearly"; from: string };
};

const STORY_PLACES = ["feed", "signals", "company", "alert", "watch"] as const;
export type StoryPlace = (typeof STORY_PLACES)[number];

let client: PostHog | null = null;
let waiting: Array<(posthog: PostHog) => void> = [];

/** PostHog loads after the page (PostHogProvider), so what is sent before then waits for it. */
function whenStarted(send: (posthog: PostHog) => void) {
  if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) return;
  if (client) send(client);
  else waiting.push(send);
}

/** Called once by PostHogProvider, right after `posthog.init`. */
export function analyticsStarted(posthog: PostHog) {
  client = posthog;
  const sends = waiting;
  waiting = [];
  sends.forEach((send) => send(posthog));
}

export function track<E extends keyof AnalyticsEvents>(event: E, properties: AnalyticsEvents[E]) {
  whenStarted((posthog) => posthog.capture(event, properties));
}

/** Marks admins (Matt, the tester account) so reports can leave them out. */
export function markAdmin(isAdmin: boolean) {
  whenStarted((posthog) => {
    posthog.register({ is_admin: isAdmin });
    posthog.setPersonProperties({ is_admin: isAdmin });
  });
}

/**
 * Story links carry `data-story="<place>"`, and one listener counts them all.
 * It listens as the event goes down the page, because cards stop clicks from
 * going back up, and counts the middle button, which opens a tab without a
 * `click`. Returns the function that stops it.
 */
export function trackStoryLinks(): () => void {
  const opened = (event: MouseEvent) => {
    if (event.type === "auxclick" && event.button !== 1) return;
    const target = event.target instanceof Element ? event.target : null;
    // A company tag or "+3" inside a story row is a button of its own.
    const hit = target?.closest("button, a");
    const place = hit?.getAttribute("data-story");
    if (isStoryPlace(place)) track("story_opened", { from: place });
  };
  document.addEventListener("click", opened, true);
  document.addEventListener("auxclick", opened, true);
  return () => {
    document.removeEventListener("click", opened, true);
    document.removeEventListener("auxclick", opened, true);
  };
}

export function isStoryPlace(value: string | null | undefined): value is StoryPlace {
  return (STORY_PLACES as readonly string[]).includes(value ?? "");
}
