import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { HeaderAccount } from "@/components/HeaderAccount";
import { CONTACT_EMAIL } from "@/lib/contact";

/**
 * The frame around /privacy, /terms and /refunds (decision 052). Change the
 * date below when the wording of any of them changes, and email account holders
 * first if the change matters: the pages promise that.
 */
export const EFFECTIVE = "December 26, 2026";

const PAGES = [
  ["/privacy", "Privacy"],
  ["/terms", "Terms"],
  ["/refunds", "Refunds"],
] as const;

export const LEGAL_LINK =
  "text-ast-accent underline underline-offset-4 hover:text-ast-text transition-colors";

export function legalMetadata(title: string, description: string): Metadata {
  return {
    title: `${title} | Always Scheming Terminal`,
    description,
    robots: { index: false, follow: false },
  };
}

export function ContactLink() {
  return (
    <a href={`mailto:${CONTACT_EMAIL}`} className={LEGAL_LINK}>
      {CONTACT_EMAIL}
    </a>
  );
}

/** The start of a paragraph or list item that says what it is about. */
export function Lead({ children }: { children: ReactNode }) {
  return <strong className="font-semibold text-ast-text">{children}</strong>;
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold tracking-tight text-ast-text">{title}</h2>
      {children}
    </section>
  );
}

export function LegalPage({ path, title, children }: { path: string; title: string; children: ReactNode }) {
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

      <main id="main" className="mx-auto max-w-3xl space-y-10 px-4 pb-28 pt-10 text-sm leading-relaxed text-ast-muted">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight text-ast-text">{title}</h1>
          <p className="text-xs">Effective {EFFECTIVE}</p>
        </div>
        {children}
        <nav aria-label="Policies" className="flex gap-6 border-t border-ast-border pt-4 text-xs">
          {PAGES.map(([href, name]) => (
            <Link
              key={href}
              href={href}
              aria-current={href === path ? "page" : undefined}
              className="py-2 hover:text-ast-accent transition-colors aria-[current=page]:text-ast-text"
            >
              {name}
            </Link>
          ))}
        </nav>
      </main>
    </div>
  );
}
