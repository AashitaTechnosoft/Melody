import { Suspense } from "react";
import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import { GeneratingScreen } from "@/components/screens/GeneratingScreen";
import { PageSkeleton } from "@/components/ui";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.creatingMusic };

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ job?: string | string[] }> }) {
  return (
    <>
      <PageTitle k="creatingMusic" />
      <Suspense fallback={<PageSkeleton />}>
        {Promise.all([params, searchParams]).then(([{ id }, sp]) => (
          <GeneratingScreen id={id} jobId={typeof sp.job === "string" ? sp.job : undefined} />
        ))}
      </Suspense>
    </>
  );
}
