import type { Metadata } from "next";
import { LooseNotesScreen } from "@/components/screens/NotesScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Note editor" };

export default function Page() {
  return <LooseNotesScreen />;
}
