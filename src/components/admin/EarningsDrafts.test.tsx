/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EarningsDrafts from "./EarningsDrafts";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const doc = (period: string) => ({ period, date: "2026-11-05", url: "https://e.com" });
const found = ["One", "Two", "Three"].map((title) => ({ kind: "New", title, before: "b", after: "a", quote_before: null, quote_after: `quote ${title}` }));
const item = { id: "1", ticker: "U", document: "earnings release", previous: doc("Q2"), current: doc("Q3"), model: "m", found, picks: null, changes: null, publishedAt: null };

function serve(items: unknown[], write: () => Response | Promise<Response> = () => Response.json({})) {
  const f = vi.fn(async (...[, init]: Parameters<typeof fetch>) => (init?.method ? write() : Response.json({ comparisons: items })));
  vi.stubGlobal("fetch", f);
  return () => f.mock.calls.filter((c) => c[1]?.method);
}

const body = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body));
const saved = (from: number, over = {}) => ({ from, picked: false, title: found[from].title, before: "b", after: "a", ...over });

it("saves ticks and order as they happen, and publishes only the ticked changes", async () => {
  const writes = serve([item]);
  render(<EarningsDrafts version={0} />);
  await screen.findByText(/Draft, 3 changes/);
  expect((screen.getByRole("button", { name: "Publish picked" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/^One/));
  await screen.findByText("Saved. Not published yet.");
  fireEvent.click(screen.getByRole("button", { name: "Move up: Two" }));
  await waitFor(() => expect(writes()).toHaveLength(2));
  await screen.findByText("Saved. Not published yet.");
  expect(body(writes()[1])).toEqual({ id: "1", picks: [saved(1), saved(0, { picked: true }), saved(2)] });
  fireEvent.click(screen.getByRole("button", { name: "Publish 1 picked" }));
  await waitFor(() => expect(writes()).toHaveLength(3));
  expect(body(writes()[2])).toEqual({
    id: "1",
    changes: [{ kind: "New", title: "One", before: "b", after: "a" }],
    picks: [saved(1), saved(0, { picked: true }), saved(2)],
  });
});

it("keeps every tick and move made while a save is still on its way", async () => {
  const writes = serve([item], () => new Promise((r) => setTimeout(() => r(Response.json({})), 30)));
  render(<EarningsDrafts version={0} />);
  fireEvent.click(await screen.findByLabelText(/^One/));
  fireEvent.click(screen.getByLabelText(/^Two/));
  fireEvent.click(screen.getByRole("button", { name: "Move up: Three" }));
  await screen.findByText("Saved. Not published yet.");
  expect(body(writes().at(-1)!).picks).toEqual([saved(0, { picked: true }), saved(2), saved(1, { picked: true })]);
  expect((screen.getByLabelText(/^Two/) as HTMLInputElement).checked).toBe(true);
  // The first, then the newest: the state in between is never sent.
  expect(writes()).toHaveLength(2);
});

it("holds every control while a publish is on its way", async () => {
  const writes = serve([{ ...item, picks: [saved(0, { picked: true }), saved(1), saved(2)] }], () => new Promise((r) => setTimeout(() => r(Response.json({})), 30)));
  render(<EarningsDrafts version={0} />);
  fireEvent.click(await screen.findByRole("button", { name: "Publish 1 picked" }));
  screen.getByText("Working...");
  const held = [screen.getByLabelText(/^Two/), screen.getByRole("button", { name: "Move up: Two" }), screen.getByRole("button", { name: "Edit: Two" })];
  expect(held.map((el) => (el as HTMLInputElement).disabled)).toEqual([true, true, true]);
  await waitFor(() => expect((held[0] as HTMLInputElement).disabled).toBe(false));
  expect(writes()).toHaveLength(1);
});

it("saves an edit on Save, drops it on Cancel, and holds publishing until then", async () => {
  const writes = serve([{ ...item, picks: [saved(0, { picked: true }), saved(1), saved(2)] }]);
  render(<EarningsDrafts version={0} />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit: One" }));
  const publish = () => screen.getByRole("button", { name: "Publish 1 picked" }) as HTMLButtonElement;
  expect(publish().disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Dropped words" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Dropped words")).toBeNull();
  expect(writes()).toHaveLength(0);

  fireEvent.click(screen.getByRole("button", { name: "Edit: One" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "One, reworded" } });
  fireEvent.change(screen.getByLabelText("After (Q3)"), { target: { value: "after, reworded" } });
  fireEvent.click(screen.getByRole("button", { name: "Save edits" }));
  await screen.findByText("Saved. Not published yet.");
  expect(body(writes()[0]).picks[0]).toEqual(saved(0, { picked: true, title: "One, reworded", after: "after, reworded" }));
  screen.getByText("New, edited");
  expect(publish().disabled).toBe(false);
});

it("keeps the form and the words when a save fails, and puts a failed tick back", async () => {
  serve([item], () => Response.json({ error: "Run migration 048" }, { status: 503 }));
  render(<EarningsDrafts version={0} />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit: One" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Mine" } });
  fireEvent.click(screen.getByRole("button", { name: "Save edits" }));
  await screen.findByText("Run migration 048");
  expect((screen.getByLabelText("Title") as HTMLTextAreaElement).value).toBe("Mine");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  const tick = screen.getByLabelText(/^One/) as HTMLInputElement;
  fireEvent.click(tick);
  expect(tick.checked).toBe(true);
  await waitFor(() => expect(tick.checked).toBe(false));
});

