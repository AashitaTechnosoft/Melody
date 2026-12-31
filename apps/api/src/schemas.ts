/** Zod request schemas. Shapes mirror the @songmate/shared types so clients can send them as-is. */
import { z } from 'zod';
import { AVOID_MAX, BLEND_MAX, cleanStyleText, DEDICATION_INPUT_LIMITS, DEDICATION_LIMITS, DEDICATION_OCCASIONS, INSTRUCTIONS_MAX, LYRIC_BACKS, LYRIC_EFFECTS, LYRIC_MARK_LIMITS, LYRIC_PLACES, LYRIC_SIZES, VIDEO_TEXT_COLOR_KEYS, GENRES, INSTRUMENTS, LANGUAGES, MOODS, PASTE_LIMITS, PHOTO_LIMITS, PHOTO_RETURNS_MAX, RHYTHMS, SHAYARI_CHANGES, SHAYARI_LANGUAGES, SHAYARI_LIMITS, SHAYARI_STYLES, SHAYARI_THEMES, SPEAKER_GENDERS, STYLE_TEXT_MAX, THOUGHT_ASKS, THOUGHT_READING_LIMITS, THOUGHT_TEMPOS, VIDEO_TURNS_MAX } from './shared.ts';
import type { AddSongPhotosInput, ArchivedFilter, CreateSongInput, MakePhotoVideoInput, PitchSample, SaveShayariInput, SongLyrics, SuggestLyricsInput, SuggestShayariInput, ReadPersonInput, ReadThoughtInput, ThoughtReading, VideoTextColor, VoiceProfile, WriteFromPhotosInput } from './shared.ts';

type WriteFromPhotosLanguage = NonNullable<WriteFromPhotosInput['language']>;
import { isPushEndpoint } from './notify.ts';

export const PartSchema = z.enum(['male', 'female', 'both']);
export const SingChoiceSchema = z.enum(['male', 'female', 'both', 'solo']);
export const SectionKindSchema = z.enum(['intro', 'verse', 'prechorus', 'chorus', 'bridge', 'outro']);
export const VoiceTypeSchema = z.enum(['bass', 'baritone', 'tenor', 'alto', 'mezzo', 'soprano']);

const midi = z.number().min(0).max(127);
const score100 = z.number().min(0).max(100);
const consentAudioUrl = z.string().url().max(2048).nullish();

/** A photo's id (POST /api/photos). Lower case, as the server makes them. */
export const PhotoIdSchema = z.uuid().transform((id) => id.toLowerCase());
/** The photos added to an idea, in order, each once. */
const ideaPhotoIds = z
  .array(PhotoIdSchema)
  .max(PHOTO_LIMITS.perIdea, `At most ${PHOTO_LIMITS.perIdea} photos.`)
  .refine((ids) => new Set(ids).size === ids.length, 'Each photo once.')
  .optional();

export const LyricDraftLineSchema = z.object({
  section: SectionKindSchema,
  text: z.string().trim().min(1).max(200),
  part: PartSchema,
  spoken: z.boolean().optional(),
});

export const SongLyricsSchema = z.object({
  title: z.string().trim().min(1).max(PASTE_LIMITS.titleMax),
  lines: z
    .array(LyricDraftLineSchema)
    .min(1)
    .max(PASTE_LIMITS.linesMax)
    // ACE-Step takes 4,096 characters of lyrics with their [Section] tags.
    .refine((lines) => lines.reduce((n, l) => n + l.text.length, 0) <= PASTE_LIMITS.charsMax, {
      message: `Too long for one song: at most ${PASTE_LIMITS.charsMax.toLocaleString('en-US')} characters of lyrics.`,
    }),
}) satisfies z.ZodType<SongLyrics>;

/** POST /api/lyrics/tidy: the person's own lyrics as they pasted them. */
export const TidyLyricsBodySchema = z.object({
  text: z.string().trim().min(1, 'Paste or type your lyrics first.').max(PASTE_LIMITS.boxMax),
  isDuet: z.boolean(),
});

