# 004: AST MCP tool: `ast_brief` live (Phase 5)

Date: 2026-09. Recorded by Hermanito before the Web Factory handover; moved here from the root `decisions.md` on 2026-12-14.

## Context
Phase 5 goal was to expose AST intelligence via MCP so Hermanito can query it directly.

## Decision
`ast_brief` tool is live. Answers natural-language queries about gaming industry signals, news, and entities.

## Consequences
Hermanito can call `mcp__ast__ast_brief` for gaming intel without leaving the conversation. Auth flows through the existing AST API.
