"use client";

/** Shown in place of a page that broke, most often because the connection dropped. */
export default function PageError() {
  return (
    <main className="flex min-h-[100dvh] items-center justify-center p-6 font-mono">
      <div className="max-w-sm text-center">
        <h1 className="text-sm font-semibold text-ast-text">This page didn&apos;t load</h1>
        <p className="mt-2 text-xs leading-relaxed text-ast-muted">
          The connection may have dropped. Loading it again usually fixes it.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-4 rounded bg-ast-accent px-3 py-1.5 text-xs font-semibold text-ast-bg hover:bg-ast-accent/90 transition-colors"
        >
          Load it again
        </button>
      </div>
    </main>
  );
}