/** Styles mixed in with the main one; cleaned against the main genre where the song is made (cleanBlendGenres). */
const blendGenres = z.array(z.enum(GENRES)).max(BLEND_MAX, `Mix in at most ${BLEND_MAX} more styles.`).optional();

// ---------- reading a thought ----------

/** POST /api/thought/read */
export const ReadThoughtBodySchema = z.object({
  thoughts: z.string().trim().min(3, 'Tell us a little more (at least 3 characters).').max(2000),
  uiLanguage: z.enum(['en', 'hi']).default('en'),
}) satisfies z.ZodType<ReadThoughtInput>;

const readingText = z.string().trim().max(THOUGHT_READING_LIMITS.text);

/** A reading the client sends back with a suggest request (it came from POST /api/thought/read). */
export const ThoughtReadingSchema = z.object({
  asksFor: z.enum(THOUGHT_ASKS),
  occasion: readingText,
  speaker: readingText,
  speakerGender: z.enum(SPEAKER_GENDERS),
  addressee: readingText,
  feeling: readingText,
  heart: readingText,
  meanings: z.array(z.object({ detail: readingText, meaning: readingText })).max(THOUGHT_READING_LIMITS.meanings),
  mood: z.enum(MOODS),
  genre: z.enum(GENRES),
  blend: z.array(z.enum(GENRES)).max(1),
  tempo: z.enum(THOUGHT_TEMPOS),
  theme: z.enum(SHAYARI_THEMES).exclude(['auto']),
  style: z.enum(SHAYARI_STYLES),
  summary: readingText,
}) satisfies z.ZodType<ThoughtReading>;

export const CreateSongInputSchema = z.object({
  reading: ThoughtReadingSchema.optional(),
  thoughts: z.string().trim().min(3, 'Tell us a little more (at least 3 characters).').max(2000),
  mood: z.enum(MOODS),
  genre: z.enum(GENRES),
  blendGenres,
  language: z.enum(LANGUAGES),
  isDuet: z.boolean(),
  tempo: z.enum(['slow', 'medium', 'fast']),
  rhythm: z.enum(RHYTHMS).default('auto'),
  light: z.boolean().default(false),
  lyrics: SongLyricsSchema.optional(),
  lyricsLocked: z.boolean().optional(),
  /** Instructions written in with the lyrics (TidyLyricsResult.instructions); left out when blank. */
  instructions: z
    .string()
    .max(INSTRUCTIONS_MAX, `Song instructions can be at most ${INSTRUCTIONS_MAX} characters.`)
    .optional()
    .transform((t) => t?.trim() || undefined),
  instruments: z.array(z.enum(INSTRUMENTS)).max(8).default([]),
  ownVoice: z.boolean().default(false),
  /** The style in the person's own words, on one line; left out when blank. */
  styleText: z
    .string()
    .max(STYLE_TEXT_MAX, `Describe the style in at most ${STYLE_TEXT_MAX} characters.`)
    .optional()
    .transform((t) => cleanStyleText(t) || undefined),
  // More than an idea's box takes: a "For someone" song is written from all the photos of its video.
  photoIds: z
    .array(PhotoIdSchema)
    .max(PHOTO_LIMITS.videoMax, `At most ${PHOTO_LIMITS.videoMax} photos.`)
    .refine((ids) => new Set(ids).size === ids.length, 'Each photo once.')
    .optional(),
  backgroundPhotoId: PhotoIdSchema.nullish(),
}) satisfies z.ZodType<CreateSongInput>;

/** POST /api/songs/suggest. */
/** What the person already has from the thought. Longer lists and texts are cut, never refused: it only steers the AI. */
const avoid = z
  .array(z.object({ title: z.string().transform((t) => t.trim().slice(0, 80)), lines: z.array(z.string().transform((l) => l.trim().slice(0, 200))).max(200).transform((l) => l.filter(Boolean).slice(0, 40)) }))
  .max(100)
  .transform((a) => a.slice(-AVOID_MAX))
  .optional();

