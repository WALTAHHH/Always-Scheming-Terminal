import Image from "next/image";
import Link from "next/link";

/**
 * The left end of every page header (decision 067), and the way back to the
 * home page. The home page shows the full name. Every other page passes `page`
 * and gets "← logo Terminal | Page name", so it says where the reader is and
 * how to get back.
 *
 * `as="h1"` is for pages with no heading of their own in the content.
 */
export function HeaderHome({ page, as: Tag = "span" }: { page?: string; as?: "span" | "h1" }) {
  const logo = <Image src="/logo.png" alt="" width={24} height={24} className="h-5 w-5 sm:h-6 sm:w-6" />;
  const focus = "rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent/50";

  if (!page) {
    return (
      <Link
        href="/"
        className={`flex shrink-0 items-center gap-2 ${focus}`}
        aria-label="Always Scheming Terminal, go to the feed"
      >
        {logo}
        <h1 className="text-sm font-semibold tracking-tight text-ast-text sm:text-lg">
          <span className="hidden sm:inline">
            <span className="text-ast-accent">Always</span> <span className="text-ast-pink">Scheming</span>{" "}
          </span>
          Terminal
        </h1>
        <span className="hidden text-xs text-ast-muted sm:inline">v0.1</span>
      </Link>
    );
  }

  return (
    <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
      <Link
        href="/"
        aria-label="Back to Terminal"
        className={`flex shrink-0 items-center gap-2 py-2 text-sm text-ast-muted transition-colors hover:text-ast-accent ${focus}`}
      >
        <span aria-hidden="true">←</span>
        {logo}
        <span>Terminal</span>
      </Link>
      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-ast-border" />
      <Tag className="truncate text-sm font-semibold tracking-tight text-ast-text sm:text-base">{page}</Tag>
    </div>
  );
}
