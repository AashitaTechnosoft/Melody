import type { Metadata } from "next";
import { APP_AREAS } from "@songmate/shared";
import { PageTitle } from "@/components/site/PageWords";
import { VoiceTestScreen } from "@/components/screens/VoiceTestScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: APP_AREAS.appPages.en.voiceTest };

export default function Page() {
  return (
    <>
      <PageTitle k="voiceTest" />
      <VoiceTestScreen />
    </>
  );
}