export const SuggestLyricsBodySchema = z.object({
  reading: ThoughtReadingSchema.optional(),
  thoughts: z.string().trim().min(3, 'Tell us a little more (at least 3 characters).').max(2000),
  mood: z.enum(MOODS),
  genre: z.enum(GENRES),
  blendGenres,
  language: z.enum(LANGUAGES),
  isDuet: z.boolean(),
  count: z.number().int().min(1).max(5).default(1),
  avoid,
  photoIds: ideaPhotoIds,
  /** The song the lyrics are for, if any: kept with the suggestion in the history. */
  songId: z.string().regex(/^[\w-]{1,100}$/).nullish(),
}) satisfies z.ZodType<SuggestLyricsInput>;

/** POST /api/songs/:id/generate: `alternative` makes another tune in the background after a song's first one. */
export const GenerateSongBodySchema = z.object({ alternative: z.boolean().default(false) });

/** An idea's id, made by the client. Lower case, as Postgres returns it. */
export const IdeaIdSchema = z.uuid().transform((id) => id.toLowerCase());

/** A time in the one format the server sends back (UTC, milliseconds), so times compare as text. */
const instant = z.iso.datetime({ offset: true }).transform((t) => new Date(t).toISOString());

/** PUT /api/ideas/:id */
export const SaveIdeaBodySchema = z
  .object({
    form: z.record(z.string(), z.unknown()),
    songId: z.string().regex(/^[\w-]{1,100}$/).nullable(),
    createdAt: instant,
    updatedAt: instant,
    /** The `updatedAt` this client last synced; null when the server has never had the idea. */
    baseUpdatedAt: instant.nullable(),
  })
  // Each version needs its own time, or another device could not tell that the idea changed.
  .refine((b) => b.baseUpdatedAt === null || b.updatedAt > b.baseUpdatedAt, { path: ['updatedAt'], message: 'Must be later than baseUpdatedAt.' });

// ---------- shayari ----------

const shayariLength = z.union([z.literal(2), z.literal(4), z.literal(6), z.literal(8)]);
const penName = z.string().trim().max(SHAYARI_LIMITS.penNameMax).default('');

/** POST /api/shayari/suggest */
export const SuggestShayariBodySchema = z.object({
  reading: ThoughtReadingSchema.optional(),
  thoughts: z.string().trim().min(SHAYARI_LIMITS.thoughtsMin, 'Tell us a little more (at least 3 characters).').max(SHAYARI_LIMITS.thoughtsMax),
  lines: shayariLength,
  theme: z.enum(SHAYARI_THEMES).default('auto'),
  style: z.enum(SHAYARI_STYLES).default('simple'),
  language: z.enum(SHAYARI_LANGUAGES).default('hindi'),
  ghazal: z.boolean().default(false),
  penName,
  count: z.number().int().min(1).max(4).default(1),
  avoid,
  photoIds: ideaPhotoIds,
  change: z
    .object({
      how: z.enum(SHAYARI_CHANGES),
      title: z.string().trim().max(SHAYARI_LIMITS.titleMax),
      lines: z.array(z.string().trim().min(1).max(SHAYARI_LIMITS.lineMax)).min(1).max(SHAYARI_LIMITS.linesMax),
      name: z.string().trim().min(1).max(SHAYARI_LIMITS.nameMax).optional(),
    })
    .refine((c) => c.how !== 'name' || !!c.name, 'Write the name first.')
    .optional(),
}) satisfies z.ZodType<SuggestShayariInput>;

// ---------- photos ----------

/** PATCH /api/photos/:id: the description the person edited; empty to leave it out of the idea. */
export const UpdatePhotoBodySchema = z.object({ description: z.string().max(PHOTO_LIMITS.descriptionMax * 2) });

/** POST /api/photos/write */
export const WriteFromPhotosBodySchema = z.object({
  photoIds: z
    .array(PhotoIdSchema)
    .min(1, 'Add a photo first.')
    .max(PHOTO_LIMITS.perIdea, `At most ${PHOTO_LIMITS.perIdea} photos.`)
    .refine((ids) => new Set(ids).size === ids.length, 'Each photo once.'),
  for: z.enum(['song', 'shayari']),
  text: z.string().max(4000).optional(),
  rewrite: z.boolean().optional(),
  language: z.enum([...LANGUAGES, ...SHAYARI_LANGUAGES.filter((l) => !(LANGUAGES as readonly string[]).includes(l))] as [WriteFromPhotosLanguage, ...WriteFromPhotosLanguage[]]).optional(),
}) satisfies z.ZodType<WriteFromPhotosInput>;

