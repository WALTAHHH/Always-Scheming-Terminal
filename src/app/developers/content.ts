/**
 * What the /developers page says (decision 019).
 *
 * Facts that live elsewhere in the code are read from there where the page can
 * import them: REST endpoints and page sizes from the OpenAPI spec, the 401
 * body from the auth check, the key limit from the key rules. The MCP tool list
 * and example questions repeat the server's own words, and page.test.tsx asks
 * the real MCP route for its tools and instructions, so either one drifting
 * fails a test before it misleads a developer.
 */
import openapi from "../../../public/api/v1/openapi.json";
import { API_KEY_HELP } from "@/lib/api-auth";
import { MAX_ACTIVE_KEYS } from "@/lib/api-keys";

/** Production address, the same one the OpenAPI spec names. */
export const API_BASE = openapi.servers[0].url;
export const SITE = new URL(API_BASE).origin;
export const MCP_URL = `${SITE}/api/mcp`;

/** Stands where the reader's own key goes in every snippet. */
export const KEY = "<your-key>";

export interface Snippet {
  id: string;
  label: string;
  code: string;
  note?: string;
}

export const NO_KEY_CURL: Snippet = {
  id: "curl-no-key",
  label: "Signals, no key",
  code: `curl "${API_BASE}/signals?limit=3"`,
};

export const REST_SNIPPETS: Snippet[] = [
  {
    id: "curl-signals",
    label: "Latest signals",
    code: `curl -H "Authorization: Bearer ${KEY}" \\\n  "${API_BASE}/signals?limit=3"`,
    note: "Signals answer with or without a key, so this shows the shape of the data, not that your key works.",
  },
  {
    id: "curl-items",
    label: "Check your key",
    code: `curl -H "Authorization: Bearer ${KEY}" \\\n  "${API_BASE}/items?limit=3"`,
    note: "News items need a key. A 200 here means yours works.",
  },
];

const json = (value: unknown) => JSON.stringify(value, null, 2);

