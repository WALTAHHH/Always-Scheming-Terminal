"use client";

import { useState } from "react";

const SAYS: Record<string, string> = {
  sent: "Sent. Check your inbox, and spam.",
  nothing: "None of your companies changed in the last 7 days, so there is nothing to put in it.",
  limit: "That is 5 tests in an hour. Try again later.",
  failed: "That did not send. Please try again.",
};

/** Sends the signed-in admin the next-morning email, built from their last 7 days. */
export function TestEmail() {
  const [state, setState] = useState("idle");
  const send = async () => {
    setState("sending");
    try {
      const res = await fetch("/api/admin/watch-email", { method: "POST" });
      const { sent, reason } = await res.json();
      setState(sent ? "sent" : reason in SAYS ? reason : "failed");
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 text-[13px]">
      <button
        type="button"
        onClick={send}
        disabled={state === "sending"}
        className="rounded py-1 text-ast-accent hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent disabled:opacity-50"
      >
        {state === "sending" ? "Sending…" : "Send me a test of the morning email"}
      </button>
      <span role="status" className="text-ast-muted">{SAYS[state]}</span>
    </div>
  );
}
