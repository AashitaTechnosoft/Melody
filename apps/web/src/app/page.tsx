import type { Metadata } from "next";
import { HomePage } from "@/components/home/HomePage";
import { latestBollywood } from "@/lib/trending";

export const metadata: Metadata = {
  title: { absolute: "Melody by Aashita · Create a song using AI for the people you love" },
  description: "Think of someone: a friend, a relative, your mother and father. Write what is in your heart, and AI turns it into a song.",
};

/**
 * The site's front page: a box to say what song you want, and song cards under it (the visitor's own,
 * or the latest Bollywood songs). The founder's story page is at /story.
 */
export default async function LandingPage() {
  return <HomePage trending={await latestBollywood()} />;
}
