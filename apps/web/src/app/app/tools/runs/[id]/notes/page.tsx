import { Suspense } from "react";
import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import { RunNotesScreen } from "@/components/screens/NotesScreen";
import { PageSkeleton } from "@/components/ui";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.notes };

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ output?: string | string[] }> }) {
  return (
    <>
      <PageTitle k="notes" />
      <Suspense fallback={<PageSkeleton />}>
        {Promise.all([params, searchParams]).then(([{ id }, { output }]) => (
          <RunNotesScreen id={id} output={typeof output === "string" ? output : "midi"} />
        ))}
      </Suspense>
    </>
  );
}
