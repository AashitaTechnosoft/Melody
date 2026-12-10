import type { Metadata } from "next";
import { CreateScreen } from "@/components/screens/CreateScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Create a song" };

export default function Page() {
  return <CreateScreen />;
}
