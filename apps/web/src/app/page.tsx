import type { Metadata } from "next";
import { LinkButton } from "@/components/ui";
import { SITE_WITHOUT_SEARCH } from "@/components/catalog/available";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { SITE_NAV } from "@/lib/siteNav";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { PulsingMic, SoundWaveHero } from "@/components/landing/SoundWaveHero";
import { FeatureTiles } from "@/components/landing/FeatureTiles";

/** Only with song search does the site offer any song. */
const SING = SITE_WITHOUT_SEARCH
  ? {
      action: "Sing a song",
      metaTitle: "Melody by Aashita · Sing a song, or make your own",
      metaDescription: "Sing along while your pitch is tracked, or turn a thought into a song of your own.",
    }
  : {
      action: "Find a song",
      metaTitle: "Melody by Aashita · Sing any song, or make your own",
      metaDescription: "Search any song and sing along while your pitch is tracked, or turn a thought into a song sung in your own voice.",
    };

export const metadata: Metadata = {
  title: { absolute: SING.metaTitle },
  description: SING.metaDescription,
};


/**
 * The site's front page, by the owner's brief: mostly moving music and very few words. A sound-wave
 * hero, one tile per feature (each a small animation), a short ending, and a footer with only the
 * company's name. Follows the light/dark theme like the rest of the site.
 */
export default function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <SiteHeader nav={SITE_NAV} />

      <main>
        <SoundWaveHero href="/app" label={SING.action} createHref="/app/create" />

        <FeatureTiles />

        <section className="flex flex-col items-center px-4 pb-24 text-center" aria-labelledby="end-title">
          <div className="motion-always relative h-36 w-36">
            <PulsingMic href="/app" label={SING.action} small />
          </div>
          <h2 id="end-title" className="mt-4 text-3xl text-balance font-bold tracking-[-0.03em] sm:text-[2.5rem]">
            What will you sing first?
          </h2>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <LinkButton href="/app" size="lg" className="!rounded-full">
              {SING.action}
            </LinkButton>
            <LinkButton href="/app/create" size="lg" variant="secondary" className="!rounded-full">
              Create a song
            </LinkButton>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
