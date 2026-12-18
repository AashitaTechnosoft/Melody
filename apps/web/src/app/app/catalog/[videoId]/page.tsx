import { Suspense } from "react";
import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import { CatalogSongScreen } from "@/components/screens/CatalogSongScreen";
import { PageSkeleton } from "@/components/ui";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.singThisSong };

export default function Page({ params }: { params: Promise<{ videoId: string }> }) {
  return (
    <>
      <PageTitle k="singThisSong" />
      <Suspense fallback={<PageSkeleton />}>{params.then(({ videoId }) => <CatalogSongScreen videoId={videoId} />)}</Suspense>
    </>
  );
}