/** No song is longer than this (a picked part is also kept inside its own song). */
const MAX_RANGE_MS = 60 * 60_000;

/** POST /api/photo-videos */
const TextColorSchema = z.enum(VIDEO_TEXT_COLOR_KEYS as [VideoTextColor, ...VideoTextColor[]]);
const LineIdSchema = z.string().regex(/^[\w-]{1,100}$/);

export const MakePhotoVideoBodySchema = z.object({
  photoIds: z
    .array(PhotoIdSchema)
    .min(
      PHOTO_LIMITS.videoMin,
      PHOTO_LIMITS.videoMin === 1 ? 'A video needs a photo.' : `A video needs at least ${PHOTO_LIMITS.videoMin} photos.`,
    )
    .max(PHOTO_LIMITS.videoMax, `A video takes at most ${PHOTO_LIMITS.videoMax} photos.`),
  songId: z.string().regex(/^[\w-]{1,100}$/).nullish(),
  length: z.enum(['clip', 'full', 'custom']).optional(),
  range: z
    .object({ startMs: z.number().int().min(0).max(MAX_RANGE_MS), endMs: z.number().int().min(0).max(MAX_RANGE_MS) })
    .refine((r) => r.endMs > r.startMs, 'The part must end after it starts.')
    .optional(),
  frame: z.enum(['fill', 'framed']).optional(),
  lyrics: z.boolean().optional(),
  touchUp: z.boolean().optional(),
  motion: z.enum(['zoom', 'pan', 'still', 'animate']).optional(),
  transition: z.enum(['flash', 'fade', 'slide', 'cut']).optional(),
  transitions: z.array(z.enum(['flash', 'fade', 'slide', 'cut'])).max(VIDEO_TURNS_MAX - 1).optional(),
  opening: z.array(PhotoIdSchema).max(PHOTO_LIMITS.videoMax).optional(),
  closing: z.array(PhotoIdSchema).max(PHOTO_LIMITS.videoMax).optional(),
  returns: z.number().int().min(0).max(PHOTO_RETURNS_MAX).optional(),
  font: z.enum(['sans', 'serif']).optional(),
  textColor: TextColorSchema.optional(),
  lyricEffect: z.enum(LYRIC_EFFECTS).optional(),
  lyricSize: z.enum(LYRIC_SIZES).optional(),
  lyricPlace: z.enum(LYRIC_PLACES).optional(),
  lyricBack: z.enum(LYRIC_BACKS).optional(),
  standOut: z.array(LineIdSchema).max(LYRIC_MARK_LIMITS.lines).optional(),
  standOutColor: TextColorSchema.optional(),
  wordColors: z
    .record(z.string().regex(/^[\w-]{1,100}:\d{1,3}$/), TextColorSchema)
    .refine((r) => Object.keys(r).length <= LYRIC_MARK_LIMITS.words, `At most ${LYRIC_MARK_LIMITS.words} coloured words.`)
    .optional(),
  dedication: z
    .object({
      to: z.string().trim().max(DEDICATION_LIMITS.name).optional(),
      from: z.string().trim().max(DEDICATION_LIMITS.name).optional(),
      message: z.string().trim().max(DEDICATION_LIMITS.message).optional(),
    })
    .optional(),
})
  .refine((v) => v.length !== 'custom' || v.range, { message: 'Pick where the video starts and ends.', path: ['range'] }) satisfies z.ZodType<MakePhotoVideoInput>;

/** POST /api/songs/:id/pictures */
export const SongPicturesBodySchema = z.object({ count: z.number().int().min(1).max(PHOTO_LIMITS.picturesMax).optional() });

