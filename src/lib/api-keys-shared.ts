export const MAX_LABEL_LENGTH = 60;

/** Owner of the public demo key that the API explorer pre-loads. */
export const DEMO_KEY_OWNER = "public";

/** The demo key may call the free read endpoints but not paid ones such as the brief. */
export function isDemoKeyOwner(owner: string): boolean {
  return owner === DEMO_KEY_OWNER;
}
