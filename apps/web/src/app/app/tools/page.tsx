import type { Metadata } from "next";
import { ToolsScreen } from "@/components/screens/ToolsScreen";

// Signed-in only, decided in the browser: see app/app/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Tools" };

export default function Page() {
  return <ToolsScreen />;
}
