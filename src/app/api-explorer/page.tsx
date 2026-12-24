"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { HeaderAccount } from "@/components/HeaderAccount";
import { track } from "@/lib/analytics";
import { RECENT_DAYS } from "@/lib/api-keys-shared";
import { createAuthBrowserClient } from "@/lib/supabase";
import { prefillRequestEmail, readSessionEmail } from "./session-email";
// JSON tokenization for syntax highlighting
function tokenizeJson(json: string): { type: string; value: string }[] {
  const tokens: { type: string; value: string }[] = [];
  const re = /(\\\"(?:[^\\\"\\\\]|\\\\.)*\\\")|(-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)|\\b(true|false|null)\\b|([{}\\[\\]:,])|\\s+/g;
  let match;
  while ((match = re.exec(json)) !== null) {
    if (match[1]) tokens.push({ type: "string", value: match[1] });
    else if (match[2]) tokens.push({ type: "number", value: match[2] });
    else if (match[3]) tokens.push({ type: "keyword", value: match[3] });
    else if (match[4]) tokens.push({ type: "punct", value: match[4] });
    else tokens.push({ type: "ws", value: match[0] });
  }
  return tokens;
}

function determineTokenTypes(tokens: { type: string; value: string }[]) {
  const typedTokens = [...tokens];
  for (let i = 0; i < typedTokens.length; i++) {
    const token = typedTokens[i];
    if (token.type === "string") {
      // Check if this string is a key: next non-ws token is ":"
      let j = i + 1;
      while (j < typedTokens.length && typedTokens[j].type === "ws") j++;
      if (j < typedTokens.length && typedTokens[j].value === ":") {
        token.type = "key";
      }
    }
  }
  return typedTokens;
}

function colorClassForLine(line: string): string {
  const trimmed = line.trim();
  
  // Check for key (line contains ": " with quotes before colon)
  // Matches patterns like:  "key": 
  if (/\"([^\"]+)\":/.test(trimmed)) {
    return 'text-ast-text';
  }
  
  // Check for string value (starts with " but not followed by ":)
  if (trimmed.startsWith('"') && !trimmed.includes('":')) {
    return 'text-ast-accent';
  }
  
  // Check for number
  if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    return 'text-ast-mint';
  }
  
  // Check for boolean
  if (trimmed === 'true' || trimmed === 'false') {
    return 'text-ast-mint';
  }
  
  // Check for null
  if (trimmed === 'null') {
    return 'text-ast-muted';
  }
  
  // Default (punctuation, brackets, whitespace)
  return 'text-ast-muted';
}

function colorClassForToken(token: { type: string; value: string }): string {
  switch (token.type) {
    case "key": return "text-ast-text";
    case "string": return "text-ast-accent";
    case "number": return "text-ast-mint";
    case "keyword":
      if (token.value === "true") return "text-ast-mint";
      if (token.value === "false") return "text-ast-mint";
      return "text-ast-muted"; // null
    case "punct": return "text-ast-muted";
    default: return "text-ast-muted";
  }
}

function renderJsonLines(lines: string[]): React.ReactNode[] {
  return lines.map((line, idx) => (
    <span key={idx} className={colorClassForLine(line)}>
      {line}
      {idx !== lines.length - 1 ? '\n' : ''}
    </span>
  ));
}

function renderJson(json: string): React.ReactNode[] {
  try {
    const tokens = tokenizeJson(json);
    const typedTokens = determineTokenTypes(tokens);
    const spans: React.ReactNode[] = [];
    for (let i = 0; i < typedTokens.length; i++) {
      const token = typedTokens[i];
      spans.push(
              <span key={i} className={colorClassForToken(token)}>
                {token.value}
              </span>
            );
    }
    return spans;
  } catch (err) {
    // fallback to plain text
    return [<span key="fallback" className="text-ast-text">{json}</span>];
  }
}


