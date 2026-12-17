"use client";

import { useEffect, useRef, useState } from "react";
import { createAuthBrowserClient, createEmailLinkClient } from "@/lib/supabase";
import { safeRedirectTarget } from "@/lib/safe-redirect";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { LOGIN_TABPANEL_ID, nextTab, tabDomId, type LoginTab } from "./tabs";
import { SET_PASSWORD_PATH, hasEmailLink } from "@/lib/auth-link";

/**
 * Where to send the user after a successful sign-in.
 *
 * The middleware bounces an unauthenticated deep link (e.g. the weekly digest's
 * `/?company=<name>`) to `/auth/login?next=<path+query>`; this returns to that
 * path when it is a safe same-origin absolute path, and otherwise to the feed.
 *
 * Validation lives in `@/lib/safe-redirect` (shared with the middleware): it
 * rejects scheme (`javascript:…`), protocol-relative (`//evil.example`),
 * backslash (`/\evil.example`) and absolute URLs, plus any tab/LF/CR (raw or
 * percent-encoded) that a browser would strip into a protocol-relative URL, and
 * parses the result against `window.location.origin` as the authoritative check.
 * Read from `window.location` at submit time (client-only) so the page needs no
 * `useSearchParams` boundary.
 */
/** How long a submit may be pending before the page says it is still working. */
const SLOW_SUBMIT_MS = 5000;

