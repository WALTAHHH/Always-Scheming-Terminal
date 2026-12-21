// Static files that list the MCP tools cannot import the list, so they are
// checked against it here. page.test.tsx checks that the running server
// registers the same tools.

import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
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

  it("the server instructions name only real tools", () => {
    for (const name of toolNamesIn(SERVER_INSTRUCTIONS)) expect(names).toContain(name);
  });
});
