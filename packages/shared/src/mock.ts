/**
 * Demo data and the song builders (timings, melody). Lyrics are never made here:
 * the AI writes them from the user's thoughts, or the user does.
 */
import type {
  CreateSongInput,
  Exercise,
  Genre,
  LyricLine,
  MelodyNote,
  Part,
  ProgressPoint,
  SectionKind,
  Song,
  Take,
  VoiceProfile,
} from './types.ts';
import { clampGenreBpm, genreBpm, lineBars } from './tempo.ts';
import { cutInstructions } from './lyrics-paste.ts';
import { songDirections } from './song-instructions.ts';
import { syllableCount } from './words.ts';

// ---------- melody builder ----------

const MAJOR = [0, 2, 4, 5, 7, 9, 11, 12, 14];

/** Deterministic pseudo-random generator so mock melodies are stable between renders. */
function seeded(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function hash(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h) + 1;
}

/** Builds a simple singable melody for a line: one note per syllable-ish chunk. */
function melodyFor(text: string, startMs: number, endMs: number, rootMidi: number, seed: number): MelodyNote[] {
  const rand = seeded(seed);
  const words = text.split(/\s+/).filter(Boolean);
  const count = Math.max(3, Math.min(10, words.length));
  const span = endMs - startMs - 200;
  const dur = Math.floor(span / count);
  let degree = Math.floor(rand() * 4) + 2;
  const notes: MelodyNote[] = [];
  for (let i = 0; i < count; i++) {
    degree = Math.max(0, Math.min(MAJOR.length - 1, degree + Math.round(rand() * 2 - 1)));
    const isLast = i === count - 1;
    notes.push({
      midi: rootMidi + MAJOR[isLast ? 0 : degree],
      startMs: startMs + i * dur,
      durMs: isLast ? dur + 150 : dur - 40,
    });
  }
  return notes;
}

interface RawLine {
  section: SectionKind;
  text: string;
  part: Part;
  spoken?: boolean;
}

/** Root note per part: male guide sits an octave-ish below the female guide. */
const ROOT: Record<Part, number> = { male: 55, female: 64, both: 60 };

/** A phrase: two bars, four at double-time tempos (lineBars). The outro is as long. */
function phraseMs(bpm: number): number {
  return (60000 / bpm) * 4 * lineBars(bpm);
}

/** Time a sung syllable takes, with its share of the breath: a line gets the whole bars its syllables need. */
const LINE_SYLLABLE_MS = 300;
/** Bars ACE-Step plays before the singing starts, and between two sections (a fill or a short break). */
const INTRO_BARS = 4;
const SECTION_BREAK_BARS = 2;

/** Bars a line is sung over: a phrase (lineBars: two, four at double-time tempos), or more when its syllables need them. */
export function sungLineBars(text: string, bpm: number): number {
  const barMs = (60000 / bpm) * 4;
  const syllables = text.split(/\s+/).filter(Boolean).reduce((n, w) => n + syllableCount(w), 0);
  return Math.max(lineBars(bpm), Math.ceil((syllables * LINE_SYLLABLE_MS) / barMs));
}

/**
 * Planned line times: an intro, each line over the bars its syllables need (sungLineBars) and a short
 * break between sections (twice as many bars at double-time tempos). The song's length (and so
 * ACE-Step's audio_duration) follows from them, so long lines and a song's instrumental parts don't
 * squeeze the singing.
 */
export function buildLines(songId: string, raw: RawLine[], bpm: number): LyricLine[] {
  const barMs = (60000 / bpm) * 4;
  const phraseBars = lineBars(bpm);
  let t = barMs * Math.max(INTRO_BARS, phraseBars);
  return raw.map((r, i) => {
    if (i && r.section !== raw[i - 1].section) t += (barMs * SECTION_BREAK_BARS * phraseBars) / 2;
    const len = barMs * sungLineBars(r.text, bpm);
    const line: LyricLine = {
      id: `${songId}-l${i}`,
      section: r.section,
      text: r.text,
      part: r.part,
      startMs: Math.round(t),
      endMs: Math.round(t + len),
      notes: melodyFor(r.text, Math.round(t), Math.round(t + len), ROOT[r.part], hash(songId + i)),
      ...(r.spoken && { spoken: true }),
    };
    t += len;
    return line;
  });
}

