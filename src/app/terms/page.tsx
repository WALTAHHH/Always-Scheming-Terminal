import Link from "next/link";
import type { ReactNode } from "react";
import { ContactLink, LEGAL_LINK, Lead, LegalPage, legalMetadata } from "@/components/LegalPage";

export const metadata = legalMetadata("Terms of service", "The terms for using Always Scheming Terminal.");

const TERMS: [title: string, body: ReactNode][] = [
  [
    "Accounts",
    "Accounts are by invitation. You must be at least 18. Keep your password and API keys private; you are responsible for what is done with them.",
  ],
  [
    "Not investment advice",
    "AST gives general information about the games industry. It is not a recommendation to buy or sell anything, and AST is not an investment adviser. Check the source before you act.",
  ],
  [
    "Accuracy",
    "AI models pick, score and summarize stories. They can miss events or get facts wrong. Prices and market values can be late or wrong.",
  ],
  [
    "What you may do with the data",
    "On every plan you may use it for your own work, including inside your company. On the API plan you may also show signals and scores to users of your own product.",
  ],
  [
    "What you may not do",
    "Do not resell AST as a data feed, republish it in bulk, build a competing dataset from it, share keys, or try to get around the limits.",
  ],
  [
    "Other people’s content",
    "Headlines, excerpts and linked articles belong to their publishers. AST gives you no rights in them. Keep the source link when you show a story.",
  ],
  ["Your content", "What you save or send stays yours. You let us use it to run AST for you."],
  [
    "Limits",
    <>
      The{" "}
      <Link href="/pricing" className={LEGAL_LINK}>
        plans page
      </Link>{" "}
      (sign-in needed) lists the request limits for each plan. We may change them, and will email you first if a paid plan gets less.
    </>,
  ],
  [
    "Paid plans",
    <>
      Plans renew each month or year until you cancel. To cancel, write to <ContactLink /> at any time. You keep access until the end of the period you paid for. We will email you before a price change, and it applies from your next renewal. The{" "}
      <Link href="/refunds" className={LEGAL_LINK}>
        refund policy
      </Link>{" "}
      is part of these terms.
    </>,
  ],
  [
    "Ending an account",
    "You can ask us to close your account at any time. We may suspend one that breaks these terms or puts the service at risk. If we close a paid account for any other reason, we refund the unused part.",
  ],
  [
    "No warranty",
    "AST is provided as it is, without promises that it will always be available, complete or correct.",
  ],
  [
    "Limit of liability",
    "As far as the law allows, our total liability to you is limited to what you paid in the 12 months before the claim, or $100 if that is more. We are not liable for investment losses or lost profits.",
  ],
  ["Law", "California law applies. Nothing here removes rights you have as a consumer where you live."],
  [
    "Changes and contact",
    <>
      We will email account holders before a change that matters. Write to <ContactLink />.
    </>,
  ],
];

export default function TermsPage() {
  return (
    <LegalPage path="/terms" title="Terms of service">
      <p>
        These terms are between you and Always Scheming LLC, a California company that runs Always Scheming Terminal (AST).
        By using AST you agree to them.
      </p>
      <ol className="list-decimal space-y-4 pl-6">
        {TERMS.map(([title, body]) => (
          <li key={title}>
            <Lead>{title}.</Lead> {body}
          </li>
        ))}
      </ol>
    </LegalPage>
  );
}