export default function ApiExplorerPage() {
  const [apiKey, setApiKey] = useState<string>("");
  const [response, setResponse] = useState<any>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [requestUrl, setRequestUrl] = useState("/api/v1/signals");
  const [limit, setLimit] = useState(10);
  const [showFullResponse, setShowFullResponse] = useState(false);
  const [showSavedFeedback, setShowSavedFeedback] = useState(false);
  const [copied, setCopied] = useState(false);
  const [requestEmail, setRequestEmail] = useState("");
  const [requestSubmitted, setRequestSubmitted] = useState(false);
  // Signed-in users make their own key on /profile; only signed-out visitors see the request form.
  const [signedIn, setSignedIn] = useState(false);
  const [requestLoading, setRequestLoading] = useState(false);
  const DEMO_API_KEY = "ast_demo_7f3a2b1c4d5e6f7a8b9c0d1e2f3a4b5c";
  // Memoised so the session-read effect below has a stable dependency and runs
  // exactly once (mirrors the profile page's auth-client handling, audit S6).
  const supabase = useMemo(() => createAuthBrowserClient(), []);

  // Load API key from localStorage on mount
  useEffect(() => {
    const saved = localStorage.getItem("ast_api_explorer_key");
    if (saved) {
      setApiKey(saved);
    } else {
      // Pre-seed with demo key so unauthenticated users can try all endpoints
      setApiKey(DEMO_API_KEY);
    }
  }, []);

  // Save API key to localStorage whenever it changes
  useEffect(() => {
    if (apiKey.trim()) {
      localStorage.setItem("ast_api_explorer_key", apiKey);
    } else {
      localStorage.removeItem("ast_api_explorer_key");
    }
  }, [apiKey]);

  // M9 (#106): seed the request email from the signed-in session, once.
  // A later session arrival never clobbers a value the user has already typed
  // (see prefillRequestEmail); logged-out users keep the static placeholder.
  useEffect(() => {
    let cancelled = false;
    readSessionEmail(supabase).then((email) => {
      if (cancelled || !email) return;
      setSignedIn(true);
      setRequestEmail((prev) => prefillRequestEmail(prev, email));
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const endpoints = [
      { 
        path: "GET /api/v1/signals", 
        description: "Top investment signals (public)",
        url: "/api/v1/signals",
        requiresAuth: false,
        requiresKey: false
      },
      { 
        path: "GET /api/v1/items?limit=10", 
        description: "Latest news items (requires API key)",
        url: "/api/v1/items?limit=10",
        requiresAuth: true,
        requiresKey: true
      },
      { 
        path: "GET /api/v1/entities?limit=20", 
        description: "Entity directory (requires API key)",
        url: "/api/v1/entities?limit=20",
        requiresAuth: true,
        requiresKey: true
      },
      { 
        path: "GET /api/v1/signals (deals)", 
        description: "Recent deals (client-side filtered)",
        url: "/api/v1/signals",
        requiresAuth: false,
        requiresKey: false,
        isDeals: true
      },
    ];

  const handlePreset = async (url: string) => {
    setLoading(true);
    // Apply limit to URL
    let finalUrl = url;
    if (url.includes("limit=")) {
      finalUrl = url.replace(/limit=\d+/, `limit=${limit}`);
    } else {
      finalUrl = `${url}${url.includes("?") ? "&" : "?"}limit=${limit}`;
    }
    setRequestUrl(finalUrl);
    setResponse(null);
    setStatus(null);
    try {
      const headers: HeadersInit = {};
      const urlPath = finalUrl.split("?")[0];
      const isPublicEndpoint = urlPath === "/api/v1/signals" || urlPath === "/api/v1/health";
      if (!isPublicEndpoint) {
        if (!apiKey.trim()) {
          throw new Error("API key required for this endpoint");
        }
        headers["Authorization"] = `Bearer ${apiKey.trim()}`;
      }
      const res = await fetch(finalUrl, { headers });
      setStatus(res.status);
      const data = await res.json();
      setResponse(data);
    } catch (err) {
      setStatus(0);
      setResponse({ error: String(err) });
    } finally {
      setLoading(false);
    }
  };

  const handleRecentDeals = async () => {
    // Special handling: fetch signals then filter client-side for signal_type=deal
    const url = "/api/v1/signals";
    setLoading(true);
    setRequestUrl(url);
    setResponse(null);
    setStatus(null);
    try {
      const res = await fetch(url);
      setStatus(res.status);
      const data = await res.json();
      // Filter for deals
      const deals = Array.isArray(data) ? data.filter((item: any) => item.signal_type === "deal") : [];
      setResponse(deals);
    } catch (err) {
      setStatus(0);
      setResponse({ error: String(err) });
    } finally {
      setLoading(false);
    }
  };

  const handleRequestAccess = async () => {
    if (!requestEmail.trim() || !requestEmail.includes('@')) return;
    setRequestLoading(true);
    try {
      const res = await fetch('/api/request-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: requestEmail }),
      });
      if (res.ok) track('access_requested', { from: 'api-explorer' });
      // Regardless of response status, treat as success for UX
      setRequestSubmitted(true);
    } catch (err) {
      // Network error: still show success as per spec
      setRequestSubmitted(true);
    } finally {
      setRequestLoading(false);
    }
  };

  const formatJson = (obj: any) => {
    // Deep clone to avoid modifying original response
    const normalized = JSON.parse(JSON.stringify(obj));
    
    // Recursively normalize string fields that may contain newlines
    const normalizeStrings = (data: any): any => {
      if (Array.isArray(data)) {
        return data.map(normalizeStrings);
      } else if (data && typeof data === 'object') {
        const result: any = {};
        for (const [key, value] of Object.entries(data)) {
          result[key] = normalizeStrings(value);
        }
        return result;
      } else if (typeof data === 'string') {
        // Replace newlines with spaces for display but keep original in data
        return data.replace(/\n/g, ' ');
      }
      return data;
    };
    
    const cleaned = normalizeStrings(normalized);
    return JSON.stringify(cleaned, null, 2);
  };

  const responseLines = response ? formatJson(response).split("\n") : [];
  const displayLines = showFullResponse ? responseLines : responseLines.slice(0, 200);
  const truncatedJson = displayLines.join("\n");
  const truncated = responseLines.length > 200 && !showFullResponse;

  return (
    <div className="min-h-screen">
      {/* Header */}
      <header className="border-b border-ast-border sticky top-0 z-50 bg-ast-bg/95 backdrop-blur-sm">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/" className="text-ast-muted hover:text-ast-accent transition-colors text-xs">
              ← Terminal
            </Link>
            <span className="text-ast-border">|</span>
            <div className="flex items-center gap-2">
              <span className="text-ast-accent text-lg">⚙</span>
              <h1 className="font-semibold text-lg tracking-tight">
                <span className="text-ast-text">API Explorer</span>
              </h1>
            </div>
          </div>
          <HeaderAccount />
        </div>
      </header>

      {/* Content */}
      <main className="max-w-5xl mx-auto px-4 py-6 space-y-6">
        {/* API Key input */}
        <div className="border border-ast-border rounded-lg px-4 py-3 bg-ast-surface">
          <h2 className="text-ast-accent text-xs font-semibold tracking-wide uppercase mb-2">Key for trying requests on this page</h2>
          <div className="space-y-2 mb-3">
            <p className="text-xs text-ast-muted">
              {apiKey === DEMO_API_KEY ? (
                <>
                  Using the shared <span className="text-ast-text">demo key</span>. It works for every request on this page,
                  with stories from the last {RECENT_DAYS} days. Use your own key for older stories and briefs.
                </>
              ) : apiKey.trim() ? (
                <>Using the key below. It is kept in this browser only, for the requests on this page.</>
              ) : (
                <>No key set. Paste one below to try the endpoints that need a key.</>
              )}
            </p>
            <p className="text-xs text-ast-muted">
              Connecting an agent? Setup is on the{" "}
              <Link href="/developers" className="text-ast-accent underline underline-offset-4 hover:text-ast-text transition-colors">
                developer page
              </Link>
              .
            </p>
            <div className="space-y-2">
              {signedIn ? (
                <a
                  href="/profile#plan"
                  className="inline-block px-3 py-2 text-xs border border-ast-accent/40 text-ast-accent rounded hover:bg-ast-accent/10 transition-colors"
                >
                  Create your own API key in Profile →
                </a>
              ) : (
              <>
              <p className="text-xs text-ast-muted">
                Not invited yet? Request access:
              </p>
              {!requestSubmitted ? (
                <div className="flex gap-2 items-center">
                  <input
                    type="email"
                    value={requestEmail}
                    onChange={(e) => setRequestEmail(e.target.value)}
                    placeholder="your@email.com"
                    className="flex-1 bg-ast-bg border border-ast-border rounded px-3 py-2 text-ast-text placeholder:text-ast-muted focus:border-ast-accent focus:outline-none text-xs"
                    disabled={requestLoading}
                  />
                  <button
                    onClick={handleRequestAccess}
                    disabled={requestLoading || !requestEmail.includes('@')}
                    className="px-3 py-2 text-xs border border-ast-accent/40 text-ast-accent rounded hover:bg-ast-accent/10 disabled:opacity-50 transition-colors"
                  >
                    {requestLoading ? 'Sending...' : 'Request access →'}
                  </button>
                </div>
              ) : (
                <p className="text-xs text-ast-mint flex items-center gap-1">
                  <span>✓</span> Request received — we'll be in touch
                </p>
              )}
              </>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste your own key to try it here"
              className="flex-1 min-w-0 basis-56 bg-ast-bg border border-ast-border rounded px-3 py-2 text-ast-text placeholder:text-ast-muted focus:border-ast-accent focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  if (apiKey.trim()) {
                    localStorage.setItem("ast_api_explorer_key", apiKey);
                    setShowSavedFeedback(true);
                    setTimeout(() => setShowSavedFeedback(false), 2000);
                  }
                }}
                className="px-4 py-2 bg-ast-accent text-ast-bg rounded font-medium hover:bg-ast-accent/80 transition-colors"
              >
                Save
              </button>
              {showSavedFeedback && (
                <span className="text-ast-mint text-sm animate-pulse">✓ Saved</span>
              )}
            </div>
            <button
              onClick={() => {
                setApiKey("");
                localStorage.removeItem("ast_api_explorer_key");
              }}
              className="px-4 py-2 border border-ast-border text-ast-muted rounded hover:text-ast-text transition-colors"
            >
              Clear
            </button>
          </div>
        </div>

        {/* Endpoint cards */}
        <div className="border border-ast-border rounded-lg px-4 py-3 bg-ast-surface">
          <div className="flex items-center justify-between mb-3">
            <span className="text-ast-accent text-xs font-semibold tracking-wide uppercase">Endpoints</span>
            <label className="flex items-center gap-2 text-xs text-ast-muted">
              Limit
              <input type="number" min={1} max={100} value={limit} onChange={e => setLimit(Number(e.target.value))} className="bg-ast-bg border border-ast-border rounded px-2 py-1 text-xs text-ast-text w-16" />
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {endpoints.map((endpoint) => (
              <div key={endpoint.path} className="border border-ast-border bg-ast-surface rounded-lg p-3">
                <div className="font-mono text-ast-accent text-xs mb-1">{endpoint.path}</div>
                <div className="text-ast-muted text-xs mb-2">{endpoint.description}</div>
                <span className={`text-[9px] px-1 py-0.5 rounded ${endpoint.requiresKey ? "bg-ast-gold/10 text-ast-gold border border-ast-gold/20" : "bg-ast-mint/10 text-ast-mint border border-ast-mint/20"}`}>
                  {endpoint.requiresKey ? "API key" : "public"}
                </span>
                <button
                  onClick={() => endpoint.isDeals ? handleRecentDeals() : handlePreset(endpoint.url)}
                  disabled={loading}
                  className="px-3 py-1 text-xs border border-ast-accent/40 text-ast-accent rounded hover:bg-ast-accent/10 disabled:opacity-50 transition-colors"
                >
                  Run →
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Endpoint Reference */}
        <div className="border border-ast-border rounded-lg px-4 py-3 bg-ast-surface">
          <details className="group">
            <summary className="text-ast-accent text-xs font-semibold tracking-wide uppercase cursor-pointer list-none">
              Endpoint Reference
              <span className="float-right text-ast-muted">▸</span>
            </summary>
            <div className="mt-3">
              <div className="text-xs text-ast-muted mb-2">Authentication required for endpoints marked "Yes"</div>
              <div className="border border-ast-border rounded overflow-hidden">
                <div className="bg-ast-surface grid grid-cols-3 border-b border-ast-border px-3 py-2 text-xs font-semibold">
                  <div className="text-ast-accent">Endpoint</div>
                  <div className="text-ast-accent">Auth Required</div>
                  <div className="text-ast-accent">Key Params</div>
                </div>
                <div className="divide-y divide-ast-border/50">
                  <div className="grid grid-cols-3 px-3 py-2 text-xs">
                    <div className="font-mono text-ast-text">/api/v1/signals</div>
                    <div className="text-ast-mint">No</div>
                    <div className="text-ast-muted">limit</div>
                  </div>
                  <div className="grid grid-cols-3 px-3 py-2 text-xs">
                    <div className="font-mono text-ast-text">/api/v1/items</div>
                    <div className="text-ast-pink">Yes</div>
                    <div className="text-ast-muted">limit, cursor, source_id, signal_type, date_from, date_to</div>
                  </div>
                  <div className="grid grid-cols-3 px-3 py-2 text-xs">
                    <div className="font-mono text-ast-text">/api/v1/entities</div>
                    <div className="text-ast-pink">Yes</div>
                    <div className="text-ast-muted">limit, cursor, entity_type, alias</div>
                  </div>
                  <div className="grid grid-cols-3 px-3 py-2 text-xs">
                    <div className="font-mono text-ast-text">/api/v1/sources</div>
                    <div className="text-ast-pink">Yes</div>
                    <div className="text-ast-muted">limit</div>
                  </div>
                  <div className="grid grid-cols-3 px-3 py-2 text-xs">
                    <div className="font-mono text-ast-text">/api/v1/health</div>
                    <div className="text-ast-mint">No</div>
                    <div className="text-ast-muted">—</div>
                  </div>
                </div>
              </div>
            </div>
          </details>
        </div>

        {/* Request URL */}
        <div className="border border-ast-border rounded-lg px-4 py-3 bg-ast-surface">
          <h3 className="text-ast-accent text-xs font-semibold tracking-wide uppercase mb-2">Request URL</h3>
          <div className="flex gap-2">
            <input
              type="text"
              value={requestUrl}
              onChange={(e) => setRequestUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handlePreset(requestUrl)}
              className="flex-1 bg-ast-bg border border-ast-border rounded px-3 py-2 text-xs font-mono text-ast-text focus:border-ast-accent focus:outline-none"
            />
            <button onClick={() => handlePreset(requestUrl)} className="px-3 py-2 text-xs border border-ast-accent/40 text-ast-accent rounded hover:bg-ast-accent/10 transition-colors">
              Run
            </button>
          </div>
        </div>

        {/* Response panel */}
        <div className="border border-ast-border rounded-lg overflow-hidden bg-ast-surface">
          <div className="bg-ast-surface px-3 py-2 border-b border-ast-border flex items-center justify-between">
            <div className="flex items-center gap-3">
              <h3 className="text-ast-accent text-xs font-semibold tracking-wide uppercase">Response</h3>
              {status !== null && (
                <span
                  className={`px-2 py-1 text-xs font-bold rounded ${
                    status >= 200 && status < 300
                      ? "bg-ast-mint/20 text-ast-mint border border-ast-mint/30"
                      : status >= 400 && status < 500
                      ? "bg-ast-pink/20 text-ast-pink border border-ast-pink/30"
                      : "bg-ast-gold/20 text-ast-gold border border-ast-gold/30"
                  }`}
                >
                  HTTP {status}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {truncated && (
                <button
                  onClick={() => setShowFullResponse(!showFullResponse)}
                  className="text-xs text-ast-accent hover:text-ast-accent/80"
                >
                  {showFullResponse ? "Show less" : "Show full response"}
                </button>
              )}
              {response && (
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(JSON.stringify(response, null, 2));
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="px-2 py-1 text-xs border border-ast-border text-ast-muted rounded hover:text-ast-text transition-colors"
                >
                  {copied ? "✓ Copied" : "Copy"}
                </button>
              )}
            </div>
          </div>
          <div className="p-4">
            {loading ? (
              <div className="text-ast-muted italic">Loading...</div>
            ) : response === null ? (
              <div className="text-ast-muted italic">No response yet — click a preset to fetch data.</div>
            ) : (
              <pre className="text-xs font-mono whitespace-pre-wrap break-all bg-ast-bg border border-ast-border rounded p-3 overflow-x-auto max-h-[600px] overflow-y-auto">
                {renderJsonLines(displayLines)}
              </pre>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