it("won't save empty or overlong text, and says which", async () => {
  serve([item]);
  render(<EarningsDrafts version={0} />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit: One" }));
  const button = screen.getByRole("button", { name: "Save edits" }) as HTMLButtonElement;
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: " " } });
  screen.getByText("This can't be empty.");
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "x".repeat(121) } });
  screen.getByText("121 characters. The limit is 120.");
  expect(button.disabled).toBe(true);
});

it("names the report each quote comes from", async () => {
  serve([item]);
  render(<EarningsDrafts version={0} />);
  await screen.findByText(/From the Q3 report: “quote One”/);
  expect(screen.getAllByText("No matching text quoted from the Q2 report")).toHaveLength(3);
});

it("asks twice before deleting, and unpublishes a published one", async () => {
  let writes = serve([item]);
  render(<EarningsDrafts version={0} />);
  fireEvent.click(await screen.findByRole("button", { name: "Delete draft" }));
  expect(writes()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
  await waitFor(() => expect(writes()[0][1]?.method).toBe("DELETE"));
  cleanup();

  writes = serve([{ ...item, picks: null, changes: [{ kind: "New", title: "One", before: "b", after: "a" }], publishedAt: "x" }]);
  render(<EarningsDrafts version={0} />);
  await screen.findByText("Published, 1 of 3 changes");
  screen.getByText(/goes back to the model's wording/);
  fireEvent.click(screen.getByRole("button", { name: "Unpublish" }));
  await waitFor(() => expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({ id: "1", changes: null }));
});

it("shows why a publish failed", async () => {
  serve([{ ...item, picks: [saved(0, { picked: true }), saved(1), saved(2)] }], () => Response.json({ error: "Not found" }, { status: 404 }));
  render(<EarningsDrafts version={0} />);
  fireEvent.click(await screen.findByRole("button", { name: "Publish 1 picked" }));
  await screen.findByText("Not found");
});

it("lists waiting drafts first, the longest waiting on top, apart from published ones", async () => {
  const done = { changes: [{ kind: "New", title: "One", before: "b", after: "a" }], publishedAt: "x" };
  // Newest report first, as the server sends them.
  serve([{ ...item, id: "3", ticker: "SONY" }, { ...item, id: "2", ticker: "U", ...done }, { ...item, id: "1", ticker: "SE" }]);
  const { container } = render(<EarningsDrafts version={0} />);
  await screen.findByText("Waiting for you (2)");
  screen.getByText("Published (1)");
  expect([...container.querySelectorAll("summary > span:first-child")].map((s) => s.textContent)).toEqual(["SE", "SONY", "U"]);
  cleanup();
  serve([]);
  render(<EarningsDrafts version={0} />);
  await screen.findByText("No drafts waiting.");
});