function makeSong(partial: Omit<Song, 'lines' | 'durationMs' | 'archived' | 'picture'> & { raw: RawLine[] }): Song {
  const { raw, ...rest } = partial;
  const lines = buildLines(rest.id, raw, rest.bpm);
  return { ...rest, archived: false, picture: null, lines, durationMs: Math.round((lines.at(-1)?.endMs ?? 0) + phraseMs(rest.bpm)) };
}

// ---------- mock songs ----------

export const mockSongs: Song[] = [
  makeSong({
    id: 'song-1',
    title: 'Baarish Ki Baatein',
    thoughts: 'Two people who met on a rainy evening in Mumbai and keep thinking about it',
    mood: 'romantic',
    genre: 'bollywood',
    language: 'hinglish',
    bpm: 84,
    key: 'G major',
    isDuet: true,
    rhythm: 'auto',
    light: false,
    source: 'ai',
    instruments: [],
    ownVoice: false,
    createdAt: '2026-11-29T18:20:00Z',
    coverGradient: ['#FF4F81', '#9B6BFF'],
    status: 'ready',
    raw: [
      { section: 'verse', part: 'male', text: 'Bheegi si shaam thi, tum mile the wahan' },
      { section: 'verse', part: 'male', text: 'Rain on the window, I still feel it now' },
      { section: 'verse', part: 'female', text: 'Chhatri ke neeche, do dil the jawaan' },
      { section: 'verse', part: 'female', text: 'You said my name like you already knew how' },
      { section: 'chorus', part: 'both', text: 'Baarish ki baatein, yaadon mein hain' },
      { section: 'chorus', part: 'both', text: 'Every drop says we were meant to be' },
      { section: 'chorus', part: 'male', text: 'Tu jo paas ho, toh sab kuch sahi' },
      { section: 'chorus', part: 'female', text: 'Stay a little longer here with me' },
      { section: 'bridge', part: 'female', text: 'If the clouds go, will you stay?' },
      { section: 'bridge', part: 'male', text: 'Har mausam mein, tere saath hi' },
      { section: 'outro', part: 'both', text: 'Baarish ki baatein, bas tum aur main' },
    ],
  }),
  makeSong({
    id: 'song-2',
    title: 'Midnight Drive',
    thoughts: 'Driving alone at night after a long week, feeling free',
    mood: 'energetic',
    genre: 'pop',
    language: 'english',
    bpm: 112,
    key: 'A minor',
    isDuet: true,
    rhythm: 'auto',
    light: false,
    source: 'ai',
    instruments: [],
    ownVoice: false,
    createdAt: '2026-11-27T22:05:00Z',
    coverGradient: ['#4F8CFF', '#3DDC97'],
    status: 'ready',
    raw: [
      { section: 'verse', part: 'female', text: 'City lights are fading in the mirror' },
      { section: 'verse', part: 'female', text: 'Windows down, the air is getting clearer' },
      { section: 'verse', part: 'male', text: 'Monday to Friday, I was someone else' },
      { section: 'verse', part: 'male', text: 'Tonight I am finding my way back to myself' },
      { section: 'chorus', part: 'both', text: 'Midnight drive, nothing on my mind' },
      { section: 'chorus', part: 'both', text: 'Leaving all the noise behind' },
      { section: 'chorus', part: 'female', text: 'Turn it up and let it play' },
      { section: 'chorus', part: 'male', text: 'We will find the light of day' },
    ],
  }),
  makeSong({
    id: 'song-3',
    title: 'Maa Ki Chai',
    thoughts: 'Missing my mother’s morning tea since I moved to another city',
    mood: 'nostalgic',
    genre: 'acoustic',
    language: 'hindi',
    bpm: 76,
    key: 'D major',
    isDuet: false,
    rhythm: 'auto',
    light: false,
    source: 'ai',
    instruments: [],
    ownVoice: false,
    createdAt: '2026-11-20T07:40:00Z',
    coverGradient: ['#FF9A4F', '#FF4F81'],
    status: 'ready',
    raw: [
      { section: 'verse', part: 'both', text: 'Subah ki dhoop mein, adrak ki khushboo' },
      { section: 'verse', part: 'both', text: 'Maa ki awaaz thi, uth ja tu' },
      { section: 'chorus', part: 'both', text: 'Maa ki chai, woh pyaar bhari' },
      { section: 'chorus', part: 'both', text: 'Sheher naya, par yaad wahi' },
    ],
  }),
];

export const mockProfile: VoiceProfile = {
  userId: 'me',
  lowestMidi: 46, // A#2
  highestMidi: 70, // A#4
  comfortLowMidi: 48, // C3
  comfortHighMidi: 67, // G4
  voiceType: 'baritone',
  stability: 72,
  accuracy: 68,
  consentVerified: true,
  updatedAt: '2026-11-30T10:00:00Z',
};

