"use client";

import { useState } from "react";
import { track } from "@/lib/analytics";
import { FORMSPREE_ENDPOINT } from "@/lib/feedback";
import { createAuthBrowserClient } from "@/lib/supabase";

const FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent focus-visible:ring-offset-2 focus-visible:ring-offset-ast-surface";

type Status = "idle" | "sending" | "sent" | "failed";

/**
 * Asks for a plan for the signed-in person. /api/plan-request emails the owner
 * and sends a receipt; if it can't, the feedback form carries the request. It
 * takes no payment.
 */
export default function InterestButton({
  plan,
  label,
  billing,
  primary,
  from = "AST pricing page",
}: {
  plan: string;
  label: string;
  billing: "monthly" | "yearly";
  primary: boolean;
  /** Where the button is, for the message. */
  from?: string;
}) {
  const [status, setStatus] = useState<Status>("idle");
  const [sentEmail, setSentEmail] = useState("");

  async function send() {
    setStatus("sending");
    try {
      const { data } = await createAuthBrowserClient().auth.getSession();
      const email = data.session?.user.email;
      // Without an address nobody could be told, so this is a failure.
      if (!email) throw new Error("No signed-in email");
      const asked = await fetch("/api/plan-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, billing, from }),
      }).catch(() => null);
      if (!asked?.ok) await sendToFeedbackForm(email);
      setSentEmail(email);
      setStatus("sent");
      track("plan_interest", { plan, billing, from });
    } catch {
      setStatus("failed");
    }
  }

  async function sendToFeedbackForm(email: string) {
    const body = new FormData();
    body.append("_subject", `AST plan interest: ${plan}`);
    body.append("_source", from);
    body.append("email", email);
    body.append("message", `Wants the ${plan} plan, ${billing}.`);
    const res = await fetch(FORMSPREE_ENDPOINT, { method: "POST", body, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`Formspree answered ${res.status}`);
  }

  return (
    <div className="mt-5">
      <button
        type="button"
        onClick={send}
        disabled={status === "sending" || status === "sent"}
        className={`flex min-h-11 w-full items-center justify-center rounded px-4 text-sm font-semibold transition-colors ${FOCUS} disabled:cursor-default ${
          primary
            ? "bg-ast-accent text-ast-bg hover:bg-ast-accent/90"
            : "border border-ast-border text-ast-text hover:border-ast-accent"
        }`}
      >
        {status === "sending" ? "Sending..." : status === "sent" ? "Request sent" : label}
      </button>
      <p role="status" className="mt-2 text-xs text-ast-muted [overflow-wrap:anywhere]">
        {status === "sent"
          ? `We will email ${sentEmail} to set up ${plan}.`
          : status === "failed"
            ? "That did not send. Please try again."
            : "We email you to set it up."}
      </p>
    </div>
  );
}
