/**
 * Reading Supabase email-link callbacks (invite, password reset, signup confirm).
 *
 * Supabase sends people back to the site in one of three shapes, depending on
 * how the link was made:
 *
 *   1. Implicit tokens in the URL hash: `#access_token=…&refresh_token=…&type=invite`.
 *      Admin invites (`auth.admin.inviteUserByEmail`) always arrive like this,
 *      because the server that sends them holds no PKCE code verifier.
 *   2. A PKCE code in the query: `?code=…`. Password resets and sign-up
 *      confirmations started from the browser client arrive like this.
 *   3. A token hash in the query: `?token_hash=…&type=invite`, when the email
 *      template links to the site directly instead of `{{ .ConfirmationURL }}`.
 *
 * The browser client from `@supabase/ssr` is fixed to the PKCE flow, and it
 * refuses shape 1 ("Not a valid PKCE flow url"). So `/auth/set-password` reads
 * the link itself with these helpers and creates the session explicitly.
 */

/** Where every email link lands; the page that finishes sign-in and sets a password. */
export const SET_PASSWORD_PATH = "/auth/set-password";

export type EmailLinkType = "invite" | "recovery" | "signup" | "magiclink" | "email_change" | "email";

const LINK_TYPES: readonly EmailLinkType[] = [
  "invite",
  "recovery",
  "signup",
  "magiclink",
  "email_change",
  "email",
];

function asLinkType(value: string | null): EmailLinkType | null {
  return value && (LINK_TYPES as readonly string[]).includes(value) ? (value as EmailLinkType) : null;
}

export type EmailLink =
  | { kind: "tokens"; accessToken: string; refreshToken: string; type: EmailLinkType | null }
  | { kind: "token_hash"; tokenHash: string; type: EmailLinkType }
  | { kind: "code"; code: string }
  | { kind: "error"; message: string; code: string | null }
  | { kind: "none" };

/**
 * Parse an email-link callback from a URL's query string and hash.
 * `search` and `hash` are `window.location.search` / `.hash` (leading `?`/`#` optional).
 */
export function parseEmailLink(search: string, hash: string): EmailLink {
  const query = new URLSearchParams(search.replace(/^\?/, ""));
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));

  // Supabase reports a bad or expired link as error params, in the hash for
  // implicit links and in the query for PKCE ones.
  for (const params of [fragment, query]) {
    const error = params.get("error_description") ?? params.get("error");
    if (error) {
      return { kind: "error", message: error.replace(/\+/g, " "), code: params.get("error_code") };
    }
  }

  const accessToken = fragment.get("access_token");
  const refreshToken = fragment.get("refresh_token");
  if (accessToken && refreshToken) {
    return { kind: "tokens", accessToken, refreshToken, type: asLinkType(fragment.get("type")) };
  }

  const tokenHash = query.get("token_hash");
  const tokenType = asLinkType(query.get("type"));
  if (tokenHash && tokenType) {
    return { kind: "token_hash", tokenHash, type: tokenType };
  }

  const code = query.get("code");
  if (code) return { kind: "code", code };

  return { kind: "none" };
}

/** True when the URL carries an email-link callback that `/auth/set-password` should handle. */
export function hasEmailLink(search: string, hash: string): boolean {
  return parseEmailLink(search, hash).kind !== "none";
}

/** Plain-language text for a failed or expired email link. */
export function emailLinkErrorText(code: string | null, message: string): string {
  if (code === "otp_expired") {
    return "This link has expired or was already used. Ask for a new invite, or use “Forgot password?” on the sign-in page.";
  }
  return `This link didn't work: ${message}`;
}
