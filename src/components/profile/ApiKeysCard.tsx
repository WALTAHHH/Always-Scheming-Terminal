"use client";

/**
 * `ApiKeysCard` — self-serve API keys on /profile (#plan section).
 *
 * Lists the user's keys, makes a new one (shown once, then only its hash is
 * kept) and revokes keys. Talks to /api/user/api-keys.
 */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import ProfileCard from "./ProfileCard";
import { track } from "@/lib/analytics";
import { MAX_LABEL_LENGTH } from "@/lib/api-keys-shared";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, FIELD_LABEL, TEXT_INPUT } from "./styles";

export interface ApiKeyRecord {
  id: string;
  label: string;
  created_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}

/**
 * Name used when the user leaves the field blank, so Create always works.
 * The server appends the key's last 4 characters, so two keys made the same
 * day can still be told apart.
 */
export function defaultKeyName(now: Date = new Date()): string {
  // Local date, so an evening key in the US isn't stamped with tomorrow.
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `API key ${y}-${m}-${d}`;
}

function formatDate(value: string | null): string {
  if (!value) return "never";
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export default function ApiKeysCard() {
  const [keys, setKeys] = useState<ApiKeyRecord[] | null>(null);
  const [maxActive, setMaxActive] = useState(3);
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/user/api-keys", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not load keys");
      setKeys(Array.isArray(body.keys) ? body.keys : []);
      if (typeof body.max_active === "number") setMaxActive(body.max_active);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load keys");
      setKeys([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const defaultName = defaultKeyName();
  const active = (keys ?? []).filter((k) => !k.revoked_at);
  // Active keys first; revoked ones sink to the bottom.
  const sorted = [...active, ...(keys ?? []).filter((k) => k.revoked_at)];
  const atLimit = active.length >= maxActive;

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/user/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() || defaultName }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not create key");
      setNewKey(body.key);
      track("api_key_created", {});
      setCopied(false);
      setName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create key");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string, label: string) {
    if (!window.confirm(`Revoke "${label}"? Anything using it stops working right away.`)) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/user/api-keys/${id}`, { method: "DELETE" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not revoke key");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke key");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!newKey) return;
    try {
      await navigator.clipboard.writeText(newKey);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <ProfileCard title="API keys">
      <p className="text-sm text-ast-muted mb-4">
        Use a key with the REST API or the MCP server: send it as{" "}
        <code className="px-1 rounded bg-ast-bg text-ast-text">Authorization: Bearer &lt;key&gt;</code>. Up to {maxActive} active
        keys.
      </p>

      {newKey && (
        <div role="status" className="ph-no-capture mb-4 rounded border border-ast-accent bg-ast-accent/5 p-3">
          <p className="text-[10px] font-mono uppercase tracking-wider text-ast-accent mb-2">
            Copy your new key now. It won&apos;t be shown again.
          </p>
          <code
            className="block break-all rounded border border-ast-border bg-ast-bg px-3 py-2 text-sm text-ast-text mb-2"
            data-testid="new-api-key"
          >
            {newKey}
          </code>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={copy} className={BTN_SECONDARY}>
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={() => setNewKey(null)}
              className="px-2 py-1.5 text-xs font-mono uppercase tracking-wider text-ast-muted hover:text-ast-text"
            >
              Done
            </button>
          </div>
        </div>
      )}

      <form onSubmit={create} className="mb-4">
        <label htmlFor="api-key-name" className={FIELD_LABEL}>
          Key name <span className="normal-case tracking-normal">(optional)</span>
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="api-key-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={MAX_LABEL_LENGTH}
            placeholder={defaultName}
            aria-describedby="api-key-name-hint"
            className={`${TEXT_INPUT} sm:flex-1`}
            disabled={busy || atLimit}
          />
          <button type="submit" disabled={busy || atLimit} className={BTN_PRIMARY}>
            {busy ? "Creating…" : "Create key"}
          </button>
        </div>
        <p id="api-key-name-hint" className="mt-1.5 text-[11px] text-ast-muted">
          {atLimit
            ? `You have ${maxActive} active keys. Revoke one to make another.`
            : `Name it after where you'll use it. Leave it blank to use "${defaultName}".`}
        </p>
      </form>
      {error && <p role="alert" className="text-sm text-red-400 mb-4">{error}</p>}

      {keys === null ? (
        <p className="text-sm text-ast-muted">Loading keys…</p>
      ) : keys.length === 0 ? (
        <p className="text-sm text-ast-muted">No keys yet.</p>
      ) : (
        <ul className="space-y-2">
          {sorted.map((k) => (
            <li
              key={k.id}
              className={`flex flex-wrap items-center justify-between gap-3 p-3 bg-ast-bg/50 border border-ast-border/60 rounded${
                k.revoked_at ? " opacity-60" : ""
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`text-sm truncate ${k.revoked_at ? "text-ast-muted line-through" : "text-ast-text"}`}>
                    {k.label}
                  </span>
                  <span
                    className={`shrink-0 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full border ${
                      k.revoked_at ? "border-ast-border text-ast-muted" : "border-ast-mint/40 text-ast-mint"
                    }`}
                  >
                    {k.revoked_at ? "Revoked" : "Active"}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-ast-muted">
                  Created {formatDate(k.created_at)}
                  <span className="block sm:inline">
                    <span className="hidden sm:inline"> · </span>Last used {formatDate(k.last_used_at)}
                  </span>
                  {k.revoked_at && (
                    <span className="block sm:inline">
                      <span className="hidden sm:inline"> · </span>Revoked {formatDate(k.revoked_at)}
                    </span>
                  )}
                </div>
              </div>
              {!k.revoked_at && (
                <button
                  type="button"
                  onClick={() => revoke(k.id, k.label)}
                  disabled={busy}
                  className={BTN_DANGER}
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </ProfileCard>
  );
}
