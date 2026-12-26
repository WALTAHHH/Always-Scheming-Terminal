import Image from "next/image";
import type { ReactNode } from "react";

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-ast-bg flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center justify-center gap-3 mb-8">
          <Image src="/logo.png" alt="" width={32} height={32} className="w-7 h-7" />
          <span className="font-mono font-semibold text-base tracking-tight">
            <span className="text-ast-accent">Always</span>
            <span className="text-ast-pink"> Scheming</span>
            <span className="text-ast-text"> Terminal</span>
          </span>
        </div>
        <div className="bg-ast-surface border border-ast-border rounded-lg p-6">{children}</div>
      </div>
    </main>
  );
}

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ast-accent";
const secondaryButton = `w-full min-h-11 px-4 inline-flex items-center justify-center rounded border border-ast-border text-sm font-mono text-ast-text hover:border-ast-accent transition-colors ${focusRing}`;

export function ConnectMessage({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: { href: string; label: string };
}) {
  return (
    <Frame>
      <h1 className="text-base font-mono font-semibold text-ast-text">{title}</h1>
      <p className="mt-2 text-sm text-ast-muted break-words">{children}</p>
      {action && (
        <a href={action.href} className={`mt-6 ${secondaryButton}`}>
          {action.label}
        </a>
      )}
    </Frame>
  );
}

export function ConnectForm({
  appName,
  returnHost,
  email,
  userId,
  packed,
}: {
  appName: string;
  returnHost: string;
  email: string | null;
  userId: string;
  packed: string;
}) {
  return (
    <Frame>
      <h1 className="text-base font-mono font-semibold text-ast-text">Connect {appName} to your account?</h1>
      {email && <p className="mt-1 text-sm text-ast-muted break-words">Signed in as {email}</p>}

      <p className="mt-5 text-sm text-ast-text">{appName} will be able to:</p>
      <ul className="mt-2 space-y-1.5 text-sm text-ast-text list-disc pl-5 marker:text-ast-accent">
        <li>Read news, signals and companies</li>
        <li>Read your saved filters, on Pro and API</li>
        <li>Run briefs, within your daily limit</li>
      </ul>
      <p className="mt-3 text-sm text-ast-muted">It cannot change anything in your account.</p>

      <form method="post" action="/api/oauth/approve" className="mt-6 space-y-3">
        <input type="hidden" name="request" value={packed} />
        <input type="hidden" name="user" value={userId} />
        <button
          type="submit"
          name="decision"
          value="connect"
          className={`w-full min-h-11 px-4 rounded bg-ast-accent text-ast-bg text-sm font-mono font-semibold hover:bg-ast-accent/90 transition-colors ${focusRing}`}
        >
          Connect
        </button>
        <button type="submit" name="decision" value="cancel" className={secondaryButton}>
          Cancel
        </button>
      </form>
      <p className="mt-4 text-xs text-ast-muted text-center">You will return to {returnHost}</p>
    </Frame>
  );
}
