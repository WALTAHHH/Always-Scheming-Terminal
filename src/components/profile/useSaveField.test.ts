/// <reference types="vitest" />
/// @vitest-environment node

/**
 * F2 — save primitives (spec §3). Exercises `SaveFieldController` directly
 * (pure, no DOM) plus source-asserts the React hook and `SaveStatus`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";

import {
  SaveFieldController,
  defaultIsEqual,
  DEFAULT_UNDO_WINDOW_MS,
  DEFAULT_SAVED_FADE_MS,
} from "./useSaveField";
import SaveStatus, { SAVE_STATUS_COPY } from "./SaveStatus";

// --- helpers ---------------------------------------------------------------

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Drain the microtask queue so promise callbacks (then/catch/finally) run.
async function flush(times = 12): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

// react-dom/server HTML-escapes text nodes; decode the few entities the
// SaveStatus copy contains so assertions can match the literal strings.
function decode(html: string): string {
  return html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

// --- defaultIsEqual --------------------------------------------------------

describe("defaultIsEqual", () => {
  it("compares primitives by value and arrays/objects structurally", () => {
    expect(defaultIsEqual(1, 1)).toBe(true);
    expect(defaultIsEqual("a", "b")).toBe(false);
    expect(defaultIsEqual(["x", "y"], ["x", "y"])).toBe(true);
    expect(defaultIsEqual(["x", "y"], ["y", "x"])).toBe(false);
    expect(defaultIsEqual({ a: 1 }, { a: 1 })).toBe(true);
  });
});

// --- auto mode -------------------------------------------------------------

describe("SaveFieldController — auto mode", () => {
  it("commits immediately on setValue and reports saving → saved", async () => {
    const d = deferred<void>();
    const save = vi.fn(() => d.promise);
    const c = new SaveFieldController<string>({ initialValue: "a", save });

    c.setValue("b");

    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("b");
    expect(c.getSnapshot().status).toBe("saving");

    d.resolve();
    await flush();

    const s = c.getSnapshot();
    expect(s.status).toBe("saved");
    expect(s.value).toBe("b");
    expect(s.serverValue).toBe("b");
    expect(s.canUndo).toBe(true);
    expect(s.dirty).toBe(false);
  });

  it("uses the server-returned value as the confirmed value", async () => {
    const save = vi.fn(async () => "  trimmed  ");
    const c = new SaveFieldController<string>({ initialValue: "a", save });

    c.setValue("trimmed");
    await flush();

    expect(c.getSnapshot().serverValue).toBe("  trimmed  ");
    expect(c.getSnapshot().value).toBe("  trimmed  ");
  });

  it("ignores a no-op setValue (equal to the current value)", () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string[]>({ initialValue: ["x"], save });

    c.setValue(["x"]); // structurally equal — no write

    expect(save).not.toHaveBeenCalled();
    expect(c.getSnapshot().dirty).toBe(false);
  });
});

// --- manual mode -----------------------------------------------------------

describe("SaveFieldController — manual mode", () => {
  it("stages edits and only writes on commit()", () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string[]>({
      initialValue: ["x"],
      save,
      mode: "manual",
    });

    c.setValue(["x", "y"]);

    expect(save).not.toHaveBeenCalled();
    expect(c.getSnapshot().dirty).toBe(true);
    expect(c.getSnapshot().status).toBe("idle");

    c.commit();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(["x", "y"]);
  });

  it("commit() is a no-op when the value already matches the server", () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string[]>({
      initialValue: ["x"],
      save,
      mode: "manual",
    });

    c.commit();

    expect(save).not.toHaveBeenCalled();
  });
});

// --- serialisation ---------------------------------------------------------

describe("SaveFieldController — serialised writes (latest value wins)", () => {
  it("keeps one request in flight and drains the queue with the latest value", async () => {
    const first = deferred<void>();
    const save = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(async () => {});

    const c = new SaveFieldController<number>({
      initialValue: 0,
      save,
      mode: "manual",
    });

    c.setValue(1);
    c.commit();
    expect(save).toHaveBeenCalledTimes(1);

    // Two more edits while the first write is in flight.
    c.setValue(2);
    c.commit();
    c.setValue(3);
    c.commit();

    // Still exactly one request in flight — the newer values are queued.
    expect(save).toHaveBeenCalledTimes(1);

    first.resolve();
    await flush();

    // The queue drains once, with the latest value (3), never the stale 2.
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith(3);
  });

  it("does not clobber a newer local value with a stale success response", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const save = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);

    const c = new SaveFieldController<number>({ initialValue: 0, save });

    c.setValue(1); // in flight
    c.setValue(2); // queued

    first.resolve(); // write for 1 settles, server now holds 1
    await flush();

    // The local value must still be the user's latest (2), not the stale 1,
    // while the queued write for 2 is in flight.
    expect(c.getSnapshot().value).toBe(2);
    expect(c.getSnapshot().serverValue).toBe(1);
    expect(save).toHaveBeenLastCalledWith(2);

    second.resolve();
    await flush();
    expect(c.getSnapshot().serverValue).toBe(2);
    expect(c.getSnapshot().value).toBe(2);
  });
});

// --- rollback + retry ------------------------------------------------------

describe("SaveFieldController — rollback + retry", () => {
  it("rolls back to the last server-confirmed value on failure and keeps Retry", async () => {
    const d = deferred<void>();
    const save = vi.fn(() => d.promise);
    const c = new SaveFieldController<string>({ initialValue: "server", save });

    c.setValue("attempted");
    expect(c.getSnapshot().value).toBe("attempted");

    d.reject(new Error("boom"));
    await flush();

    const s = c.getSnapshot();
    expect(s.status).toBe("error");
    expect(s.error).toBe("boom");
    expect(s.value).toBe("server"); // rolled back to the SERVER value
    expect(s.serverValue).toBe("server");
    expect(s.canRetry).toBe(true);
    expect(s.canUndo).toBe(false);
  });

  it("retry() re-attempts the failed value", async () => {
    const save = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(undefined);

    const c = new SaveFieldController<string>({ initialValue: "server", save });

    c.setValue("attempted");
    await flush();
    expect(c.getSnapshot().status).toBe("error");

    c.retry();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("attempted");

    await flush();
    expect(c.getSnapshot().status).toBe("saved");
    expect(c.getSnapshot().serverValue).toBe("attempted");
  });
});

// --- undo ------------------------------------------------------------------

describe("SaveFieldController — Undo (5 s window)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("undo re-commits the previous server-confirmed value", async () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string>({ initialValue: "old", save });

    c.setValue("new");
    await flush();
    expect(c.getSnapshot().canUndo).toBe(true);

    c.undo();
    expect(save).toHaveBeenLastCalledWith("old");
    await flush();

    expect(c.getSnapshot().serverValue).toBe("old");
    expect(c.getSnapshot().value).toBe("old");
  });

  it("closes the Undo window after 5 s", async () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string>({ initialValue: "old", save });

    c.setValue("new");
    await flush();
    expect(c.getSnapshot().canUndo).toBe(true);

    vi.advanceTimersByTime(DEFAULT_UNDO_WINDOW_MS);

    const s = c.getSnapshot();
    expect(s.canUndo).toBe(false);
    expect(s.status).toBe("idle");
  });

  it("undo is a no-op once the window has closed", async () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string>({ initialValue: "old", save });

    c.setValue("new");
    await flush();
    vi.advanceTimersByTime(DEFAULT_UNDO_WINDOW_MS);

    c.undo();
    expect(save).toHaveBeenCalledTimes(1); // only the original write
  });

  it("fades 'Saved' after 2.5 s while Undo stays open", async () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string>({ initialValue: "old", save });

    c.setValue("new");
    await flush();
    expect(c.getSnapshot().faded).toBe(false);

    vi.advanceTimersByTime(DEFAULT_SAVED_FADE_MS);
    expect(c.getSnapshot().faded).toBe(true);
    expect(c.getSnapshot().canUndo).toBe(true);
  });
});

// --- gating ----------------------------------------------------------------

describe("SaveFieldController — load gating", () => {
  it("never writes while disabled", () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string>({
      initialValue: "server",
      save,
      enabled: false,
    });

    c.setValue("edit");
    c.commit();

    expect(save).not.toHaveBeenCalled();
    expect(c.getSnapshot().value).toBe("server");
  });

  it("drops undo/retry affordances when it becomes disabled", async () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string>({ initialValue: "old", save });

    c.setValue("new");
    await flush();
    expect(c.getSnapshot().canUndo).toBe(true);

    c.updateOptions({ enabled: false });

    const s = c.getSnapshot();
    expect(s.canUndo).toBe(false);
    expect(s.canRetry).toBe(false);
    expect(s.status).toBe("idle");
  });

  it("does nothing on setValue/commit/undo/retry when disabled", async () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string>({
      initialValue: "server",
      save,
      enabled: false,
    });

    c.setValue("edit");
    c.commit();
    c.undo();
    c.retry();
    await flush();

    expect(save).not.toHaveBeenCalled();
  });
});

// --- server-value sync -----------------------------------------------------

describe("SaveFieldController — server-value sync", () => {
  it("adopts a new server value when the field is clean", () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string[]>({ initialValue: [], save });

    c.syncServerValue(["loaded"]);

    expect(c.getSnapshot().value).toEqual(["loaded"]);
    expect(c.getSnapshot().serverValue).toEqual(["loaded"]);
  });

  it("does not clobber an in-progress edit when the server value changes", () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string[]>({
      initialValue: [],
      save,
      mode: "manual",
    });

    c.setValue(["draft"]);
    c.syncServerValue(["loaded"]);

    expect(c.getSnapshot().value).toEqual(["draft"]); // local edit preserved
    expect(c.getSnapshot().serverValue).toEqual(["loaded"]); // baseline moved
    expect(c.getSnapshot().dirty).toBe(true);
  });

  it("is a no-op when the value already matches the server baseline", () => {
    const save = vi.fn(async () => {});
    const c = new SaveFieldController<string[]>({ initialValue: ["a"], save });
    const before = c.getSnapshot();

    c.syncServerValue(["a"]);

    expect(c.getSnapshot()).toBe(before); // same snapshot identity, no emit
  });
});

// --- React hook (source-asserted) ------------------------------------------

describe("useSaveField — hook wiring", () => {
  const source = readFileSync(new URL("./useSaveField.ts", import.meta.url), "utf8");

  it("exports the hook and the pure controller", () => {
    expect(source).toContain("export function useSaveField");
    expect(source).toContain("export class SaveFieldController");
  });

  it("subscribes via useSyncExternalStore and tears the controller down", () => {
    expect(source).toContain("useSyncExternalStore");
    expect(source).toContain("controller.subscribe");
    expect(source).toContain("controller.getSnapshot");
    expect(source).toContain("controller.dispose()");
  });

  it("supports both auto and manual commit modes", () => {
    expect(source).toContain('SaveFieldMode = "auto" | "manual"');
    expect(source).toContain('this.mode === "auto"');
  });

  it("serialises writes through a single in-flight slot", () => {
    expect(source).toContain("this.inFlight");
    expect(source).toContain("this.queued");
  });

  it("defaults the undo window to 5 s and the fade to 2.5 s", () => {
    expect(source).toContain("DEFAULT_UNDO_WINDOW_MS = 5000");
    expect(source).toContain("DEFAULT_SAVED_FADE_MS = 2500");
  });
});

// --- SaveStatus ------------------------------------------------------------

describe("SaveStatus", () => {
  const render = (props: React.ComponentProps<typeof SaveStatus>) =>
    decode(renderToString(React.createElement(SaveStatus, props)));

  it("renders nothing when idle and clean", () => {
    expect(render({ status: "idle" })).toBe("");
  });

  it("renders nothing while writes are disabled", () => {
    expect(render({ status: "saving", disabled: true })).toBe("");
  });

  it("shows 'Saving…' while a write is in flight", () => {
    const html = render({ status: "saving" });
    expect(html).toContain(SAVE_STATUS_COPY.saving);
    expect(html).toContain('data-state="saving"');
    expect(html).toContain('role="status"');
  });

  it("shows 'Saved · Undo' with an Undo button during the window", () => {
    const html = render({ status: "saved", canUndo: true, onUndo: () => {} });
    expect(html).toContain(SAVE_STATUS_COPY.saved);
    expect(html).toContain(SAVE_STATUS_COPY.undo);
    expect(html).toContain('data-testid="save-status-undo"');
    expect(html).toContain('data-state="saved"');
  });

  it("omits Undo once the window has closed", () => {
    const html = render({ status: "saved", canUndo: false });
    expect(html).not.toContain('data-testid="save-status-undo"');
  });

  it("shows \"Couldn't save — Retry\" on failure", () => {
    const html = render({ status: "error", canRetry: true, onRetry: () => {} });
    expect(html).toContain(SAVE_STATUS_COPY.error);
    expect(html).toContain(SAVE_STATUS_COPY.retry);
    expect(html).toContain('data-testid="save-status-retry"');
    expect(html).toContain('role="alert"');
  });

  it("shows 'Unsaved changes' for a staged manual edit", () => {
    const html = render({ status: "idle", dirty: true });
    expect(html).toContain(SAVE_STATUS_COPY.dirty);
    expect(html).toContain('data-state="dirty"');
  });

  it("dims the line once faded", () => {
    const html = render({ status: "saved", canUndo: true, faded: true });
    expect(html).toContain("opacity-60");
  });
});
