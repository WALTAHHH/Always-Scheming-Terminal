/**
 * What the MCP server says about itself: its instructions and each tool's
 * name, title and description. The server (`/api/mcp`) and the developer page
 * (`/developers`) both read this file, so the page cannot fall behind.
 * `mcp-tools.test.ts` checks the static files that list the tools.
 */

/** Sent to clients on initialize; tells the model which tool answers which question. */
export const SERVER_INSTRUCTIONS = `Always Scheming Terminal (AST) covers the gaming industry for investors: news, investment signals and more than 80 tracked companies.
- One company ("what's going on with Tencent?"): call ast_get_company with its name, alias or ticker. It returns the profile, who owns it, what it owns, and its recent signals. News stories are not in it: call ast_get_items for those.
- Dates: published_at is when an article ran, not when the event happened, so say "reported on" unless the text gives the event's own date. A company's signals can be months old: give each its date, and when you name a period, name only the one your results cover.
- Link the source URLs. Do not add pictures that AST did not return.
- Deals, earnings, layoffs and other events across the industry: ast_get_signals, filtered by signal_type, company or since. Signals can miss a story, so check ast_get_items before saying that nothing happened.
- Raw news items: ast_get_items, filtered by company, dates, importance or theme. Most frontier tech (world models, smart glasses, voice AI and the like) does not become a signal; find it with ast_get_items and a theme such as world-models.
- On a schedule ("what is new since yesterday's run?"): ast_get_new_stories. Keep the cursor from each answer and send it on the next run.
- A written answer with citations: ast_brief (costs more; not available to the public demo key).
- The user's own saved feed filters, on a Pro or API account ("my Tencent filter", "what's new in my saved searches?"): ast_get_saved_filters lists them; ast_run_saved_filter returns the newest items one matches, the same items the user sees in their feed.
Scores run 0 to 1; 0.5 and above is notable. Dates are ISO 8601. Each signal and item carries a source URL to cite.`;

export interface McpTool {
  title: string;
  /** Opening of the description, short enough to stand alone on the developer page. */
  summary: string;
  /** The rest of the description. The server sends summary + detail as one text. */
  detail: string;
}

/** In the order the developer page and `mcp.json` list them. */
export const MCP_TOOLS = {
  ast_get_company: {
    title: "Company profile",
    summary:
      "One gaming company's profile, known owners and holdings, and recent signals in one call",
    detail:
      ". The profile has ticker, exchange, segment, description, aliases and, for listed companies, the market cap in billions of USD with the time it was read (market_cap_as_of, refreshed daily). Ownership can be incomplete. Recent signals can be months old: recent_signals_published gives the oldest and newest date among them, or null when there are none. News stories are not included: call ast_get_items for those. Accepts a name, alias or ticker.",
  },
  ast_get_signals: {
    title: "Investment signals",
    summary:
      "Get recent investment signals (M&A, fundraising, earnings, layoffs, leadership…) extracted from gaming industry news.",
    detail:
      " Each signal has a relevance score (0-1) with a one-sentence reasoning and the ratings it is computed from (listed_impact 0-3, scale 0-3, certainty 0-2, format), the tagged companies, a source URL, and report_count for how many reports AST holds of the same story, this one included. Ordered newest first by publish date.",
  },
  ast_get_items: {
    title: "News items",
    summary:
      "Get recent gaming industry news items",
    detail:
      " with source URL, publish date, a body excerpt from the feed (up to 1,000 characters, may be null), tags (company, platform, category, theme), importance score and origin_cluster_id, newest first. Items that share an origin_cluster_id report the same story; count distinct values to count independent origins. Filter by theme for frontier topics, e.g. world-models, voice-ai, smart-glasses, xr-input, ai-dev-tools, ai-game-creation, generative-npcs, patents.",
  },
  ast_get_new_stories: {
    title: "New since last time",
    summary:
      "Get only the stories that reached AST since your last run, one entry per story",
    detail:
      ", oldest arrival first, with source URL, companies, the strongest signal, report_count and links to the other new reports. Made for scheduled agents: keep the cursor from each answer and pass it on the next run with the same filters. An empty list means nothing new. When has_more is true, call again now with the new cursor. New reports of stories that arrived before your last run are only counted (repeats_left_out). Stories appear a little over two hours after AST stores them, once they are tagged and scored.",
  },
  ast_get_entities: {
    title: "Tracked companies",
    summary:
      "List the gaming companies AST tracks",
    detail:
      ": canonical name, ticker, exchange, segment, market cap (billions USD) with the time it was read, and whether it is public. Use ast_get_company for one company in depth.",
  },
  ast_brief: {
    title: "Research brief",
    summary:
      "Get a synthesized brief answering a natural-language question about gaming industry news, with numbered citations into the source items it used.",
    detail:
      " Retrieval-augmented over AST's item database. Best for questions like 'What happened with Roblox in the last 30 days?' or 'Summarize recent M&A activity.' A period in the question ('this month', 'since October') starts the search there unless you give date_from; period in the answer says which dates were read from it. Read status first: answered; partly_answered (the brief says what is missing); not_answered (the sources are close but do not answer it; closest lists closer stories your filter hid, if any); outside_dates or outside_company (your filter, or the period your question names, hid the stories in closest, so ask again without it); no_match (AST does not cover it, so use another source). A Free account's briefs read only the last 7 days, whatever the dates asked for, so there no_match can mean that the stories are older. Not available to the public demo key.",
  },
  ast_get_saved_filters: {
    title: "Saved filters",
    summary:
      "List the feed filter sets the user saved in AST",
    detail:
      ": each has an id, a name, its filters (sources, categories, platforms, themes, companies, segments, search text, and whether items must match any or all of them) and a one-line description. Run one with ast_run_saved_filter. The user saves and deletes sets in AST's filter drawer; this tool only reads them. Needs a Pro or API account.",
  },
  ast_run_saved_filter: {
    title: "Run a saved filter",
    summary:
      "Get the newest news items that match one of the user's saved filter sets",
    detail:
      ", by the same rule as the AST feed, newest first. Each item has its title, source URL, source name, publish date, importance score and tags. The answer also says how many items were read (scanned), how far back (scanned_back_to) and whether that covered the whole date range (scan_complete). Needs a Pro or API account.",
  },
} as const satisfies Record<string, McpTool>;

export type McpToolName = keyof typeof MCP_TOOLS;

/** Title and full description, as `registerTool` takes them. */
export function toolInfo(name: McpToolName): { title: string; description: string } {
  const { title, summary, detail } = MCP_TOOLS[name];
  return { title, description: summary + detail };
}
