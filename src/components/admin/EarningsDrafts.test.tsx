/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EarningsDrafts from "./EarningsDrafts";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const doc = { period: "Q3", date: "2026-11-05", url: "https://e.com" };
const found = ["One", "Two", "Three"].map((title) => ({ kind: "New", title, before: "b", after: "a", quote_before: null, quote_after: `quote ${title}` }));
const item = { id: "1", ticker: "U", document: "earnings release", previous: doc, current: doc, model: "m", found, changes: null, publishedAt: null };

function serve(items: unknown[], write: () => Response = () => Response.json({})) {
  const f = vi.fn(async (...[, init]: Parameters<typeof fetch>) => (init?.method ? write() : Response.json({ comparisons: items })));
  vi.stubGlobal("fetch", f);
  return () => f.mock.calls.filter((c) => c[1]?.method);
}

it("publishes only the ticked changes, reworded and in the new order", async () => {
  const writes = serve([item]);
  render(<EarningsDrafts version={0} />);
  await screen.findByText(/Draft, 3 changes/);
  const button = screen.getByRole("button", { name: "Publish picked" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/^One/));
  fireEvent.click(screen.getByRole("button", { name: "Move up: Two" }));
  fireEvent.click(screen.getByLabelText(/^Two/));
  fireEvent.change(screen.getAllByLabelText("title")[0], { target: { value: "Two, reworded" } });
  fireEvent.click(screen.getByRole("button", { name: "Publish 2 picked" }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({
    id: "1",
    changes: [
      { kind: "New", title: "Two, reworded", before: "b", after: "a" },
      { kind: "New", title: "One", before: "b", after: "a" },
    ],
  });
});

it("asks twice before deleting, and unpublishes a published one", async () => {
  let writes = serve([item]);
  render(<EarningsDrafts version={0} />);
  fireEvent.click(await screen.findByRole("button", { name: "Delete draft" }));
  expect(writes()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
  await waitFor(() => expect(writes()[0][1]?.method).toBe("DELETE"));
  cleanup();

  writes = serve([{ ...item, changes: [{ kind: "New", title: "One", before: "b", after: "a" }], publishedAt: "x" }]);
  render(<EarningsDrafts version={0} />);
  await screen.findByText("Published, 1 of 3 changes");
  fireEvent.click(screen.getByRole("button", { name: "Unpublish" }));
  await waitFor(() => expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({ id: "1", changes: null }));
});

it("shows why a publish failed", async () => {
  serve([item], () => Response.json({ error: "Not found" }, { status: 404 }));
  render(<EarningsDrafts version={0} />);
  fireEvent.click(await screen.findByLabelText(/^One/));
  fireEvent.click(screen.getByRole("button", { name: "Publish 1 picked" }));
  await screen.findByText("Not found");
});
