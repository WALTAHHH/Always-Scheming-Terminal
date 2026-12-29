# 064: Add a story by its link

Date: 2026-12-29. Matt asked for a field on the admin page: drop a link, get the story in AST, tagged.

## Context
A story reached AST only through a feed. One seen elsewhere, or on a site AST does not follow, could not be added.

## Decision
- Admin > Pipeline has an "Add a story" field (`/api/admin/add-story`, `src/lib/add-story.ts`). One link, one click.
- AST reads that one page for its own title, summary, date and publisher (meta tags and JSON-LD). It never stores the article text. When the page refuses, or gives no title or date, the form asks for the missing parts.
- The story then takes the same steps as one from a feed (`processNewItems` in `src/lib/ingest.ts`): rule tags, embedding, companies, AI tags, score, signal. This runs at once. Same-story links are made by the next ingest.
- The 30-day age limit and the keyword filters for broad feeds do not apply: a person chose the story.
- It is filed under the publisher's source when AST has an active one. Otherwise a source is made with `manual:<host>` as its feed address. Ingest, the health checks and company watch's source count leave those out.
- A link already in AST is not added twice, and a story added by link is not stored again when its feed brings it. `content.external_id` is `manual:<link>`.
- "Remove" takes back the story just added. It works only on stories added by link.
- The page is fetched only from public addresses, checked on every redirect inside the connection's own DNS lookup.

## Alternatives
- Wait for the next scheduled run for the AI steps, which Matt allowed: AST has no batch pricing, so it costs the same, and the scheduled signal run takes the newest stories first, so an older story might never be scored.
- One "Added by hand" source for everything: hides who published the story.
- A preview step before saving: an extra click each time. Remove covers mistakes.

## Consequences
- A new publisher appears in the feed's source filter and in Admin > Sources ("Stories added by link").
- Signals made this way send no watchlist alerts, like others made during ingest (decision 036).
- Sites that block automated readers need the title and date typed in.
- No database change.
