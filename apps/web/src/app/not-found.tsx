import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { LinkButton } from "@/components/ui";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { MusicScene } from "@/components/site/MusicScene";
import { PageTitle, Say } from "@/components/site/PageWords";

export const metadata: Metadata = { title: APP_AREAS.appPages.en.notFound };

/** Any address with no page: the public site's frame, a small music animation and one way home. */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <PageTitle k="notFound" />
      <SiteHeader />

      <main className="flex flex-1 flex-col items-center justify-center pb-20 text-center">
        <MusicScene height={200} disc="sm" className="max-w-2xl [mask-image:linear-gradient(90deg,transparent,#000_18%,#000_82%,transparent)]" />
        <h1 className="mt-4 px-4 text-3xl font-bold tracking-[-0.03em] sm:text-[2.5rem]">
          <Say area="appPages" k="notFound" />
        </h1>
        <LinkButton href="/" size="lg" className="mt-8 !rounded-full">
          <Say area="appPages" k="goHome" />
        </LinkButton>
      </main>

      <SiteFooter />
    </div>
  );
}
