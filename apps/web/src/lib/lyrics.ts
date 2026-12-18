/** Lyrics the user picks, edits or types in the Create flow (port of apps/mobile/lib/state/create_song_form.dart). */
import { lyricsChars, PASTE_LIMITS, STYLE_TEXT_MAX, type LyricDraftLine, type SongLyrics } from "@songmate/shared";
import { tr } from "@/lib/words";

/**
 * Limits from the API's SongLyricsSchema / CreateSongInputSchema. The idea box takes `boxMax` so pasted
 * lyrics fit; a thought is at most `thoughtsMax`, and a song at most `linesMax` lines and `charsMax`
 * characters (a 5–8 minute song, within what ACE-Step sings).
 */
export const LIMITS = {
  titleMax: PASTE_LIMITS.titleMax,
  lineMax: PASTE_LIMITS.lineMax,
  linesMax: PASTE_LIMITS.linesMax,
  charsMax: PASTE_LIMITS.charsMax,
  boxMax: PASTE_LIMITS.boxMax,
  thoughtsMin: 3,
  thoughtsMax: PASTE_LIMITS.thoughtMax,
  instrumentsMax: 8,
  /** The style in the person's own words. */
  styleMax: STYLE_TEXT_MAX,
} as const;

/** 3600 → "3,600". */
export const count = (n: number) => n.toLocaleString("en-US");

/** Ready to send: trimmed, empty lines dropped, within limits. Solo lines are all `both`, as the AI writes them. */
export function cleanLyrics(lyrics: SongLyrics, isDuet: boolean): SongLyrics {
  const lines: LyricDraftLine[] = [];
  for (const l of lyrics.lines) {
    const text = l.text.trim().replace(/\s+/g, " ").slice(0, LIMITS.lineMax);
    if (text) lines.push({ section: l.section, text, part: isDuet ? l.part : "both", ...(l.spoken && { spoken: true }) });
  }
  return { title: lyrics.title.trim().slice(0, LIMITS.titleMax), lines: lines.slice(0, LIMITS.linesMax) };
}

/** `thoughts` is required even with own lyrics: the thought, else the title (plus the first line when it is very short). */
export function thoughtsFor(thoughts: string, lyrics: SongLyrics): string {
  const t = thoughts.trim();
  if (t.length >= LIMITS.thoughtsMin) return t.slice(0, LIMITS.thoughtsMax);
  const title = lyrics.title.trim();
  if (title.length >= LIMITS.thoughtsMin) return title;
  return [title, lyrics.lines[0]?.text.trim() ?? ""].filter(Boolean).join(": ").slice(0, LIMITS.thoughtsMax);
}

/** Why `lyrics` can't be used yet, or null when they're fine. */
export function lyricsProblem(lyrics: SongLyrics | null): string | null {
  if (!lyrics) return tr("makeLib", "lyricsPickFirst");
  if (!lyrics.title.trim()) return tr("makeLib", "lyricsNeedTitle");
  if (!lyrics.lines.some((l) => l.text.trim())) return tr("makeLib", "lyricsNeedLine");
  const chars = lyricsChars(lyrics);
  if (chars > LIMITS.charsMax) return tr("makeLib", "lyricsTooLong", { count: count(chars), max: count(LIMITS.charsMax) });
  return null;
}
