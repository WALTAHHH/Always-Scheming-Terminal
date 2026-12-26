"use client";

/**
 * `ConnectedAppsCard`: the apps (Claude, ChatGPT) a person connected by
 * signing in, on /profile (#plan section). Talks to /api/user/connected-apps.
 * Shows nothing to someone who has no connected app and may not connect one.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import ProfileCard from "./ProfileCard";
import { BTN_DANGER } from "./styles";

interface ConnectedApp {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

interface Answer {
  apps: ConnectedApp[];
  can_connect: boolean;
  server_url: string;
}

function formatDate(value: string | null): string {
  if (!value) return "never";
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export default function ConnectedAppsCard({ className }: { className?: string }) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/user/connected-apps", { cache: "no-store" });
      // Signed out: the page itself deals with that.
      if (res.status === 401) return;
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not load connected apps");
      setAnswer(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load connected apps");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const apps = answer?.apps ?? [];

  async function disconnect(app: ConnectedApp) {
    // An app connected twice has two rows, and each ends on its own.
    const another = apps.some((a) => a.id !== app.id && a.name === app.name);
    const effect = another
      ? `Only this connection ends. ${app.name} is connected more than once.`
      : "It can no longer read your account.";
    if (!window.confirm(`Disconnect ${app.name}? ${effect}`)) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/user/connected-apps/${app.id}`, { method: "DELETE" });
      // 404: it was already disconnected, perhaps in another tab.
      if (!res.ok && res.status !== 404) {
        const body = await res.json();
        throw new Error(body.error || "Could not disconnect the app");
      }
      setAnswer((prev) => prev && { ...prev, apps: prev.apps.filter((a) => a.id !== app.id) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not disconnect the app");
    } finally {
      setBusy(false);
    }
  }

  if (!error && apps.length === 0 && !answer?.can_connect) return null;

  return (
    <div className={className}>
      <ProfileCard title="Connected apps">
        {answer?.can_connect && (
          <p className="text-sm text-ast-muted mb-4">
            To connect Claude or ChatGPT without a key, add this address there:{" "}
            <code className="px-1 rounded bg-ast-bg text-ast-text break-all">{answer.server_url}</code>{" "}
            <Link href="/developers#apps" className="text-ast-accent underline underline-offset-4 hover:text-ast-text transition-colors">
              Show me the steps
            </Link>
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-400 mb-4">
            {error}
          </p>
        )}
        {answer && apps.length === 0 && <p className="text-sm text-ast-muted">No connected apps.</p>}
        {apps.length > 0 && (
          <ul className="space-y-2">
            {apps.map((app) => (
              <li
                key={app.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3 bg-ast-bg/50 border border-ast-border/60 rounded"
              >
                <div className="min-w-0">
                  <span className="text-sm text-ast-text">{app.name}</span>
                  <div className="mt-1 text-[11px] text-ast-muted">
                    Connected {formatDate(app.created_at)}
                    <span className="block sm:inline">
                      <span className="hidden sm:inline"> · </span>Last used {formatDate(app.last_used_at)}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => disconnect(app)}
                  disabled={busy}
                  aria-label={`Disconnect ${app.name}, connected ${formatDate(app.created_at)}`}
                  className={BTN_DANGER}
                >
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        )}
      </ProfileCard>
    </div>
  );
}
