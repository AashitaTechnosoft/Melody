/**
 * What a thought was understood as (POST /api/thought/read), kept with the idea it was read from. The
 * Create and Shayari screens set their mood and style from it, unless the person picked them, and send it
 * along with the suggest request so the AI writes what the person means.
 */
import {
  GENRES,
  MOODS,
  SHAYARI_STYLES,
  SHAYARI_THEMES,
  SPEAKER_GENDERS,
  THOUGHT_ASKS,
  THOUGHT_READING_LIMITS,
  THOUGHT_TEMPOS,
  type Genre,
  type ThoughtReading,
} from "@songmate/shared";

/** The reading, with the thought it belongs to. */
export interface HasReading {
  thoughts: string;
  reading: ThoughtReading | null;
  /** The trimmed thought `reading` was made from. */
  readingFor: string | null;
}

/** The reading of the thought as it is now, or null when there is none, or the thought has changed since. */
export const readingOf = (s: HasReading): ThoughtReading | null => (s.reading && s.readingFor === s.thoughts.trim() ? s.reading : null);

/** The reading for a suggest request: left out when there is none, so the body stays as it was. */
export const readingField = (s: HasReading) => (readingOf(s) ? { reading: readingOf(s)! } : {});

/** What the person picked themselves: a new reading leaves these alone. Ones not in `all` are dropped. */
export function parseChosen<C extends string>(v: unknown, all: readonly C[], orElse: C[]): C[] {
  return Array.isArray(v) ? all.filter((c) => v.includes(c)) : orElse;
}

/** `chosen` with every field of `all` that `patch` sets. */
export function withChosen<C extends string>(chosen: C[], patch: object, fields: Record<C, readonly string[]>): C[] {
  const set = (Object.keys(fields) as C[]).filter((c) => fields[c].some((k) => k in patch));
  return set.every((c) => chosen.includes(c)) ? chosen : [...chosen, ...set.filter((c) => !chosen.includes(c))];
}

const oneOf = <T extends string>(all: readonly T[], v: unknown): v is T => all.includes(v as T);
const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, THOUGHT_READING_LIMITS.text) : "");

/** A saved reading, checked: the server takes it back only in its own shape. Null when it isn't one. */
export function parseReading(v: unknown): ThoughtReading | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!oneOf(THOUGHT_ASKS, o.asksFor) || !oneOf(SPEAKER_GENDERS, o.speakerGender) || !oneOf(MOODS, o.mood) || !oneOf(GENRES, o.genre) || !oneOf(THOUGHT_TEMPOS, o.tempo)) return null;
  if (!oneOf(SHAYARI_THEMES, o.theme) || o.theme === "auto" || !oneOf(SHAYARI_STYLES, o.style)) return null;
  const meanings = Array.isArray(o.meanings)
    ? o.meanings
        .map((m) => (m && typeof m === "object" ? { detail: text((m as Record<string, unknown>).detail), meaning: text((m as Record<string, unknown>).meaning) } : null))
        .filter((m): m is { detail: string; meaning: string } => !!m?.detail && !!m.meaning)
        .slice(0, THOUGHT_READING_LIMITS.meanings)
    : [];
  return {
    asksFor: o.asksFor,
    occasion: text(o.occasion),
    speaker: text(o.speaker),
    speakerGender: o.speakerGender,
    addressee: text(o.addressee),
    feeling: text(o.feeling),
    heart: text(o.heart),
    meanings,
    mood: o.mood,
    genre: o.genre,
    blend: Array.isArray(o.blend) ? o.blend.filter((g): g is Genre => oneOf(GENRES, g) && g !== o.genre).slice(0, 1) : [],
    tempo: o.tempo,
    theme: o.theme,
    style: o.style,
    summary: text(o.summary),
  };
}
