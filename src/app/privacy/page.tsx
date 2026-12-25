import { ContactLink, Lead, LegalPage, LegalSection, legalMetadata } from "@/components/LegalPage";

export const metadata = legalMetadata("Privacy policy", "What Always Scheming Terminal collects, why, and who handles it.");

/** Who gets what. A new outside service that sees people's data goes in this list. */
const HANDLERS: [company: string, does: string, receives: string][] = [
  ["Supabase", "Database and sign-in", "Account and settings data, access requests and invitations; your IP address and browser when you sign in"],
  ["Vercel", "Hosting", "Requests to the site, including your IP address"],
  ["PostHog", "Analytics", "How you use the site, the API and agents; your account id, email and IP address"],
  [
    "Google",
    "Answers briefs, and serves the site’s font and source icons",
    "The question in a brief; your IP address when your browser or mail app loads the font or icons",
  ],
  ["Resend", "Sends email", "Your email address and the message"],
  ["Formspree", "Receives feedback, and plan requests if our own email fails", "What you send, your IP address, and your email address if you give it. A plan request always includes your account’s email"],
  ["unpkg", "Serves code for the API reference page", "Your IP address when you open that page"],
];

export default function PrivacyPage() {
  return (
    <LegalPage path="/privacy" title="Privacy policy">
      <p>
        Always Scheming Terminal (AST) is run by Always Scheming LLC, a California company. This says what AST collects
        about you, why, and who else handles it. AST does not sell your personal information or show ads.
      </p>

      <LegalSection title="What AST collects">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <Lead>Your account:</Lead> email address, display name, password (handled by our sign-in provider, never
            readable by us), plan and the date you joined.
          </li>
          <li>
            <Lead>What you set up:</Lead> followed companies, interests, saved filters, and email and display settings, with the alerts we made for you.
          </li>
          <li>
            <Lead>Access requests and invitations:</Lead> the email address you gave or were invited with.
          </li>
          <li>
            <Lead>API keys and connected apps:</Lead> the name and last four characters of each key, when each key or connection was made and last used, and recent request counts.
          </li>
          <li>
            <Lead>How you use the site:</Lead> the pages you open and their addresses, which include your searches and filters, your clicks, and actions such as opening a story, with your browser type and an approximate location from your IP address. This can include a recording of what the page showed and
            where you clicked. When you are signed in, it is tied to your account and email.
          </li>
          <li>
            <Lead>API and agent use:</Lead> which endpoint or tool was called, whether it worked, how long it took and the
            program that called it. The record we keep of a call leaves out its questions, parameters and answers.
          </li>
          <li>
            <Lead>Visitors without a key:</Lead> a scrambled form of the IP address, used to enforce request limits.
            Counts older than two days are cleared as new requests come in.
          </li>
          <li>
            <Lead>What you send us:</Lead> the text and email address in a feedback or plan request.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Why">
        <p>
          To run your account, email you about it and your requests, send the weekly digest if you turned it on, enforce limits, answer you, and learn which parts of AST are useful.
        </p>
      </LegalSection>

      <LegalSection title="Who else handles it">
        <dl className="border-t border-ast-border">
          {HANDLERS.map(([company, does, receives]) => (
            <div key={company} className="gap-4 border-b border-ast-border py-3 sm:grid sm:grid-cols-[7rem_1fr_1fr]">
              <dt className="font-semibold text-ast-text">{company}</dt>
              <dd>{does}</dd>
              <dd>
                <span className="text-ast-text">Receives: </span>
                {receives}
              </dd>
            </div>
          ))}
        </dl>
        <p>We may also disclose information if the law requires it.</p>
      </LegalSection>

      <LegalSection title="Cookies and browser storage">
        <p>
          AST uses cookies to keep you signed in. It uses cookies and browser storage for analytics, and browser storage for display choices and to remember a key you enter in the API explorer. AST does not change what it does in response
          to “Do Not Track” signals.
        </p>
      </LegalSection>

      <LegalSection title="How long it is kept, and your choices">
        <ul className="list-disc space-y-2 pl-5">
          <li>We keep account data until you ask us to delete it.</li>
          <li>
            You can turn off the weekly digest from your profile or from the link in it, revoke keys, and disconnect apps.
          </li>
          <li>
            To see, correct or delete your information, write to <ContactLink />. We will answer within 30 days.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Children, and changes">
        <p>
          AST is not meant for anyone under 18. If this policy changes in a way that matters, we will email account holders
          before it takes effect.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
