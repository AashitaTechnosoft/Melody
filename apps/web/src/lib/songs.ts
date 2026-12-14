import {
  bestTranspose,
  formatMs,
  isUserLine,
  partLabel,
  transposeKey,
  VOICE_TYPE_RANGES,
  type Genre,
  type Part,
  type Rhythm,
  type SectionKind,
  type SingChoice,
  type Song,
  type VoiceProfile,
} from "@songmate/shared";
import type { Instrument } from "@songmate/shared";
import { c } from "@/lib/theme";

export const SECTION_LABEL: Record<SectionKind, string> = {
  intro: "Intro",
  verse: "Verse",
  prechorus: "Pre-chorus",
  chorus: "Chorus",
  bridge: "Bridge",
  outro: "Outro",
};

export const CHOICE_LABEL: Record<SingChoice, string> = {
  male: "Male part",
  female: "Female part",
  both: "Both parts",
  solo: "Solo (full song)",
};

export const GENRE_LABEL: Record<Genre, string> = {
  pop: "Pop",
  bollywood: "Bollywood",
  acoustic: "Acoustic",
  rnb: "R&B",
  rock: "Rock",
  lofi: "Lo-fi",
  edm: "EDM",
  ghazal: "Classical ghazal",
  filmiGhazal: "Filmi ghazal",
  modernGhazal: "Modern ghazal",
  sufiGhazal: "Sufi ghazal",
  dancePop: "Dance pop",
  house: "House",
  disco: "Disco",
  bollywoodRomantic: "Bollywood romantic",
  bollywoodDance: "Bollywood dance",
  bollywood90s: "90s Bollywood",
  retroBollywood: "Retro Bollywood",
  qawwali: "Qawwali",
  sufiRock: "Sufi rock",
  bhangra: "Bhangra",
  punjabiPop: "Punjabi pop",
  garba: "Garba",
  rajasthaniFolk: "Rajasthani folk",
  baul: "Baul",
  indieFolk: "Indie folk",
  hindustani: "Hindustani classical",
  thumri: "Thumri",
  bhajan: "Bhajan",
  indianFusion: "Indian fusion",
  softRock: "Soft rock",
  country: "Country",
  blues: "Blues",
  hipHop: "Hip-hop",
  jazz: "Jazz",
  reggae: "Reggae",
};

/** Rhythm picker labels; `beat` is the cycle or meter shown under the name. */
export const RHYTHM_LABEL: Record<Rhythm, { label: string; beat: string }> = {
  auto: { label: "Auto", beat: "fits the genre" },
  keherwa: { label: "Keherwa", beat: "8 beats" },
  dadra: { label: "Dadra", beat: "6 beats · 6/8" },
  rupak: { label: "Rupak", beat: "7 beats" },
  teentaal: { label: "Teentaal", beat: "16 beats" },
  straight: { label: "Straight", beat: "4/4" },
  swing: { label: "Swing", beat: "shuffle" },
  waltz: { label: "Waltz", beat: "3/4" },
};

export const INSTRUMENT_LABEL: Record<Instrument, string> = {
  drums: "Drums",
  tabla: "Tabla",
  dholak: "Dholak",
  harmonium: "Harmonium",
  sitar: "Sitar",
  santoor: "Santoor",
  sarangi: "Sarangi",
  shehnai: "Shehnai",
  flute: "Flute",
  guitar: "Guitar",
  piano: "Piano",
  strings: "Strings",
  bass: "Bass",
  synth: "Synth",
};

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
  return isCatalog(song) ? song.catalog?.artist || "Song" : styleLabel(song);
}

/** "Filmi ghazal" (or "Pop + Sufi rock" for a blend), plus the rhythm when chosen and "Light" for the soft feel. */
export function styleLabel(song: Pick<Song, "genre" | "rhythm" | "light" | "blendGenres">): string {
  const parts = [[song.genre, ...(song.blendGenres ?? [])].map((g) => GENRE_LABEL[g] ?? g).join(" + ")];
  if (song.rhythm && song.rhythm !== "auto") parts.push(RHYTHM_LABEL[song.rhythm]?.label ?? song.rhythm);
  if (song.light) parts.push("Light");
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
  return n === 0 ? "original key" : `${n > 0 ? "+" : "−"}${Math.abs(n)} semitone${Math.abs(n) === 1 ? "" : "s"}`;
}

/** Default part from the profile's voice type. */
export function defaultChoice(song: Song, profile: VoiceProfile | null): SingChoice {
  if (!song.isDuet) return "solo";
  if (!profile) return "male";
  return ["bass", "baritone", "tenor"].includes(profile.voiceType) ? "male" : "female";
}

export function choiceExplainer(song: Song, choice: SingChoice): string {
  if (!song.isDuet || choice === "solo") return "You sing every line. The AI plays the backing track, with a quiet guide melody if you want one.";
  if (choice === "both") return "You sing every line, both parts. The AI keeps the band playing and shadows you with a soft guide.";
  const other = choice === "male" ? "female" : "male";
  return `You sing the ${partLabel[choice]} lines and the shared "Both" lines. The AI partner sings the ${partLabel[other]} lines in a ${other} voice.`;
}

export function songDuration(song: Song) {
  return formatMs(song.durationMs);
}

export function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  } catch {
    return iso.slice(0, 10);
  }
}

export function voiceTypeLabel(profile: VoiceProfile) {
  return VOICE_TYPE_RANGES[profile.voiceType].label;
}

export function scoreColor(score: number) {
  return score >= 80 ? c.success : score >= 60 ? c.warning : c.danger;
}
