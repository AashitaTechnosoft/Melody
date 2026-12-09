import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CreateArt, LyricsArt, PitchLaneArt } from "@/components/site/art";
import { SITE_WITHOUT_OWN_VOICE, SITE_WITHOUT_SEARCH } from "@/components/catalog/available";
import { RangeKeyboard } from "./RangeKeyboard";

/*
 * Below the hero: one screen on a grey band holding the three things SongMate does as three equal
 * panels (drawing, title, one line, a link), with a hairline between them: side by side on wide
 * screens, stacked on phones. Then the smaller features as one quiet line. The owner found the earlier
 * seven-tile grid cluttered and asked for one page with clear separation, so keep it to three.
 */

type Page = { id: string; href: string; title: string; line: string; art: ReactNode };

const PAGES: Page[] = [
  {
    id: "sing",
    href: "/app/search",
    title: SITE_WITHOUT_SEARCH ? "Sing a song" : "Sing any song",
    line: "A line follows your voice, and the words light up as you sing.",
    art: (
      <div className="space-y-10 text-center [&_p]:mx-auto">
        <PitchLaneArt />
        <LyricsArt />
      </div>
    ),
  },
  {
    id: "voice",
    href: "/app/voice-test",
    title: "Fits your voice",
    line: "A short test finds the notes that suit you.",
    art: <RangeKeyboard />,
  },
  {
    id: "create",
    href: "/app/create",
    title: "Make your own",
    line: SITE_WITHOUT_OWN_VOICE ? "One thought becomes a song." : "One thought becomes a song, sung in your own voice if you like.",
    art: (
      <div className="[&>div]:items-center">
        <CreateArt />
      </div>
    ),
  },
];

const ALSO = [
  { href: "/app/search", label: "Duets" },
  { href: "/app/coach", label: "A score for every line" },
  { href: "/app/create", label: "Hindi, English, Tamil and more" },
];

export function FeatureTiles() {
  return (
    <>
      <section id="features" aria-labelledby="features-title" className="motion-always flex min-h-svh items-center bg-card px-6 py-20">
        <h2 id="features-title" className="sr-only">
          What SongMate does
        </h2>
        <div className="mx-auto grid w-full max-w-6xl divide-y divide-line-strong md:grid-cols-3 md:divide-x md:divide-y-0">
          {PAGES.map(({ id, href, title, line, art }) => (
            <div key={id} className="flex flex-col items-center py-14 text-center md:px-10 md:py-4">
              <div className="flex min-h-48 w-full max-w-sm items-center" aria-hidden>
                <div className="w-full">{art}</div>
              </div>
              <h3 className="mt-10 text-3xl font-bold tracking-[-0.03em] sm:text-4xl">{title}</h3>
              <p className="mt-3 max-w-xs text-balance text-muted">{line}</p>
              <Link href={href} className="group mt-6 inline-flex min-h-11 items-center gap-1.5 font-semibold text-accent">
                Try it
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden />
              </Link>
            </div>
          ))}
        </div>
      </section>

      <p className="flex flex-col items-center justify-center gap-x-3 gap-y-2 px-6 pt-24 pb-16 text-center text-muted sm:flex-row sm:pt-32 sm:pb-20">
        {ALSO.map(({ href, label }, i) => (
          <span key={label} className="flex items-center gap-3">
            {i > 0 && <span className="hidden size-1 rounded-full bg-accent sm:block" aria-hidden />}
            <Link href={href} className="transition-colors hover:text-fg">
              {label}
            </Link>
          </span>
        ))}
      </p>
    </>
  );
}
