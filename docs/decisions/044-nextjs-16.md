# 044: Next.js 16

Date: 2026-12-24. Requested by Matt.

## Decision
- Next.js and `eslint-config-next` move from 15.5 to 16.5. Builds use Turbopack, the new default.
- The old `middleware.ts` in the repo root is deleted. Next 15 ignored it because the app lives in `src/`. Next 16 with Turbopack runs it **instead of** `src/middleware.ts`, which would skip the sign-in gate. The build prints no warning. `src/middleware.location.test.ts` fails if such a file comes back.
- `src/middleware.ts` keeps its name. Next 16 calls the name deprecated and prefers `proxy.ts`, which also moves the code from the Edge runtime to Node. That is a separate change to a code-owned file.
- `next build` no longer runs ESLint, so `npm run build` runs `eslint . --quiet` first. A lint error still fails the Vercel check (decision 013).
- Five new React rules (`set-state-in-effect`, `refs`, `purity`, `preserve-manual-memoization`, `immutability`) report as warnings: existing code breaks them in 69 places. They matter mainly for the React Compiler, which stays off.

## Checked
Both versions ran side by side against a mock database. 189 requests (pages, prefetch and `.rsc` addresses, discovery files, API routes; signed in and signed out) gave the same status and redirect. 10 pages at desktop and phone widths looked the same.

## Consequences
- Oldest supported browsers: Chrome, Edge and Firefox 111, Safari 16.4.
- Browser code grows by about 30 kB per page compressed (sign-in 217 to 248 kB, `/developers` 236 to 266 kB).
- Resized images are cached for 4 hours, up from 1 minute.
