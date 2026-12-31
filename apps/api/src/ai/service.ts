import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { GENRES, MOODS, PHOTO_LIMITS, SHAYARI_STYLES, SHAYARI_THEMES, SPEAKER_GENDERS, THOUGHT_ASKS, THOUGHT_READING_LIMITS, THOUGHT_TEMPOS } from '../shared.ts';
import { DEDICATION_INPUT_LIMITS, DEDICATION_LIMITS, DEDICATION_OCCASIONS, LANGUAGES, occasionGreeting, TRIBUTE_LINES } from '../shared.ts';
import type { AlreadyWritten, CreateSongInput, DedicationPerson, Exercise, PersonReading, WriteFromPhotosInput, LyricLine, Part, SectionKind, ShayariText, Song, SongLyrics, SuggestLyricsInput, SuggestShayariInput, Take, TakeScore, ThoughtReading, Tribute, VoiceKind, VoiceProfile } from '../shared.ts';
import { HttpError } from '../errors.ts';
import { PartSchema, SectionKindSchema } from '../schemas.ts';
import { notesFor, rulePlan } from '../coach.ts';
import { callStructured, type CallImage, type StructuredCall } from './claude.ts';
import * as P from './prompts.ts';
import type { PhotoNotes, TrickySpotInfo } from './prompts.ts';

export type { CallImage } from './claude.ts';
export type { PhotoNotes } from './prompts.ts';

export interface RawLine {
  section: SectionKind;
  text: string;
  part: Part;
}

export interface LyricsDraft {
  title: string;
  /** Null = let the server pick from the voice profile. */
  key: string | null;
  lines: RawLine[];
}

export type AiProvider = 'anthropic' | 'openai';

/** What a song from search's details say about who sings it (AiService.whoSings). */
export interface SongVoicesGuess {
  kind: VoiceKind;
  singers: { name: string; gender: 'male' | 'female' }[];
}

/** The details of a song from search that whoSings reads. */
export interface WhoSingsInput {
  /** Cleaned-up song title. */
  title: string;
  /** The video title as found. */
  originalTitle: string;
  channel: string;
  description?: string;
}

/** A duet's lines for AiService.duetLines: the details say a man and a woman sing it, the pitch couldn't split them. */
export interface DuetLinesInput {
  title: string;
  singers: SongVoicesGuess['singers'];
  /** Each line's words, in order. */
  lines: string[];
}

/** Provider-neutral structured-output call (Claude in claude.ts, OpenAI in openai.ts). */
export type StructuredCaller = <S extends z.ZodType>(call: StructuredCall<S>) => Promise<z.infer<S>>;

export interface AiService {
  /** `mock` is the test double in test/mock-ai.ts. */
  readonly mode: 'off' | 'live' | 'mock';
  /** `photoNotes`: what the person's photos show (describePhoto), added by the server. */
  writeSong(input: CreateSongInput & PhotoNotes, profile?: VoiceProfile): Promise<LyricsDraft>;
  /** What a thought is about, how it feels and the mood and style that suit it, for POST /api/thought/read. */
  readThought(thoughts: string, uiLanguage: 'en' | 'hi'): Promise<ThoughtReading>;
  /** `input.count` (2–5) different lyric takes on the user's thought, for POST /api/songs/suggest. */
  suggestLyrics(input: SuggestLyricsInput & PhotoNotes & { count: number }): Promise<SongLyrics[]>;
  /** `input.count` (1–4) different shayari on the user's thought, each exactly `input.lines` lines, for POST /api/shayari/suggest. */
  suggestShayari(input: SuggestShayariInput & PhotoNotes & { count: number }): Promise<ShayariText[]>;
  /** `input.count` different tributes (spoken shayari) for one person, for POST /api/dedications/:id/tribute. */
  writeTribute(input: { person: DedicationPerson; count: number } & PhotoNotes): Promise<Tribute[]>;
  /**
   * For a "For someone" video: which photo (from 0) each pair of lines is about, going by what the photos
   * show (their descriptions); -1 for a pair it gave none. Null without an AI, or when it can't say. Never throws.
   */
  matchPhotos(input: { photos: string[]; pairs: string[] }): Promise<number[] | null>;
  /** Who a dedication is for, read from what was written about them, for POST /api/dedications/read. */
  readPerson(details: string): Promise<PersonReading>;
  /**
   * One short line on what a photo shows, for the lyric writer, and the year it was most likely taken, to put
   * someone's photos in the order of their life (POST /api/photos). Null without an AI, or when it can't say. Never throws.
   */
  describePhoto(image: CallImage): Promise<PhotoLook | null>;
  /** The idea for a song or a shayari from the person's photos, for the idea box (POST /api/photos/write); '' when they show nothing usable. */
  writeFromPhotos(input: WriteFromPhotosAiInput): Promise<string>;
  /** `input.count` pictures for a song's video, designed from its lyrics, in the song's order (POST /api/songs/:id/pictures). */
  designScenes(input: DesignScenesInput): Promise<SceneDesign[]>;
  /** New lines for the first block of `section` in the song. */
  rewriteSection(song: Song, section: SectionKind, instruction?: string): Promise<Omit<RawLine, 'section'>[]>;
  /** Personalised tips for a take, or null to keep the rule-based tips from scoreTake. */
  takeTips(song: Song, take: { choice: Take['choice']; transpose: number }, score: TakeScore, profile?: VoiceProfile): Promise<string[] | null>;
  dailyPlan(profile: VoiceProfile, takes: Take[], spots: TrickySpotInfo[], songs: Map<string, Song>): Promise<Exercise[]>;
  /** Who sings a song from search, from its video's details; null when unsure (or without an AI). Never throws. */
  whoSings(input: WhoSingsInput): Promise<SongVoicesGuess | null>;
  /** Whose each line of a duet is (one part per line), from its words and what the AI knows of the song; null when unsure. */
  duetLines(input: DuetLinesInput): Promise<Part[] | null>;
  /** The person's own lyrics in lines and sections, their words kept (POST /api/lyrics/tidy checks that). */
  tidyLyrics(input: TidyLyricsInput): Promise<SongLyrics>;
}

