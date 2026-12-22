export const MAX_LABEL_LENGTH = 60;

/** Owner of the public demo key that the API explorer pre-loads. */
export const DEMO_KEY_OWNER = "public";

/** The demo key may call the free read endpoints but not paid ones such as the brief. */
export function isDemoKeyOwner(owner: string): boolean {
  return owner === DEMO_KEY_OWNER;
}

/** Without your own key (no key, or the demo key), stories and signals go back this many days (decision 020). */
export const RECENT_DAYS = 7;
