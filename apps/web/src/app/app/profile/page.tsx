import type { Metadata } from "next";
import { ProfileScreen } from "@/components/screens/ProfileScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Profile" };

export default function Page() {
  return <ProfileScreen />;
}
