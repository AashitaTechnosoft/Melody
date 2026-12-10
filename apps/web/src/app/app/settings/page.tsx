import type { Metadata } from "next";
import { SettingsScreen } from "@/components/screens/SettingsScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return <SettingsScreen />;
}
