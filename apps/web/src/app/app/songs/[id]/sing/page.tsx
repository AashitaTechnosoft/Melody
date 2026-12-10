import { Suspense } from "react";
import type { Metadata } from "next";
import { SingStudioScreen } from "@/components/screens/SingStudioScreen";
import { PageSkeleton } from "@/components/ui";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Sing" };

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      {Promise.all([params, searchParams]).then(([{ id }, sp]) => (
        <SingStudioScreen id={id} part={one(sp.part)} line={one(sp.line)} tempo={one(sp.tempo)} transpose={one(sp.transpose)} />
      ))}
    </Suspense>
  );
}