function postLoginRedirect(): string {
  if (typeof window === "undefined") return "/";
  const next = new URLSearchParams(window.location.search).get("next");
  return safeRedirectTarget(next);
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [isSignUp, setIsSignUp] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  // True once sign-in succeeded and the router is loading the feed. The button
  // stays in its pending state until this page unmounts, so there is no gap
  // where the form looks idle while the next page renders.
  const [redirecting, setRedirecting] = useState(false);
  // True when a submit has been pending for a while, to reassure the user.
  const [slow, setSlow] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [resetPasswordMessage, setResetPasswordMessage] = useState<{type: 'error' | 'success', text: string} | null>(null);
  const router = useRouter();
  const supabase = createAuthBrowserClient();

  // An invite link lands here with its sign-in tokens in the URL hash, which
  // the server never sees. Hand it to the page that signs the person in and
  // asks for a password. (`?code=` links are forwarded by the middleware.)
  useEffect(() => {
    if (hasEmailLink("", window.location.hash)) {
      window.location.replace(`${SET_PASSWORD_PATH}${window.location.hash}`);
    }
  }, []);

  useEffect(() => {
    if (!loading) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), SLOW_SUBMIT_MS);
    return () => clearTimeout(timer);
  }, [loading]);

  // Refs to the two tab buttons so arrow-key navigation can move focus to the
  // newly-selected tab (roving tabindex, WAI-ARIA Tabs pattern).
  const tabRefs = useRef<Partial<Record<LoginTab, HTMLButtonElement | null>>>({});

  const selectTab = (tab: LoginTab) => {
    setIsSignUp(tab === "request-access");
    setError("");
    setSuccess("");
  };

  // Automatic activation: Left/Right (wrapping) plus Home/End move focus and
  // selection together. Other keys fall through to the browser default.
  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = nextTab(isSignUp ? "request-access" : "sign-in", event.key);
    if (!target) return;
    event.preventDefault();
    selectTab(target);
    tabRefs.current[target]?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    setLoading(true);
    let navigating = false;

    try {
      if (isSignUp) {
        const requiredCode = process.env.NEXT_PUBLIC_BETA_INVITE_CODE;
        if (!requiredCode) {
          setError("Beta invites are not configured");
          setLoading(false);
          return;
        }
        if (inviteCode !== requiredCode) {
          setError("Invalid invite code");
          setLoading(false);
          return;
        }
        // Preflight: ask the server whether this email is on the invite list
        const inviteRes = await fetch('/api/auth/check-invite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim().toLowerCase() }),
        });
        if (!inviteRes.ok) {
          setError('Could not verify your invite. Please try again in a minute.');
          setLoading(false);
          return;
        }
        const { allowed } = (await inviteRes.json()) as { allowed?: boolean };

        if (!allowed) {
          setError('This email is not on the beta invite list. Request access at matt@always-scheming.com');
          setLoading(false);
          return;
        }
        const { error: signUpError } = await supabase.auth.signUp({ email, password });
        if (signUpError) throw signUpError;
        setSuccess("Check your email to confirm your account.");
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
        if (signInError) throw signInError;
        navigating = true;
        setRedirecting(true);
        router.push(postLoginRedirect());
        router.refresh();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      if (!navigating) setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setResetPasswordMessage(null);
    if (!email.trim()) {
      setResetPasswordMessage({type: 'error', text: 'Enter your email above first.'});
      return;
    }
    try {
      // Not the PKCE `supabase` client: its link only works in this browser
      // (see createEmailLinkClient).
      const { error } = await createEmailLinkClient().auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}${SET_PASSWORD_PATH}`,
      });
      if (error) throw error;
      setResetPasswordMessage({type: 'success', text: 'Password reset email sent — check your inbox.'});
    } catch (err: unknown) {
      setResetPasswordMessage({type: 'error', text: err instanceof Error ? err.message : 'Failed to send reset email'});
    }
  };

  return (
    <main className="min-h-screen bg-ast-bg flex items-center justify-center p-4">
      {/* Subtle grid background */}
      <div
        className="fixed inset-0 pointer-events-none"
        style={{
          backgroundImage: `linear-gradient(rgba(119,196,217,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(119,196,217,0.03) 1px, transparent 1px)`,
          backgroundSize: "48px 48px",
        }}
      />

      <div className="relative w-full max-w-sm">
        {/* Logo + wordmark */}
        <div className="flex flex-col items-center mb-10">
          <div className="flex items-center gap-3 mb-3">
            <Image src="/logo.png" alt="Always Scheming" width={32} height={32} className="w-7 h-7" />
            <span className="font-mono font-semibold text-base tracking-tight">
              <span className="text-ast-accent">Always</span>
              <span className="text-ast-pink"> Scheming</span>
              <span className="text-ast-text"> Terminal</span>
            </span>
          </div>
          <p className="text-xs text-ast-muted font-mono tracking-wider uppercase">
            Gaming industry intelligence
          </p>
        </div>
        <h1 className="sr-only">Always Scheming Terminal Login</h1>
        {/* Card */}
        <div className="bg-ast-surface border border-ast-border rounded-lg overflow-hidden">
          {/* Tab strip */}
          <div
            role="tablist"
            aria-label="Sign in or request access"
            className="flex border-b border-ast-border"
            onKeyDown={handleTabKeyDown}
          >
            <button
              ref={(el) => { tabRefs.current["sign-in"] = el; }}
              type="button"
              role="tab"
              id={tabDomId("sign-in")}
              aria-selected={!isSignUp}
              aria-controls={LOGIN_TABPANEL_ID}
              tabIndex={!isSignUp ? 0 : -1}
              onClick={() => selectTab("sign-in")}
              className={`flex-1 py-3 text-xs font-mono font-medium tracking-wider uppercase transition-colors ${
                !isSignUp
                  ? "text-ast-accent border-b-2 border-ast-accent bg-ast-accent/5"
                  : "text-ast-muted hover:text-ast-text"
              }`}
            >
              Sign In
            </button>
            <button
              ref={(el) => { tabRefs.current["request-access"] = el; }}
              type="button"
              role="tab"
              id={tabDomId("request-access")}
              aria-selected={isSignUp}
              aria-controls={LOGIN_TABPANEL_ID}
              tabIndex={isSignUp ? 0 : -1}
              onClick={() => selectTab("request-access")}
              className={`flex-1 py-3 text-xs font-mono font-medium tracking-wider uppercase transition-colors ${
                isSignUp
                  ? "text-ast-accent border-b-2 border-ast-accent bg-ast-accent/5"
                  : "text-ast-muted hover:text-ast-text"
              }`}
            >
              Request access
            </button>
          </div>

          {/* Form */}
          <form
            onSubmit={handleSubmit}
            aria-busy={loading}
            role="tabpanel"
            id={LOGIN_TABPANEL_ID}
            aria-labelledby={isSignUp ? tabDomId("request-access") : tabDomId("sign-in")}
            className="p-6 space-y-4"
          >
            <div>
              <label htmlFor="email-input" className="block text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-1.5">
                Email
              </label>
              <input
                type="email"
                id="email-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                placeholder="you@example.com"
                className="w-full px-3 py-2 bg-ast-bg border border-ast-border rounded text-sm text-ast-text font-mono placeholder:text-ast-muted/40 focus:outline-none focus:border-ast-accent focus:ring-1 focus:ring-ast-accent/30 transition-colors"
              />
            </div>

            <div>
              <label htmlFor="password-input" className="block text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  id="password-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                  autoComplete={isSignUp ? "new-password" : "current-password"}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 pr-10 bg-ast-bg border border-ast-border rounded text-sm text-ast-text font-mono placeholder:text-ast-muted/40 focus:outline-none focus:border-ast-accent focus:ring-1 focus:ring-ast-accent/30 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-ast-muted hover:text-ast-text transition-colors"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? (
                    // eye-off
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                    </svg>
                  ) : (
                    // eye
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                  )}
                </button>
              </div>
              {!isSignUp && (
                <div className="text-right mt-1">
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    className="text-xs text-ast-muted hover:text-ast-accent font-mono transition-colors"
                  >
                    Forgot password?
                  </button>
                </div>
              )}
            </div>

            {isSignUp && (
              <div>
                <label htmlFor="invite-code-input" className="block text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-1.5">
                  Invite Code
                </label>
                <input
                  type="text"
                  id="invite-code-input"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  required
                  autoComplete="off"
                  placeholder="Enter invite code"
                  className="w-full px-3 py-2 bg-ast-bg border border-ast-border rounded text-sm text-ast-text font-mono placeholder:text-ast-muted/40 focus:outline-none focus:border-ast-accent focus:ring-1 focus:ring-ast-accent/30 transition-colors tracking-widest"
                />
                <p className="text-[10px] text-ast-muted font-mono mt-1.5">
                  No code yet? Email matt@always-scheming.com to ask for one. Use the same email address you enter above.
                </p>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 px-3 py-2 bg-ast-pink/10 border border-ast-pink/30 rounded text-xs text-ast-pink font-mono">
                <span className="mt-0.5 flex-shrink-0">✕</span>
                <span>{error}</span>
              </div>
            )}

            {success && (
              <div className="flex items-start gap-2 px-3 py-2 bg-ast-mint/10 border border-ast-mint/30 rounded text-xs text-ast-mint font-mono">
                <span className="mt-0.5 flex-shrink-0">✓</span>
                <span>{success}</span>
              </div>
            )}

            {/*
              Forgot-password confirmation (issue #107): intentionally persistent —
              no auto-dismiss timer, and it is not cleared by unrelated form
              activity (typing, tab switches, or a sign-in submit). It only resets
              when the user starts another reset attempt. role="status" makes the
              success announcement polite-but-reliable for assistive tech.
            */}
            {resetPasswordMessage && (
              <div
                role={resetPasswordMessage.type === 'success' ? 'status' : 'alert'}
                aria-live={resetPasswordMessage.type === 'success' ? 'polite' : 'assertive'}
                aria-atomic="true"
                className={`flex items-start gap-2 px-3 py-2 ${resetPasswordMessage.type === 'success' ? 'bg-ast-mint/10 border border-ast-mint/30 text-ast-mint' : 'bg-ast-pink/10 border border-ast-pink/30 text-ast-pink'} rounded text-xs font-mono`}
              >
                <span className="mt-0.5 flex-shrink-0">{resetPasswordMessage.type === 'success' ? '✓' : '✕'}</span>
                <span>{resetPasswordMessage.text}</span>
              </div>
            )}

            <div>
              <button
                type="submit"
                disabled={loading}
                className="w-full mt-2 py-2.5 bg-ast-accent text-ast-bg text-sm font-mono font-semibold rounded hover:bg-ast-accent/90 disabled:opacity-80 disabled:cursor-wait transition-colors tracking-wide"
              >
                {loading ? (
                  <span className="inline-flex items-center gap-2">
                    <span aria-hidden="true" className="w-3.5 h-3.5 border-2 border-ast-bg/30 border-t-ast-bg rounded-full animate-spin" />
                    {isSignUp ? "Creating account…" : redirecting ? "Opening terminal…" : "Signing in…"}
                  </span>
                ) : (
                  isSignUp ? "Request access →" : "Sign In →"
                )}
              </button>
              <p role="status" aria-live="polite" className="mt-2 min-h-[1rem] text-[10px] text-ast-muted font-mono text-center">
                {loading && slow ? "Still working. This can take a few seconds." : ""}
              </p>
            </div>
          </form>
        </div>

        {/* Footer */}
        <p className="text-center text-[10px] text-ast-muted font-mono mt-6 tracking-wide">
          {isSignUp
            ? "Private beta · Invite only. Already have an account? Use the Sign In tab."
            : "Private beta · Invite only — no account? Use the Request access tab above."}
        </p>
      </div>
    </main>
  );
}