/** POST /api/songs/:id/photos */
export const AddSongPhotosBodySchema = z.object({
  photoIds: z
    .array(PhotoIdSchema)
    .min(1)
    .max(PHOTO_LIMITS.videoMax, `A song keeps at most ${PHOTO_LIMITS.videoMax} photos.`)
    .refine((ids) => new Set(ids).size === ids.length, 'Each photo once.'),
}) satisfies z.ZodType<AddSongPhotosInput>;

/** A shayari's id, made by the client. Lower case, as Postgres returns it. */
export const ShayariIdSchema = z.uuid().transform((id) => id.toLowerCase());

/** PUT /api/shayari/:id */
export const SaveShayariBodySchema = z.object({
  title: z.string().trim().max(SHAYARI_LIMITS.titleMax),
  lines: z.array(z.string().trim().min(1).max(SHAYARI_LIMITS.lineMax)).min(1, 'Write at least one line.').max(SHAYARI_LIMITS.linesMax),
  glossary: z
    .array(z.object({ word: z.string().trim().min(1).max(60), meaning: z.string().trim().min(1).max(160) }))
    .max(SHAYARI_LIMITS.glossMax)
    .default([]),
  thoughts: z.string().trim().max(SHAYARI_LIMITS.thoughtsMax).default(''),
  theme: z.enum(SHAYARI_THEMES),
  style: z.enum(SHAYARI_STYLES),
  language: z.enum(SHAYARI_LANGUAGES),
  ghazal: z.boolean().default(false),
  penName,
  highlights: z.array(z.string().trim().min(1).max(SHAYARI_LIMITS.highlightMax)).max(SHAYARI_LIMITS.highlightsMax).default([]),
  design: z.record(z.string(), z.unknown()).default({}),
  songId: z.string().regex(/^[\w-]{1,100}$/).nullable().default(null),
  /** Left out: the stored value, or 'final' / not archived for a new one. */
  status: z.enum(['draft', 'final']).optional(),
  archived: z.boolean().optional(),
}) satisfies z.ZodType<SaveShayariInput, unknown>;

/** PUT /api/songs/:id/archive, /api/shayari/:id/archive, /api/history/:id/archive */
export const ArchiveBodySchema = z.object({ archived: z.boolean() });

/** `?archived=` on GET /api/songs, /api/shayari, /api/history. Left out: archived ones are left out. */
export const ArchivedQuerySchema = z.enum(['exclude', 'include', 'only']).default('exclude') satisfies z.ZodType<ArchivedFilter, unknown>;

/** PUT /api/songs/:id/picture: the client's own design (size checked by the route), or null to clear it. */
export const SongPictureBodySchema = z.object({ picture: z.record(z.string(), z.unknown()).nullable() });

/** PUT /api/songs/:id/photos: which of the song's photos sits behind the lyrics, or null for none. */
export const SongPhotosBodySchema = z.object({ background: PhotoIdSchema.nullable() });

/** A generation's id (made by the server). Lower case, as Postgres returns it. */
export const GenerationIdSchema = z.uuid().transform((id) => id.toLowerCase());

/** GET /api/history */
export const HistoryQuerySchema = z.object({
  kind: z.enum(['lyrics', 'shayari']).optional(),
  archived: ArchivedQuerySchema,
  /** Only generations made before this time (the createdAt of the last one on the previous page). */
  before: instant.optional(),
});

/** GET /api/catalog/search?q= */
export const CatalogSearchQuerySchema = z.object({ q: z.string().trim().min(2).max(120) });

/** PUT /api/songs/:id/parts: who sings each line of a song from search, in line order. */
export const SongPartsBodySchema = z.object({ parts: z.array(PartSchema).min(1).max(2000) });

const songMs = z.number().int().min(0).max(24 * 60 * 60 * 1000);
/** PUT /api/songs/:id/line-times: new times for some of a song's lines (see line-times.ts). */
export const LineTimesBodySchema = z.object({
  lines: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        startMs: songMs,
        endMs: songMs,
        words: z.array(z.object({ startMs: songMs, endMs: songMs })).max(200).optional(),
      }),
    )
    .min(1)
    .max(2000),
});

/** POST /api/catalog/songs: a YouTube video id (11 characters). */
export const CatalogImportBodySchema = z.object({ videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/, 'Not a valid video id.') });

