import type { Metadata } from "next";
import { VoiceTestScreen } from "@/components/screens/VoiceTestScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Voice test" };

export default function Page() {
  return <VoiceTestScreen />;
}
