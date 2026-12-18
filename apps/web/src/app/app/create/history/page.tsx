import { Suspense } from "react";
import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import { HistoryScreen } from "@/components/screens/HistoryScreen";
import { PageSkeleton } from "@/components/ui";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.songHistory };

type Params = { view?: string | string[] };

/** `?view=ideas` opens the ideas written but not sent, `?view=archived` the Archived tab. */
export default function Page({ searchParams }: { searchParams: Promise<Params> }) {
  return (
    <>
      <PageTitle k="songHistory" />
      <Suspense fallback={<PageSkeleton />}>
        {searchParams.then((sp) => (
          <HistoryScreen kind="lyrics" view={sp.view === "archived" || sp.view === "ideas" ? sp.view : "recent"} />
        ))}
      </Suspense>
    </>
  );
}
