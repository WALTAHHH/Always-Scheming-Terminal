# 001: Repo: WALTAHHH/Always-Scheming-Terminal — Wolo pushes branch, orchestrator merges to main

Date: 2026, month not recorded. Recorded by Hermanito before the Web Factory handover; moved here from the root `decisions.md` on 2026-12-14.

Status: Superseded on 2026-12-12 by the Web Factory merge policy (`web-factory/framework/agreements.md`): every change goes through a squash-merged PR.

## Context
Wolo's committer email blocks Vercel preview deploys.

## Decision
Wolo pushes feature branches. Orchestrator merges to main after card is done. No PRs opened from Wolo branches.

## Consequences
Orchestrator must actively merge branches after each completed card. `git checkout main && git merge origin/<branch>` with GH_TOKEN-authenticated remote.
