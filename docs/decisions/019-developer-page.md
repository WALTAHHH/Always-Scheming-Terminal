# 019: One developer page, checked against the code it describes

Date: 2026-12-21. Matt approved the page; the defaults below are his and are listed in `docs/owner-decisions.md`.

## Context
A developer had to piece AST together from `llms.txt`, `/api-explorer`, the OpenAPI spec, the MCP discovery file and a 401 message. No page said what AST is, how to get a key and how to connect.

## Decision
- `/developers` holds a quickstart (REST, Claude Code, Cursor), example questions, a reference, errors, limits and a status link. It ships behind sign-in. Opening it to signed-out visitors changes `src/middleware.ts`, so that is its own PR.
- Facts are imported where possible: endpoints and page sizes from `public/api/v1/openapi.json`, the 401 body from `src/lib/api-auth.ts`, the key limit from `src/lib/api-keys.ts`.
- The MCP tool list and example answers are written in `src/app/developers/content.ts`, because the originals sit inside the code-owned MCP route. `page.test.tsx` calls that route and fails if a tool, title, description or instruction no longer matches.
- Only enforced limits appear. Per-key rate limits and scopes are stored but not enforced (decision 007).
- The page is `noindex`.
- Claude Desktop is not on the page yet. Its config file starts local commands, so it needs the `mcp-remote` package as a bridge, and that setup has not been run against the live site. Every snippet shown has to be.
- `/signals` answers without a key, so the quickstart adds an `/items` call that shows whether a key works.

## Alternatives
- Move the tool descriptions and server instructions into a shared module: cleaner, but it edits the code-owned MCP route. Worth doing the next time that route changes.
- Extend `llms.txt` only: it serves agents, not a person deciding whether to connect one.

## Consequences
- A change to an MCP tool's name, title or opening words now fails a test until the page follows.
- `/api-explorer` still needs sign-in, so the page offers signed-out readers a keyless `curl` as well.
