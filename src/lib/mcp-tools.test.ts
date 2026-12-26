// Static files that list the MCP tools cannot import the list, so they are
// checked against it here. page.test.tsx checks that the running server
// registers the same tools.

import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { MCP_APPS, MCP_RESOURCE, RESOURCE_METADATA_URL } from "./mcp-oauth";
import { MCP_TOOLS, SERVER_INSTRUCTIONS } from "./mcp-tools";

const names = Object.keys(MCP_TOOLS);
const toolNamesIn = (text: string) => [...new Set(text.match(/\bast_(?:get|run|brief)\w*/g) ?? [])].sort();

describe("files that list the MCP tools", () => {
  it("mcp.json lists every tool, in order", () => {
    const discovery = JSON.parse(readFileSync("public/.well-known/mcp.json", "utf-8"));
    expect(discovery.endpoints).toHaveLength(1);
    expect(discovery.endpoints[0].url).toBe("/api/mcp");
    expect(discovery.endpoints[0].tools).toEqual(names);
  });

  it("llms.txt names every tool and no other, with the right count", () => {
    const llms = readFileSync("public/llms.txt", "utf-8");
    expect(toolNamesIn(llms)).toEqual([...names].sort());
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    expect(llms).toContain(`with ${words[names.length] ?? names.length} read-only tools`);
  });

  it("the files that offer sign-in name the apps that can use it", () => {
    const { sign_in } = JSON.parse(readFileSync("public/.well-known/mcp.json", "utf-8")).endpoints[0];
    expect(sign_in.apps).toEqual(MCP_APPS.map((a) => a.name));
    expect(sign_in.resource_metadata).toBe(RESOURCE_METADATA_URL);
    const step = readFileSync("public/llms.txt", "utf-8").split("\n").find((l) => l.startsWith("5. "))!;
    for (const { name } of MCP_APPS) expect(step).toContain(name);
    expect(step).toContain(MCP_RESOURCE);
  });

  it("the server instructions say how to use dates", () => {
    // ChatGPT presented months-old signals as last month's news (2026-12-26).
    expect(SERVER_INSTRUCTIONS).toMatch(/published_at is when an article ran/);
    expect(SERVER_INSTRUCTIONS).toMatch(/signals can be months old: give each its date/);
  });

  it("the server instructions name only real tools", () => {
    for (const name of toolNamesIn(SERVER_INSTRUCTIONS)) expect(names).toContain(name);
  });
});
