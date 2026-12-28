/// <reference types="vitest" />
// @vitest-environment jsdom

// The page repeats facts that live elsewhere. These tests ask the real MCP
// route, the real auth check and the config files, so a change there that the
// page does not follow fails here.

import { readFileSync } from "fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextRequest } from "next/server";

vi.mock("@/lib/api-auth", async (original) => ({
  ...(await original<typeof import("@/lib/api-auth")>()),
  requireMcpAccess: vi.fn(async () => ({ ok: true, keyId: "k", owner: "public", limits: { recentOnly: true, briefsPerDay: 0, savedFilters: false } })),
}));
vi.mock("@/components/HeaderAccount", () => ({ HeaderAccount: () => null }));

import { POST } from "@/app/api/mcp/route";
import DevelopersPage, { metadata } from "./page";
import { differences } from "@/app/api/v1/openapi.json/conforms";
import { MCP_APPS, MCP_RESOURCE, MCP_SIGN_IN_STAGE, REFRESH_TOKEN_SECONDS } from "@/lib/mcp-oauth";
import { FREE_LIMITS_ON, PLAN_LIMITS } from "@/lib/plan-limits";
import * as content from "./content";
import { DEVELOPERS_INDEXABLE } from "./visibility";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function rpc(method: string, params: Record<string, unknown> = {}) {
  const res = await POST(
    new NextRequest("http://x/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
  );
  return (await res.json()).result;
}

const pageText = () => render(<DevelopersPage />).container.textContent ?? "";

describe("/developers sections", () => {
  it.each([
    ["Try it now, no key", /last 7 days need no key/],
    ["Connect Claude or ChatGPT, no key", /Add custom connector[\s\S]*Add custom MCP server/],
    ["Connect with your key", /create a key/],
    ["What is in the data", /can miss one/],
    ["Example questions, and the tool for each", /Tencent/],
    [`MCP tools (${content.TOOLS.length})`, /ast_get_company/],
    [`REST endpoints (${content.ENDPOINTS.length})`, /\/api\/v1\/items/],
    ["Errors", /401/],
    ["Rate limits, page sizes and refresh times", /twice a day/],
    ["Status and help", /\/api\/v1\/health/],
  ])("has %s", (title, text) => {
    render(<DevelopersPage />);
    expect(screen.getByRole("region", { name: title }).textContent).toMatch(text);
  });

  it("says what AST is and that access is by invitation", () => {
    const text = pageText();
    expect(text).toMatch(/investment intelligence for the gaming industry/);
    expect(text).toMatch(/Early access, by invitation/);
  });

  it("keeps headings in order, with one h1 and no skipped level", () => {
    const { container } = render(<DevelopersPage />);
    const levels = [...container.querySelectorAll("h1,h2,h3,h4")].map((h) => Number(h.tagName[1]));
    expect(levels.filter((l) => l === 1)).toEqual([1]);
    expect(levels[0]).toBe(1);
    levels.slice(1).forEach((l, i) => expect(l - levels[i]).toBeLessThanOrEqual(1));
  });

  it("is kept out of search engines", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("is closed to crawlers in every robots.txt group while the flag is off", () => {
    // A crawler reads only the group that names it, so a rule under * alone
    // would not reach GPTBot and the others.
    const groups = readFileSync("public/robots.txt", "utf-8").split(/^(?=User-agent:)/m).slice(1);
    expect(groups.length).toBeGreaterThan(1);
    for (const g of groups) {
      const closed = /^Disallow: \/(developers)?$/m.test(g);
      const blocksAll = /^Disallow: \/$/m.test(g);
      expect(closed, g).toBe(blocksAll || !DEVELOPERS_INDEXABLE);
    }
  });

  it("is listed in llms.txt", () => {
    expect(readFileSync("public/llms.txt", "utf-8")).toContain("https://terminal.always-scheming.com/developers)");
  });
});

describe("/developers snippets", () => {
  it("sends the key to the REST API and to MCP in every client", () => {
    for (const s of content.REST_SNIPPETS) {
      expect(s.code).toContain(`Authorization: Bearer ${content.KEY}`);
      expect(s.code).toContain("https://terminal.always-scheming.com/api/v1/");
    }
    expect(content.MCP_SNIPPETS.map((s) => s.label)).toEqual(["Claude Code", "Claude Desktop", "Cursor"]);
    for (const s of content.MCP_SNIPPETS) {
      expect(s.code).toContain("https://terminal.always-scheming.com/api/mcp");
      expect(s.code).toContain(`Bearer ${content.KEY}`);
    }
  });

  it("holds no real key, the demo key included", () => {
    expect(pageText()).not.toMatch(/ast_demo_|ast_[0-9a-f]{16,}/);
  });

  it("lets the keyboard reach each code block, and copies the exact snippet", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<DevelopersPage />);
    const snippets = [...content.REST_SNIPPETS, ...content.MCP_SNIPPETS, content.NO_KEY_CURL];
    for (const s of snippets) {
      const tab = screen.queryByRole("tab", { name: s.label });
      if (tab) fireEvent.click(tab);
      expect(screen.getByRole("region", { name: `Code: ${s.label}` }).tabIndex).toBe(0);
      const button = screen.getByRole("button", { name: `Copy: ${s.label}` });
      fireEvent.click(button);
      await waitFor(() => expect(within(button).getByText("Copied")).toBeTruthy());
      expect(writeText).toHaveBeenLastCalledWith(s.code);
    }
  });
});

