import { Suspense } from "react";
import type { Metadata } from "next";
import { AuthScreen } from "@/components/screens/AuthScreen";
import { PageSkeleton } from "@/components/ui";

export const metadata: Metadata = { title: "Sign in" };

// `?mode=signup` links land here too: one screen signs in and makes accounts.
type SP = { next?: string | string[] };

export default function Page({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      {searchParams.then((sp) => (
        <AuthScreen next={typeof sp.next === "string" ? sp.next : undefined} />
      ))}
    </Suspense>
  );
}
