# 013: ESLint with a warning baseline

Date: 2026-12-18. Updated by decision 044: `next build` no longer lints, so the build script does. Requested by Matt ("set up lint", Web Factory's four commands).

## Context
`npm run lint` ran `next lint`, which found no ESLint config and stopped at an interactive prompt. `next lint` is deprecated from Next 15.5. A first run of Next's recommended rules (`next/core-web-vitals`, `next/typescript`) over 318 files found 128 errors and 70 warnings in 84 files: 82 `no-explicit-any`, 34 triple-slash Vitest references in tests, 6 `no-unescaped-entities`, 6 `prefer-const`.

## Decision
- `eslint.config.mjs` (flat config) extends Next's two recommended configs; `npm run lint` runs `eslint .`.
- `no-explicit-any` and `no-unescaped-entities` report as warnings, so the existing code passes and any other rule break fails.
- Test files may use `/// <reference types="vitest" />`, the pattern every test here uses.
- The 6 `prefer-const` errors were fixed (3 test files).

## Alternatives
- Fix all 128 errors in one PR: touches many files, some code-owned (`src/app/auth/`), so it would need Matt's review for no behaviour change.
- Turn the rules off: hides the debt instead of showing it.

## Consequences
`npm run lint` exits 0 with 157 warnings. Lowering the count is follow-up work; a rule goes back to error once its warnings reach zero. `next build` runs ESLint when a config exists, so a lint error now fails the build and with it the required Vercel check. Warnings do not.