export const VoiceProfileSchema = z
  .object({
    userId: z.string().max(200),
    lowestMidi: midi,
    highestMidi: midi,
    comfortLowMidi: midi,
    comfortHighMidi: midi,
    voiceType: VoiceTypeSchema,
    stability: score100,
    accuracy: score100,
    consentVerified: z.boolean(),
    // Clients may echo a stored profile back; null (e.g. from a JSON encoder) means "none".
    consentAudioUrl: consentAudioUrl.transform((v) => v ?? undefined),
    updatedAt: z.string().max(64),
  })
  .refine((p) => p.lowestMidi <= p.highestMidi && p.comfortLowMidi <= p.comfortHighMidi, {
    message: 'low notes must not be above high notes',
  }) satisfies z.ZodType<VoiceProfile>;

export const DraftSongBodySchema = CreateSongInputSchema.extend({
  voiceProfile: VoiceProfileSchema.optional(),
  /** The lyric suggestion (POST /api/songs/suggest's generationId) the song was made from, so History can open the song. */
  generationId: z.uuid().transform((id) => id.toLowerCase()).optional(),
});

export const RegenerateSectionBodySchema = z.object({
  section: SectionKindSchema,
  instruction: z.string().trim().max(500).optional(),
});

/** POST /api/songs/:id/audio/variant: the key / speed to render the stems at. */
export const AudioVariantBodySchema = z.object({
  transpose: z.number().int().min(-12).max(12),
  tempo: z.number().min(0.5).max(2).default(1),
});

/** Editable fields of a song. Clients may send the whole Song back; unknown/locked fields are ignored. */
export const UpdateSongBodySchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  key: z.string().trim().min(1).max(20).optional(),
  bpm: z.number().int().min(40).max(220).optional(),
  mood: z.enum(MOODS).optional(),
  genre: z.enum(GENRES).optional(),
  language: z.enum(LANGUAGES).optional(),
  isDuet: z.boolean().optional(),
  rhythm: z.enum(RHYTHMS).optional(),
  light: z.boolean().optional(),
  instruments: z.array(z.enum(INSTRUMENTS)).max(8).optional(),
  ownVoice: z.boolean().optional(),
  /** Locking or unlocking the person's own words (Song.lyricsLocked). */
  lyricsLocked: z.boolean().optional(),
  coverGradient: z.tuple([z.string().max(100), z.string().max(100)]).optional(),
  lines: z
    .array(LyricDraftLineSchema)
    .min(1)
    .max(80)
    .optional(),
});

export const PitchSampleSchema = z.object({
  tMs: z.number().min(0),
  hz: z.number().positive().nullable(),
}) satisfies z.ZodType<PitchSample>;

/** ~15 minutes at 100 samples/s. */
const MAX_SAMPLES = 90_000;

const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

export const VoiceAnalyzeBodySchema = z.object({
  samples: z.array(PitchSampleSchema).min(1).max(MAX_SAMPLES),
});

export const CreateTakeBodySchema = z.object({
  songId: z.string().min(1).max(200),
  choice: SingChoiceSchema,
  transpose: z.number().int().min(-12).max(12).default(0),
  samples: z.array(PitchSampleSchema).max(MAX_SAMPLES),
  durationMs: z.number().int().min(0).max(MAX_DURATION_MS).optional(),
  voiceProfile: VoiceProfileSchema.optional(),
  audioUrl: z.string().url().max(2048).optional(),
});

const LineScoreSchema = z.object({
  lineId: z.string().max(200),
  accuracy: z.number(),
  timing: z.number(),
  avgCentsOff: z.number(),
  verdict: z.enum(['great', 'good', 'sharp', 'flat', 'late', 'missed']),
});

export const TakeSchema = z.object({
  id: z.string().max(200),
  songId: z.string().max(200),
  choice: SingChoiceSchema,
  createdAt: z.string().max(64),
  durationMs: z.number(),
  audioUrl: z.string().max(2048).optional(),
  score: z
    .object({
      overall: z.number(),
      pitch: z.number(),
      timing: z.number(),
      stability: z.number(),
      lines: z.array(LineScoreSchema).max(1000),
      trickySpots: z.array(z.string().max(200)).max(1000),
      tips: z.array(z.string().max(1000)).max(100),
    })
    .optional(),
});