export const mockUser = { id: 'me', name: 'Rustam', plan: 'free' as const, songCredits: 3, streakDays: 5 };

export const mockTakes: Take[] = [
  {
    id: 'take-1',
    songId: 'song-1',
    choice: 'male',
    createdAt: '2026-11-30T09:12:00Z',
    durationMs: 62000,
    score: {
      overall: 74,
      pitch: 71,
      timing: 82,
      stability: 69,
      lines: [],
      trickySpots: ['song-1-l6', 'song-1-l9'],
      tips: ['You tend to go flat on longer notes — support with more breath and think "up" as you hold.'],
    },
  },
  {
    id: 'take-2',
    songId: 'song-2',
    choice: 'male',
    createdAt: '2026-11-28T21:40:00Z',
    durationMs: 54000,
    score: { overall: 66, pitch: 61, timing: 78, stability: 64, lines: [], trickySpots: ['song-2-l3'], tips: [] },
  },
];

export const mockDailyPlan: Exercise[] = [
  { id: 'ex-1', kind: 'warmup', title: 'Lip trills', description: 'Slide gently from your lowest comfortable note to the top and back.', minutes: 2, done: true },
  { id: 'ex-2', kind: 'pitch', title: 'Match the note', description: 'Hear a note in your range and hold it steady for 4 seconds.', minutes: 3 },
  { id: 'ex-3', kind: 'tricky-spot', title: '“Tu jo paas ho…”', description: 'You were flat by ~35 cents here. Loop it at 0.85× speed.', minutes: 4, songId: 'song-1', lineId: 'song-1-l6' },
  { id: 'ex-4', kind: 'range', title: 'Stretch to A4', description: 'Five-note scales, moving up a semitone each time, stopping before strain.', minutes: 3 },
  { id: 'ex-5', kind: 'breath', title: '4-7-8 breathing', description: 'Builds support for long chorus notes.', minutes: 2 },
];

export const mockProgress: ProgressPoint[] = Array.from({ length: 14 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 10, 17 + i));
  return {
    date: d.toISOString().slice(0, 10),
    accuracy: Math.round(55 + i * 1.1 + Math.sin(i) * 4),
    rangeSemitones: 21 + Math.floor(i / 5),
    minutes: [8, 12, 0, 15, 10, 6, 20, 14, 0, 9, 16, 11, 18, 13][i],
  };
});

// ---------- draft generator (stand-in for the AI lyrics API) ----------

const GRADIENTS: [string, string][] = [
  ['#FF4F81', '#9B6BFF'],
  ['#4F8CFF', '#3DDC97'],
  ['#FF9A4F', '#FF4F81'],
  ['#9B6BFF', '#4F8CFF'],
];


/** The most characters of a style in the person's own words (CreateSongInput.styleText). */
export const STYLE_TEXT_MAX = 200;

/** A style described in words: one line, no angle brackets (it goes into prompts), within STYLE_TEXT_MAX; empty when there is none. */
export const cleanStyleText = (text: string | undefined): string =>
  (text ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, STYLE_TEXT_MAX).trim();

/** The most styles mixed in with the main one (CreateSongInput.blendGenres): three styles in all. */
export const BLEND_MAX = 2;

/** The styles to mix in: known, each once, never the main style, at most BLEND_MAX. */
export const cleanBlendGenres = (genre: Genre, blend: readonly Genre[] | undefined): Genre[] =>
  [...new Set(blend ?? [])].filter((g) => g !== genre && (GENRES as readonly string[]).includes(g)).slice(0, BLEND_MAX);

/** A new draft song with the user's choices and no lyrics yet: the AI or the user writes the title and lines. */
export function newSong(input: CreateSongInput): Song {
  const id = `song-${Date.now()}`;
  // The genre sets the tempo range; slow / medium / fast is a place inside it (tempo.ts). A tempo the
  // person's instructions ask for wins, kept inside the genre's range.
  const instructions = cutInstructions(input.instructions ?? '');
  const asked = songDirections(instructions).bpm;
  const bpm = asked ? clampGenreBpm(input.genre, asked) : genreBpm(input.genre, input.tempo);
  return {
    id,
    title: 'Untitled Song',
    thoughts: input.thoughts,
    mood: input.mood,
    genre: input.genre,
    language: input.language,
    bpm,
    key: 'C major',
    isDuet: input.isDuet,
    rhythm: input.rhythm ?? 'auto',
    light: input.light ?? false,
    source: 'ai',
    instruments: input.instruments ?? [],
    ownVoice: input.ownVoice ?? false,
    ...(cleanStyleText(input.styleText) ? { styleText: cleanStyleText(input.styleText) } : {}),
    ...(cleanBlendGenres(input.genre, input.blendGenres).length ? { blendGenres: cleanBlendGenres(input.genre, input.blendGenres) } : {}),
    ...(input.lyrics && input.lyricsLocked ? { lyricsLocked: true } : {}),
    ...(instructions ? { instructions } : {}),
    createdAt: new Date().toISOString(),
    coverGradient: GRADIENTS[hash(id) % GRADIENTS.length],
    lines: [],
    durationMs: 0,
    status: 'draft',
    archived: false,
    picture: null,
  };
}

