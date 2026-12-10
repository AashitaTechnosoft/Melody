import { Suspense } from "react";
import type { Metadata } from "next";
import { LyricsEditorScreen } from "@/components/screens/LyricsEditorScreen";
import { PageSkeleton } from "@/components/ui";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Edit lyrics" };

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<PageSkeleton />}>{params.then(({ id }) => <LyricsEditorScreen id={id} />)}</Suspense>;
}
