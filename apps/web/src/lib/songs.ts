import {
  APP_AREAS,
  bestTranspose,
  GENRE_GROUPS,
  GENRES,
  INSTRUMENTS,
  LANGUAGES,
  MOODS,
  PASTE_LIMITS,
  RHYTHMS,
  formatMs,
  isUserLine,
  transposeKey,
  VOICE_TYPE_RANGES,
  type AppKey,
  type Genre,
  type Language,
  type Mood,
  type Part,
  type Rhythm,
  type SectionKind,
  type SingChoice,
  type Song,
  type VoiceProfile,
} from "@songmate/shared";
import type { Instrument } from "@songmate/shared";
import { c } from "@/lib/theme";
import { currentLang, tr } from "@/lib/words";

/**
 * A record whose values are looked up in the language on screen each time one is read, so the labels below
 * keep their old shape (`GENRE_LABEL[g]`, `Object.keys(SECTION_LABEL)`) and still follow the language.
 */
function wordsFor<K extends string, V>(keys: readonly K[], word: (k: K) => V): Record<K, V> {
  const base = Object.fromEntries(keys.map((k) => [k, k])) as Record<string, unknown>;
  return new Proxy(base, { get: (t, p) => (typeof p === "string" && Object.hasOwn(t, p) ? word(p as K) : Reflect.get(t, p)) }) as Record<K, V>;
}

const SECTIONS = ["intro", "verse", "prechorus", "chorus", "bridge", "outro"] as const satisfies readonly SectionKind[];

export const SECTION_LABEL: Record<SectionKind, string> = wordsFor(SECTIONS, (k) => tr("makeLib", `section_${k}`));

export const CHOICE_LABEL: Record<SingChoice, string> = wordsFor(["male", "female", "both", "solo"] as const, (k) => tr("makeLib", `choice_${k}`));

export const GENRE_LABEL: Record<Genre, string> = wordsFor(GENRES, (g) => tr("songsStyles", `genre_${g}`));

/** Rhythm picker labels; `beat` is the cycle or meter shown under the name. */
export const RHYTHM_LABEL: Record<Rhythm, { label: string; beat: string }> = wordsFor(RHYTHMS, (r) => ({ label: tr("songsStyles", `rhythm_${r}`), beat: tr("songsStyles", `beat_${r}`) }));

export const INSTRUMENT_LABEL: Record<Instrument, string> = wordsFor(INSTRUMENTS, (i) => tr("songsStyles", `instrument_${i}`));

/** "Happy", in the language on screen. */
export const moodLabel = (mood: string) => (MOODS.includes(mood as Mood) ? tr("songsStyles", `mood_${mood as Mood}`) : cap(mood));

/** The language a song is sung in ("Hindi"), in the language on screen. */
export const languageLabel = (language: string) => (LANGUAGES.includes(language as Language) ? tr("songsStyles", `language_${language as Language}`) : cap(language));

/** A group of styles (GENRE_GROUPS' id, or "all"), in the language on screen. */
export function genreGroupLabel(id: string): string {
  const key = `group_${id}`;
  return key in APP_AREAS.songsStyles.en ? tr("songsStyles", key as AppKey<"songsStyles">) : (GENRE_GROUPS.find((g) => g.id === id)?.label ?? id);
}

export const isCatalog = (song: Pick<Song, "source">) => song.source === "catalog";

/**
 * Where opening a song goes: a catalog song to its version picker, an AI song to its page. Screens
 * that follow a draft or a running generation decide that themselves.
 */
export function songHref(song: Pick<Song, "id" | "source" | "catalog">): string {
  return song.source === "catalog" && song.catalog ? `/app/catalog/${encodeURIComponent(song.catalog.videoId)}` : `/app/songs/${song.id}`;
}

/**
 * The studio for `song`. `transpose` (semitones from the original key) is an explicit choice, e.g. a
 * catalog version: the studio uses it instead of the remembered or suggested key.
 */
export function singHref(song: Pick<Song, "id">, choice: SingChoice, transpose?: number): string {
  const q = new URLSearchParams({ part: choice });
  if (transpose !== undefined) q.set("transpose", String(transpose));
  return `/app/songs/${song.id}/sing?${q}`;
}

/** One muted line under a song title: the artist of a catalog song, else its style. */
export function songSubtitle(song: Song): string {
  return isCatalog(song) ? song.catalog?.artist || tr("makeLib", "song") : styleLabel(song);
}

