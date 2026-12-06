import type { Metadata } from "next";
import { AdminScreen } from "@/components/screens/AdminScreen";

export const metadata: Metadata = { title: "Sign-ups and sign-ins", robots: { index: false } };

export default function Page() {
  return <AdminScreen />;
}
