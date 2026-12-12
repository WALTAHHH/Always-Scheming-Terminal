/// <reference types="vitest" />
/// @vitest-environment node

/**
 * R6 — `InterestsCard` (spec §7 R6).
 *
 * Covers the three things R6 asks for on this card:
 *   1. the copy fix — the helper must not claim the tag list is shown "below"
 *      (P2-6: the picker shows nothing until it is focused);
 *   2. autosave — the card drives the shared `useSaveField` primitive in
 *      `"auto"` mode, gated on the P0-1 writes flag;
 *   3. Undo on remove — a chip removal can be undone within the window, which
 *      re-commits the previous selection.
 *
 * The hook's own rules are unit-tested in `useSaveField.test.ts`; here we drive
 * `SaveFieldController` with the *exact* options the card configures, so the
 * card's behaviour is exercised rather than merely string-matched. The card is
 * also rendered server-side for its markup contract (node env, no DOM).
 */

import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

import InterestsCard from "./InterestsCard";
import { SaveFieldController } from "./useSaveField";

const src = readFileSync(path.resolve(__dirname, "InterestsCard.tsx"), "utf-8");

// Drain the microtask queue so the save promise's then/catch/finally run.
async function flush(times = 12): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

describe("InterestsCard — helper copy (spec §7 R6 / P2-6)", () => {
  it("no longer tells the user to pick from tags shown 'below'", () => {
    expect(src).not.toContain("pick from the existing tags below");
    expect(src).not.toMatch(/tags\s+below/i);
  });

  it("points at the real controls (search field + Browse all tags)", () => {
    expect(src).toContain(
      "Topics you care about — type to search the tag list, or browse all tags."
    );
  });
});

describe("InterestsCard — autosave + Undo wiring (spec §3 / §7 R6)", () => {
  it("uses the shared useSaveField hook in auto mode, gated on writesDisabled", () => {
    expect(src).toContain('from "./useSaveField"');
    expect(src).toContain('mode: "auto"');
    expect(src).toContain("enabled: !writesDisabled");
  });

  it("binds the picker to the hook value and renders the shared SaveStatus", () => {
    expect(src).toContain(
      "<TagPicker selected={field.value} onChange={field.setValue} />"
    );
    expect(src).toContain("<SaveStatus");
    expect(src).toContain("onUndo={field.undo}");
    expect(src).toContain("onRetry={field.retry}");
    expect(src).toContain("disabled={writesDisabled}");
  });
});

describe("InterestsCard — render (SSR)", () => {
  it("renders the tag combobox inside the inert-gated control box", () => {
    const html = renderToString(
      <InterestsCard
        initialValue={["mobile"]}
        save={async () => {}}
        writesDisabled={false}
      />
    );
    expect(html).toContain('data-testid="interests-controls"');
    expect(html).toContain('aria-disabled="false"');
    expect(html).toContain('aria-label="Search interests"');
    // idle + clean → the SaveStatus line renders nothing.
    expect(html).not.toContain('data-testid="save-status"');
  });

  it("gates the control box when writes are disabled (P0-1)", () => {
    const html = renderToString(
      <InterestsCard
        initialValue={[]}
        save={async () => {}}
        writesDisabled={true}
      />
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain("opacity-50 pointer-events-none");
  });
});

describe("InterestsCard — save model the card configures", () => {
  it("autosaves on a removal and offers Undo that re-commits the previous selection", async () => {
    const calls: string[][] = [];
    const save = vi.fn(async (value: string[]) => {
      calls.push(value);
    });
    const controller = new SaveFieldController<string[]>({
      initialValue: ["mobile", "ai-chips"],
      save,
      mode: "auto",
      enabled: true,
    });

    // Remove "ai-chips" — auto mode commits immediately (no Save button).
    controller.setValue(["mobile"]);
    expect(controller.getSnapshot().status).toBe("saving");
    await flush();
    expect(calls).toEqual([["mobile"]]);
    expect(controller.getSnapshot().serverValue).toEqual(["mobile"]);

    // Undo window is open because the previous value differed.
    const afterRemove = controller.getSnapshot();
    expect(afterRemove.status).toBe("saved");
    expect(afterRemove.canUndo).toBe(true);

    // Undo re-commits the value from before the removal.
    controller.undo();
    await flush();
    expect(calls).toEqual([["mobile"], ["mobile", "ai-chips"]]);
    expect(controller.getSnapshot().serverValue).toEqual(["mobile", "ai-chips"]);

    controller.dispose();
  });

  it("rolls back to the server value and surfaces Retry when the write fails", async () => {
    const save = vi.fn(async () => {
      throw new Error("boom");
    });
    const controller = new SaveFieldController<string[]>({
      initialValue: ["mobile"],
      save,
      mode: "auto",
      enabled: true,
    });

    controller.setValue(["mobile", "ai-chips"]);
    await flush();
    const snap = controller.getSnapshot();
    expect(snap.value).toEqual(["mobile"]); // rolled back to server-confirmed
    expect(snap.status).toBe("error");
    expect(snap.canRetry).toBe(true);

    controller.dispose();
  });

  it("makes no request while writes are disabled (P0-1 gate)", () => {
    const save = vi.fn(async () => {});
    const controller = new SaveFieldController<string[]>({
      initialValue: ["mobile"],
      save,
      mode: "auto",
      enabled: false,
    });

    controller.setValue(["mobile", "ai-chips"]);
    expect(save).not.toHaveBeenCalled();
    expect(controller.getSnapshot().value).toEqual(["mobile"]);

    controller.dispose();
  });
});
