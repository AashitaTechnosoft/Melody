import type { Metadata } from "next";
import { StoryPage } from "@/components/story/StoryPage";

export const metadata: Metadata = {
  title: { absolute: "Melody by Aashita · Create a song using AI for the people you love" },
  description: "Think of someone: a friend, a relative, your mother and father. Write what is in your heart, and AI turns it into a song.",
};

/**
 * The site's front page: the founder's thinking as animation (design D), in Hindi first, with a language
 * picker beside Sign in that switches the whole page. All of it lives in components/story/StoryPage.
 * Follows the light/dark theme like the rest of the site.
 */
export default function LandingPage() {
  return <StoryPage />;
}
