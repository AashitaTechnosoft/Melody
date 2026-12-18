import { Suspense } from "react";
import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import type { ToolSource } from "@songmate/shared";
import { ToolScreen } from "@/components/screens/ToolScreen";
import { PageSkeleton } from "@/components/ui";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.tool };

type Query = { song?: string | string[]; run?: string | string[]; output?: string | string[] };

function sourceOf({ song, run, output }: Query): ToolSource | undefined {
  if (typeof song === "string") return { kind: "song", songId: song };
  if (typeof run === "string" && typeof output === "string") return { kind: "run", runId: run, output };
  return undefined;
}

export default function Page({ params, searchParams }: { params: Promise<{ tool: string }>; searchParams: Promise<Query> }) {
  return (
    <>
      <PageTitle k="tool" />
      <Suspense fallback={<PageSkeleton />}>
        {Promise.all([params, searchParams]).then(([{ tool }, query]) => (
          <ToolScreen tool={tool} source={sourceOf(query)} />
        ))}
      </Suspense>
    </>
  );
}
