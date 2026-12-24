"use client";

import { useState } from "react";
import { track } from "@/lib/analytics";
import type { createAuthBrowserClient } from "@/lib/supabase";

/**
 * The Request access tab of the login page.
 *
 * A visitor first sees two choices, not a sign-up form:
 *  - "Request access" opens one email field. It posts to /api/request-access,
 *    which records the request for the admin Invites tab to review.
 *  - "I have a code" turns into the invite code field. A matching code moves
 *    straight on to account creation (email + password).
 *
 * Account creation keeps the existing gate: the email must pass the
 * /api/auth/check-invite allowlist preflight before supabase.auth.signUp runs.
 */

type AuthClient = ReturnType<typeof createAuthBrowserClient>;

type Step = "start" | "create";

export const INPUT_CLASS =
  "w-full px-3 py-2 bg-ast-bg border border-ast-border rounded text-sm text-ast-text font-mono placeholder:text-ast-muted/40 focus:outline-none focus:border-ast-accent focus:ring-1 focus:ring-ast-accent/30 transition-colors";
export const LABEL_CLASS =
  "block text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-1.5";
const PRIMARY_BUTTON_CLASS =
  "w-full py-2.5 bg-ast-accent text-ast-bg text-sm font-mono font-semibold rounded hover:bg-ast-accent/90 disabled:opacity-80 disabled:cursor-wait transition-colors tracking-wide";
const SECONDARY_BUTTON_CLASS =
  "w-full py-2.5 border border-ast-border text-ast-text text-sm font-mono font-medium rounded hover:border-ast-accent hover:text-ast-accent disabled:opacity-80 disabled:cursor-wait transition-colors tracking-wide";
const LINK_BUTTON_CLASS =
  "text-xs text-ast-muted hover:text-ast-accent font-mono transition-colors";

export const CONTACT_EMAIL = "matt@always-scheming.com";

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="w-3.5 h-3.5 border-2 border-ast-bg/30 border-t-ast-bg rounded-full animate-spin"
    />
  );
}

function Message({ kind, children }: { kind: "error" | "success"; children: React.ReactNode }) {
  const tone =
    kind === "error"
      ? "bg-ast-pink/10 border-ast-pink/30 text-ast-pink"
      : "bg-ast-mint/10 border-ast-mint/30 text-ast-mint";
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      className={`flex items-start gap-2 px-3 py-2 border rounded text-xs font-mono ${tone}`}
    >
      <span className="mt-0.5 flex-shrink-0">{kind === "error" ? "✕" : "✓"}</span>
      <span>{children}</span>
    </div>
  );
}

