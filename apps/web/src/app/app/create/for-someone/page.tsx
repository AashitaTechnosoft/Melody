import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import { DedicationForm } from "@/components/dedication/DedicationForm";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.forSomeone };

export default function Page() {
  return (
    <>
      <PageTitle k="forSomeone" />
      <DedicationForm />
    </>
  );
}
