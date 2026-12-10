import type { Metadata } from "next";
import { SearchScreen } from "@/components/screens/SearchScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Sing a song" };

export default function Page() {
  return <SearchScreen />;
}