export const CoachPlanBodySchema = z.object({
  profile: VoiceProfileSchema,
  recentTakes: z.array(TakeSchema).max(50).default([]),
});

// ---------- auth & profile ----------

export const SignupBodySchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')).pipe(z.string().max(254)),
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
  displayName: z.string().trim().min(1).max(60).optional(),
});

/** POST /api/auth/email/start: where to send a sign-in code. */
export const EmailCodeStartBodySchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')).pipe(z.string().max(254)),
});

/**
 * POST /api/auth/email/verify: the code from the email. Any code text is accepted here (spaces are
 * ignored) so a wrong one is always a 401 code_invalid; displayName names a new account.
 */
export const EmailCodeVerifyBodySchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')).pipe(z.string().max(254)),
  code: z.string().max(20).transform((s) => s.replace(/\s+/g, '')),
  // A blank name counts as none.
  displayName: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), z.string().trim().min(1).max(60).optional()),
});

/** POST /api/auth/pin/login: email and MPIN. Any text is accepted so a wrong one is always a 401 pin_invalid. */
export const PinLoginBodySchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')).pipe(z.string().max(254)),
  pin: z.string().max(20),
});

/** POST /api/auth/pin: the new MPIN (6 digits, checked by the route so the answer is pin_weak). */
export const PinBodySchema = z.object({
  pin: z.string().max(20),
});

/** POST /api/auth/google: the ID token from Google's sign-in button. */
export const GoogleSignInBodySchema = z.object({
  credential: z.string().min(20).max(8192),
});

/** POST /api/auth/apple: the ID token from Apple's popup, and the name Apple gives the first time only. */
export const AppleSignInBodySchema = z.object({
  idToken: z.string().min(20).max(8192),
  name: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), z.string().max(200).transform((s) => s.trim().slice(0, 60)).optional()),
});

/** POST /api/auth/oauth: the code Discord, Facebook or Microsoft sent the person back with. */
export const OAuthSignInBodySchema = z.object({
  provider: z.enum(['discord', 'facebook', 'microsoft']),
  code: z.string().min(1).max(4096),
  redirectUri: z.url().max(500),
  codeVerifier: z.string().min(43).max(128).optional(),
});

/** A phone number with its country code; spaces, dashes, dots and brackets are dropped. */
const PhoneSchema = z
  .string()
  .max(30)
  .transform((s) => s.replace(/[\s().-]/g, ''))
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Enter your phone number with its country code, like +91 98765 43210.'));

/** POST /api/auth/phone/start: where to send a sign-in code by SMS. */
export const PhoneStartBodySchema = z.object({ phone: PhoneSchema });

/** POST /api/auth/phone/verify: the code from the SMS, taken as the email one is. */
export const PhoneVerifyBodySchema = z.object({
  phone: PhoneSchema,
  code: z.string().max(20).transform((s) => s.replace(/\s+/g, '')),
  displayName: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), z.string().trim().min(1).max(60).optional()),
});

/**
 * POST /api/auth/passkey/register/options. A signed-in account adds a passkey; anyone else makes a new
 * account with one, with an email or without (a blank email counts as none).
 */
export const PasskeyRegisterOptionsBodySchema = z.object({
  email: z.preprocess(
    (v) => (typeof v === 'string' && !v.trim() ? undefined : v),
    z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')).pipe(z.string().max(254)).optional(),
  ),
  displayName: z.string().trim().min(1).max(60).optional(),
});

/** POST /api/auth/passkey/{register,login}/verify: what the browser's WebAuthn call gave back, as JSON. */
export const PasskeyVerifyBodySchema = z.object({
  challengeId: z.string().min(1).max(100),
  response: z.looseObject({ id: z.string().min(1).max(1024), type: z.string() }),
});

export const LoginBodySchema = z.object({
  email: z.string().trim().toLowerCase().max(254),
  password: z.string().min(1).max(200),
});

