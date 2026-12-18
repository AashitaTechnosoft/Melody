import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import { SearchScreen } from "@/components/screens/SearchScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.singSong };

export default function Page() {
  return (
    <>
      <PageTitle k="singSong" />
      <SearchScreen />
    </>
  );
}
