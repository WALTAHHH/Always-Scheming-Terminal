import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { safeRedirectTarget } from "@/lib/safe-redirect";
import { SET_PASSWORD_PATH } from "@/lib/auth-link";
import { DEVELOPERS_INDEXABLE } from "@/app/developers/visibility";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // API routes have their own auth. The matcher below already leaves them out;
  // this stays as a second guard, so a change there cannot redirect API calls.
  if (pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  // Skip discovery / public metadata paths (robots.txt, llms.txt,
  // .well-known/mcp.json, openapi.json) plus the PWA manifest. The manifest is
  // fetched by the browser itself, without the visitor's session cookie, so it
  // must never be gated behind the auth redirect below — otherwise a logged-out
  // install/update silently returns a 307 to /auth/login. /.well-known/assetlinks.json
  // is listed pre-emptively for a future Android TWA (a Digital Asset Links
  // file is also fetched anonymously by the platform).
  const discoveryPaths = [
    '/robots.txt',
    '/llms.txt',
    '/.well-known/mcp.json',
    '/openapi.json',
    '/manifest.json',
    '/.well-known/assetlinks.json',
    // Sign-in discovery for Claude and ChatGPT on the MCP server (decision 023).
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/api/mcp',
  ];
  if (discoveryPaths.includes(pathname)) {
    return NextResponse.next();
  }

  // Public path: one-click unsubscribe (RFC 8058 List-Unsubscribe GET/POST from
  // mail clients and logged-out recipients). Must bypass the session check below.
  if (pathname === "/unsubscribe") {
    return NextResponse.next();
  }

  // Public page: /developers says how to get a key and connect an agent
  // (decision 019). Exact match only, and spelled out here so that opening a
  // path always changes this code-owned file. While DEVELOPERS_INDEXABLE is false a
  // header tells crawlers not to list it.
  if (pathname === "/developers") {
    const response = NextResponse.next();
    if (!DEVELOPERS_INDEXABLE) {
      response.headers.set("X-Robots-Tag", "noindex, nofollow");
    }
    return response;
  }

  // Public pages: the policies (decision 052). People read them before they
  // have an account, and the sign-in page links to them. Exact match only.
  if (pathname === "/privacy" || pathname === "/terms" || pathname === "/refunds") {
    const response = NextResponse.next();
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }

  // Email links (password reset, sign-up confirmation) come back with a
  // one-time `?code=` or `?token_hash=`, often to the site root when the
  // redirect URL isn't on Supabase's allow list. Send them to the page that
  // turns the link into a session, before the sign-in gate below drops the
  // query into `?next=`.
  const { searchParams } = request.nextUrl;
  if (
    pathname !== SET_PASSWORD_PATH &&
    (searchParams.has("code") || searchParams.has("token_hash"))
  ) {
    const url = request.nextUrl.clone();
    url.pathname = SET_PASSWORD_PATH;
    return NextResponse.redirect(url);
  }

  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh session if expired - required for Server Components
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Claude and ChatGPT send people here to connect (decision 023). The page
  // does its own sign-in redirect, because `?next=` below would change the
  // app's encoded values. No other site may show it in a frame, where a
  // person could be tricked into pressing Connect. The sign-in pages get the
  // same headers: from there the browser moves to /connect without loading a
  // new document, so theirs still apply.
  if (pathname === "/connect" || pathname.startsWith("/auth/")) {
    supabaseResponse.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
    supabaseResponse.headers.set("X-Frame-Options", "DENY");
    supabaseResponse.headers.set("Referrer-Policy", "same-origin");
  }
  if (pathname === "/connect") return supabaseResponse;

  // Protected routes: everything except /auth/*
  if (!pathname.startsWith("/auth/") && !user) {
    const url = request.nextUrl.clone();
    // Preserve the deep link the visitor was trying to reach (path + query,
    // e.g. `/?company=Acme%20Games` from a weekly-digest email) so the login
    // page can return them to it after sign-in. The value is validated by the
    // same shared guard the login page uses before it is echoed back, so a
    // crafted path can never smuggle a cross-origin target into `next`.
    const next = safeRedirectTarget(
      `${pathname}${request.nextUrl.search}`,
      request.nextUrl.origin
    );
    url.pathname = "/auth/login";
    url.search = "";
    url.searchParams.set("next", next);
    return NextResponse.redirect(url);
  }

  // If user is logged in and trying to access /auth/login, redirect to home
  if (pathname === "/auth/login" && user) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api/ (each route checks access itself; the function above would only
     *   pass it through, and starting it still costs processing time,
     *   decision 073)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder files
     */
    "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
