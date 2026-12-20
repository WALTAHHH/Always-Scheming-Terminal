# Source Backlog

> Sources we want to add but can't yet (no RSS, paywalled, or need scraper infrastructure).
> When we build the generic sitemap scraper, work through this list.

---

## No RSS Feed (needs scraper)

| Source | Author | URL | Type | Notes |
|--------|--------|-----|------|-------|
| Owen Mahoney | Owen Mahoney (ex-Nexon CEO) | owenmahoney.ai | Blog | 8 posts, monthly-ish. Has sitemap.xml. Gaming exec perspective. |
| Sebastian Park | Sebastian Park | sebastianpark.substack.com | Newsletter | Substack exists but RSS feed is empty. Revisit periodically — may start publishing. |
| Meta AI / Meta Research blog | Meta | ai.meta.com/blog | Blog | Frontier (Field Notes). Page answered 200 on 2026-12-18 but held no items, so it is likely rendered by JavaScript. |
| Microsoft AI | Microsoft | microsoft.ai | Blog | Frontier (Field Notes). Answered 403 to curl on 2026-12-18. |
| World Labs | World Labs | worldlabs.ai | Blog | Frontier (Field Notes): world models. No feed found (404) on 2026-12-18. |
| arXiv cs.HC and cs.GR | arXiv | export.arxiv.org/rss/cs.HC, export.arxiv.org/rss/cs.GR | Papers | Frontier (Field Notes). Answered 403 to curl on 2026-12-18, probably a user-agent block. Not ruled out: add it in Admin > Sources and run a manual fetch, which uses the ingest worker's user agent (`AlwaysSchemingTerminal/1.0`). arXiv also serves `rss.arxiv.org/rss/<category>`. |

## Paywalled / Subscriber-Only

*Add sources here where RSS only shows titles/teasers and full content requires subscription.*

| Source | Author | URL | Type | Notes |
|--------|--------|-----|------|-------|

## Wishlist (haven't researched yet)

*Interesting voices or publications to investigate for RSS availability.*

| Source | Author / Org | URL | Notes |
|--------|-------------|-----|-------|

---

## Frontier sources with RSS (Field Notes, 2026-12-18)

All nine were added in Admin > Sources on 2026-12-20 and fetched without errors. The three marked broad keep only items that match the keyword allowlist in `src/lib/source-filters.ts`: their first fetch kept 10 of 90 items (The Verge 5 of 10, Android Central 5 of 50, Simon Willison 0 of 30). OpenAI News's first fetch, before the 30-day limit on stored items, stored about 1,480 posts going back years.

| Source | Feed | Covers |
|--------|------|--------|
| Google DeepMind blog | https://deepmind.google/blog/rss.xml | World models (Genie), lab releases |
| Google Keyword: DeepMind | https://blog.google/technology/google-deepmind/rss/ | Same, product framing |
| OpenAI News | https://openai.com/news/rss.xml | Lab releases (voice, realtime) |
| Hugging Face blog | https://huggingface.co/blog/feed.xml | Open models, voice, 3D |
| Android Central (broad) | https://www.androidcentral.com/feeds/all | Android XR and Meta glasses |
| The Verge (broad) | https://www.theverge.com/rss/index.xml | Wearables, consumer AI |
| Latent Space | https://www.latent.space/feed | AI engineering frontier |
| Import AI | https://importai.substack.com/feed | Weekly AI research digest |
| Simon Willison (broad) | https://simonwillison.net/atom/everything/ | AI tools in practice |

## Active Sources (for reference)

See Admin > Sources or the `sources` table for current active feeds: 51 active on 2026-12-20 (42 before the frontier sources).

*Last updated: 2026-12-20*
