import type { Metadata } from "next";
import Link from "next/link";
import { ContactLine, LegalPage, OWNER, type LegalSection } from "@/components/site/LegalPage";

export const metadata: Metadata = {
  title: "Copyright & Content",
  description: "Who owns what on Melody, and how to report something that uses your work without permission.",
};

const SECTIONS: LegalSection[] = [
  {
    heading: "Your words and recordings",
    body: (
      <p>
        What you write, upload and record stays yours. What Melody makes for you can be used as the <Link href="/terms">Terms &amp; Conditions</Link> say.
      </p>
    ),
  },
  {
    heading: "Other people’s songs",
    body: (
      <p>
        The songs found by “Sing a song” belong to their composers, writers, singers and labels. Melody does not own them and gives you no rights in them. They are there for your own practice: do not copy, share, sell or publish them.
      </p>
    ),
  },
  {
    heading: "Melody’s own things",
    body: (
      <p>
        The Melody name, logo and design belong to {OWNER}. Do not use them as if they were yours.
      </p>
    ),
  },
  {
    heading: "Reporting something",
    body: (
      <>
        <p>If something on Melody uses your work without permission, tell us:</p>
        <ul>
          <li>which work is yours, or whose it is if you act for them;</li>
          <li>where it is on Melody;</li>
          <li>how we can reach you.</li>
        </ul>
        <p>We will look at it and take down what should be taken down.</p>
        <ContactLine ask="for these reports" />
      </>
    ),
  },
];

export default function Page() {
  return <LegalPage path="/copyright" title="Copyright & Content" intro={<p>Who owns what on Melody, and what to do if something is wrong.</p>} sections={SECTIONS} />;
}
