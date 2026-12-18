/** Song lyrics handed from Create to the shayari screen, which starts a fresh shayari from them. */
import { SHAYARI_LIMITS, type Language, type ShayariLanguage } from "@songmate/shared";
import { newId } from "@/lib/ideas";
import { tr } from "@/lib/words";

const KEY = "songmate:shayari:from";

const DEVANAGARI = /[\u0900-\u097F]/;
const ARABIC = /[\u0600-\u06FF]/;

/** The shayari's language: the lyrics' own letters, else English for an English song, else Hindi/Urdu in English letters. */
export function shayariLanguageFor(text: string, song: Language): ShayariLanguage {
  if (DEVANAGARI.test(text)) return "hindi";
  if (ARABIC.test(text)) return "urdu";
  return song === "english" || song === "spanish" || song === "french" ? "english" : "roman";
}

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
}

export function handToShayari(thoughts: string, language: ShayariLanguage): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id: newId(), thoughts, language }));
  } catch {
    // Blocked storage: the shayari screen just opens as it was.
  }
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
    if (v && typeof v.id === "string" && typeof v.thoughts === "string" && v.thoughts.trim()) {
      const language = (["hindi", "urdu", "roman", "english"] as const).find((l) => l === v.language) ?? "roman";
      last = { id: v.id, thoughts: v.thoughts.slice(0, SHAYARI_LIMITS.thoughtsMax), language };
    }
  } catch {
    // A broken hand-off is none.
  }
  return last;
}
