import { createHash, randomBytes } from "crypto";
import { MAX_LABEL_LENGTH } from "./api-keys-shared";

export { MAX_LABEL_LENGTH };

/** Most active (unrevoked) keys one signed-in user may hold. */
export const MAX_ACTIVE_KEYS = 3;
/** Requests per minute for self-serve keys (the api_keys column default). */
export const SELF_SERVE_RATE_LIMIT_RPM = 60;
export const SELF_SERVE_SCOPES = ["items:read"];

/** A new raw key: `ast_` + 48 hex characters (24 random bytes). */
export function generateApiKey(): string {
  return `ast_${randomBytes(24).toString("hex")}`;
}

/** sha256 hex, the form stored in api_keys.key_hash and checked by requireApiKey. */
export function hashApiKey(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("hex");
}

/** Last four characters, shown in lists so a user can tell keys apart. */
export function keyHint(rawKey: string): string {
  return rawKey.slice(-4);
}

/** Owner value for a key a user made themselves. Admin-made keys use free-text owners. */
export function ownerForUser(userId: string): string {
  return `user:${userId}`;
}

const USER_OWNER_RE = /^user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * The user id behind a key's owner, for a key a user made themselves
 * (ownerForUser). Admin-made keys (free-text owners) and the public demo key
 * belong to no account, so they give null.
 */
export function userIdFromKeyOwner(owner: string): string | null {
  return USER_OWNER_RE.exec(owner)?.[1] ?? null;
}

export function validateLabel(input: unknown): { ok: true; label: string } | { ok: false; error: string } {
  if (typeof input !== "string") return { ok: false, error: "Give the key a name." };
  const label = input.trim().replace(/\s+/g, " ");
  if (label.length === 0) return { ok: false, error: "Give the key a name." };
  if (label.length > MAX_LABEL_LENGTH) {
    return { ok: false, error: `Keep the name under ${MAX_LABEL_LENGTH} characters.` };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f<>]/.test(label)) return { ok: false, error: "The name has characters that aren't allowed." };
  return { ok: true, label };
}
