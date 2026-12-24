"use client";

import { useState } from "react";
import { FORMSPREE_ENDPOINT } from "@/lib/feedback";

const FOCUS = "focus:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent";

/** Sends a story the page should have shown through the feedback form. */
export function MissedStory() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const body = new FormData(form);
    body.append("_subject", "AST missed story");
    body.append("_source", "Company watch");
    setState("sending");
    try {
      const res = await fetch(FORMSPREE_ENDPOINT, { method: "POST", body, headers: { Accept: "application/json" } });
      if (res.ok) form.reset();
      setState(res.ok ? "sent" : "failed");
    } catch {
      setState("failed");
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`rounded py-1 text-[13px] text-ast-accent hover:underline ${FOCUS}`}>
        Did we miss something?
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-2">
      <label htmlFor="missed" className="block text-[13px] text-ast-text">What did we miss? A link or a headline is enough.</label>
      <textarea
        id="missed"
        name="message"
        required
        rows={2}
        onChange={() => state !== "sending" && setState("idle")}
        className={`w-full rounded border border-ast-border bg-ast-bg px-3 py-2 text-sm text-ast-text ${FOCUS}`}
      />
      <div className="flex items-center gap-3 text-[13px]">
        <button
          type="submit"
          disabled={state === "sending"}
          className={`rounded bg-ast-accent px-4 py-2 font-semibold text-ast-bg disabled:opacity-50 ${FOCUS}`}
        >
          {state === "sending" ? "Sending…" : "Send"}
        </button>
        <span role="status" className="text-ast-muted">
          {state === "sent" && "Sent. Thank you."}
          {state === "failed" && "That did not send. Please try again."}
        </span>
      </div>
    </form>
  );
}
