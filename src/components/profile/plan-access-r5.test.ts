import { describe, test, expect } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import fs from "fs";
import path from "path";

import SubscriptionCard from "./SubscriptionCard";
import AccountCard from "./AccountCard";

// R5 (spec §7 R5, IA §2 "Plan & Access"). The rendered-output assertions lock
// the visual invariants; the source assertions (comments stripped) guard
// against a regression silently re-introducing the dimmed link, the dead Pro
// CTA, the marketing copy for unbuilt features, or the red "danger" sign-out.
const readCode = (file: string) =>
  fs
    .readFileSync(path.resolve(__dirname, file), "utf-8")
    // strip block comments and line comments so the doc-comment prose (which
    // names the very things R5 removed) cannot satisfy or trip an assertion.
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("R5 — Plan card (SubscriptionCard)", () => {
  const html = renderToString(
    React.createElement(SubscriptionCard, { tier: "free" })
  );
  const src = readCode("SubscriptionCard.tsx");

  test("renders the plan name and the working API Explorer link", () => {
    expect(html).toContain("Plan");
    expect(html).toContain("free");
    expect(html).toContain('href="/api-explorer"');
    expect(html).toContain("Open API Explorer");
    expect(html).toContain('href="/pricing"');
  });

  test("does not render the disabled Upgrade CTA or its copy", () => {
    expect(html).not.toContain("Upgrade to Pro");
    expect(html).not.toContain("Pro features");
    expect(html).not.toContain("Coming soon");
    expect(html).not.toContain("disabled");
  });

  test("the API Explorer link is not dimmed and keeps accent contrast", () => {
    expect(src).not.toContain("opacity-60");
    expect(src).toContain("text-ast-accent");
  });

  test("carries the re-add-Pro-CTA reminder comment", () => {
    const raw = fs.readFileSync(
      path.resolve(__dirname, "SubscriptionCard.tsx"),
      "utf-8"
    );
    expect(raw).toContain("Re-add Pro CTA when monetization is enabled.");
  });
});

describe("R5 — Account card (AccountCard)", () => {
  const html = renderToString(
    React.createElement(AccountCard, { onSignOut: () => {} })
  );
  const src = readCode("AccountCard.tsx");

  test("renders a sign-out button", () => {
    expect(html).toContain("Sign out");
    expect(html).toContain("<button");
  });

  test("sign-out is tokenised neutral, not red", () => {
    expect(src).not.toContain("bg-red-600");
    expect(src).not.toContain("hover:bg-red-700");
    expect(src).not.toContain("text-white");
    // The neutral classes come from the shared secondary-button recipe.
    expect(html).toContain("border-ast-border");
    expect(html).toContain("text-ast-text");
    expect(html).not.toContain("bg-red-600");
    expect(src).not.toMatch(/danger zone/i);
  });
});
