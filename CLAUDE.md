# Always Scheming Terminal (AST)

An investment-intelligence layer for the gaming industry: a free news feed, a paid agentic API (REST, with MCP on top), and a long-term dataset. The Web Factory rules (`web-factory/CLAUDE.md` and `framework/agreements.md`) apply here. This file adds what is specific to this repo.

## Read first
`docs/STATUS.md`, then `docs/owner-decisions.md`. Strategy is in `docs/context.md`. Decisions are in `docs/decisions/`. The original product spec is `README.md`; the phase 4 accounts plan is `docs/phase4-accounts-plan.md`.

## Stack
- Next.js 16 App Router, React 19, TypeScript. Tailwind v3.
- Supabase Postgres and Supabase Auth through `@supabase/ssr`. Server code uses the service-role key, which bypasses row-level security, so each API route names its own auth check. `src/middleware.ts` does not run on `/api/*` (decision 073). Never add a `middleware` or `proxy` file in the repo root: Next 16 would run it instead (decision 044).
- Scheduled and chained routes authenticate with `CRON_SECRET` through `src/lib/cron-auth.ts` (decision 006). Admin checks go through `requireAdmin()` in `src/lib/admin-auth.ts`.
- Gemini tags and scores ingested items. Resend sends digest and alert email.
- HTTP MCP route in `src/app/api/mcp/` (its tool names and descriptions are in `src/lib/mcp-tools.ts`). Public discovery files in `public/` (`llms.txt`, `.well-known/`) and `src/app/openapi.json`.
- Hosted on Vercel. Crons in `vercel.json`: ingest 10:00 and 22:00 UTC, signal extraction 11:00 and 23:00 UTC (decision 060), market value refresh daily 08:10 UTC, earnings check daily 08:30 UTC, next-morning company email daily 13:00 UTC (decision 045).

## The four commands
| Name | Command | Covers |
|---|---|---|
| test | `npm test` | Vitest, `src/**/*.test.{ts,tsx}`, no network or database needed |
| lint | `npm run lint` | ESLint (`eslint.config.mjs`), Next's recommended rules; `any` and unescaped entities warn (decision 013) |
| typecheck | `npm run typecheck` | `tsc --noEmit` over the repo |
| build | `npm run build` | Lint errors, then `next build`. Needs `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` set; placeholder values are enough (`https://example.supabase.co`, `x`, `x`) |

The only CI workflow is `AI review` (`.github/workflows/ai-review.yml`, decision 012): Claude reviews each non-draft PR read-only and `github-actions[bot]` posts the verdict. It does not run tests. The Vercel preview build is the other check.

## Sensitive paths (Matt approves the PR)
`.github/CODEOWNERS` is the list, and the `protect-main` ruleset enforces it: a PR that touches any of these paths cannot merge without Matt's Code Owner review. In short: `.github/`, auth and session code (`src/middleware.ts`, `src/lib/*-auth.ts`, the API limits (`src/lib/api-limits.ts`, `src/lib/api-keys-shared.ts`), `src/lib/supabase*.ts`, `src/app/auth/`, `src/app/api/auth/`), admin, ingest, sources, request-access and MCP routes, `supabase/`, `vercel.json`, `next.config.ts`, and `public/.well-known/`.

A cloud PR is authored as `WALTAHHH`, and GitHub does not let the author approve, so a cloud PR on a code-owned path cannot merge. For those, push the branch from cloud, then open the PR as `waltahhh-claude` from Matt's PC. PRs that touch no code-owned path need no approval: merge after a separate review and a green Vercel check.

## Rules for this repo
- `main` accepts squash merges only, through a PR, with linear history (ruleset `protect-main`). Merged branches are deleted automatically.
- Matt runs SQL on the live database himself. Commit it under `supabase/migrations/` as the next number (`011` is used twice), with any rollback or check script under `supabase/ops/`.
- Anything named `NEXT_PUBLIC_*` ships to the browser.
- Supabase project ref is `ekynojgesnxhjtblwbyq`. Never point at household-planner's project.
- This repo is public. Security findings stay out of `docs/STATUS.md`, PR text and commit messages until the fix is merged. They are tracked privately in `web-factory/docs/projects.md`.
- `scripts/qa-login.md` explains how to sign in a local build as the tester account. It needs the production `.env.local`, so only on Matt's PC.