export interface WriteFromPhotosAiInput {
  images: CallImage[];
  what: 'song' | 'shayari';
  /** What the person already wrote: the answer then only adds to it. */
  text?: string;
  /** The language to write in; absent, English for an empty box, or the language of `text`. */
  language?: WriteFromPhotosInput['language'];
  /** Rewrite all of `text` in `language` instead of adding to it. */
  rewrite?: boolean;
}

export const SCENE_MOTIFS = ['moon', 'sun', 'stars', 'rain', 'sea', 'hills', 'city', 'petals', 'lanterns', 'candles', 'clouds', 'road'] as const;

/** One picture for a song's video, as the AI designs it. */
export interface SceneDesign {
  label: string;
  caption: string;
  imagePrompt: string;
  /** Three #rrggbb colours, top to bottom. */
  sky: string[];
  glow: string;
  time: 'dawn' | 'day' | 'dusk' | 'night';
  motif: (typeof SCENE_MOTIFS)[number];
}

export interface DesignScenesInput {
  title: string;
  mood: string;
  genre: string;
  lines: { section: string; text: string }[];
  count: number;
}

export interface TidyLyricsInput {
  text: string;
  isDuet: boolean;
}

// ---------------- off (no AI key) ----------------

/** Lyrics are only ever written by the AI from the user's thoughts; without one, say so. */
function aiNotConfigured(): HttpError {
  return new HttpError(503, 'ai_not_configured', 'Song writing is not set up on this server yet: it needs an AI key. Your idea is safe; you can also write your own lyrics.');
}

/** No AI key: lyric calls fail with a clear error, coaching uses its rules (computed from the singer's own data). */
export class OffAi implements AiService {
  readonly mode = 'off' as const;

  async readThought(): Promise<ThoughtReading> {
    throw aiNotConfigured();
  }

  async writeSong(): Promise<LyricsDraft> {
    throw aiNotConfigured();
  }

  async suggestLyrics(): Promise<SongLyrics[]> {
    throw aiNotConfigured();
  }

  async suggestShayari(): Promise<ShayariText[]> {
    throw new HttpError(503, 'ai_not_configured', 'Writing shayari is not set up on this server yet: it needs an AI key. You can still write your own.');
  }

  async writeTribute(): Promise<Tribute[]> {
    throw new HttpError(503, 'ai_not_configured', 'Writing a shayari is not set up on this server yet: it needs an AI key. You can still write your own.');
  }

  async matchPhotos(): Promise<number[] | null> {
    return null;
  }

  /** The app then reads the words itself (readPersonWords). */
  async readPerson(): Promise<PersonReading> {
    throw aiNotConfigured();
  }

  async rewriteSection(): Promise<Omit<RawLine, 'section'>[]> {
    throw aiNotConfigured();
  }

  async takeTips(): Promise<string[] | null> {
    return null;
  }

  async dailyPlan(profile: VoiceProfile, takes: Take[], spots: TrickySpotInfo[], songs: Map<string, Song>): Promise<Exercise[]> {
    return rulePlan(profile, takes, spots, songs);
  }

  async whoSings(): Promise<SongVoicesGuess | null> {
    return null;
  }

  async duetLines(): Promise<Part[] | null> {
    return null;
  }

  async tidyLyrics(): Promise<SongLyrics> {
    throw aiNotConfigured();
  }

  async describePhoto(): Promise<PhotoLook | null> {
    return null;
  }

  async writeFromPhotos(): Promise<string> {
    throw new HttpError(503, 'ai_not_configured', 'Writing from photos is not set up on this server yet: it needs an AI key. You can still describe them yourself.');
  }

  async designScenes(): Promise<SceneDesign[]> {
    throw new HttpError(503, 'ai_not_configured', 'Making pictures from the lyrics is not set up on this server yet: it needs an AI key. You can add your own photos instead.');
  }
}

// ---------------- live (Claude or OpenAI) ----------------

const ReadingSchema = z.object({
  asksFor: z.enum(THOUGHT_ASKS),
  occasion: z.string().describe("A few words; '' when there is none."),
  speaker: z.string(),
  speakerGender: z.enum(SPEAKER_GENDERS),
  addressee: z.string(),
  feeling: z.string().describe('2–6 words.'),
  heart: z.string().describe('One sentence: what they really want to say.'),
  meanings: z.array(z.object({ detail: z.string().describe('Their words for the detail.'), meaning: z.string() })).describe('Up to 6.'),
  mood: z.enum(MOODS),
  genre: z.enum(GENRES),
  blend: z.array(z.enum(GENRES)).describe('At most one; usually empty.'),
  tempo: z.enum(THOUGHT_TEMPOS),
  theme: z.enum(SHAYARI_THEMES.filter((t) => t !== 'auto') as [Exclude<(typeof SHAYARI_THEMES)[number], 'auto'>, ...Exclude<(typeof SHAYARI_THEMES)[number], 'auto'>[]]),
  style: z.enum(SHAYARI_STYLES),
  summary: z.string().describe('2–6 words, in the UI language.'),
});

