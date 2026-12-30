/**
 * Changes the address without asking the server for the page again.
 *
 * `router.replace` refetches the whole home page (it is always rendered fresh)
 * even when only the query changed, and if the connection drops during that
 * fetch the page is replaced by an error screen. The home page reads its query
 * in the browser only, so it never needs the refetch. `useSearchParams` follows.
 */
export function replaceUrl(pathname: string, params: URLSearchParams): void {
  const qs = params.toString();
  window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
}