/** Recomputes timings + melody after lyrics are edited. */
export function relayoutSong(song: Song): Song {
  const lines = buildLines(
    song.id,
    song.lines.map((l) => ({ section: l.section, text: l.text, part: l.part, spoken: l.spoken })),
    song.bpm,
  );
  return { ...song, lines, durationMs: Math.round((lines.at(-1)?.endMs ?? 0) + phraseMs(song.bpm)) };
}

export const MOODS = ['happy', 'sad', 'romantic', 'energetic', 'calm', 'nostalgic', 'hopeful'] as const;
export const GENRES = [
  'pop', 'dancePop', 'edm', 'house', 'disco',
  'bollywood', 'bollywoodRomantic', 'bollywoodDance', 'bollywood90s', 'retroBollywood',
  'ghazal', 'filmiGhazal', 'modernGhazal', 'sufiGhazal', 'qawwali', 'sufiRock',
  'bhangra', 'punjabiPop', 'garba', 'rajasthaniFolk', 'baul', 'indieFolk',
  'hindustani', 'thumri', 'bhajan', 'indianFusion',
  'rock', 'softRock', 'acoustic', 'country', 'blues',
  'lofi', 'rnb', 'hipHop', 'jazz', 'reggae',
] as const;
/** The styles a song can have, grouped by music type in the order the pickers show them. */
export const GENRE_GROUPS: readonly { id: string; label: string; genres: readonly Genre[] }[] = [
  { id: 'pop', label: 'Pop and dance', genres: ['pop', 'dancePop', 'edm', 'house', 'disco'] },
  { id: 'bollywood', label: 'Bollywood', genres: ['bollywood', 'bollywoodRomantic', 'bollywoodDance', 'bollywood90s', 'retroBollywood'] },
  { id: 'ghazalSufi', label: 'Ghazal and Sufi', genres: ['ghazal', 'filmiGhazal', 'modernGhazal', 'sufiGhazal', 'qawwali', 'sufiRock'] },
  { id: 'folk', label: 'Folk and regional', genres: ['bhangra', 'punjabiPop', 'garba', 'rajasthaniFolk', 'baul', 'indieFolk'] },
  { id: 'classical', label: 'Classical and devotional', genres: ['hindustani', 'thumri', 'bhajan', 'indianFusion'] },
  { id: 'rock', label: 'Rock and acoustic', genres: ['rock', 'softRock', 'acoustic', 'country', 'blues'] },
  { id: 'chill', label: 'Chill and urban', genres: ['lofi', 'rnb', 'hipHop', 'jazz', 'reggae'] },
];
export const RHYTHMS = ['auto', 'keherwa', 'dadra', 'rupak', 'teentaal', 'straight', 'swing', 'waltz'] as const;
export const INSTRUMENTS = ['drums', 'tabla', 'dholak', 'harmonium', 'sitar', 'santoor', 'sarangi', 'shehnai', 'flute', 'guitar', 'piano', 'strings', 'bass', 'synth'] as const;

/** Genres sung as ghazals: their lyrics are written as couplets with a refrain. */
export const GHAZAL_GENRES: readonly Genre[] = ['ghazal', 'filmiGhazal', 'modernGhazal', 'sufiGhazal'];
export const LANGUAGES = ['hindi', 'hinglish', 'english', 'punjabi', 'urdu', 'bengali', 'tamil', 'telugu', 'nepali', 'spanish', 'french'] as const;

export const MOOD_EMOJI: Record<(typeof MOODS)[number], string> = {
  happy: '😊',
  sad: '😢',
  romantic: '💕',
  energetic: '⚡',
  calm: '🌙',
  nostalgic: '📼',
  hopeful: '🌅',
};
