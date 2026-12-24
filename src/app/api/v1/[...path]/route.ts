import { NextResponse } from "next/server";

/** A path no other /api/v1 route answers. Without this, a typo gets the site's HTML 404 page. */
function notFound(request: Request) {
  const { pathname } = new URL(request.url);
  return NextResponse.json(
    { error: `No endpoint at ${pathname}. The OpenAPI spec at /api/v1/openapi.json lists them all.` },
    { status: 404 }
  );
}

export { notFound as GET, notFound as POST, notFound as PUT, notFound as PATCH, notFound as DELETE };