/** "Filmi ghazal" (or "Pop + Sufi rock" for a blend), plus the rhythm when chosen and "Light" for the soft feel. */
export function styleLabel(song: Pick<Song, "genre" | "rhythm" | "light" | "blendGenres">): string {
  const parts = [[song.genre, ...(song.blendGenres ?? [])].map((g) => GENRE_LABEL[g] ?? g).join(" + ")];
  if (song.rhythm && song.rhythm !== "auto") parts.push(RHYTHM_LABEL[song.rhythm]?.label ?? song.rhythm);
  if (song.light) parts.push(tr("makeLib", "styleLight"));
  return parts.join(" · ");
}

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function nextPart(p: Part): Part {
  return p === "male" ? "female" : p === "female" ? "both" : "male";
}

/** Consecutive lines sharing a section, with their indices into song.lines. */
export function groupSections<T extends { section: SectionKind }>(lines: T[]) {
  const groups: { section: SectionKind; items: { line: T; index: number }[] }[] = [];
  lines.forEach((line, index) => {
    const last = groups.at(-1);
    if (last && last.section === line.section) last.items.push({ line, index });
    else groups.push({ section: line.section, items: [{ line, index }] });
  });
  return groups;
}

/** Lowest/highest melody note across the lines a given choice sings. */
export function melodyRange(song: Song, choice: SingChoice): { low: number; high: number } | null {
  const notes = song.lines.filter((l) => isUserLine(l.part, choice)).flatMap((l) => l.notes.map((n) => n.midi));
  if (!notes.length) return null;
  return { low: Math.min(...notes), high: Math.max(...notes) };
}

/** Semitone shift that centres the chosen part in the singer's comfort range, clamped to the studio's ±6. */
export function suggestedTranspose(song: Song, choice: SingChoice, profile: VoiceProfile | null): number {
  if (!profile) return 0;
  const r = melodyRange(song, choice);
  if (!r) return 0;
  const shift = bestTranspose(r.low, r.high, profile.comfortLowMidi, profile.comfortHighMidi);
  // Octave shifts are free (scoring folds octaves), so prefer the smallest equivalent shift.
  const folded = ((((shift + 6) % 12) + 12) % 12) - 6;
  return Math.max(-6, Math.min(6, folded));
}

export function keyAfter(song: Song, semitones: number) {
  return transposeKey(song.key, semitones);
}

export function formatShift(n: number) {
  if (n === 0) return tr("makeLib", "shiftOriginal");
  const one = Math.abs(n) === 1;
  return n > 0 ? tr("makeLib", one ? "shiftUpOne" : "shiftUpMany", { count: n }) : tr("makeLib", one ? "shiftDownOne" : "shiftDownMany", { count: -n });
}

/** Default part from the profile's voice type. */
export function defaultChoice(song: Song, profile: VoiceProfile | null): SingChoice {
  if (!song.isDuet) return "solo";
  if (!profile) return "male";
  return ["bass", "baritone", "tenor"].includes(profile.voiceType) ? "male" : "female";
}

export function choiceExplainer(song: Song, choice: SingChoice): string {
  if (!song.isDuet || choice === "solo") return tr("makeLib", "explainSolo");
  if (choice === "both") return tr("makeLib", "explainBoth");
  return tr("makeLib", choice === "male" ? "explainMale" : "explainFemale");
}

export function songDuration(song: Song) {
  return formatMs(song.durationMs);
}

export function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleDateString(currentLang(), { month: "short", day: "numeric", timeZone: "UTC" });
  } catch {
    return iso.slice(0, 10);
  }
}

export function voiceTypeLabel(profile: VoiceProfile) {
  return profile.voiceType in VOICE_TYPE_RANGES ? tr("makeLib", `voice_${profile.voiceType}`) : profile.voiceType;
}

export function scoreColor(score: number) {
  return score >= 80 ? c.success : score >= 60 ? c.warning : c.danger;
}

/** Why lyrics longer than one song are not taken, in the language on screen (the person takes lines out). */
export function lyricsTooLongText(cut: number): string {
  return cut === 1
    ? tr("makeLib", "lyricsTooLongOne", { max: PASTE_LIMITS.linesMax })
    : tr("makeLib", "lyricsTooLongMany", { max: PASTE_LIMITS.linesMax, count: cut });
}
