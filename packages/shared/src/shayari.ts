/**
 * Shayari: short Urdu/Hindi poetry written from a thought, then made into a picture (or a video with a
 * song) to save and share.
 *
 * The forms follow the classical ones:
 * - sher: 2 lines (misre), complete in itself; the second line lands the thought.
 * - qita / muktak: 4 lines on one thought, usually rhymed AABA.
 * - longer pieces: couplets that share one rhyme. In "ghazal style" every second line ends in the same
 *   rhyme word (qafiya) followed by the same refrain (radif), and the first couplet rhymes in both lines.
 * - a pen name (takhallus), when given, is woven into the last couplet (the maqta).
 */
import type { ThoughtReading } from './thought.ts';
import type { AlreadyWritten } from './types.ts';
import type { Language } from './types.ts';

export const SHAYARI_LENGTHS = [2, 4, 6, 8] as const;
export type ShayariLength = (typeof SHAYARI_LENGTHS)[number];

export const SHAYARI_THEMES = [
  'auto',
  'love',
  'heartbreak',
  'missing',
  'friendship',
  'life',
  'motivation',
  'mother',
  'spiritual',
  'nature',
  'attitude',
  'funny',
  'wishes',
] as const;
export type ShayariTheme = (typeof SHAYARI_THEMES)[number];

/** How the words sound: classical Urdu, everyday Hindustani, or today's conversational style. */
export const SHAYARI_STYLES = ['simple', 'classic', 'modern'] as const;
export type ShayariStyle = (typeof SHAYARI_STYLES)[number];

/** The language and the letters it is written in. "roman" is Hindi/Urdu in English letters. */
export const SHAYARI_LANGUAGES = ['hindi', 'urdu', 'roman', 'english'] as const;
export type ShayariLanguage = (typeof SHAYARI_LANGUAGES)[number];

const DEVANAGARI = /[\u0900-\u097F]/;
const ARABIC = /[\u0600-\u06FF]/;

/** The shayari's language: the lyrics' own letters, else English for an English song, else Hindi/Urdu in English letters. */
export function shayariLanguageFor(text: string, song: Language): ShayariLanguage {
  if (DEVANAGARI.test(text)) return 'hindi';
  if (ARABIC.test(text)) return 'urdu';
  return song === 'english' || song === 'spanish' || song === 'french' ? 'english' : 'roman';
}

export const SHAYARI_LIMITS = {
  thoughtsMin: 3,
  thoughtsMax: 1000,
  titleMax: 80,
  lineMax: 160,
  linesMax: 12,
  penNameMax: 30,
  /** A name to put into a take (SuggestShayariInput.change). */
  nameMax: 40,
  glossMax: 8,
  /** Special words or short phrases that carry the feeling, each copied from a line. */
  highlightsMax: 3,
  highlightMax: 60,
  /** The card design, as JSON. Photos stay on the device and are never part of it. */
  designBytesMax: 16 * 1024,
} as const;

export const SHAYARI_LENGTH_LABEL: Record<ShayariLength, { label: string; caption: string }> = {
  2: { label: '2 lines', caption: 'Sher' },
  4: { label: '4 lines', caption: 'Qita' },
  6: { label: '6 lines', caption: '3 couplets' },
  8: { label: '8 lines', caption: '4 couplets' },
};

export const SHAYARI_THEME_LABEL: Record<ShayariTheme, string> = {
  auto: 'From my thought',
  love: 'Ishq · Love',
  heartbreak: 'Dard · Heartbreak',
  missing: 'Yaad · Missing someone',
  friendship: 'Dosti · Friendship',
  life: 'Zindagi · Life',
  motivation: 'Hausla · Motivation',
  mother: 'Maa · Mother',
  spiritual: 'Rooh · Sufi',
  nature: 'Mausam · Rain & nature',
  attitude: 'Attitude',
  funny: 'Mazaak · Funny',
  wishes: 'Mubarak · Wishes',
};

export const SHAYARI_STYLE_LABEL: Record<ShayariStyle, { label: string; caption: string }> = {
  simple: { label: 'Simple', caption: 'everyday words' },
  classic: { label: 'Classic', caption: 'Urdu, Ghalib style' },
  modern: { label: 'Modern', caption: 'today, like a chat' },
};