export default function RequestAccessPanel({ supabase }: { supabase: AuthClient }) {
  const [step, setStep] = useState<Step>("start");

  // "Request access" branch
  const [showRequest, setShowRequest] = useState(false);
  const [requestEmail, setRequestEmail] = useState("");
  const [requestSent, setRequestSent] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [requestLoading, setRequestLoading] = useState(false);

  // "I have a code" branch
  const [showCode, setShowCode] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [codeError, setCodeError] = useState("");

  // Account creation, after a valid code
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [createError, setCreateError] = useState("");
  const [created, setCreated] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setRequestError("");
    setRequestLoading(true);
    try {
      const res = await fetch("/api/request-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: requestEmail.trim().toLowerCase() }),
      });
      if (res.status === 429) {
        setRequestError("Too many requests. Try again in a minute.");
      } else if (!res.ok) {
        setRequestError("Enter a valid email address.");
      } else {
        setRequestSent(true);
        track("access_requested", { from: "sign-in" });
      }
    } catch {
      setRequestError(`Could not send your request. Email ${CONTACT_EMAIL} instead.`);
    } finally {
      setRequestLoading(false);
    }
  };

  const handleCode = (e: React.FormEvent) => {
    e.preventDefault();
    setCodeError("");
    const requiredCode = process.env.NEXT_PUBLIC_BETA_INVITE_CODE;
    if (!requiredCode) {
      setCodeError("Beta invites are not configured");
      return;
    }
    if (inviteCode.trim() !== requiredCode) {
      setCodeError("Invalid invite code. Check it and try again, or request access above.");
      return;
    }
    setStep("create");
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError("");
    setCreateLoading(true);
    try {
      // Preflight: ask the server whether this email is on the invite list
      const inviteRes = await fetch("/api/auth/check-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      if (!inviteRes.ok) {
        setCreateError("Could not verify your invite. Please try again in a minute.");
        return;
      }
      const { allowed } = (await inviteRes.json()) as { allowed?: boolean };
      if (!allowed) {
        setCreateError(
          `This email is not on the beta invite list. Use the address your invite was sent to, or request access at ${CONTACT_EMAIL}`,
        );
        return;
      }
      const { error: signUpError } = await supabase.auth.signUp({ email, password });
      if (signUpError) throw signUpError;
      setCreated(true);
      track("account_created", { how: "code" });
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setCreateLoading(false);
    }
  };

  if (step === "create") {
    if (created) {
      return (
        <div className="p-6 space-y-4">
          <Message kind="success">Check your email to confirm your account.</Message>
        </div>
      );
    }
    return (
      <form onSubmit={handleCreate} aria-busy={createLoading} className="p-6 space-y-4">
        <div>
          <p className="text-sm text-ast-text font-mono">Code accepted. Create your account.</p>
          <p className="text-[10px] text-ast-muted font-mono mt-1">
            Use the email address your invite was sent to.
          </p>
        </div>
        <div>
          <label htmlFor="signup-email-input" className={LABEL_CLASS}>
            Email
          </label>
          <input
            type="email"
            id="signup-email-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
            autoComplete="email"
            placeholder="you@example.com"
            className={INPUT_CLASS}
          />
        </div>
        <div>
          <label htmlFor="signup-password-input" className={LABEL_CLASS}>
            Password
          </label>
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              id="signup-password-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              autoComplete="new-password"
              placeholder="At least 6 characters"
              className={`${INPUT_CLASS} pr-14`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute inset-y-0 right-0 flex items-center px-3 text-[10px] font-mono uppercase tracking-wider text-ast-muted hover:text-ast-text transition-colors"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
        </div>
        {createError && <Message kind="error">{createError}</Message>}
        <button type="submit" disabled={createLoading} className={PRIMARY_BUTTON_CLASS}>
          {createLoading ? (
            <span className="inline-flex items-center gap-2">
              <Spinner />
              Creating account…
            </span>
          ) : (
            "Create account →"
          )}
        </button>
        <div className="text-center">
          <button
            type="button"
            onClick={() => {
              setStep("start");
              setCreateError("");
            }}
            className={LINK_BUTTON_CLASS}
          >
            ← Use a different code
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="p-6 space-y-4">
      <p className="text-xs text-ast-muted font-mono leading-relaxed">
        AST is in private beta. Ask for an invite, or enter the code you were given.
      </p>

      {/* Request access */}
      {requestSent ? (
        <Message kind="success">
          Request sent. We will email {requestEmail.trim()} once your invite is approved.
        </Message>
      ) : showRequest ? (
        <form onSubmit={handleRequest} aria-busy={requestLoading} className="space-y-3">
          <div>
            <label htmlFor="request-email-input" className={LABEL_CLASS}>
              Your email
            </label>
            <input
              type="email"
              id="request-email-input"
              value={requestEmail}
              onChange={(e) => setRequestEmail(e.target.value)}
              required
              autoFocus
              autoComplete="email"
              placeholder="you@example.com"
              className={INPUT_CLASS}
            />
          </div>
          {requestError && <Message kind="error">{requestError}</Message>}
          <button type="submit" disabled={requestLoading} className={PRIMARY_BUTTON_CLASS}>
            {requestLoading ? (
              <span className="inline-flex items-center gap-2">
                <Spinner />
                Sending…
              </span>
            ) : (
              "Send request →"
            )}
          </button>
          <p className="text-[10px] text-ast-muted font-mono">
            Or email {CONTACT_EMAIL}.
          </p>
        </form>
      ) : (
        <button type="button" onClick={() => setShowRequest(true)} className={PRIMARY_BUTTON_CLASS}>
          Request access →
        </button>
      )}

      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-ast-border" />
        <span className="text-[10px] text-ast-muted font-mono uppercase tracking-wider">or</span>
        <span className="h-px flex-1 bg-ast-border" />
      </div>

      {/* I have a code */}
      {showCode ? (
        <form onSubmit={handleCode} className="space-y-3">
          <div>
            <label htmlFor="invite-code-input" className={LABEL_CLASS}>
              Invite code
            </label>
            <input
              type="text"
              id="invite-code-input"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              required
              autoFocus
              autoComplete="off"
              placeholder="Enter invite code"
              className={`${INPUT_CLASS} tracking-widest`}
            />
          </div>
          {codeError && <Message kind="error">{codeError}</Message>}
          <button type="submit" className={SECONDARY_BUTTON_CLASS}>
            Continue →
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setShowCode(true)} className={SECONDARY_BUTTON_CLASS}>
          I have a code
        </button>
      )}
    </div>
  );
}
