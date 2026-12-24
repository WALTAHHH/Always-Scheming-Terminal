/**
 * Analytics records page addresses. Two kinds carry something private:
 *
 * - `/connect`, on its own or inside sign-in's `?next=`, holds an app's
 *   sign-in request (decision 023): keep the path, drop the rest.
 * - Email links and sign-in returns hold one-time codes and tokens: keep the
 *   name, drop the value.
 */
const CONNECT_QUERY = /(\/connect|%2Fconnect)(\?|%3F).*$/i;
const SECRET_PARAM =
  /((?:[?#&]|%3F|%23|%26)(?:access_token|refresh_token|provider_token|provider_refresh_token|token_hash|token|code)(?:=|%3D))(?:(?!%26|%23)[^&#\s])+/gi;

/** A copy of `value` with those addresses cleaned, however deep they sit. */
export function scrubUrls<T>(value: T): T {
  if (typeof value === "string") return value.replace(CONNECT_QUERY, "$1").replace(SECRET_PARAM, "$1removed") as T;
  if (Array.isArray(value)) return value.map(scrubUrls) as T;
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubUrls(v)])) as T;
  }
  return value;
}
