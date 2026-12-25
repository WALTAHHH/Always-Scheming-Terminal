"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { track } from "@/lib/analytics";
import { createAuthBrowserClient } from "@/lib/supabase";
import {
  SET_PASSWORD_PATH,
  emailLinkErrorText,
  parseEmailLink,
  type EmailLink,
  type EmailLinkType,
} from "@/lib/auth-link";

/**
 * Landing page for every Supabase email link: invites, password resets and
 * sign-up confirmations. It turns the link into a session, then asks for a
 * password so the person can sign in normally next time.
 *
 * Invites arrive with tokens in the URL hash, which the PKCE browser client
 * will not read on its own, so the page reads them (see `@/lib/auth-link`).
 */

const MIN_PASSWORD_LENGTH = 8;

// The link is read once per page load. The effect below can run more than once
// (the page may remount while Next settles the URL), and by the second run the
// one-time tokens have already been taken out of the address bar.
let linkOnLoad: EmailLink | null = null;
function readLinkOnce(): EmailLink {
  if (!linkOnLoad) linkOnLoad = parseEmailLink(window.location.search, window.location.hash);
  return linkOnLoad;
}

type Status =
  | { state: "checking" }
  | { state: "ready"; type: EmailLinkType | null }
  | { state: "failed"; message: string };

const inputClass =
  "w-full px-3 py-2 bg-ast-bg border border-ast-border rounded text-sm text-ast-text font-mono placeholder:text-ast-muted/40 focus:outline-none focus:border-ast-accent focus:ring-1 focus:ring-ast-accent/30 transition-colors";
const labelClass = "block text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-1.5";

export default function SetPasswordPage() {
  const router = useRouter();
  const supabase = createAuthBrowserClient();
  const [status, setStatus] = useState<Status>({ state: "checking" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const link = readLinkOnce();
    const finish = (next: Status) => {
      // Take the one-time tokens out of the address bar and browser history.
      // Only now: the client reads a `?code=` from the URL as it starts.
      window.history.replaceState(null, "", SET_PASSWORD_PATH);
      if (!cancelled) setStatus(next);
    };

    (async () => {
      switch (link.kind) {
        case "error":
          finish({ state: "failed", message: emailLinkErrorText(link.code, link.message) });
          return;
        case "tokens": {
          const { error } = await supabase.auth.setSession({
            access_token: link.accessToken,
            refresh_token: link.refreshToken,
          });
          if (error) finish({ state: "failed", message: emailLinkErrorText(null, error.message) });
          else finish({ state: "ready", type: link.type });
          return;
        }
        case "token_hash": {
          const { error } = await supabase.auth.verifyOtp({
            token_hash: link.tokenHash,
            type: link.type,
          });
          if (error) finish({ state: "failed", message: emailLinkErrorText(null, error.message) });
          else finish({ state: "ready", type: link.type });
          return;
        }
        case "code":
        case "none": {
          // A `?code=` link is exchanged by the client itself as it starts;
          // getSession waits for that to finish.
          const { data, error } = await supabase.auth.getSession();
          if (data.session) {
            finish({ state: "ready", type: null });
          } else if (link.kind === "code") {
            finish({
              state: "failed",
              message:
                error?.message.includes("code verifier")
                  ? "Open this link in the same browser where you asked for it, or ask for a new one."
                  : "This link has expired or was already used. Use “Forgot password?” on the sign-in page to get a new one.",
            });
          } else {
            finish({
              state: "failed",
              message: "Open the link from your email to set a password.",
            });
          }
          return;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError("The two passwords don't match.");
      return;
    }
    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setError(updateError.message);
      setSaving(false);
      return;
    }
    if (isInvite) track("account_created", { how: "invite" });
    router.replace("/");
    router.refresh();
  };

  const isInvite = status.state === "ready" && status.type === "invite";
  // Only a sign-up confirmation may skip: that person chose a password when
  // they signed up. Invites have no password yet, and someone who asked for a
  // reset link should not be left signed in on the old one. A `?code=` link
  // does not say which it is (type null), so it gets no skip either.
  const canSkip = status.state === "ready" && (status.type === "signup" || status.type === "email");

  return (
    <main className="min-h-screen bg-ast-bg flex items-center justify-center p-4">
      <div className="relative w-full max-w-sm">
        <div className="flex flex-col items-center mb-10">
          <div className="flex items-center gap-3 mb-3">
            <Image src="/logo.png" alt="Always Scheming" width={32} height={32} className="w-7 h-7" />
            <span className="font-mono font-semibold text-base tracking-tight">
              <span className="text-ast-accent">Always</span>
              <span className="text-ast-pink"> Scheming</span>
              <span className="text-ast-text"> Terminal</span>
            </span>
          </div>
        </div>

        <div className="bg-ast-surface border border-ast-border rounded-lg p-6">
          {status.state === "checking" && (
            <p role="status" className="text-sm text-ast-muted font-mono text-center">
              Checking your link…
            </p>
          )}

          {status.state === "failed" && (
            <div className="space-y-4">
              <h1 className="text-sm font-mono font-semibold text-ast-text">Link not valid</h1>
              <div
                role="alert"
                className="flex items-start gap-2 px-3 py-2 bg-ast-pink/10 border border-ast-pink/30 rounded text-xs text-ast-pink font-mono"
              >
                <span className="mt-0.5 flex-shrink-0">✕</span>
                <span>{status.message}</span>
              </div>
              <Link
                href="/auth/login"
                className="block text-center text-xs text-ast-muted hover:text-ast-accent font-mono transition-colors"
              >
                Go to sign in →
              </Link>
            </div>
          )}

          {status.state === "ready" && (
            <form onSubmit={handleSubmit} aria-busy={saving} className="space-y-4">
              <div>
                <h1 className="text-sm font-mono font-semibold text-ast-text">
                  {isInvite ? "Welcome. Choose a password" : "Set a new password"}
                </h1>
                <p className="text-xs text-ast-muted font-mono mt-1">
                  You'll use it with your email to sign in next time.
                </p>
              </div>
              <div>
                <label htmlFor="new-password" className={labelClass}>
                  New password
                </label>
                <input
                  id="new-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  autoComplete="new-password"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="confirm-password" className={labelClass}>
                  Confirm password
                </label>
                <input
                  id="confirm-password"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  autoComplete="new-password"
                  className={inputClass}
                />
              </div>
              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 px-3 py-2 bg-ast-pink/10 border border-ast-pink/30 rounded text-xs text-ast-pink font-mono"
                >
                  <span className="mt-0.5 flex-shrink-0">✕</span>
                  <span>{error}</span>
                </div>
              )}
              <button
                type="submit"
                disabled={saving}
                className="w-full mt-2 py-2.5 bg-ast-accent text-ast-bg text-sm font-mono font-semibold rounded hover:bg-ast-accent/90 disabled:opacity-80 disabled:cursor-wait transition-colors tracking-wide"
              >
                {saving ? "Saving…" : "Save password and open terminal →"}
              </button>
              {canSkip && (
                <Link
                  href="/"
                  className="block text-center text-xs text-ast-muted hover:text-ast-accent font-mono transition-colors"
                >
                  Skip, keep my current password
                </Link>
              )}
            </form>
          )}
        </div>
        <p className="mt-6 flex justify-center gap-6 text-[10px] font-mono text-ast-muted tracking-wide">
          <Link href="/privacy" className="py-2 hover:text-ast-accent transition-colors">Privacy</Link>
          <Link href="/terms" className="py-2 hover:text-ast-accent transition-colors">Terms</Link>
        </p>
      </div>
    </main>
  );
}
