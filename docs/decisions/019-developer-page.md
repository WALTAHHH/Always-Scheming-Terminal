# 019: One developer page, checked against the code it describes

Date: 2026-12-21. Matt approved the page; the defaults below are his and are listed in `docs/owner-decisions.md`.

## Context
A developer had to piece AST together from `llms.txt`, `/api-explorer`, the OpenAPI spec, the MCP discovery file and a 401 message. No page said what AST is, how to get a key and how to connect.

## Decision
- `/developers` holds a quickstart (REST, Claude Code, Claude Desktop, Cursor), example questions, a reference, errors, limits and a status link. It shipped behind sign-in first; opening it to signed-out visitors was its own PR, because `src/middleware.ts` is code-owned. The match is the exact path.
- Facts are imported where possible: endpoints and page sizes from `public/api/v1/openapi.json`, the 401 body from `src/lib/api-auth.ts`, the key limit from `src/lib/api-keys.ts`.
- The MCP server's instructions and its tools' names, titles and descriptions live in `src/lib/mcp-tools.ts`. The server registers from that file and the page lists from it. Input schemas, handlers and the read-only marks stay in the code-owned route. Example answers quote the instructions, and a test fails if a quote no longer matches.
- Files that cannot import the list are tested against it: `public/.well-known/mcp.json` and `llms.txt` must name exactly the server's tools. `spec.test.ts` compares the OpenAPI spec with the methods the `/api/v1` routes export, both ways; routes for the web app's own session are named there as exceptions.
- Only enforced limits appear (decision 020). Scopes are stored but not enforced (decision 007).
- The page is `noindex` through a meta tag, an `X-Robots-Tag` header and `robots.txt`, controlled by `DEVELOPERS_INDEXABLE` in `src/app/developers/visibility.ts`. `robots.txt` is a static file, so opening the page means the flag and that file; a test fails if they disagree.
- `robots.txt` repeats the rule for each named crawler, because a crawler follows only its own group. A crawler that obeys it never sees the `noindex`, so a search engine could still list the bare address if another site links to it.
- Claude Desktop goes through the `mcp-remote` package, because its config file starts local commands. The page shows it only since the bridge listed all 7 tools against the live site (2026-12-21); every snippet shown has to be run that way.
- The open section is the call that needs no key, with a real answer, because most visitors have no key yet. The sections after it say how to connect with one and what the data covers (2026-12-24, after a review by simulated readers).
- The page says where the data is weak: signals can miss a story, ownership can be incomplete, market caps are undated. Coverage counts are rounded down and typed in, so they can only fall behind, not overstate, while sources and companies are added.
- `/signals` answers without a key, so the setup adds an `/items` call that shows whether a key works.
- The MCP setups are tabs, and every section is a drop-down with only the first open (2026-12-24, Matt's ask), because the page was too long to scroll. All of it stays in the HTML, so an agent that reads the source misses nothing. A link such as `/developers#errors` opens its section (`OpenLinkedSection.tsx`).

## Alternatives
- Write `mcp.json` with a build script: one more step to run and remember, where a failing test says the same thing.
- Extend `llms.txt` only: it serves agents, not a person deciding whether to connect one.

## Consequences
- Adding or renaming an MCP tool changes the page by itself, and tests fail until `mcp.json` and `llms.txt` follow. Tool wording can now change without Code Owner review; what a tool can do cannot.
- `/api-explorer` still needs sign-in, so the page offers signed-out readers a keyless `curl` as well.
