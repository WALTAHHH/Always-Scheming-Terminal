/**
 * Analytics records page addresses. The address of `/connect`, on its own or
 * inside sign-in's `?next=`, carries an app's sign-in request (decision 023),
 * which is nobody else's business: keep the path, drop the rest.
 */
const CONNECT_QUERY = /(\/connect|%2Fconnect)(\?|%3F).*$/i;

/** A copy of `value` with those addresses shortened, however deep they sit. */
export function scrubConnectUrls<T>(value: T): T {
  if (typeof value === "string") return value.replace(CONNECT_QUERY, "$1") as T;
  if (Array.isArray(value)) return value.map(scrubConnectUrls) as T;
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubConnectUrls(v)])) as T;
  }
  return value;
}