/** A reading as the model gave it, trimmed to the bounds the suggest requests accept back (ThoughtReadingSchema). */
export function cleanReading(r: z.infer<typeof ReadingSchema>): ThoughtReading {
  const t = (x: string) => x.replace(/\s+/g, ' ').trim().slice(0, THOUGHT_READING_LIMITS.text);
  return {
    ...r,
    occasion: t(r.occasion),
    speaker: t(r.speaker),
    addressee: t(r.addressee),
    feeling: t(r.feeling),
    heart: t(r.heart),
    meanings: r.meanings.map((m) => ({ detail: t(m.detail), meaning: t(m.meaning) })).filter((m) => m.detail && m.meaning).slice(0, THOUGHT_READING_LIMITS.meanings),
    blend: r.blend.filter((g) => g !== r.genre).slice(0, 1),
    summary: t(r.summary),
  };
}

const LyricsSchema = z.object({
  title: z.string().describe('Short song title, max 5 words.'),
  key: z.string().describe('Suggested key, e.g. "G major" or "F# minor".'),
  lines: z.array(z.object({ section: SectionKindSchema, part: PartSchema, text: z.string() })),
});

// No array min/max here: structured outputs only enforce minItems 0/1, so the count is checked after parsing.
const SuggestionsSchema = z.object({
  suggestions: z.array(
    z.object({
      angle: z.string().describe('A few words naming the angle this take uses.'),
      title: z.string().describe('Short song title, max 5 words. Different from every other take.'),
      lines: z.array(z.object({ section: SectionKindSchema, part: PartSchema, text: z.string() })),
    }),
  ),
});

/** Comparison key: lowercase letters/digits only. Vowel signs count, or "दिल" and "दल" would be the same. */
function norm(t: string): string {
  return t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
}

// The line count is checked after parsing, as for SuggestionsSchema.
const ShayariSchema = z.object({
  shayaris: z.array(
    z.object({
      angle: z.string().describe('A few words naming the angle this take uses.'),
      title: z.string().describe('1–4 words, in the language and script of the shayari. Different from every other take.'),
      lines: z.array(z.string()).describe('Exactly the requested number of lines, one line per entry.'),
      glossary: z.array(z.object({ word: z.string(), meaning: z.string() })).describe('Hard words in this take and their simple meaning; may be empty.'),
      highlights: z
        .array(z.string())
        .describe('1–3 words or short phrases that carry the feeling of this take, each copied exactly (same letters and spelling) from one of its lines.'),
    }),
  ),
});

const ProofreadSchema = z.object({
  corrections: z.array(z.object({ n: z.number().int().describe("The line's number."), text: z.string().describe('The whole line, corrected, without its number.') })).describe('Only the lines that were wrong; usually few or none.'),
});

/** The longest the person waits for proofreading; after it the lines are shown as written. */
const PROOFREAD_MS = 15_000;

const MatchSchema = z.object({
  shots: z
    .array(
      z.object({
        pair: z.number().int().describe('The number of the entry in <pairs>.'),
        photo: z.number().int().describe('The number of the photo to show for it (1 is the first).'),
      }),
    )
    .describe('One for every entry in <pairs>, in order.'),
});

const TributeSchema = z.object({
  tributes: z.array(
    z.object({
      angle: z.string().describe('A few words naming the angle this take uses.'),
      headline: z.string().describe('The title for the whole video: the greeting and the name, at most 40 characters.'),
      opening: z.array(z.string()).describe('Exactly 6 short lines spoken before the song, one line per entry, the last being the greeting with the name.'),
      closing: z.array(z.string()).describe('Exactly 2 short lines spoken after the song, one line per entry, ending with the greeting.'),
    }),
  ),
});

const PersonSchema = z.object({
  name: z.string().describe("The name of the person it is for, as written; '' when the words give none."),
  relation: z.string().describe("Who they are to the writer, in the writer's words; '' when not said."),
  occasion: z.enum(DEDICATION_OCCASIONS).nullable(),
  from: z.string().describe("The writer's own name; '' when not given."),
  language: z.enum(LANGUAGES).nullable(),
});

/** A person as the model read them, cut to the form's limits. A name the words don't hold is left out. */
export function cleanPerson(r: z.infer<typeof PersonSchema>, details: string): PersonReading {
  const one = (t: string, max: number) => t.replace(/\s+/g, ' ').trim().slice(0, max).trim();
  const said = details.toLowerCase();
  // Made up, or spelled in other letters than theirs: better asked for than filled in wrong.
  const held = (name: string) => (name.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []).every((word) => said.includes(word));
  const relation = one(r.relation, DEDICATION_INPUT_LIMITS.relation);
  let name = one(r.name, DEDICATION_INPUT_LIMITS.name);
  if (!held(name) || name.toLowerCase() === relation.toLowerCase()) name = '';
  const from = one(r.from, DEDICATION_INPUT_LIMITS.from);
  return { name, relation, occasion: r.occasion, from: held(from) && from !== name ? from : '', language: r.language };
}

const SectionSchema = z.object({
  lines: z.array(z.object({ part: PartSchema, text: z.string() })),
});

const TipsSchema = z.object({ tips: z.array(z.string()).describe('2 or 3 tips, most important first.') });

