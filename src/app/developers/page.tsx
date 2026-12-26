import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { HeaderAccount } from "@/components/HeaderAccount";
import { RECENT_DAYS } from "@/lib/api-keys-shared";
import { CONTACT_EMAIL } from "@/lib/contact";
import { DISCOVERY } from "@/lib/site-metadata";
import CodeBlock from "./CodeBlock";
import OpenLinkedSection from "./OpenLinkedSection";
import SetupTabs from "./SetupTabs";
import { DEVELOPERS_INDEXABLE } from "./visibility";
import {
  COVERAGE,
  ENDPOINTS,
  ERRORS,
  LIMITS,
  MCP_SNIPPETS,
  MCP_URL,
  NO_KEY_CURL,
  QUESTIONS,
  REST_SNIPPETS,
  SAMPLE_SIGNAL,
  SIGN_IN_APPS,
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
            Every day it reads games-industry news and turns it into data your agent can query over REST or MCP. Use it
            instead of a web search when you want to filter by company, date and type of event, count repeat reports of
            a story once, and get a source link with every result.
          </p>
          <p>
            Early access, by invitation. You can try signals now without a key.{" "}
            <Link href="/auth/login" className={LINK}>
              Request access
            </Link>
          </p>
        </div>

        <OpenLinkedSection />
        <div className="divide-y divide-ast-border border-y border-ast-border">
          <Section id="try" title="Try it now, no key" open>
            <p>Signals from the last {RECENT_DAYS} days need no key and no account:</p>
            <CodeBlock label={NO_KEY_CURL.label} code={NO_KEY_CURL.code} />
            <p>The answer is a list of signals like this one:</p>
            <CodeBlock label="One signal" code={JSON.stringify(SAMPLE_SIGNAL, null, 2)} copyable={false} />
          </Section>

          <Section id="apps" title="Connect Claude or ChatGPT, no key">
            <p>
              You sign in to AST instead of pasting a key. You need an AST account, which is by invitation. Both apps
              ask for this address:
            </p>
            <CodeBlock label="Server address" code={MCP_URL} />
            {SIGN_IN_APPS.map((app) => (
              <div key={app.name} className="space-y-2">
                <h3 className="font-semibold text-ast-text">{app.name}</h3>
                <ol className="list-decimal space-y-2 pl-7">
                  <li>
                    Open{" "}
                    <a href={app.start.href} className={LINK}>
                      {app.start.label}
                    </a>
                    .
                  </li>
                  {app.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            ))}
            <p>
              Then ask something like “Use Always Scheming Terminal. What&apos;s the latest on Roblox?” The apps can
              only read. A connection ends after 30 days without use, or when you press Disconnect under{" "}
              <Link href="/profile#plan" className={LINK}>
                Profile, Plan &amp; API
              </Link>
              .
            </p>
          </Section>

          <Section id="quickstart" title="Connect with your key">
            <h3 className="font-semibold text-ast-text">1. Get a key</h3>
            <p>
              Accounts are by invitation:{" "}
              <Link href="/auth/login" className={LINK}>
                request access
              </Link>{" "}
              on the sign-in page. Once in, create a key under{" "}
              <Link href="/profile#plan" className={LINK}>
                Profile, Plan &amp; API
              </Link>
              . It is shown once.
            </p>
            <h3 className="font-semibold text-ast-text">2. Call the REST API</h3>
            <Snippets items={REST_SNIPPETS} />
            <h3 className="font-semibold text-ast-text">3. Or connect over MCP</h3>
            <p>
              The server is <code className={CODE}>{MCP_URL}</code> (streamable HTTP, same key).
            </p>
            <SetupTabs label="Set up your client" items={MCP_SNIPPETS} />
            <p>
              Signed in, you can also run requests in the browser with the{" "}
              <Link href="/api-explorer" className={LINK}>
                API explorer
              </Link>
              .
            </p>
          </Section>

          <Section id="data" title="What is in the data">
            <dl className="divide-y divide-ast-border border-y border-ast-border">
              {COVERAGE.map((c) => (
                <div key={c.term} className="space-y-1 py-3">
                  <dt className="font-semibold text-ast-text">{c.term}</dt>
                  <dd>{c.detail}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="ask" title="Example questions, and the tool for each">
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
              Agents can read a plain-text guide in{" "}
              <a href={DISCOVERY.llms} className={LINK}>
                llms.txt
              </a>
              .
            </p>
          </Section>

          <Section id="limits" title="Rate limits, page sizes and refresh times">
            <ul className="list-disc space-y-2 pl-5">
              {LIMITS.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Section>

          <Section id="status" title="Status and help">
            <p>
              {/* An API route, not a page, so not a Link. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/api/v1/health" className={LINK}>
                /api/v1/health
              </a>{" "}
              answers <code className={CODE}>ok: true</code> when the API is up. For a question or a problem, use the
              feedback button on this page or write to{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className={LINK}>
                {CONTACT_EMAIL}
              </a>
              . The{" "}
              <Link href="/terms" className={LINK}>
                terms
              </Link>{" "}
              say what you may do with the data, and the{" "}
              <Link href="/privacy" className={LINK}>
                privacy policy
              </Link>{" "}
              says what we record.
            </p>
          </Section>
        </div>
      </main>
    </div>
  );
}
