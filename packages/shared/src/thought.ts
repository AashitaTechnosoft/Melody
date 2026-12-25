/**
 * What the app understood from a person's thought, before anything is written (POST /api/thought/read):
 * what they ask for, who speaks to whom, the feeling and the one thing they really want to say, and the
 * mood, style and tempo that suit it. The Create and Shayari screens pick their mood and style from it,
 * and the writers get it with the thought, so a song or a shayari says what the person means instead of
 * repeating their sentences.
 */
import type { ShayariStyle, ShayariTheme } from './shayari.ts';
import type { Genre, Mood } from './types.ts';

export const THOUGHT_ASKS = ['song', 'shayari', 'both'] as const;
export type ThoughtAsk = (typeof THOUGHT_ASKS)[number];

/** Whose voice the words are in, as far as the words tell (Hindi verbs often do: "main dikha dungi" is a woman). */
export const SPEAKER_GENDERS = ['male', 'female', 'unknown'] as const;
export type SpeakerGender = (typeof SPEAKER_GENDERS)[number];

export const THOUGHT_TEMPOS = ['slow', 'medium', 'fast'] as const;
export type ThoughtTempo = (typeof THOUGHT_TEMPOS)[number];

export interface ThoughtReading {
  asksFor: ThoughtAsk;
  /** The occasion, or '' when there is none ("first birthday party", "wedding next week"). */
  occasion: string;
  /** Who is speaking ("a daughter", "a husband"). */
  speaker: string;
  speakerGender: SpeakerGender;
  /** Who the words are for or about ("her late father"). */
  addressee: string;
  /** The feeling, in a few words ("grief, missing him, tender"). */
  feeling: string;
  /** The one thing they really want to say: the meaning under the facts, in one sentence. */
  heart: string;
  /** What their concrete details stand for ("his old slippers" → "the sound of him coming home"). */
  meanings: { detail: string; meaning: string }[];
  mood: Mood;
  genre: Genre;
  /** At most one style mixed in with `genre`; empty for most thoughts. */
  blend: Genre[];
  tempo: ThoughtTempo;
  theme: Exclude<ShayariTheme, 'auto'>;
  style: ShayariStyle;
  /** A few words for the screen, in the app's language: what the thought was understood as ("Missing papa · tender"). */
  summary: string;
}

/** POST /api/thought/read */
export interface ReadThoughtInput {
  thoughts: string;
  /** The app's language, for `summary`. */
  uiLanguage?: 'en' | 'hi';
}

export interface ReadThoughtResult {
  reading: ThoughtReading;
}

/** Bounds on a reading sent back with a suggest request (the client holds it between screens). */
export const THOUGHT_READING_LIMITS = { text: 300, meanings: 6 } as const;

/** The most of `AlreadyWritten` a suggest request takes: the newest ones. */
export const AVOID_MAX = 8;