const PlanSchema = z.object({
  exercises: z.array(
    z.object({
      kind: z.enum(['warmup', 'range', 'pitch', 'breath', 'tricky-spot']),
      title: z.string(),
      description: z.string(),
      minutes: z.number().int(),
      songId: z.string().nullable().describe('Only for tricky-spot; copied from the list.'),
      lineId: z.string().nullable().describe('Only for tricky-spot; copied from the list.'),
    }),
  ),
});

const WhoSingsSchema = z.object({
  kind: z.enum(['male', 'female', 'duet', 'unknown']),
  singers: z.array(z.object({ name: z.string(), gender: z.enum(['male', 'female']) })).describe('The lead singers of this recording; empty when unknown.'),
});

const DuetLinesSchema = z.object({
  lines: z.array(z.object({ n: z.number().int().describe("The line's number."), part: z.enum(['male', 'female', 'both', 'unknown']) })).describe('One entry per numbered line, in order.'),
});

const TidySchema = z.object({
  title: z.string().describe('A few words from the lyrics, usually the hook.'),
  lines: z.array(
    z.object({
      section: SectionKindSchema,
      part: PartSchema,
      text: z.string().describe("One sung line, in the person's own words."),
      spoken: z.boolean().describe('Said, not sung: a line under a header like "Spoken Intro" or "Narration".'),
    }),
  ),
});

const PhotoIdeaSchema = z.object({ text: z.string().describe('The idea, or what the photos add to the person\'s words; empty only when every image is blank or unreadable.') });

const ScenesSchema = z.object({
  scenes: z.array(
    z.object({
      label: z.string(),
      caption: z.string(),
      imagePrompt: z.string(),
      sky: z.array(z.string()).describe('Exactly three #rrggbb colours, top to bottom.'),
      glow: z.string().describe('#rrggbb'),
      time: z.enum(['dawn', 'day', 'dusk', 'night']),
      motif: z.enum(SCENE_MOTIFS),
    }),
  ),
});

const PhotoSchema = z.object({
  description: z.string().describe('One short line, under 25 words; empty when nothing in the photo is usable.'),
  takenYear: z.number().int().nullable().describe('The year the picture was most likely taken (of the original, for a photo of a print); null when nothing in it tells.'),
});

/** What the AI saw in a photo (describePhoto). */
export interface PhotoLook {
  /** '' when nothing in it is usable. */
  description: string;
  /** Its guess at the year the picture was taken; null when nothing tells. */
  takenYear: number | null;
}

/** The longest box a rewrite into another language gives back (what POST /api/photos/write takes). */
export const REWRITE_MAX = 4000;

