/** Words handed to the shayari screen (song lyrics from Create, or what was typed on home), which starts a fresh shayari from them. */
import { useSyncExternalStore } from "react";
import { SHAYARI_LIMITS, shayariLanguageFor, type Photo, type ShayariLanguage } from "@songmate/shared";
import { newId } from "@/lib/ideas";
import { tr } from "@/lib/words";

const KEY = "songmate:shayari:from";

export { shayariLanguageFor };

/** The thought for the shayari: a lead-in and as many whole lines as fit. */
export function shayariThought(lyricsText: string): string {
  const lead = `${tr("shayariParts", "fromLyrics")}\n`;
  let out = lead;
  for (const line of lyricsText.split("\n")) {
    const next = `${out}${line}\n`;
    if (next.trimEnd().length > SHAYARI_LIMITS.thoughtsMax) break;
    out = next;
  }
  return out.trimEnd();
}

export interface ShayariHandoff {
  /** New for every hand-off: the shayari screen starts from each one once. */
  id: string;
  thoughts: string;
  language: ShayariLanguage;
  /** False: the language goes on following the words as they are typed. */
  picked: boolean;
  /** Photos added with the words, as stored (checked by parsePhotos where they are used). */
  photos: unknown;
  backgroundPhotoId: string | null;
}

const listeners = new Set<() => void>();

export function handToShayari(thoughts: string, language: ShayariLanguage, extra?: { picked?: boolean; photos?: Photo[]; backgroundPhotoId?: string | null }): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id: newId(), thoughts, language, ...extra }));
  } catch {
    // Blocked storage: the shayari screen just opens as it was.
  }
  listeners.forEach((tell) => tell());
}

let lastRaw: string | null = null;
let last: ShayariHandoff | null = null;

/** The latest lyrics Create handed over in this tab, or null. Safe to call while rendering. */
export function shayariHandoff(): ShayariHandoff | null {
  if (typeof window === "undefined") return null;
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === lastRaw) return last;
  lastRaw = raw;
  last = null;
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Record<keyof ShayariHandoff, unknown>>) : null;
    const photos = Array.isArray(v?.photos) && v.photos.length > 0;
    if (v && typeof v.id === "string" && typeof v.thoughts === "string" && (v.thoughts.trim() || photos)) {
      const language = (["hindi", "urdu", "roman", "english"] as const).find((l) => l === v.language) ?? "roman";
      last = {
        id: v.id,
        thoughts: v.thoughts.slice(0, SHAYARI_LIMITS.thoughtsMax),
        language,
        picked: v.picked !== false,
        photos: v.photos,
        backgroundPhotoId: typeof v.backgroundPhotoId === "string" ? v.backgroundPhotoId : null,
      };
    }
  } catch {
    // A broken hand-off is none.
  }
  return last;
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** The hand-off, for a screen that may be kept hidden while it is made: it is drawn again when shown. */
export const useShayariHandoff = () => useSyncExternalStore(subscribe, shayariHandoff, () => null);
