import { Noto_Sans_Devanagari, Noto_Serif, Noto_Serif_Devanagari } from "next/font/google";

/*
 * The landing page's own fonts (design D), loaded only where StoryPage puts their classes. Serifs for the
 * founder's words and headings (see storySerif in StoryLang.tsx), and a Devanagari sans for Hindi and
 * Marathi body text, which Inter does not cover.
 */

const serifDeva = Noto_Serif_Devanagari({
  weight: ["500", "600"],
  subsets: ["devanagari"],
  variable: "--font-serif-deva",
  display: "swap",
});

const serifLatin = Noto_Serif({
  weight: ["500", "600"],
  subsets: ["latin"],
  variable: "--font-serif-latin",
  display: "swap",
});

const sansDeva = Noto_Sans_Devanagari({
  weight: ["400", "500", "600", "700"],
  subsets: ["devanagari"],
  variable: "--font-sans-deva",
  display: "swap",
});

/** Class names that define the three font variables; put them on the page's root element. */
export const storyFontVars = `${serifDeva.variable} ${serifLatin.variable} ${sansDeva.variable}`;

/** Body text: Inter for Latin, then Noto Sans Devanagari for Hindi and Marathi. */
export const storySans = "var(--font-body), var(--font-sans-deva), ui-sans-serif, system-ui, sans-serif";
