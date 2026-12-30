# 067: One way back to the home page

Date: 2026-12-30

## Context
Matt noticed that Markets and other pages had no obvious way back to the home page. The main header's logo linked home but did not look like a link. The API explorer, admin, plans, developer and policy pages had a small "← Terminal" link, some with a page name beside it and some without.

## Decision
Every page except the home page starts its header with "← logo Terminal | page name" (`src/components/HeaderHome.tsx`). The first part links home. The home page keeps the full name. Slim headers are now the same height as the main one. The Markets page no longer links to itself in the header.

Sign-in, set-password and `/connect` stay without it: they are single steps with no home page to go back to yet.

## Alternatives
Feed and Markets tabs in every header. They do not say which page a reader is on outside those two, and on phones they repeat the home page's own tabs.

## Consequences
A new page passes its name: `<Header page="…" />` or `<HeaderHome page="…" />`. `HeaderHome.test.tsx` fails if a page leaves it out.
