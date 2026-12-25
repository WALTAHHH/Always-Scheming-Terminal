import { ContactLink, LegalPage, legalMetadata } from "@/components/LegalPage";

export const metadata = legalMetadata("Refund policy", "How refunds work for Always Scheming Terminal's paid plans.");

export default function RefundsPage() {
  return (
    <LegalPage path="/refunds" title="Refund policy">
      <div className="space-y-4">
        <p>
          If you are not happy with a paid plan, ask within 30 days of any payment and you get all of that payment back. You
          do not need to give a reason.
        </p>
        <p>
          Write to <ContactLink /> from your account’s email address. This applies to monthly and yearly plans, including
          renewals. Your paid features end when the refund is made.
        </p>
      </div>
    </LegalPage>
  );
}
