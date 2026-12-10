import type { Metadata } from "next";
import { ShayariCreateScreen } from "@/components/screens/ShayariCreateScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Create shayari" };

export default function Page() {
  return <ShayariCreateScreen />;
}
