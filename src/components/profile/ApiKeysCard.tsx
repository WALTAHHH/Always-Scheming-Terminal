"use client";

/**
 * `ApiKeysCard` — self-serve API keys on /profile (#plan section).
 *
 * Lists the user's keys, makes a new one (shown once, then only its hash is
 * kept) and revokes keys. Talks to /api/user/api-keys.
 */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import ProfileCard from "./ProfileCard";
import { MAX_LABEL_LENGTH } from "@/lib/api-keys-shared";

export interface ApiKeyRecord {
  id: string;
  label: string;
  created_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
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

  const active = (keys ?? []).filter((k) => !k.revoked_at);
  const atLimit = active.length >= maxActive;

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/user/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not create key");
      setNewKey(body.key);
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
        <code className="text-ast-text">Authorization: Bearer &lt;key&gt;</code>. Up to {maxActive} active keys.
      </p>

      {newKey && (
        <div role="status" className="mb-4 rounded border border-ast-accent p-3">
          <p className="text-sm font-medium text-ast-text mb-2">Copy your new key now. It won&apos;t be shown again.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all text-sm text-ast-text" data-testid="new-api-key">{newKey}</code>
            <button
              type="button"
              onClick={copy}
              className="px-3 py-1 border border-ast-border rounded text-sm text-ast-text hover:border-ast-accent hover:text-ast-accent"
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={() => setNewKey(null)}
              className="px-3 py-1 text-sm text-ast-muted underline"
            >
              Done
            </button>
          </div>
        </div>
      )}

      <form onSubmit={create} className="flex flex-wrap items-end gap-2 mb-4">
        <label className="flex flex-col text-sm text-ast-muted grow min-w-[12rem]">
          Key name
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={MAX_LABEL_LENGTH}
            placeholder="e.g. Claude Code on my PC"
            className="mt-1 px-3 py-2 rounded border border-ast-border bg-transparent text-ast-text"
            disabled={busy || atLimit}
          />
        </label>
        <button
          type="submit"
          disabled={busy || atLimit || name.trim().length === 0}
          className="px-4 py-2 border border-ast-border rounded text-ast-text font-medium hover:border-ast-accent hover:text-ast-accent disabled:opacity-50"
        >
          Create key
        </button>
      </form>
      {atLimit && <p className="text-sm text-ast-muted mb-4">You have {maxActive} active keys. Revoke one to make another.</p>}
      {error && <p role="alert" className="text-sm text-red-500 mb-4">{error}</p>}

      {keys === null ? (
        <p className="text-sm text-ast-muted">Loading keys…</p>
      ) : keys.length === 0 ? (
        <p className="text-sm text-ast-muted">No keys yet.</p>
      ) : (
        <ul className="divide-y divide-ast-border">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div>
                <div className={k.revoked_at ? "text-ast-muted line-through" : "text-ast-text"}>{k.label}</div>
                <div className="text-ast-muted">
                  Created {formatDate(k.created_at)} · Last used {formatDate(k.last_used_at)}
                  {k.revoked_at && ` · Revoked ${formatDate(k.revoked_at)}`}
                </div>
              </div>
              {!k.revoked_at && (
                <button
                  type="button"
                  onClick={() => revoke(k.id, k.label)}
                  disabled={busy}
                  className="px-3 py-1 border border-ast-border rounded text-ast-text hover:border-red-500 hover:text-red-500 disabled:opacity-50"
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
