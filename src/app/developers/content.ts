/**
 * What the /developers page says (decision 019).
 *
 * Facts that live elsewhere in the code are read from there: the MCP tools
 * from the list the server registers, REST endpoints and page sizes from the
 * OpenAPI spec, the 401 body from the auth check, the key limit from the key
 * rules. The example questions quote the server's instructions, and
 * page.test.tsx fails if a quote no longer matches.
 */
import openapi from "../../../public/api/v1/openapi.json";
import { API_KEY_HELP } from "@/lib/api-auth";
import { MAX_ACTIVE_KEYS } from "@/lib/api-keys";
import { RECENT_DAYS } from "@/lib/api-keys-shared";
import { VISITOR_REQUESTS_PER_MINUTE } from "@/lib/api-limits";
import { MCP_TOOLS } from "@/lib/mcp-tools";
import { PLAN_LIMITS } from "@/lib/plan-limits";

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
  code: `curl "${API_BASE}/signals?signal_type=acquisition&limit=3"`,
};

/** One signal as the API sent it on 2026-12-24. page.test.tsx checks its fields against the OpenAPI spec. */
export const SAMPLE_SIGNAL = {
  id: "ea88c9e9-716b-4f46-8067-4aca79768661",
  signal_type: "acquisition",
  summary: "Roblox acquires AI platforms Customuse and Flowstate to enhance creator tools.",
  investment_relevance_score: 0.73,
  reasoning:
    "Roblox, a major platform holder, acquiring AI companies to improve its creator tools could impact its platform's appeal and future growth, potentially affecting its share price.",
  relevance_factors: { listed_impact: 2, scale: 2, certainty: 2, format: "news" },
  companies: ["Roblox"],
  title: "Roblox acquires Customuse and Flowstate to expand AI capabilities",
  url: "https://www.pocketgamer.biz/roblox-acquires-customuse-and-flowstate-to-expand-ai-capabilities/",
  published_at: "2026-12-21T10:50:00+00:00",
  created_at: "2026-12-21T15:29:17.895559+00:00",
  report_count: 1,
};

