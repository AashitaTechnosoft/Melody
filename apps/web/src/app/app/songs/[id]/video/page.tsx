import { Suspense } from "react";
import type { Metadata } from "next";
import { VideoStudioScreen } from "@/components/studio/VideoStudioScreen";
import { PageSkeleton } from "@/components/ui";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Video studio" };

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<PageSkeleton />}>{params.then(({ id }) => <VideoStudioScreen id={id} />)}</Suspense>;
}
