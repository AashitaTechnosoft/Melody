import type { Metadata } from "next";
import { CoachScreen } from "@/components/screens/CoachScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Coach" };

export default function Page() {
  return <CoachScreen />;
}
