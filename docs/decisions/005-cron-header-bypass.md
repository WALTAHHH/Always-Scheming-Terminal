# 005: Auth bypass for ingest/extract/retag cron routes: `x-vercel-cron: 1`

Date: 2026-09. Recorded by Hermanito before the Web Factory handover; moved here from the root `decisions.md` on 2026-12-14.

Status: Superseded in 2026-12 by decision 006.

## Context
Ingest, extract-signals, and retag endpoints needed to be callable by Vercel cron without user auth while still being protected from public abuse.

## Decision
Check `x-vercel-cron: 1` header as the bypass condition on those three routes.

## Alternatives considered
Secret token in env var, IP allowlist.

## Rationale
Vercel injects `x-vercel-cron: 1` on cron-triggered requests. It's reliable, zero-config, and doesn't require a rotating secret. Routes still reject unauthenticated browser requests.

## Consequences
Any route using this bypass must check the header explicitly. Do not apply the bypass broadly — only ingest, extract-signals, and retag.
