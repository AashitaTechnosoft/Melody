import type { Metadata } from "next";
import { AuthCallback } from "@/components/auth/AuthCallback";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default function Page() {
  return <AuthCallback />;
}
