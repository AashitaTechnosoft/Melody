import { Suspense } from "react";
import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import { LyricsEditorScreen } from "@/components/screens/LyricsEditorScreen";
import { PageSkeleton } from "@/components/ui";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.editLyrics };

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <PageTitle k="editLyrics" />
      <Suspense fallback={<PageSkeleton />}>{params.then(({ id }) => <LyricsEditorScreen id={id} />)}</Suspense>
    </>
  );
}