export const SHAYARI_LANGUAGE_LABEL: Record<ShayariLanguage, { label: string; caption: string }> = {
  hindi: { label: 'Hindi', caption: 'देवनागरी' },
  urdu: { label: 'Urdu', caption: 'اردو' },
  roman: { label: 'Roman', caption: 'Hindi in English letters' },
  english: { label: 'English', caption: 'English' },
};

/** A hard word and what it means, shown under the shayari. */
export interface ShayariGloss {
  word: string;
  meaning: string;
}

/** The words of one shayari. */
export interface ShayariText {
  title: string;
  lines: string[];
  glossary: ShayariGloss[];
  /**
   * 1–3 special words or short phrases that carry the feeling (the AI picks them), each copied
   * exactly from one of the lines, e.g. to set them apart on the card. Missing: none.
   */
  highlights?: string[];
}

/** What can be asked of a take that is already written: more feeling, fewer lines, or a name in it. */
export const SHAYARI_CHANGES = ['emotional', 'shorter', 'name'] as const;
export type ShayariChange = (typeof SHAYARI_CHANGES)[number];

/** The next shorter length, or null when it is already the shortest. */
export const shorterLength = (lines: number): ShayariLength | null => [...SHAYARI_LENGTHS].reverse().find((n) => n < lines) ?? null;

/** POST /api/shayari/suggest */
export interface SuggestShayariInput {
  thoughts: string;
  lines: ShayariLength;
  theme: ShayariTheme;
  style: ShayariStyle;
  language: ShayariLanguage;
  /** Couplets share a rhyme (qafiya) and a refrain (radif). Only for 4 lines and more. */
  ghazal: boolean;
  /** Woven into the last couplet, as poets do with their takhallus. Empty: none. */
  penName: string;
  /** How many different takes, 1–4 (1 if left out). */
  count?: number;
  /** What the person already has from this thought, newest last. Not used with `change`. */
  avoid?: AlreadyWritten[];
  /** The person's photos (POST /api/photos): what the AI saw in them is added to the thoughts. */
  photoIds?: string[];
  /** What the thought was understood as (POST /api/thought/read), so the shayari says what the person means. */
  reading?: ThoughtReading;
  /** A take to write again with one change (`lines` is the length to write now); left out for new takes. */
  change?: { how: ShayariChange; title: string; lines: string[]; /** For 'name'. */ name?: string };
}

export interface SuggestShayariResult {
  suggestions: ShayariText[];
  /** This suggestion in the history (GET /api/history); null for the old shared guest account. */
  generationId: string | null;
}

/** A draft is still being written; a final one is done. */
export type ShayariStatus = 'draft' | 'final';

/** A saved shayari (PUT /api/shayari/:id). */
export interface Shayari extends ShayariText {
  id: string;
  thoughts: string;
  theme: ShayariTheme;
  style: ShayariStyle;
  language: ShayariLanguage;
  ghazal: boolean;
  penName: string;
  /** How the card looks. The web app's own shape; the server only keeps it. */
  design: Record<string, unknown>;
  /** A SongMate song that plays with it, if any. */
  songId: string | null;
  /** Stored before 'status' existed: 'final'. */
  status: ShayariStatus;
  /** Archived ones are left out of GET /api/shayari unless asked for. */
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * PUT /api/shayari/:id. Left out, `status` and `archived` keep what is stored (a new one: 'final',
 * not archived) and `highlights` is none.
 */
export type SaveShayariInput = Omit<Shayari, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'archived'> & Partial<Pick<Shayari, 'status' | 'archived'>>;

/** GET /api/songs and GET /api/shayari `?archived=`: left out, archived ones are left out. */
export type ArchivedFilter = 'exclude' | 'include' | 'only';

/** Whether the language is written right to left. */
export const isRtl = (language: ShayariLanguage) => language === 'urdu';

/** The shayari as plain text, for copying and messages. */
export function shayariAsText(s: Pick<ShayariText, 'title' | 'lines'> & { penName?: string }, withTitle = false): string {
  const couplets: string[] = [];
  for (let i = 0; i < s.lines.length; i += 2) couplets.push(s.lines.slice(i, i + 2).join('\n'));
  const body = couplets.join('\n\n');
  const head = withTitle && s.title.trim() ? `${s.title.trim()}\n\n` : '';
  const sign = s.penName?.trim() ? `\n\n— ${s.penName.trim()}` : '';
  return `${head}${body}${sign}`;
}
