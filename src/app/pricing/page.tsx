import type { Metadata } from "next";
import Link from "next/link";
import { HeaderAccount } from "@/components/HeaderAccount";
import { QUESTIONS } from "../developers/content";
import PlanCards from "./PlanCards";
import { FAQ, PLANS, ROWS } from "./plans";

export const metadata: Metadata = {
  title: "Plans | Always Scheming Terminal",
  description: "Read the games industry for free. Pay when your agent needs the full archive.",
  robots: { index: false, follow: false },
};

const H2 = "text-lg font-semibold tracking-tight text-ast-text";

export default function PricingPage() {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-ast-border bg-ast-bg/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link href="/" className="text-xs text-ast-muted transition-colors hover:text-ast-accent">← Terminal</Link>
          <HeaderAccount />
        </div>
      </header>

      <main id="main" className="mx-auto max-w-5xl space-y-14 px-4 pb-28 pt-10 text-sm leading-relaxed text-ast-muted">
        <div className="space-y-3">
          <h1 className="text-2xl font-semibold tracking-tight text-ast-text sm:text-3xl">
            Your agent, briefed on the games industry
          </h1>
          <p className="max-w-2xl">
            The news is free to read. Pay when you want Claude, Cursor or your own code to search every deal, earnings report and
            layoff we have tracked, and answer with sources.
          </p>
        </div>

        <PlanCards plans={PLANS} />

        <section aria-labelledby="ask" className="space-y-4">
          <h2 id="ask" className={H2}>What you can ask it</h2>
          <ul className="grid gap-x-8 border-t border-ast-border sm:grid-cols-2">
            {QUESTIONS.slice(0, 4).map((q) => (
              <li key={q.tool} className="border-b border-ast-border py-3 text-ast-text">“{q.question}”</li>
            ))}
          </ul>
          <p>
            See the data behind the answers. Run live requests in the{" "}
            <Link href="/api-explorer" className="text-ast-accent underline underline-offset-4 transition-colors hover:text-ast-text">
              API explorer
            </Link>
            , no setup needed.
          </p>
        </section>

        <section aria-labelledby="compare" className="space-y-4">
          <h2 id="compare" className={H2}>Compare plans</h2>
          <table className="w-full table-fixed text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-ast-border text-ast-text">
                <th scope="col" className="w-[37%] py-3 pr-2 font-normal"><span className="sr-only">Feature</span></th>
                {PLANS.map((p) => (
                  <th key={p.id} scope="col" className={`py-3 pr-1 font-semibold ${p.id === "pro" ? "text-ast-accent" : ""}`}>{p.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([label, ...cells]) => (
                <tr key={label} className="border-b border-ast-border align-top">
                  <th scope="row" className="py-3 pr-3 font-normal">{label}</th>
                  {cells.map((c, i) => (
                    <td key={i} className={`py-3 pr-1 ${c === "No" ? "text-ast-muted" : "text-ast-text"}`}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="faq" className="space-y-4">
          <h2 id="faq" className={H2}>Questions</h2>
          <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            {FAQ.map(([q, a]) => (
              <div key={q}>
                <dt className="font-semibold text-ast-text">{q}</dt>
                <dd className="mt-1">{a}</dd>
              </div>
            ))}
          </dl>
        </section>

        <p className="flex gap-6 border-t border-ast-border pt-4 text-xs">
          <Link href="/refunds" className="py-2 transition-colors hover:text-ast-accent">Refunds</Link>
          <Link href="/terms" className="py-2 transition-colors hover:text-ast-accent">Terms</Link>
          <Link href="/privacy" className="py-2 transition-colors hover:text-ast-accent">Privacy</Link>
        </p>
      </main>
    </div>
  );
}
