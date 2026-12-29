"use client";

import type { StoryLang, StoryStrings } from "@songmate/shared";
import { useLang } from "@/lib/i18n";

/*
 * The landing page's words in the app's language (LangProvider in the root layout holds the choice and
 * loads every language's words, the landing page's included).
 */

type StoryCtx = {
  lang: StoryLang;
  /** The landing page's strings in `shown`: never empty. */
  t: StoryStrings;
  shown: StoryLang;
  loading: boolean;
  failed: boolean;
  setLang: (lang: StoryLang) => void;
};

export function useStoryLang(): StoryCtx {
  const { lang, shown, words, loading, failed, setLang } = useLang();
  return { lang, t: words.story, shown, loading, failed, setLang };
}

const DEVANAGARI: readonly StoryLang[] = ["hi", "mr", "bho", "raj", "hne", "mai", "bgc", "ne", "kok"];

/** Font for headings and quotes in the shown language: a serif with the right script. */
export function storySerif(lang: StoryLang): string {
  if (DEVANAGARI.includes(lang)) return "var(--font-serif-deva), 'Noto Serif Devanagari', serif";
  if (lang === "en") return "var(--font-serif-latin), 'Noto Serif', Georgia, serif";
  return "inherit";
}