/** PUT /api/profile/voice: a VoiceProfile; userId and updatedAt are set by the server. */
export const SaveVoiceProfileBodySchema = z
  .object({
    userId: z.string().optional(),
    updatedAt: z.string().optional(),
    lowestMidi: midi,
    highestMidi: midi,
    comfortLowMidi: midi,
    comfortHighMidi: midi,
    voiceType: VoiceTypeSchema,
    stability: score100,
    accuracy: score100.default(0),
    consentVerified: z.boolean(),
    /** Omitted or null keeps the stored recording; the upload route is what normally sets it. */
    consentAudioUrl,
  })
  .refine((p) => p.lowestMidi <= p.highestMidi && p.comfortLowMidi <= p.comfortHighMidi, {
    message: 'low notes must not be above high notes',
  });

export const ExercisePatchBodySchema = z.object({ done: z.boolean() });

const pushEndpoint = z.string().max(2048).refine(isPushEndpoint, 'Not a push service this server sends to.');
const base64url = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_-]+={0,2}$/, 'Not base64url.');

/** POST /api/push/subscriptions: PushSubscription.toJSON() from the browser, as is. */
export const PushSubscriptionBodySchema = z.object({
  endpoint: pushEndpoint,
  keys: z.object({ p256dh: base64url(200), auth: base64url(100) }),
  expirationTime: z.number().nullish(),
});

/** DELETE /api/push/subscriptions. */
export const PushEndpointBodySchema = z.object({ endpoint: z.string().max(2048) });


// ---------- dedications ("For someone") ----------

export const DedicationIdSchema = z.uuid().transform((id) => id.toLowerCase());
const L = DEDICATION_INPUT_LIMITS;
// The person's own words are only trimmed, never changed.
const DedicationPersonSchema = z.object({
  name: z.string().trim().min(1).max(L.name),
  relation: z.string().trim().max(L.relation).default(''),
  occasion: z.enum(DEDICATION_OCCASIONS),
  occasionName: z.string().trim().max(L.occasionName).optional(),
  details: z.string().trim().max(L.details).default(''),
  from: z.string().trim().max(L.from).default(''),
  language: z.enum(LANGUAGES),
});
/** POST /api/dedications/read */
export const ReadPersonBodySchema = z.object({
  details: z.string().trim().min(L.detailsMin, 'Tell us a little more about them.').max(L.details),
}) satisfies z.ZodType<ReadPersonInput>;
const dedicationPhotoIds = z
  .array(PhotoIdSchema)
  .max(L.photos, `At most ${L.photos} photos.`)
  .refine((ids) => new Set(ids).size === ids.length, 'Each photo once.');
const tributeLine = z.string().trim().min(1).max(L.tributeLine);
const TributeSchema = z.object({
  headline: z.string().trim().min(1).max(DEDICATION_LIMITS.message),
  opening: z.array(tributeLine).min(L.openingMin).max(L.openingMax),
  closing: z.array(tributeLine).min(L.closingMin).max(L.closingMax),
});

/** POST /api/dedications/tribute */
export const DedicationTributeBodySchema = z.object({
  person: DedicationPersonSchema,
  photoIds: dedicationPhotoIds.default([]),
  count: z.number().int().min(1).max(3).default(2),
});

/** PUT /api/dedications/:id */
export const SaveDedicationBodySchema = z.object({
  person: DedicationPersonSchema,
  photoIds: dedicationPhotoIds,
  tribute: TributeSchema.nullable().default(null),
  songId: z.string().regex(/^[\w-]{1,100}$/).nullish(),
  credit: z.object({ show: z.boolean(), creator: z.string().trim().max(L.creator) }).default({ show: true, creator: '' }),
});

/** POST /api/dedications/:id/recite */
export const ReciteDedicationBodySchema = z.object({ voice: z.enum(['male', 'female']).default('male') });

/** POST /api/dedications/:id/video */
export const DedicationVideoBodySchema = z.object({
  frame: z.enum(['fill', 'framed']).default('framed'),
  font: z.enum(['sans', 'serif']).default('sans'),
  textColor: TextColorSchema.default('gold'),
});