export const MCP_SNIPPETS: Snippet[] = [
  {
    id: "mcp-claude-code",
    label: "Claude Code",
    code: `claude mcp add --transport http ast ${MCP_URL} \\\n  --header "Authorization: Bearer ${KEY}"`,
    note: "Run it in a terminal, then type /mcp in Claude Code to see the connection.",
  },
  {
    id: "mcp-claude-desktop",
    label: "Claude Desktop",
    code: json({
      mcpServers: {
        ast: {
          command: "npx",
          // No space after "Authorization:". Claude Desktop on Windows splits
          // arguments at spaces, so the value with a space goes in env.
          args: ["-y", "mcp-remote", MCP_URL, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${KEY}` },
        },
      },
    }),
    note: "Settings, Developer, Edit Config opens claude_desktop_config.json. This uses the mcp-remote package, so Node.js must be installed. Restart Claude Desktop after saving.",
  },
  {
    id: "mcp-cursor",
    label: "Cursor",
    code: json({ mcpServers: { ast: { url: MCP_URL, headers: { Authorization: `Bearer ${KEY}` } } } }),
    note: "Save as ~/.cursor/mcp.json, or .cursor/mcp.json in one project. Keep a file with your key out of git.",
  },
];

/** `answer` is quoted from the MCP server's own instructions (checked by page.test.tsx). */
export const QUESTIONS: { question: string; tool: string; answer: string }[] = [
  {
    question: "What's going on with Tencent?",
    tool: "ast_get_company",
    answer: "It returns the profile, who owns it, what it owns, and its recent signals.",
  },
  {
    question: "Which game studios were acquired this month?",
    tool: "ast_get_signals",
    answer: "Deals, earnings, layoffs and other events across the industry",
  },
  {
    question: "What is new in world models?",
    tool: "ast_get_items",
    answer: "Frontier tech (world models, smart glasses, voice AI and the like) has no signals by design",
  },
  {
    question: "What happened with Roblox in the last 30 days?",
    tool: "ast_brief",
    answer: "A written answer with citations",
  },
  {
    question: "What's new in my saved searches?",
    tool: "ast_run_saved_filter",
    answer: "returns the newest items one matches, the same items the user sees in their feed.",
  },
];

/** Name, title and the opening of the description, as the MCP server gives them (checked by page.test.tsx). */
export const TOOLS: { name: string; title: string; summary: string }[] = [
  {
    name: "ast_get_company",
    title: "Company profile",
    summary: "Everything AST knows about one gaming company in one call",
  },
  {
    name: "ast_get_signals",
    title: "Investment signals",
    summary:
      "Get recent investment signals (M&A, fundraising, earnings, layoffs, leadership…) extracted from gaming industry news.",
  },
  {
    name: "ast_get_items",
    title: "News items",
    summary: "Get recent gaming industry news items",
  },
  {
    name: "ast_get_entities",
    title: "Tracked companies",
    summary: "List the gaming companies AST tracks",
  },
  {
    name: "ast_brief",
    title: "Research brief",
    summary:
      "Get a synthesized brief answering a natural-language question about gaming industry news, with numbered citations into the source items it used.",
  },
  {
    name: "ast_get_saved_filters",
    title: "Saved filters",
    summary: "List the feed filter sets the user saved in AST",
  },
  {
    name: "ast_run_saved_filter",
    title: "Run a saved filter",
    summary: "Get the newest news items that match one of the user's saved filter sets",
  },
];

export interface Endpoint {
  method: string;
  path: string;
  summary: string;
  needsKey: boolean;
}

interface Operation {
  summary?: string;
  security?: unknown[];
}

/** Every operation in the OpenAPI spec, except the ones only an admin can call. */
export const ENDPOINTS: Endpoint[] = Object.entries(openapi.paths as Record<string, Record<string, Operation>>).flatMap(
  ([path, operations]) =>
    Object.entries(operations)
      .filter(([, op]) => !/\(admin\)/i.test(op.summary ?? ""))
      .map(([method, op]) => ({
        method: method.toUpperCase(),
        path: `/api/v1${path}`,
        summary: op.summary ?? "",
        needsKey: (op.security ?? []).length > 0,
      }))
);

/** The body a call without a key gets, from the check that sends it. */
export const UNAUTHORIZED_EXAMPLE = json({
  error: "Missing API key. Send it as an Authorization header: Authorization: Bearer <key>.",
  ...API_KEY_HELP,
});

export const ERRORS: { status: string; meaning: string }[] = [
  { status: "400", meaning: "A parameter has a bad value. /items also rejects any parameter it does not know, and names it." },
  { status: "401", meaning: "The key is missing, unknown or revoked. The body says how to send one and where to get it." },
  { status: "403", meaning: "The demo key asked for a brief. Use your own key." },
  { status: "502, 503", meaning: "The language model behind briefs failed or is unavailable. You get an error, never a made-up answer." },
];

function maxLimit(path: "/signals" | "/items"): number {
  const params = openapi.paths[path].get.parameters as { name: string; schema: { maximum?: number } }[];
  const max = params.find((p) => p.name === "limit")?.schema.maximum;
  if (max === undefined) throw new Error(`The OpenAPI spec gives no maximum limit for ${path}`);
  return max;
}

const BRIEF_MAX =
  openapi.paths["/brief"].post.requestBody.content["application/json"].schema.properties.limit.maximum;

/** Only limits the code enforces. Per-key rate limits and scopes are not enforced (decision 007), so they are not here. */
export const LIMITS: string[] = [
  `Up to ${MAX_ACTIVE_KEYS} active keys per account. Revoke one to make another.`,
  `Page size: up to ${maxLimit("/signals")} signals, ${maxLimit("/items")} items, and ${BRIEF_MAX} sources per brief.`,
  "Data refreshes once a day: news at 08:00 UTC, signals from 08:15 UTC. Polling more often returns the same data, so please cache it.",
];
