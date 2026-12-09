"use client";

import { useSyncExternalStore } from "react";
import { GENRES, type Genre, type Language, type Mood } from "@songmate/shared";

/**
 * The person's own list of styles: pinned ones show first on Create, hidden ones are never suggested.
 * Kept in this browser only (localStorage), the same for every idea.
 */
export interface StylePrefs {
  /** In the order they were pinned. */
  pinned: Genre[];
  hidden: Genre[];
}

const KEY = "melody:styles:v1";
const NONE: StylePrefs = { pinned: [], hidden: [] };

const genres = (v: unknown): Genre[] => (Array.isArray(v) ? [...new Set(v.filter((g): g is Genre => GENRES.includes(g as Genre)))] : []);

/** Saved prefs, checked: unknown styles are dropped, and a pinned style is never hidden. */
function parse(raw: string | null): StylePrefs {
  if (!raw) return NONE;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const pinned = genres(o?.pinned);
    return { pinned, hidden: genres(o?.hidden).filter((g) => !pinned.includes(g)) };
  } catch {
    return NONE;
  }
}

/** Where storage is blocked (private mode) the prefs last as long as the tab. */
let memory: string | null = null;
let last: { raw: string | null; prefs: StylePrefs } = { raw: null, prefs: NONE };
const listeners = new Set<() => void>();

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return memory;
  }
}

function getSnapshot(): StylePrefs {
  const raw = readRaw();
  if (raw !== last.raw) last = { raw, prefs: parse(raw) };
  return last.prefs;
}

const getServerSnapshot = () => NONE;

function subscribe(l: () => void) {
  listeners.add(l);
  // Another tab changed them.
  const onStorage = (e: StorageEvent) => e.key === KEY && l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

function write(prefs: StylePrefs) {
  const raw = JSON.stringify(prefs);
  memory = raw;
  try {
    window.localStorage.setItem(KEY, raw);
  } catch {
    // Kept in `memory` for this tab.
  }
  for (const l of [...listeners]) l();
}

export function togglePin(genre: Genre) {
  const { pinned, hidden } = getSnapshot();
  write(pinned.includes(genre) ? { pinned: pinned.filter((g) => g !== genre), hidden } : { pinned: [...pinned, genre], hidden: hidden.filter((g) => g !== genre) });
}

export function toggleHidden(genre: Genre) {
  const { pinned, hidden } = getSnapshot();
  write(hidden.includes(genre) ? { pinned, hidden: hidden.filter((g) => g !== genre) } : { pinned: pinned.filter((g) => g !== genre), hidden: [...hidden, genre] });
}

export const useStylePrefs = () => useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

// ---------- suggestions ----------

/** Styles that suit each mood, best first. */
const BY_MOOD: Record<Mood, readonly Genre[]> = {
  happy: ["pop", "dancePop", "bollywoodDance", "bhangra", "punjabiPop", "disco", "garba", "reggae", "indieFolk", "house"],
  sad: ["filmiGhazal", "acoustic", "bollywoodRomantic", "ghazal", "lofi", "softRock", "thumri", "indieFolk", "modernGhazal", "blues"],
  romantic: ["bollywoodRomantic", "filmiGhazal", "bollywood90s", "acoustic", "softRock", "sufiRock", "modernGhazal", "rnb", "thumri", "jazz"],
  energetic: ["bollywoodDance", "edm", "bhangra", "rock", "sufiRock", "punjabiPop", "dancePop", "hipHop", "qawwali", "garba"],
  calm: ["lofi", "acoustic", "modernGhazal", "bhajan", "hindustani", "indieFolk", "jazz", "softRock", "indianFusion", "baul"],
  nostalgic: ["bollywood90s", "retroBollywood", "filmiGhazal", "ghazal", "softRock", "acoustic", "lofi", "baul", "country", "blues"],
  hopeful: ["indieFolk", "pop", "acoustic", "sufiRock", "bollywood", "softRock", "bhajan", "indianFusion", "country", "rnb"],
};

/** Styles that are at home in each language. */
const BY_LANGUAGE: Record<Language, readonly Genre[]> = {
  hindi: ["bollywood", "bollywoodRomantic", "bollywood90s", "bollywoodDance", "retroBollywood", "filmiGhazal", "sufiRock", "qawwali", "bhajan", "thumri", "hindustani"],
  hinglish: ["bollywood", "bollywoodDance", "pop", "dancePop", "hipHop", "lofi", "punjabiPop"],
  urdu: ["ghazal", "filmiGhazal", "modernGhazal", "sufiGhazal", "qawwali", "sufiRock"],
  punjabi: ["bhangra", "punjabiPop", "sufiRock", "qawwali", "hipHop"],
  bengali: ["baul", "indieFolk", "modernGhazal", "acoustic", "indianFusion"],
  tamil: ["indianFusion", "bollywood", "bollywoodRomantic", "bollywoodDance", "hipHop"],
  telugu: ["indianFusion", "bollywood", "bollywoodRomantic", "bollywoodDance", "hipHop"],
  nepali: ["indieFolk", "acoustic", "softRock", "pop", "bhajan"],
  english: ["pop", "acoustic", "softRock", "indieFolk", "rnb", "lofi", "rock", "jazz", "country", "edm", "dancePop", "hipHop", "blues", "house", "disco", "reggae"],
  spanish: ["pop", "dancePop", "reggae", "acoustic", "rnb", "house"],
  french: ["pop", "jazz", "acoustic", "indieFolk", "softRock", "house"],
};

export const SUGGESTED = 6;

/**
 * Styles to suggest for a mood and language, best first: the mood's order, with the language's own styles
 * moved up. Always the same answer for the same inputs; `leaveOut` (pinned, hidden) is skipped, and any
 * other style fills up the list when too few are left.
 */
export function suggestStyles(mood: Mood, language: Language, leaveOut: readonly Genre[] = [], count = SUGGESTED): Genre[] {
  const moodList = BY_MOOD[mood] ?? [];
  const langList = BY_LANGUAGE[language] ?? [];
  const score = (g: Genre) => (moodList.includes(g) ? 20 - moodList.indexOf(g) : 0) + (langList.includes(g) ? 10 : 0);
  return GENRES.filter((g) => !leaveOut.includes(g))
    .map((g, i) => ({ g, i, s: score(g) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, count)
    .map((x) => x.g);
}
