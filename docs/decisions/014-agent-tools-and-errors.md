# 014: MCP tools answer company questions, and errors tell agents what to do next

Date: 2026-12-18. Matt chose proposals 3 and 4 of the agent-first review (MCP tool fixes, errors that teach).

## Context
Walking AST as an agent developer showed that the first question an investor agent asks ("what is going on with Tencent?") took several MCP calls and still missed ownership. `ast_get_items` accepted `entity` and ignored it. A 401 named no way to get a key, and a failed Gemini call came back as a 200 brief whose text was "LLM error 503", which an agent would repeat to its user as the answer.

## Decision
- New MCP tool `ast_get_company`: name, alias or ticker in; profile, aliases, owners, holdings and recent signals out. Lookup is an exact, case-insensitive match on name, then alias, then ticker (`src/lib/company-lookup.ts`), never a substring, so "EA" does not match "Sea".
- `ast_get_items` honours `entity`, and `ast_get_signals` gains `company` and `since`. Company filters match by entity id on the story's tags. An unknown company is a tool error that says to call `ast_get_entities`.
- Every tool is marked read-only, and the server sends instructions on initialize that say which tool answers which question.
- Briefs (REST and MCP) share `src/lib/brief.ts`. A model failure is an error (REST 502, or 503 when the model is not configured; MCP `isError`), never answer text. When retrieval finds nothing, the brief says so without a model call.
- The brief prompt gives the model today's date and each article's publish date, with an instruction to keep to a named period; retrieval drops duplicate stories (same item, URL or normalised title) before the model sees them. Both came from the live `ast_brief` walkthrough on 2026-12-19.
- `last_used_at` is written through `after()` from `next/server`; the un-awaited update was dropped when the function froze.
- A 401 names the problem, how to send the key, where keys come from and the docs link, with a standard `WWW-Authenticate: Bearer realm="ast"` header and no OAuth pointer. The Bearer scheme is matched in any case.

## Alternatives
- Substring company matching, as `/api/v1/signals?company=` does: kept for REST compatibility, not used in MCP.
- A `resource_metadata` pointer in the 401: only once AST's MCP endpoint supports OAuth (proposal 6).

## Consequences
- Company filters in MCP read up to 500 recent signals and filter in code; fine at today's volume, a database filter later.
- REST callers that treated any 200 from `/brief` as success now see 502 or 503 when Gemini fails.
