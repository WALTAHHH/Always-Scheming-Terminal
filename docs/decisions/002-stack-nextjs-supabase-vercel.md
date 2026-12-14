# 002: Stack: Next.js + Supabase + Vercel

Date: 2026, month not recorded. Recorded by Hermanito before the Web Factory handover; moved here from the root `decisions.md` on 2026-12-14.

## Context
Needed a stack for a real-time news aggregation and intelligence platform.

## Decision
Next.js App Router + Supabase (Postgres) + Vercel hosting.

## Alternatives considered
Remix, plain Express + Postgres.

## Rationale
Next.js App Router + Vercel is a tight deployment loop. Supabase provides Postgres with RLS and a JS client over HTTPS — consistent with other projects in the stack.

## Consequences
Supabase ref: `ekynojgesnxhjtblwbyq`. Do not mix with household-planner ref (`rzykrbnpnafqtcxtyual`).
