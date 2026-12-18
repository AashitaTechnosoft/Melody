import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import { SettingsScreen } from "@/components/screens/SettingsScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.settings };

export default function Page() {
  return (
    <>
      <PageTitle k="settings" />
      <SettingsScreen />
    </>
  );
}
