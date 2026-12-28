import type { ReactNode } from "react";
import Link from "next/link";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { cx } from "@/components/ui";
import { COMPANY_LEGAL_NAME, CONTACT_EMAIL } from "@/lib/company";

/*
 * The frame of the legal pages (/terms, /privacy, /refunds, /copyright). Their words are in English, the
 * one version that counts, so they are not machine-translated; the site's frame around them is in the
 * reader's language. Keep them true to what the app does: change them when what it keeps or sends changes.
 */

/** Who the pages speak for. */
export const OWNER = COMPANY_LEGAL_NAME ?? "Aashita";

/** The day the pages' words last changed. Change it with them. */
const UPDATED = "28 December 2026";

const PAGES = [
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
  { href: "/refunds", label: "Refunds" },
  { href: "/copyright", label: "Copyright" },
] as const;

/** The address to write to, or that there is none yet (see lib/company). */
export function ContactLine({ ask }: { /** What to write about, e.g. "to delete your account". */ ask: string }) {
  return CONTACT_EMAIL ? (
    <p>
      Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> {ask}.
    </p>
  ) : (
    <p>We are setting up an email address {ask}. It will appear here.</p>
  );
}

export type LegalSection = { heading: string; body: ReactNode };

export function LegalPage({ path, title, intro, sections }: { path: (typeof PAGES)[number]["href"]; title: string; intro: ReactNode; sections: LegalSection[] }) {
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <SiteHeader />

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 pt-8 pb-20 sm:px-6 sm:pt-12" lang="en" dir="ltr">
        <nav aria-label="Legal pages" className="mb-8 flex flex-wrap gap-2">
          {PAGES.map((p) => (
            <Link
              key={p.href}
              href={p.href}
              aria-current={p.href === path ? "page" : undefined}
              className={cx("inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold transition-colors", p.href === path ? "bg-fg text-bg" : "bg-card text-muted hover:text-fg")}
            >
              {p.label}
            </Link>
          ))}
        </nav>

        <h1 className="text-3xl font-bold tracking-[-0.03em] sm:text-[2.5rem]">{title}</h1>
        <p className="mt-2 text-sm text-faint">Last updated: {UPDATED}</p>

        <div className="mt-6 text-[15px] leading-7 text-muted [&_a]:text-accent [&_a]:underline [&_h2]:mt-10 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:tracking-[-0.02em] [&_h2]:text-fg [&_li]:mt-1.5 [&_p]:mt-3 [&_strong]:font-semibold [&_strong]:text-fg [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
          {intro}
          {sections.map((s, i) => (
            <section key={s.heading}>
              <h2>
                {i + 1}. {s.heading}
              </h2>
              {s.body}
            </section>
          ))}
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
