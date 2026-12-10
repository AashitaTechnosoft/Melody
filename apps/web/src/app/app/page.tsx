import type { Metadata } from "next";
import { HomeScreen } from "@/components/screens/HomeScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Home" };

export default function Page() {
  return <HomeScreen />;
}