/** An idea written from photos: no wrapping quotes, at most `max` characters (cut after a sentence when it can be). One paragraph, except a rewrite keeps its lines. */
export function cleanIdea(t: string, max: number = PHOTO_LIMITS.ideaMax): string {
  const lines = max > PHOTO_LIMITS.ideaMax;
  const one = (lines ? t.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n') : t.replace(/\s+/g, ' ')).trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('। '));
  return (end > max / 2 ? cut.slice(0, end + 1) : cut).trim();
}

const KEY_RE = /^([A-G](?:#|b)?) (major|minor)$/;

/** One line, with scholarly marks taken off Latin letters ("muṛā" → "mura"): nobody types Hindi that way. "é" and "ñ" stay. */
function cleanText(t: string): string {
  const plain = t.replace(/[\u0100-\u024f\u1e00-\u1eff]/g, (c) => c.normalize('NFD').replace(/[\u0304\u0307\u0323]/g, '').normalize('NFC'));
  return plain.replace(/\s+/g, ' ').trim().slice(0, 200);
}

export class LiveAi implements AiService {
  readonly mode = 'live' as const;
  readonly provider: AiProvider;
  private call: StructuredCaller;

  /** Pass an Anthropic client (Claude) or any StructuredCaller, e.g. `openAiCaller(...)`. */
  constructor(clientOrCaller: Anthropic | StructuredCaller, provider?: AiProvider) {
    if (clientOrCaller instanceof Anthropic) {
      const client = clientOrCaller;
      this.call = (c) => callStructured(client, c);
      this.provider = 'anthropic';
    } else {
      this.call = clientOrCaller;
      this.provider = provider ?? 'openai';
    }
  }

  async readThought(thoughts: string, uiLanguage: 'en' | 'hi'): Promise<ThoughtReading> {
    const out = await this.call({
      label: 'read',
      system: P.READ_SYSTEM,
      user: P.readUserPrompt(thoughts, uiLanguage),
      schema: ReadingSchema,
      // Fast and low: the person waits on it before picking a style (about 3 s on gpt-6-luna, 5–9 s on gpt-5.4).
      effort: 'low',
      fast: true,
      maxTokens: 4000,
    });
    return cleanReading(out);
  }

  async readPerson(details: string): Promise<PersonReading> {
    const out = await this.call({
      label: 'person',
      system: P.PERSON_SYSTEM,
      user: P.personUserPrompt(details),
      schema: PersonSchema,
      // Fast and low, as for a thought: the form fills while the person is still on it.
      effort: 'low',
      fast: true,
      maxTokens: 2000,
    });
    return cleanPerson(out, details);
  }

  async writeSong(input: CreateSongInput & PhotoNotes, profile?: VoiceProfile): Promise<LyricsDraft> {
    const out = await this.call({
      label: 'draft',
      system: P.LYRICS_SYSTEM,
      user: P.lyricsUserPrompt(input, profile),
      schema: LyricsSchema,
      effort: 'medium',
    });
    const lines = out.lines
      .map((l) => ({ section: l.section, part: input.isDuet ? l.part : ('both' as const), text: cleanText(l.text) }))
      .filter((l) => l.text.length > 0)
      .slice(0, 40);
    if (lines.length < 4) throw new HttpError(502, 'ai_bad_output', 'The AI returned too few lyric lines. Please try again.');
    return { title: cleanText(out.title).slice(0, 80) || 'Untitled Song', key: KEY_RE.test(out.key.trim()) ? out.key.trim() : null, lines };
  }

  async suggestLyrics(input: SuggestLyricsInput & PhotoNotes & { count: number }): Promise<SongLyrics[]> {
    const out = await this.call({
      label: 'suggest',
      system: P.SUGGEST_SYSTEM,
      user: P.suggestUserPrompt(input),
      schema: SuggestionsSchema,
      // Low, not medium: 2 songs in ~16 s instead of 30–55 s (gpt-5.4, Dec 2026). The proofreading below catches the slips.
      effort: 'low',
      // Under the SDK's non-streaming limit (~21k); 5 short songs plus thinking fit easily.
      maxTokens: 20000,
    });
    const seen = writtenKeys(input.avoid);
    const takes: SongLyrics[] = [];
    for (const s of out.suggestions) {
      const lines = s.lines
        .map((l) => ({ section: l.section, part: input.isDuet ? l.part : ('both' as const), text: cleanText(l.text) }))
        .filter((l) => l.text.length > 0)
        .slice(0, 40);
      if (lines.length < 4) continue;
      const title = cleanText(s.title).slice(0, 80) || 'Untitled Song';
      // Drop near-duplicates: same title or same opening line as an earlier take.
      const keys = [norm(title), norm(lines[0].text)];
      if (keys.some((k) => seen.has(k))) continue;
      keys.forEach((k) => seen.add(k));
      takes.push({ title, lines });
      if (takes.length === input.count) break;
    }
    if (takes.length < input.count) {
      throw new HttpError(502, 'ai_bad_output', `The AI returned only ${takes.length} of ${input.count} lyric ideas. Please try again.`);
    }
    if (input.language === 'english') return takes;
    // Each line once: a chorus that comes back is corrected everywhere.
    const label = (l: SongLyrics['lines'][number]) => (input.isDuet ? `(${l.part}) ${l.text}` : l.text);
    return Promise.all(
      takes.map(async (t) => {
        const unique = t.lines.filter((l, i) => t.lines.findIndex((o) => label(o) === label(l)) === i);
        const fixed = await this.proofread({ ...input, lines: unique.map((l) => l.text), shown: unique.map(label) });
        const byLine = new Map(unique.map((l, i) => [label(l), fixed[i]]));
        return { ...t, lines: t.lines.map((l) => ({ ...l, text: byLine.get(label(l)) ?? l.text })) };
      }),
    );
  }

  async suggestShayari(input: SuggestShayariInput & PhotoNotes & { count: number }): Promise<ShayariText[]> {
    const out = await this.call({
      label: 'shayari',
      system: P.SHAYARI_SYSTEM,
      user: P.shayariUserPrompt(input),
      schema: ShayariSchema,
      // Low, not medium: same quality in tests, ~15–20 s instead of ~55–80 s for 2 takes (gpt-5.4, Dec 2026).
      effort: 'low',
      maxTokens: 12000,
    });
    const takes = pickShayari(out.shayaris, input.change ? { ...input, avoid: undefined } : input);
    if (input.language === 'english') return takes;
    const fixed = await Promise.all(takes.map(async (t) => ({ ...t, lines: await this.proofread({ ...input, lines: t.lines }) })));
    // Again, so the glossary and highlights are still words of the corrected lines.
    return pickShayari(fixed, { lines: input.lines, count: takes.length });
  }

  /**
   * The lines with wrong gender, grammar or made-up words corrected, in the same order. A help, never a gate:
   * when it fails or takes too long, the lines stay as they were. `shown` is how the lines are shown to it.
   */
  private async proofread(input: { thoughts: string; reading?: ThoughtReading; isDuet?: boolean; lines: string[]; shown?: string[] }): Promise<string[]> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const out = await Promise.race([
        this.call({ label: 'proofread', system: P.PROOFREAD_SYSTEM, user: P.proofreadUserPrompt({ ...input, lines: input.shown ?? input.lines }), schema: ProofreadSchema, effort: 'low', maxTokens: 4000 }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('took too long')), PROOFREAD_MS);
        }),
      ]);
      return applyFixes(input.lines, out.corrections);
    } catch (err) {
      console.warn('[ai] proofread:', err instanceof Error ? err.message : err);
      return input.lines;
    } finally {
      clearTimeout(timer);
    }
  }

  async writeTribute(input: { person: DedicationPerson; count: number } & PhotoNotes): Promise<Tribute[]> {
    const out = await this.call({
      label: 'tribute',
      system: P.TRIBUTE_SYSTEM,
      user: P.tributeUserPrompt(input),
      schema: TributeSchema,
      effort: 'low',
      maxTokens: 8000,
    });
    return pickTribute(out.tributes, input);
  }

  async matchPhotos(input: { photos: string[]; pairs: string[] }): Promise<number[] | null> {
    // Nothing is known about any photo: they take turns.
    if (!input.pairs.length || !input.photos.some((p) => p.trim())) return null;
    try {
      const out = await this.call({ label: 'match', system: P.MATCH_SYSTEM, user: P.matchUserPrompt(input), schema: MatchSchema, effort: 'low', fast: true, maxTokens: 4000 });
      // Each is placed by its pair's number, so a short answer only leaves the pairs it skipped to their turn.
      const picks = Array<number>(input.pairs.length).fill(-1);
      for (const s of out.shots) if (s.pair >= 1 && s.pair <= picks.length) picks[s.pair - 1] = s.photo - 1;
      return picks;
    } catch (err) {
      console.warn('[ai] match:', err instanceof Error ? err.message : err);
      return null;
    }
  }

  async rewriteSection(song: Song, section: SectionKind, instruction?: string): Promise<Omit<RawLine, 'section'>[]> {
    const out = await this.call({
      label: 'regenerate-section',
      system: P.SECTION_SYSTEM,
      user: P.sectionUserPrompt(song, section, instruction),
      schema: SectionSchema,
      effort: 'medium',
    });
    const lines = out.lines
      .map((l) => ({ part: song.isDuet ? l.part : ('both' as const), text: cleanText(l.text) }))
      .filter((l) => l.text.length > 0)
      .slice(0, 8);
    if (lines.length === 0) throw new HttpError(502, 'ai_bad_output', 'The AI returned an empty section. Please try again.');
    return lines;
  }

  async takeTips(song: Song, take: { choice: Take['choice']; transpose: number }, score: TakeScore, profile?: VoiceProfile): Promise<string[] | null> {
    const out = await this.call({
      label: 'take-tips',
      system: P.COACH_TIPS_SYSTEM,
      user: P.coachTipsUserPrompt(song, take, score, profile),
      schema: TipsSchema,
      effort: 'low',
      maxTokens: 4000,
    });
    const tips = out.tips.map(cleanText).filter(Boolean).slice(0, 3);
    return tips.length ? tips : null;
  }

  async dailyPlan(profile: VoiceProfile, takes: Take[], spots: TrickySpotInfo[], songs: Map<string, Song>): Promise<Exercise[]> {
    const out = await this.call({
      label: 'coach-plan',
      system: P.DAILY_PLAN_SYSTEM,
      user: P.dailyPlanUserPrompt(profile, takes, spots),
      schema: PlanSchema,
      effort: 'medium',
      maxTokens: 8000,
    });
    const allowed = new Map(spots.map((s) => [s.lineId, s]));
    const plan: Exercise[] = [];
    for (const e of out.exercises.slice(0, 8)) {
      const base = { id: `ex-${crypto.randomUUID().slice(0, 8)}`, title: cleanText(e.title).slice(0, 80), description: cleanText(e.description), minutes: Math.max(1, Math.min(15, e.minutes)) };
      if (e.kind === 'tricky-spot') {
        const spot = e.lineId ? allowed.get(e.lineId) : undefined;
        if (!spot) continue; // the model referenced a line we didn't give it
        plan.push({ ...base, kind: 'tricky-spot', songId: spot.songId, lineId: spot.lineId, notes: notesFor('tricky-spot', profile, songs.get(spot.songId), spot.lineId) });
      } else {
        plan.push({ ...base, kind: e.kind, notes: notesFor(e.kind, profile) });
      }
    }
    if (plan.length === 0) throw new HttpError(502, 'ai_bad_output', 'The AI returned an empty plan. Please try again.');
    return plan;
  }

  async whoSings(input: WhoSingsInput): Promise<SongVoicesGuess | null> {
    try {
      const out = await this.call({ label: 'who-sings', system: P.WHO_SINGS_SYSTEM, user: P.whoSingsUserPrompt(input), schema: WhoSingsSchema, effort: 'low', maxTokens: 2000 });
      return cleanVoicesGuess(out);
    } catch (err) {
      console.warn('[ai] who-sings:', err instanceof Error ? err.message : err);
      return null;
    }
  }

  async duetLines(input: DuetLinesInput): Promise<Part[] | null> {
    try {
      const out = await this.call({ label: 'duet-lines', system: P.DUET_LINES_SYSTEM, user: P.duetLinesUserPrompt(input), schema: DuetLinesSchema, effort: 'low', maxTokens: 4000 });
      return cleanDuetParts(out.lines, input.lines);
    } catch (err) {
      console.warn('[ai] duet-lines:', err instanceof Error ? err.message : err);
      return null;
    }
  }

  async describePhoto(image: CallImage): Promise<PhotoLook | null> {
    try {
      const out = await this.call({ label: 'photo', system: P.PHOTO_SYSTEM, user: P.photoUserPrompt(new Date().getUTCFullYear()), images: [image], schema: PhotoSchema, effort: 'low', maxTokens: 2000 });
      return { description: cleanPhotoNote(out.description), takenYear: Number.isInteger(out.takenYear) ? out.takenYear : null };
    } catch (err) {
      console.warn('[ai] photo:', err instanceof Error ? err.message : err);
      return null;
    }
  }

  async writeFromPhotos(input: WriteFromPhotosAiInput): Promise<string> {
    const out = await this.call({
      label: 'photo-idea',
      system: P.PHOTO_IDEA_SYSTEM,
      user: P.photoIdeaUserPrompt(input.what, input.images.length, input.text, input.language, input.rewrite),
      images: input.images,
      schema: PhotoIdeaSchema,
      effort: 'low',
      maxTokens: input.rewrite ? 6000 : 3000,
    });
    return cleanIdea(out.text, input.rewrite ? REWRITE_MAX : undefined);
  }

  async designScenes(input: DesignScenesInput): Promise<SceneDesign[]> {
    const out = await this.call({ label: 'scenes', system: P.SCENES_SYSTEM, user: P.scenesUserPrompt(input), schema: ScenesSchema, effort: 'low', maxTokens: 6000 });
    const scenes = out.scenes.filter((s) => s.imagePrompt.trim());
    if (!scenes.length) throw new HttpError(502, 'ai_bad_output', "The AI couldn't design pictures for this song. Please try again.");
    // Fewer than asked: the last ones are used again, so each stretch still has a picture.
    return Array.from({ length: input.count }, (_, i) => scenes[Math.min(i, scenes.length - 1)]);
  }

  async tidyLyrics(input: TidyLyricsInput): Promise<SongLyrics> {
    const out = await this.call({ label: 'tidy', system: P.TIDY_SYSTEM, user: P.tidyUserPrompt(input), schema: TidySchema, effort: 'low', maxTokens: 12000 });
    const lines = out.lines
      .map((l) => ({ section: l.section, part: input.isDuet ? l.part : ('both' as const), text: cleanText(l.text), ...(l.spoken && { spoken: true }) }))
      .filter((l) => l.text.length > 0);
    return { title: cleanText(out.title).slice(0, 80), lines };
  }
}