describe("/developers length", () => {
  it("shows one client's setup at a time and keeps the others in the page", () => {
    const { container } = render(<DevelopersPage />);
    const panels = [...container.querySelectorAll<HTMLElement>('[role="tabpanel"]')];
    const open = () => panels.filter((p) => !p.hidden).map((p) => p.id);
    expect(panels).toHaveLength(content.MCP_SNIPPETS.length);
    expect(open()).toEqual(["mcp-claude-code-panel"]);
    for (const s of content.MCP_SNIPPETS) expect(container.textContent).toContain(s.code);

    const claudeCode = screen.getByRole("tab", { name: "Claude Code" });
    fireEvent.keyDown(claudeCode, { key: "ArrowLeft" });
    const cursor = screen.getByRole("tab", { name: "Cursor" });
    expect(open()).toEqual(["mcp-cursor-panel"]);
    expect(document.activeElement).toBe(cursor);
    expect(cursor.getAttribute("aria-selected")).toBe("true");
    expect([cursor.tabIndex, claudeCode.tabIndex]).toEqual([0, -1]);
  });

  it("puts every section in a drop-down and opens only the call that needs no key", () => {
    const { container } = render(<DevelopersPage />);
    const sections = [...container.querySelectorAll("main section")].filter((s) => s.querySelector("h2"));
    expect(sections).toHaveLength(10);
    const open = sections.filter((s) => s.querySelector("details")!.open);
    expect(open.map((s) => s.querySelector("summary h2")!.textContent)).toEqual(["Try it now, no key"]);
    expect(sections.every((s) => s.querySelector("summary h2"))).toBe(true);
  });

  it.each(["apps", "quickstart", "data", "ask", "tools", "endpoints", "errors", "limits", "status"])("opens #%s when a link points to it", (id) => {
    Element.prototype.scrollIntoView = vi.fn();
    window.location.hash = id;
    const { container } = render(<DevelopersPage />);
    window.location.hash = "";
    const open = [...container.querySelectorAll("details[open]")];
    expect(open.map((d) => d.querySelector(":scope > div")!.id)).toEqual(["try", id]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledOnce();
  });
});

describe("/developers matches the code", () => {
  it("lists exactly the MCP server's tools, in its words", async () => {
    const { tools } = (await rpc("tools/list")) as { tools: { name: string; title: string; description: string }[] };
    expect(content.TOOLS.map((t) => t.name).sort()).toEqual(tools.map((t) => t.name).sort());
    for (const t of content.TOOLS) {
      const live = tools.find((x) => x.name === t.name)!;
      expect(live.title).toBe(t.title);
      expect(live.description.startsWith(t.summary), `${t.name} summary`).toBe(true);
    }
  });

  it("answers example questions with the server's own instructions", async () => {
    const { instructions } = (await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    })) as { instructions: string };
    const lines = instructions.split("\n");
    for (const q of content.QUESTIONS) {
      expect(lines.some((l) => l.includes(q.tool) && l.includes(q.answer)), q.tool).toBe(true);
    }
  });

  it("lists every endpoint in the OpenAPI spec but the admin one", () => {
    const spec = JSON.parse(readFileSync("public/api/v1/openapi.json", "utf-8"));
    const operations = Object.values(spec.paths).flatMap((ops) => Object.keys(ops as object)).length;
    expect(content.ENDPOINTS).toHaveLength(operations - 1);
    expect(content.ENDPOINTS.some((e) => /admin/i.test(e.summary))).toBe(false);
    const needsKey = (path: string) => content.ENDPOINTS.find((e) => e.path === path)!.needsKey;
    expect(needsKey("/api/v1/signals")).toBe(false);
    expect(needsKey("/api/v1/items")).toBe(true);
  });

  it("shows the 401 body the auth check sends", async () => {
    const { requireApiKey } = await vi.importActual<typeof import("@/lib/api-auth")>("@/lib/api-auth");
    const res = (await requireApiKey(new Request("http://x/api/v1/items"))) as Response;
    expect(res.status).toBe(401);
    expect(JSON.parse(content.UNAUTHORIZED_EXAMPLE)).toEqual(await res.json());
  });

  it("has steps for exactly the apps that can sign in, and only while people may", () => {
    expect(content.SIGN_IN_APPS.map((a) => a.name)).toEqual(MCP_APPS.map((a) => a.name));
    expect(content.MCP_URL).toBe(MCP_RESOURCE);
    // The page is public, so it may offer sign-in only when invited accounts can use it.
    expect(MCP_SIGN_IN_STAGE).toBe("invited");
    render(<DevelopersPage />);
    const days = REFRESH_TOKEN_SECONDS / 86400;
    expect(screen.getByRole("region", { name: "Connect Claude or ChatGPT, no key" }).textContent).toContain(`${days} days without use`);
  });

  it("shows a sample signal with the fields the API sends", () => {
    const spec = JSON.parse(readFileSync("public/api/v1/openapi.json", "utf-8"));
    expect(differences(spec, "Signal", content.SAMPLE_SIGNAL)).toEqual([]);
  });

  it("states each plan's enforced limits for keys and connected apps", () => {
    const limits = content.LIMITS.join("\n");
    const { free, pro, api } = PLAN_LIMITS;
    // Off, Free accounts would have Pro's limits and the Free line would be wrong.
    expect(FREE_LIMITS_ON).toBe(true);
    expect(limits).toContain(`On the Free plan: ${free.requestsPerMinute} requests a minute, ${free.requestsPerDay} requests and ${free.briefsPerDay} briefs a day`);
    expect(limits).toContain(`On Pro: ${pro.requestsPerMinute} requests a minute and ${pro.briefsPerDay} briefs a day`);
    expect(limits).toContain(`On the API plan: ${api.requestsPerMinute} requests a minute and ${api.briefsPerDay} briefs a day`);
  });

  it("states the page sizes and refresh times the code uses", () => {
    const limits = content.LIMITS.join("\n");
    const cap = (route: string, re: RegExp) => re.exec(readFileSync(`src/app/api/v1/${route}/route.ts`, "utf-8"))![1];
    const parse = /parseLimit\(searchParams\.get\("limit"\), \d+, (\d+)\)/;
    expect(limits).toContain(`${cap("signals", parse)} signals`);
    expect(limits).toContain(`${cap("items", parse)} items`);
    const mcp = readFileSync("src/app/api/mcp/route.ts", "utf-8");
    const mcpCap = (tool: string) => new RegExp(`"${tool}",[\\s\\S]*?limit: z\\.number\\(\\)\\.int\\(\\)\\.min\\(1\\)\\.max\\((\\d+)\\)`).exec(mcp)![1];
    expect(limits).toContain(`Over MCP, up to ${mcpCap("ast_get_signals")} signals and ${mcpCap("ast_get_items")} items`);
    expect(limits).toContain(`${cap("brief", /Math\.min\(limit, (\d+)\)/)} sources`);
    const crons = JSON.parse(readFileSync("vercel.json", "utf-8")).crons as { path: string; schedule: string }[];
    const at = (path: string) => crons.filter((c) => c.path === path).map((c) => c.schedule);
    expect(at("/api/ingest")).toEqual(["0 10 * * *", "0 22 * * *"]);
    expect(at("/api/admin/extract-signals")).toEqual(["0 11 * * *", "0 23 * * *"]);
    expect(limits).toContain("news from 10:00 and 22:00 UTC, signals from 11:00 and 23:00 UTC");
  });

  it("makes no claim about scopes or price", () => {
    // The sample signal talks about a share price.
    expect(pageText().replaceAll("share price", "")).not.toMatch(/scopes?\b|pric(e|ing)|\$\d|free tier|paid/i);
  });
});