export const REST_SNIPPETS: Snippet[] = [
  {
    id: "curl-signals",
    label: "Signals about one company",
    code: `curl -H "Authorization: Bearer ${KEY}" \\\n  "${API_BASE}/signals?company=Nintendo"`,
    note: `A key from a Pro account lifts the ${RECENT_DAYS}-day limit. Signals scoring under 0.3 are left out unless you send min_score.`,
  },
  {
    id: "curl-items",
    label: "News about one company",
    code: `curl -H "Authorization: Bearer ${KEY}" \\\n  "${API_BASE}/items?company=Nintendo&limit=20"`,
    note: "News items need a key, so a 200 here means yours works. For the next page, send next_cursor from the answer as cursor. It is null on the last page.",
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

export interface SignInApp {
  name: string;
  /** Where in the app to start. */
  start: { href: string; label: string };
  steps: string[];
}

/** The apps in MCP_APPS (decision 023). Their own menus, as they were on 2026-12-26 when both were connected live. */
export const SIGN_IN_APPS: SignInApp[] = [
  {
    name: "Claude",
    start: { href: "https://claude.ai/customize/connectors", label: "Connectors in Claude" },
    steps: [
      "Choose Add, then Add custom connector.",
      "Paste the address and click Continue. Keep the sign-in option marked Detected, leave the headers empty and click Add.",
      "Click Connect if it is shown, sign in to AST and approve.",
      "If Claude shows a page called One last check, click its button. The page can stay open after it has worked, so look in Claude.",
    ],
  },
  {
    name: "ChatGPT",
    start: { href: "https://chatgpt.com/plugins", label: "Plugins in ChatGPT, on the web" },
    steps: [
      "Click the plus button, then Add custom MCP server. If it is missing, your plan or workspace may not allow it.",
      "Name it, paste the address and choose OAuth. If ChatGPT asks how to identify itself, choose Client ID Metadata Document (CIMD).",
      "Accept the warning and choose Create as a plugin. Install it, sign in to AST and approve.",
      "In a chat, type @ and pick it.",
    ],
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
    answer: "Most frontier tech (world models, smart glasses, voice AI and the like) does not become a signal",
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

/** What the data covers. Counts are rounded down from the live API on 2026-12-24 (53 sources, 84 companies). */
export const COVERAGE: { term: string; detail: string }[] = [
  { term: "Sources", detail: "More than 50 feeds: games trade press, newsletters, tech news and research papers. /sources lists them all." },
  { term: "Companies", detail: "More than 80 tracked gaming companies, public and private, with ticker, segment and known owners. /entities lists them all." },
  { term: "News items", detail: "Each story with its source link, a short excerpt, tags and an importance score. Reports of the same story share an origin_cluster_id." },
  { term: "Signals", detail: "The stories read as investment events, such as acquisitions, funding, earnings and layoffs, each with a score and the reason for it. A model picks them and can miss one, so check the news items too." },
  { term: "Good to know", detail: "Company tags cover the names AST recognises. Ownership can be incomplete. Market caps are in USD, refreshed daily, with the time each was read." },
];

/** The MCP server's tools, from the list the server itself registers. */
export const TOOLS = Object.entries(MCP_TOOLS).map(([name, { title, summary }]) => ({ name, title, summary }));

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
  { status: "400", meaning: "A parameter has a bad value, or a name that /signals, /items or /brief does not know. The error says which one and what is accepted." },
  { status: "401", meaning: "The key is missing, unknown or revoked. The body says how to send one and where to get it." },
  { status: "403", meaning: `This needs your own key (a brief) or a Pro account (saved filters, or a signal by id from before the last ${RECENT_DAYS} days).` },
  { status: "404", meaning: "Nothing with that id or name, or no such endpoint." },
  { status: "429", meaning: "Too many requests or briefs. The Retry-After header says how many seconds to wait." },
  { status: "500", meaning: "Something failed on our side. Try again later." },
  { status: "502, 503", meaning: "The language model or the story search behind briefs failed or is unavailable. You get an error, never a made-up answer." },
];

function maxLimit(path: "/signals" | "/items"): number {
  const params = openapi.paths[path].get.parameters as { name: string; schema: { maximum?: number } }[];
  const max = params.find((p) => p.name === "limit")?.schema.maximum;
  if (max === undefined) throw new Error(`The OpenAPI spec gives no maximum limit for ${path}`);
  return max;
}

const BRIEF_MAX =
  openapi.paths["/brief"].post.requestBody.content["application/json"].schema.properties.limit.maximum;

/** Only limits the code enforces (decision 020). Scopes are not enforced (decision 007), so they are not here. */
export const LIMITS: string[] = [
  `On the Free plan: ${PLAN_LIMITS.free.requestsPerMinute} requests a minute, ${PLAN_LIMITS.free.requestsPerDay} requests and ${PLAN_LIMITS.free.briefsPerDay} briefs a day, and stories and signals from the last ${RECENT_DAYS} days.`,
  `On Pro: ${PLAN_LIMITS.pro.requestsPerMinute} requests a minute and ${PLAN_LIMITS.pro.briefsPerDay} briefs a day.`,
  `On the API plan: ${PLAN_LIMITS.api.requestsPerMinute} requests a minute and ${PLAN_LIMITS.api.briefsPerDay} briefs a day.`,
  "Requests a minute are counted for each key, and for Claude and ChatGPT together. Daily numbers are for the whole account. Over MCP, each message an app sends is one request, including those it sends to connect.",
  "Agents can use saved filters on Pro and API.",
  `No key, or the demo key: ${VISITOR_REQUESTS_PER_MINUTE} requests a minute, and stories and signals from the last ${RECENT_DAYS} days.`,
  `Up to ${MAX_ACTIVE_KEYS} active keys per account. Revoke one to make another.`,
  `Page size: up to ${maxLimit("/signals")} signals, ${maxLimit("/items")} items, and ${BRIEF_MAX} sources per brief. Over MCP, up to 50 signals and 100 items.`,
  "Data refreshes twice a day: news from 10:00 and 22:00 UTC, signals from 11:00 and 23:00 UTC. Each can start up to an hour later. Polling more often returns the same data, so please cache it.",
];
