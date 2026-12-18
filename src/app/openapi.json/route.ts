import { NextResponse } from 'next/server';

// The spec lives at /api/v1/openapi.json; /openapi.json is the short name that
// discovery files (ai-plugin.json, middleware allowlist) point at.
//
// The Location is a relative path on purpose. This route used to be
// `force-static` and build the target from `request.url`, which froze the
// build machine's address into the redirect: production sent agents to
// http://localhost:3000/api/v1/openapi.json.
const TARGET = '/api/v1/openapi.json';

function redirect() {
  return new NextResponse(null, { status: 308, headers: { Location: TARGET } });
}

export async function GET() {
  return redirect();
}

export async function HEAD() {
  return redirect();
}
