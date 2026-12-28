import type { Metadata } from "next";
import { ContactLine, LegalPage, type LegalSection } from "@/components/site/LegalPage";

export const metadata: Metadata = {
  title: "Refund Policy",
  description: "Melody is free today, so there is nothing to refund. What changes if paid plans come.",
};

/* Billing is off (apps/api/src/billing.ts: no payment provider). Rewrite this page before charging anyone. */
const SECTIONS: LegalSection[] = [
  {
    heading: "Melody is free today",
    body: <p>We take no payment and ask for no card or bank details, so there is nothing to refund.</p>,
  },
  {
    heading: "If paid plans come",
    body: <p>Before anyone can pay, this page will say what each plan costs, how to cancel it and when money is returned.</p>,
  },
  {
    heading: "Contact",
    body: <ContactLine ask="if you believe you were charged for Melody" />,
  },
];

export default function Page() {
  return <LegalPage path="/refunds" title="Refund Policy" intro={<p>This covers money paid to Melody.</p>} sections={SECTIONS} />;
}