/**
 * A duetLines answer worth showing, by line number: lines with the same words get the part most of
 * them got (as the parts editor changes them together; ties go to the first), a line the answer
 * skipped takes its copies' part or else "both", and both voices have lines of their own. Dropped
 * when any line is "unknown" or more than a tenth of the lines are missing.
 */
export function cleanDuetParts(raw: { n: number; part: Part | 'unknown' }[], lines: string[]): Part[] | null {
  const given: (Part | undefined)[] = lines.map(() => undefined);
  for (const { n, part } of raw) {
    if (part === 'unknown') return null;
    if (Number.isInteger(n) && n >= 1 && n <= lines.length) given[n - 1] ??= part;
  }
  const key = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  const votes = new Map<string, Part[]>();
  lines.forEach((t, i) => {
    const p = given[i];
    if (p && key(t)) votes.set(key(t), [...(votes.get(key(t)) ?? []), p]);
  });
  const voted = lines.map((t, i) => {
    const all = (key(t) && votes.get(key(t))) || [];
    if (all.length < 2) return given[i] ?? all[0];
    const count = (p: Part) => all.filter((x) => x === p).length;
    return all.reduce((best, p) => (count(p) > count(best) ? p : best));
  });
  if (voted.filter((p) => !p).length > lines.length / 10) return null;
  const parts = voted.map((p) => p ?? 'both');
  return parts.includes('male') && parts.includes('female') ? parts : null;
}

