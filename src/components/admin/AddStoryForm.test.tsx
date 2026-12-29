/// <reference types="vitest" />
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import AddStoryForm from "./AddStoryForm";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const story = {
  id: "c1", title: "Sony buys Kadokawa", url: "https://e.com/a", source: "Example", published_at: "2026-12-28T00:00:00Z",
  tags: { category: ["m-and-a"], platform: [], theme: [], company: ["Sony"] }, signal: "acquisition",
};
const calls = () => vi.mocked(fetch).mock.calls;

function add(url = "https://e.com/a") {
  fireEvent.change(screen.getByLabelText("Link"), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "Add story" }));
}
afterEach(cleanup);

describe("AddStoryForm", () => {
  it("adds a story from its link alone, shows its tags, and can take it back", async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(reply({ status: "added", story, newSource: true, notes: [] }, 201))
      .mockResolvedValueOnce(reply({ ok: true }));
    render(<AddStoryForm />);
    expect(screen.queryByLabelText("Title *")).not.toBeInTheDocument();
    add();
    expect(await screen.findByText("Tags: Sony, m-and-a")).toBeInTheDocument();
    expect(screen.getByText(/new publisher.*Dec 28, 2026.*signal: acquisition/)).toBeInTheDocument();
    expect(screen.getByLabelText("Link")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Story removed.")).toBeInTheDocument();
    expect(calls()[1]).toEqual(["/api/admin/add-story?id=c1", { method: "DELETE" }]);
  });

  it("asks for the details a page did not give, keeping the ones it did", async () => {
    const draft = { url: "https://e.com/a", title: "Known title", body: "", published_at: "", source_name: "Example" };
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(reply({ status: "needs_details", reason: "The page did not give a date.", draft }, 422))
      .mockResolvedValueOnce(reply({ status: "added", story, newSource: false, notes: [] }, 201));
    render(<AddStoryForm />);
    add();
    expect(await screen.findByLabelText("Title *")).toHaveValue("Known title");
    fireEvent.change(screen.getByLabelText("Published *"), { target: { value: "2026-12-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Add story" }));
    await screen.findByText("Added to the feed");
    expect(JSON.parse(calls()[1][1]!.body as string)).toEqual({ ...draft, published_at: "2026-12-20" });
    expect(screen.queryByLabelText("Title *")).not.toBeInTheDocument();
  });

  it("links to a story that is already there, and shows an error", async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(reply({ status: "exists", story }, 409))
      .mockResolvedValueOnce(reply({ status: "invalid", error: "That is not a web link." }, 400));
    render(<AddStoryForm />);
    add();
    expect(await screen.findByText(/Already in AST from Example/)).toBeInTheDocument();
    add("nope");
    expect(await screen.findByRole("alert")).toHaveTextContent("That is not a web link.");
    expect(screen.queryByText(/Already in AST/)).not.toBeInTheDocument();
  });
});
