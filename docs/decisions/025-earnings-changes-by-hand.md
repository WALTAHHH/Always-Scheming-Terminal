# 025: Earnings changes start as checked findings in a code file

Date: 2026-12-22. Matt chose to build the "What changed" block for Roblox and Take-Two first. First recorded as 024, a number another decision also took.

## Context
The spec (`docs/earnings-language-spec.md`) has a model extract changes from each quarter's shareholder letter or earnings release and code check them. No automatic version has been tested, and Matt has not yet judged whether the findings are useful.

## Decision
- The two comparisons live in `src/lib/earnings-changes.ts`, keyed by ticker, written by reading the documents. The drawer shows them through `src/components/EarningsChanges.tsx`.
- Findings are paraphrased, with page numbers for letters and links to both documents. The documents' text is not copied into the repo, which is public.
- A subsidiary that carries its parent's ticker does not show the parent's comparison.
- Matt marks each change useful or noise before more companies or automatic extraction are added.

## Alternatives
- Build the fetcher, extraction and a table first: needs a migration, a scheduled route and a SEC contact address, all before knowing whether readers want the result.

## Consequences
- The file needs an edit each quarter. Roblox and Take-Two next report around February 2027; until then the block names the quarters it compares, so it does not read as newer than it is.
- REST and MCP do not carry these findings yet.

## Update, 2026-12-22
Matt marked all 8 changes useful. Unity, Playtika and NetEase were added the same way, which completes the five comparisons the spec asks him to judge. A claim that something is new or no longer mentioned is checked against the full text of both releases, footnotes included.
