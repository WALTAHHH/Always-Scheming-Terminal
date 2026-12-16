# 011: AI discoverability works from the signed-out surface

Date: 2026-12-16. Taken by Claude while Matt was away; easy to undo.

## Context
Every page except `/auth/*` redirects signed-out visitors to sign-in (`src/middleware.ts`). Search engines and AI crawlers are signed out, so the only pages they can read are the sign-in page, the files the middleware lets through (`robots.txt`, `llms.txt`, `manifest.json`, `/.well-known/mcp.json`, `/openapi.json`) and the public API routes (`/api/v1/signals`, `/api/v1/health`, `/api/feed.xml`).

## Decision
- The root layout carries the site description, Open Graph and Twitter tags, and one JSON-LD block (Organization, WebSite, WebAPI) linking the OpenAPI spec, the MCP discovery file and `llms.txt` (`src/lib/site-metadata.ts`). Every page gets them, the sign-in page included.
- `public/llms.txt` follows the llmstxt.org shape (title, one-paragraph summary, link sections) and names only paths that exist, marking which need a key.
- `robots.txt` points to `llms.txt` and keeps crawlers off one-time link pages (`/auth/set-password`, `/unsubscribe`).
- No sitemap and no canonical URL: every page in a sitemap would redirect to sign-in, and `/sitemap.xml` itself would be redirected because the middleware does not list it.

## Alternatives
- A sitemap of the app pages: crawlers would get redirects only. Worth adding when a public page exists (for example a public signals page); the middleware is code-owned, so that change goes through Matt.
- Making the feed public for crawlers: a product and access decision for Matt, not a discoverability fix.

## Consequences
- The description lives in three places that can drift: `src/lib/site-metadata.ts`, `public/llms.txt` and `public/.well-known/ai-plugin.json` (code-owned; it still says "200+ gaming companies", against about 75 tracked).
- `src/lib/site-metadata.test.ts` checks that `llms.txt` keeps the llmstxt.org shape and names existing paths.
