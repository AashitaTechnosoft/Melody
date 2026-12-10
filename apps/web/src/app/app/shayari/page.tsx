import type { Metadata } from "next";
import { ShayariListScreen } from "@/components/screens/ShayariListScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "My shayari" };

export default function Page() {
  return <ShayariListScreen />;
}
