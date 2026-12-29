"use client";

import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { APP_AREAS, APP_TRANSLATION_VERSION, isStoryLang, splitPlaceholders, STORY_STRINGS, storyLangInfo, type AppArea, type AppKey, type StoryLang } from "@songmate/shared";
import { API_URL } from "@/lib/api";
import { builtinWords, DEFAULT_LANG, LANG_KEY, setCurrentWords, WAIT_CLASS, wordOf, type Words } from "@/lib/words";

/*
 * The whole app's language. Hindi and English are built in; any other language is fetched once from the
 * API (its language packs), then kept in this browser too. The choice is saved, so every page opens in it
 * next time. Until a translation arrives the app stays in the language it was in. An answer in which some
 * words are still Hindi or English is shown but not kept (`partial`); one with areas still being
 * translated, named in `missing`, is also asked for again every RETRY_MS until all are there.
 */


/** Changes whenever the hand-written words or the translation prompt change, so a browser never keeps an old translation. */
const SOURCE_VERSION = (() => {
  const text = JSON.stringify({ app: APP_AREAS, story: STORY_STRINGS, v: APP_TRANSLATION_VERSION });
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
})();
const CACHE_PREFIX = "melody.words.";
const cacheKey = (lang: string) => `${CACHE_PREFIX}${SOURCE_VERSION}.${lang}`;
/** While some areas are still being translated: ask again this often, at most RETRIES times (10 minutes). */
const RETRY_MS = 20_000;
const RETRIES = 30;

type Ctx = {
  /** The language picked (what is loading, while it loads). */
  lang: StoryLang;
  /** The language whose words are on screen: differs from `lang` only while loading. */
  shown: StoryLang;
  words: Words;
  loading: boolean;
  /** Set when a translation could not be fetched; the app stays in `shown`. */
  failed: boolean;
  setLang: (lang: StoryLang) => void;
};

const LangContext = createContext<Ctx | null>(null);

export function useLang(): Ctx {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error("useLang needs the LangProvider in the root layout above it.");
  return ctx;
}

function readCached(lang: StoryLang): Words | null {
  if (lang === "hi" || lang === "en") return builtinWords(lang);
  try {
    const raw = localStorage.getItem(cacheKey(lang));
    return raw ? (JSON.parse(raw) as Words) : null;
  } catch {
    return null;
  }
}

/** Translations of older words are never read again: drop them. */
function dropOldCaches() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && (key.startsWith("melody.story.") || (key.startsWith(CACHE_PREFIX) && !key.startsWith(`${CACHE_PREFIX}${SOURCE_VERSION}.`)))) localStorage.removeItem(key);
    }
  } catch {}
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<StoryLang>(DEFAULT_LANG);
  const [shown, setShown] = useState<StoryLang>(DEFAULT_LANG);
  const [words, setWords] = useState<Words>(() => builtinWords(DEFAULT_LANG as "hi"));
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  /** The latest pick, so a slow translation never overwrites a newer choice. */
  const wanted = useRef<StoryLang>(DEFAULT_LANG);

  const show = useCallback((next: StoryLang, w: Words) => {
    setCurrentWords(next, w);
    setWords(w);
    setShown(next);
    setLoading(false);
  }, []);

  const load = useCallback(
    async (next: StoryLang, save: boolean) => {
      wanted.current = next;
      setLangState(next);
      setFailed(false);
      if (save) {
        try {
          localStorage.setItem(LANG_KEY, next);
        } catch {}
      }
      const cached = readCached(next);
      if (cached) return show(next, cached);
      setLoading(true);
      for (let tries = 0; ; tries++) {
        let missing = false;
        try {
          const res = await fetch(`${API_URL}/api/i18n/app?lang=${encodeURIComponent(next)}&v=${SOURCE_VERSION}`);
          if (!res.ok) throw new Error(String(res.status));
          const body = (await res.json()) as { lang: string; missing?: string[]; partial?: boolean } & Words;
          const got: Words = { areas: body.areas, story: body.story };
          // Some areas came as stand-ins (still being translated, or their translation failed): shown, not kept.
          missing = !!body.missing?.length;
          if (!missing && !body.partial) {
            try {
              localStorage.setItem(cacheKey(next), JSON.stringify(got));
            } catch {}
          }
          // Only if the person has not picked another language meanwhile.
          if (wanted.current !== next) return;
          show(next, got);
        } catch {
          if (wanted.current !== next) return;
          // Words from an earlier try stay on screen; a first try that failed is a failure.
          if (tries === 0) {
            setLoading(false);
            setFailed(true);
            return;
          }
          missing = true;
        }
        if (!missing || tries >= RETRIES) return;
        await new Promise((go) => setTimeout(go, RETRY_MS));
        if (wanted.current !== next) return;
      }
    },
    [show],
  );

  // The saved choice, before the first paint after the app starts (the server renders the default).
  useLayoutEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(LANG_KEY);
    } catch {}
    if (isStoryLang(saved) && saved !== DEFAULT_LANG) void load(saved, false);
  }, [load]);

  useEffect(() => {
    // Shown once the saved language is on screen, or given up on.
    if (shown === lang || failed) document.documentElement.classList.remove(WAIT_CLASS);
  }, [shown, lang, failed]);

  useEffect(() => {
    dropOldCaches();
  }, []);

  // The document's language and direction follow the words on screen, for screen readers and Urdu.
  useEffect(() => {
    const html = document.documentElement;
    html.lang = shown;
    html.dir = storyLangInfo(shown).dir;
  }, [shown]);

  const value = useMemo<Ctx>(
    () => ({ lang, shown, words, loading, failed, setLang: (l) => void load(l, true) }),
    [lang, shown, words, loading, failed, load],
  );
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

type Vars = Record<string, string | number>;

export type T<A extends AppArea> = {
  (key: AppKey<A>, vars?: Vars): string;
  /** Words with React parts in them (a link, a bold name): `t.rich("alreadyAs", { who: <b>{name}</b> })`. */
  rich: (key: AppKey<A>, parts: Record<string, ReactNode>) => ReactNode;
};

/** The words of one area in the language on screen: `const t = useT("signin"); t("title")`. */
export function useT<A extends AppArea>(area: A): T<A> {
  const { words } = useLang();
  return useMemo(() => {
    const t = ((key: AppKey<A>, vars?: Vars) => wordOf(words, area, key, vars)) as T<A>;
    t.rich = (key, parts) =>
      splitPlaceholders(wordOf(words, area, key)).map((p, i) => (typeof p === "string" ? <Fragment key={i}>{p}</Fragment> : <Fragment key={i}>{parts[p.name] ?? `{${p.name}}`}</Fragment>));
    return t;
  }, [words, area]);
}
