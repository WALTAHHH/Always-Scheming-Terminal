# 019: One developer page, checked against the code it describes

Date: 2026-12-21. Matt approved the page; the defaults below are his and are listed in `docs/owner-decisions.md`.

## Context
A developer had to piece AST together from `llms.txt`, `/api-explorer`, the OpenAPI spec, the MCP discovery file and a 401 message. No page said what AST is, how to get a key and how to connect.

## Decision
- `/developers` holds a quickstart (REST, Claude Code, Claude Desktop, Cursor), example questions, a reference, errors, limits and a status link. It shipped behind sign-in first; opening it to signed-out visitors was its own PR, because `src/middleware.ts` is code-owned. The match is the exact path.
- Facts are imported where possible: endpoints and page sizes from `public/api/v1/openapi.json`, the 401 body from `src/lib/api-auth.ts`, the key limit from `src/lib/api-keys.ts`.
- The MCP tool list and example answers are written in `src/app/developers/content.ts`, because the originals sit inside the code-owned MCP route. `page.test.tsx` calls that route and fails if a tool, title, description or instruction no longer matches.
- Only enforced limits appear. Per-key rate limits and scopes are stored but not enforced (decision 007).
- The page is `noindex` through a meta tag, an `X-Robots-Tag` header and `robots.txt`, controlled by `DEVELOPERS_INDEXABLE` in `src/app/developers/visibility.ts`. `robots.txt` is a static file, so opening the page means the flag and that file; a test fails if they disagree.
- `robots.txt` repeats the rule for each named crawler, because a crawler follows only its own group. A crawler that obeys it never sees the `noindex`, so a search engine could still list the bare address if another site links to it.
- Claude Desktop goes through the `mcp-remote` package, because its config file starts local commands. The page shows it only since the bridge listed all 7 tools against the live site (2026-12-21); every snippet shown has to be run that way.
- `/signals` answers without a key, so the quickstart adds an `/items` call that shows whether a key works.

## Alternatives
- Move the tool descriptions and server instructions into a shared module: cleaner, but it edits the code-owned MCP route. Worth doing the next time that route changes.
- Extend `llms.txt` only: it serves agents, not a person deciding whether to connect one.

## Consequences
- A change to an MCP tool's name, title or opening words now fails a test until the page follows.
- `/api-explorer` still needs sign-in, so the page offers signed-out readers a keyless `curl` as well.