/**
 * A whoSings answer that holds together: a known kind, at most 4 named singers, and the singers' genders
 * fitting the kind (a "duet" of two men is not one the user can split into his and her lines).
 */
export function cleanVoicesGuess(raw: z.infer<typeof WhoSingsSchema>): SongVoicesGuess | null {
  if (raw.kind === 'unknown') return null;
  const singers = raw.singers
    .map((s) => ({ name: cleanText(s.name).slice(0, 60), gender: s.gender }))
    .filter((s, i, all) => s.name && all.findIndex((o) => o.name.toLowerCase() === s.name.toLowerCase()) === i)
    .slice(0, 4);
  const genders = new Set(singers.map((s) => s.gender));
  if (raw.kind === 'duet' ? singers.length > 0 && genders.size < 2 : [...genders].some((g) => g !== raw.kind)) return null;
  return { kind: raw.kind, singers };
}

/**
 * The highlights worth keeping: at most 3, each found in one of the lines (as written, or ignoring
 * case, in which case the line's own spelling is kept), no repeats.
 */
export function pickHighlights(raw: string[], lines: string[]): string[] {
  const out: string[] = [];
  for (const h of raw) {
    const want = cleanText(h).replace(/^["'“”‘’]+|["'“”‘’.,!?;:।]+$/gu, '').slice(0, 60);
    if (!want) continue;
    let found: string | undefined;
    for (const line of lines) {
      if (line.includes(want)) {
        found = want;
        break;
      }
      const at = line.toLowerCase().indexOf(want.toLowerCase());
      // Lowercasing can change a string's length (e.g. "İ"); only trust same-length matches.
      if (at >= 0 && line.toLowerCase().length === line.length) {
        found = line.slice(at, at + want.length);
        break;
      }
    }
    if (found && !out.some((o) => o.toLowerCase() === found.toLowerCase())) out.push(found);
    if (out.length === 3) break;
  }
  return out;
}

const scriptOf = (t: string) => (/\p{Script=Devanagari}/u.test(t) ? 'devanagari' : /\p{Script=Arabic}/u.test(t) ? 'arabic' : 'latin');

/** The lines with the proofreader's corrections put in; one that changes the script or the length a lot is a rewrite, not a correction, and is left out. */
export function applyFixes(lines: string[], corrections: { n: number; text: string }[]): string[] {
  const out = [...lines];
  for (const { n, text } of corrections) {
    const was = lines[n - 1];
    const now = cleanText(text).replace(/^(?:\d+\. ?)?(?:\((?:male|female|both)\) ?)?/, '');
    if (!was || !now || scriptOf(now) !== scriptOf(was)) continue;
    if (now.length > was.length * 1.4 + 4 || now.length < was.length * 0.6 - 4) continue;
    out[n - 1] = now;
  }
  return out;
}

/** A line whose end is said twice to fill the beat ("… संग है, संग है") says it once. A doubled single word without a comma ("dheere dheere") is Hindi and stays. */
export function undoubleEnd(line: string): string {
  const words = line.split(' ');
  for (let n = Math.min(4, Math.floor((words.length - 1) / 2)); n >= 1; n--) {
    const first = words.slice(-2 * n, -n);
    const same = norm(first.join('')) !== '' && norm(first.join('')) === norm(words.slice(-n).join(''));
    if (!same || (n === 1 && !/[,،]$/u.test(first[0]))) continue;
    const end = /[।.!?…]+$/u.exec(line)?.[0] ?? '';
    return words.slice(0, -n).join(' ').replace(/[,،।.!?…]+$/u, '') + end;
  }
  return line;
}

/** The opening lines the person already has: a text that starts with one again is a repeat. The same title alone is not. */
function writtenKeys(avoid: AlreadyWritten[] = []): Set<string> {
  return new Set(avoid.map((a) => norm(a.lines[0] ?? '')).filter(Boolean));
}

/**
 * The takes worth showing: exactly `input.lines` lines each (a model sometimes splits a line in two, or
 * adds an empty one), no near-duplicates, glossary words and highlights that are really in the take.
 */
export function pickShayari(
  raw: { title: string; lines: string[]; glossary: { word: string; meaning: string }[]; highlights?: string[] }[],
  input: { lines: number; count: number; avoid?: AlreadyWritten[] },
): ShayariText[] {
  const seen = writtenKeys(input.avoid);
  const takes: ShayariText[] = [];
  for (const s of raw) {
    const lines = s.lines
      .flatMap((l) => l.split('\n'))
      .map((l) => undoubleEnd(cleanText(l)).slice(0, 160))
      .filter(Boolean);
    if (lines.length < input.lines) continue;
    const kept = lines.slice(0, input.lines);
    const title = cleanText(s.title).slice(0, 80);
    const keys = [norm(kept[0]), ...(title ? [norm(title)] : [])];
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    const text = norm(kept.join(' '));
    const glossary = s.glossary
      .map((g) => ({ word: cleanText(g.word).slice(0, 60), meaning: cleanText(g.meaning).slice(0, 160) }))
      .filter((g) => g.word && g.meaning && text.includes(norm(g.word)))
      .slice(0, 5);
    takes.push({ title, lines: kept, glossary, highlights: pickHighlights(s.highlights ?? [], kept) });
    if (takes.length === input.count) break;
  }
  if (takes.length < input.count) {
    throw new HttpError(502, 'ai_bad_output', `The AI returned only ${takes.length} of ${input.count} shayari. Please try again.`);
  }
  return takes;
}

/** A line cut to `max` characters (code points) at a word boundary (a single long word is cut hard). */
function cutLine(line: string, max: number): string {
  const chars = Array.from(line);
  if (chars.length <= max) return line;
  // A space right after the cut means the last word is whole.
  if (chars[max] === ' ') return chars.slice(0, max).join('').trimEnd();
  const cut = chars.slice(0, max).join('');
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : cut).trimEnd();
}

/**
 * The tributes worth showing: lines trimmed, empties dropped, each cut to 70 characters at a word boundary,
 * the opening and closing kept to their limits. A take whose opening or closing is too short for the server to accept is refused,
 * and an empty headline becomes the occasion's greeting for the person.
 */
export function pickTribute(raw: { headline: string; opening: string[]; closing: string[] }[], input: { count: number; person: DedicationPerson }): Tribute[] {
  const L = DEDICATION_INPUT_LIMITS;
  const clean = (lines: string[]) =>
    lines
      .flatMap((l) => l.split('\n'))
      .map((l) => cutLine(cleanText(l), L.tributeLine))
      .filter(Boolean);
  const takes: Tribute[] = [];
  for (const t of raw) {
    // Longer than asked would not fit the video: the middle goes, and the greeting at the end stays.
    let opening = clean(t.opening);
    if (opening.length > TRIBUTE_LINES.opening) opening = [...opening.slice(0, TRIBUTE_LINES.opening - 2), ...opening.slice(-2)];
    if (opening.length < L.openingMin) continue;
    const closing = clean(t.closing).slice(-TRIBUTE_LINES.closing);
    if (closing.length < L.closingMin) continue;
    const headline = cutLine(cleanText(t.headline), DEDICATION_LIMITS.message) || occasionGreeting(input.person.occasion, input.person.name.trim(), input.person.language);
    takes.push({ headline, opening, closing });
    if (takes.length === input.count) break;
  }
  if (takes.length < input.count) {
    throw new HttpError(502, 'ai_bad_output', `The AI returned only ${takes.length} of ${input.count} shayari. Please try again.`);
  }
  return takes;
}

/** A photo description as kept and shown: one line, no wrapping quotes or full stop, at most PHOTO_LIMITS.descriptionMax characters. */
export function cleanPhotoNote(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/gu, '')
    .replace(/\.$/, '')
    .trim()
    .slice(0, PHOTO_LIMITS.descriptionMax);
}

/** Lines of the first contiguous block of `section`. */
export function firstBlock(lines: LyricLine[], section: SectionKind): LyricLine[] {
  const start = lines.findIndex((l) => l.section === section);
  if (start < 0) return [];
  let end = start;
  while (end + 1 < lines.length && lines[end + 1].section === section) end++;
  return lines.slice(start, end + 1);
}
