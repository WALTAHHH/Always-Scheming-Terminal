# 012: Automatic PR review as a GitHub Action

Date: 2026-12-17. Web Factory phase 2 (`web-factory/framework/agreements.md`), requested by Matt.

## Context
The factory merge policy needs a separate review before merge, recorded with counts. Until now that review was a second Claude session posting a comment as `WALTAHHH`, the same account that authors cloud PRs, so GitHub could not count it as an approval. Phase 2 moves the reviewer into a GitHub Action, so the review comes from a distinct identity (`github-actions[bot]`) and can be made required.

## Decision
- `.github/workflows/ai-review.yml` runs on `pull_request` (opened, synchronize, reopened, ready for review), never `pull_request_target`. Drafts and pull requests from forks are skipped.
- `anthropics/claude-code-action`, pinned to a commit, runs Claude (`claude-opus-5-5`) with read-only tools: `Read`, `Grep`, `Glob`, `gh pr view`, `gh pr diff`. It cannot edit, push, post or run the PR's code. It returns a verdict as structured output (approve or request changes, summary, counts, findings).
- `.github/scripts/post-ai-review.sh` posts that verdict as a review from `github-actions[bot]` with the job's short-lived `GITHUB_TOKEN`, and fails the job when changes are requested or no verdict came back. A security concern always requests changes, and the review names only the file, because the repo is public.
- The check is named `AI review`, so the ruleset can require it.

## One-time setup (Matt)
1. Add a repository secret (Settings > Secrets and variables > Actions): `CLAUDE_CODE_OAUTH_TOKEN`, made with `claude setup-token` on a machine signed in to Matt's Claude plan, so reviews use the plan's limits. `ANTHROPIC_API_KEY` works instead and is billed per use.
2. Settings > Actions > General > Workflow permissions: tick "Allow GitHub Actions to create and approve pull requests". Without it the review is posted as a comment and cannot approve.
3. Ruleset `protect-main`: add `AI review` as a required status check. Optionally set required approvals to 1. Whether GitHub counts a `github-actions[bot]` approval toward that number is not settled in GitHub's docs; the required status check works either way.

## Alternatives
- `pull_request_target`: would review fork PRs with secrets available, the classic route to leaking them. Ruled out by the agreements.
- Letting Claude post the review itself: gives the model a write tool that text in the PR could steer. A separate step that only parses JSON keeps writes out of the model's reach.
- Running tests in the review job: would run PR code in a job that holds the Claude credential. Tests belong in a separate CI job with no secrets.

## Consequences
- Every non-draft PR uses one review run, again on each push. `concurrency` cancels a run when a newer push arrives.
- The workflow lives in `.github/`, a code-owned path, so changes to it need Matt.
- The pinned action bundles a fixed Claude Code version, and a newer model can refuse an older one (`claude_code_version_too_old`; `claude-opus-5-5` needs 2.1.280 or newer). When changing the model, bump the action pin to a release whose bundled version supports it.
- The reviewer is one more opinion, not a replacement for Matt's Code Owner review on sensitive paths.
- Text in a PR can still try to sway the verdict. Its only reach is the verdict and the review text.
