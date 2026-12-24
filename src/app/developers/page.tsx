import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { HeaderAccount } from "@/components/HeaderAccount";
import { DISCOVERY } from "@/lib/site-metadata";
import CodeBlock from "./CodeBlock";
import OpenLinkedSection from "./OpenLinkedSection";
import SetupTabs from "./SetupTabs";
import { DEVELOPERS_INDEXABLE } from "./visibility";
import {
  ENDPOINTS,
  ERRORS,
  LIMITS,
  MCP_SNIPPETS,
  MCP_URL,
  NO_KEY_CURL,
  QUESTIONS,
  REST_SNIPPETS,
  TOOLS,
  UNAUTHORIZED_EXAMPLE,
  type Snippet,
} from "./content";

export const metadata: Metadata = {
  title: "Developers | Always Scheming Terminal",
  description: "Connect an agent to Always Scheming Terminal over REST or MCP.",
  robots: { index: DEVELOPERS_INDEXABLE, follow: DEVELOPERS_INDEXABLE },
};

const LINK = "text-ast-accent underline underline-offset-4 hover:text-ast-text transition-colors";
const CODE = "rounded bg-ast-surface px-1 text-ast-text [overflow-wrap:anywhere]";

/** The id is on the content, so a link to it makes the browser open the section. */
function Section({ id, title, open, children }: { id: string; title: string; open?: boolean; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`}>
      <details open={open} className="group">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 text-ast-text hover:text-ast-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent [&::-webkit-details-marker]:hidden">
          <h2 id={`${id}-title`} className="text-lg font-semibold tracking-tight">
            {title}
          </h2>
          <span aria-hidden="true" className="text-lg text-ast-muted transition-transform group-open:rotate-90">
            ›
          </span>
        </summary>
        <div id={id} className="scroll-mt-32 space-y-4 pb-8 pt-1">
          {children}
        </div>
      </details>
    </section>
  );
}

function Snippets({ items }: { items: Snippet[] }) {
  return items.map((s) => (
    <div key={s.id} className="space-y-2">
      <CodeBlock label={s.label} code={s.code} />
      {s.note && <p className="text-xs leading-relaxed text-ast-muted">{s.note}</p>}
    </div>
  ));
}

export default function DevelopersPage() {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-ast-border bg-ast-bg/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Link href="/" className="text-xs text-ast-muted hover:text-ast-accent transition-colors">
            ← Terminal
          </Link>
          <HeaderAccount />
        </div>
      </header>

      <main id="main" className="mx-auto max-w-3xl space-y-12 px-4 pb-28 pt-10 text-sm leading-relaxed text-ast-muted">
        <div className="space-y-4">
          <h1 className="text-2xl font-semibold tracking-tight text-ast-text">AST for developers</h1>
          <p>
            Always Scheming Terminal (AST) is investment intelligence for the gaming industry, built for agents first.
            It reads games-industry news every day, tags the companies in each story, and extracts signals such as
            acquisitions, funding and earnings. If you are building an agent that follows gaming companies, connect it
            over REST or MCP.
          </p>
          <p>
            Early access, invite-gated.{" "}
            <Link href="/auth/login" className={LINK}>
              Request access
            </Link>
          </p>
        </div>

        <OpenLinkedSection />
        <div className="divide-y divide-ast-border border-y border-ast-border">
          <Section id="quickstart" title="Two-minute quickstart" open>
            <h3 className="font-semibold text-ast-text">1. Get a key</h3>
            <p>
              Sign in, open{" "}
              <Link href="/profile#plan" className={LINK}>
                Profile, Plan &amp; API
              </Link>
              , and create a key. It is shown once. No account yet?{" "}
              <Link href="/auth/login" className={LINK}>
                Request access
              </Link>{" "}
              on the sign-in page.
            </p>
            <h3 className="font-semibold text-ast-text">2. Call the REST API</h3>
            <Snippets items={REST_SNIPPETS} />
            <h3 className="font-semibold text-ast-text">3. Or connect over MCP</h3>
            <p>
              The server is <code className={CODE}>{MCP_URL}</code> (streamable HTTP, same key).
            </p>
            <SetupTabs label="Set up your client" items={MCP_SNIPPETS} />
          </Section>

          <Section id="try" title="Try without a key">
            <p>Recent signals need no key and no account:</p>
            <CodeBlock label={NO_KEY_CURL.label} code={NO_KEY_CURL.code} />
            <p>
              Once signed in, the{" "}
              <Link href="/api-explorer" className={LINK}>
                API explorer
              </Link>{" "}
              runs requests in the browser with a shared demo key. The demo key reads recent stories only, cannot run
              briefs, and has no saved filters.
            </p>
          </Section>

          <Section id="ask" title="What you can ask">
            <p>Your agent picks the tool. These show which one answers what.</p>
            <ul className="divide-y divide-ast-border border-y border-ast-border">
              {QUESTIONS.map((q) => (
                <li key={q.tool} className="space-y-1 py-3">
                  <p className="text-ast-text">“{q.question}”</p>
                  <p>
                    <code className="text-ast-accent">{q.tool}</code>: {q.answer}
                  </p>
                </li>
              ))}
            </ul>
          </Section>

          <Section id="tools" title={`MCP tools (${TOOLS.length})`}>
            <p>All of them are read-only.</p>
            <dl className="divide-y divide-ast-border border-t border-ast-border">
              {TOOLS.map((t) => (
                <div key={t.name} className="space-y-1 py-3">
                  <dt>
                    <code className="text-ast-accent">{t.name}</code> <span className="text-ast-text">{t.title}</span>
                  </dt>
                  <dd>{t.summary}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="endpoints" title={`REST endpoints (${ENDPOINTS.length})`}>
            <p>
              Parameters and response shapes are in the{" "}
              <a href={DISCOVERY.openapi} className={LINK}>
                OpenAPI spec
              </a>
              .
            </p>
            <dl className="divide-y divide-ast-border border-t border-ast-border">
              {ENDPOINTS.map((e) => (
                <div key={`${e.method} ${e.path}`} className="space-y-1 py-3">
                  <dt>
                    <code className="text-ast-text [overflow-wrap:anywhere]">
                      {e.method} {e.path}
                    </code>
                  </dt>
                  <dd>
                    {e.summary}. {e.needsKey ? "Needs a key." : "No key needed."}
                  </dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="errors" title="Errors">
            <p>
              REST errors are JSON with an error message written for an agent to act on. MCP tools return theirs as tool
              errors.
            </p>
            <dl className="divide-y divide-ast-border border-y border-ast-border">
              {ERRORS.map((e) => (
                <div key={e.status} className="flex flex-col gap-1 py-3 sm:flex-row sm:gap-4">
                  <dt className="shrink-0 font-semibold text-ast-text sm:w-20">{e.status}</dt>
                  <dd>{e.meaning}</dd>
                </div>
              ))}
            </dl>
            <CodeBlock label="A 401 body" code={UNAUTHORIZED_EXAMPLE} copyable={false} />
            <p>
              Agents can read the same guide as plain text in{" "}
              <a href={DISCOVERY.llms} className={LINK}>
                llms.txt
              </a>
              .
            </p>
          </Section>

          <Section id="limits" title="Limits and etiquette">
            <ul className="list-disc space-y-2 pl-5">
              {LIMITS.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Section>

          <Section id="status" title="Status">
            <p>
              <a href="/api/v1/health" className={LINK}>
                /api/v1/health
              </a>{" "}
              answers <code className={CODE}>ok: true</code> when the API is up.
            </p>
          </Section>
        </div>
      </main>
    </div>
  );
}
