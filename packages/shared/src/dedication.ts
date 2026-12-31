import { shayariLanguageFor, type ShayariLanguage } from './shayari.ts';
import type { CreateSongInput, Language, Mood } from './types.ts';
import { PHOTO_LIMITS } from './photos.ts';

/** "For someone": a spoken shayari for one person, then a song for them, in one video. */
export const DEDICATION_OCCASIONS = ['birthday', 'newYear', 'anniversary', 'wedding', 'farewell', 'thanks', 'achievement', 'justBecause'] as const;
export type DedicationOccasion = (typeof DEDICATION_OCCASIONS)[number];

/** (photos.ts already has DEDICATION_LIMITS, for the dedication strip on photo videos.) */
export const DEDICATION_INPUT_LIMITS = {
  name: 40,
  relation: 80,
  from: 60,
  occasionName: 40,
  details: 1500,
  detailsMin: 10,
  tributeLine: 70,
  openingMin: 4,
  // The writer gives six lines (TRIBUTE_LINES); a gift saved while it gave twelve must still save.
  openingMax: 12,
  // Nothing is spoken after the song now; a gift saved before still carries its closing lines.
  closingMin: 0,
  closingMax: 4,
  photos: 20,
  creator: 60,
} as const;

/** The shayari before the song is spoken in about this long; then the song comes in. */
export const OPENING_SPOKEN_MS = 30_000;

/** The lines the writer is asked for: six short ones make at most 30 s spoken. Nothing is spoken after the song. */
export const TRIBUTE_LINES = { opening: 6 } as const;

/** A dedication video is never shorter than two minutes or longer than two and a half. */
export const DEDICATION_VIDEO_MS = { min: 120_000, max: 150_000 } as const;

/** How long it is made for its photos: two minutes for one or two, 10 s more for each one after. */
export function videoLengthMs(photos: number): number {
  const { min, max } = DEDICATION_VIDEO_MS;
  return Math.min(max, Math.max(min, min + (photos - 2) * 10_000));
}

/** The song's lines for that length: after the shayari, a line takes about 4.75 s at a film song's tempo. */
export function dedicationSongLines(photos: number): number {
  return Math.min(14, Math.max(10, photos + 6));
}

export type ReciteVoice = 'male' | 'female';

export interface DedicationPerson {
  name: string;
  relation: string;
  occasion: DedicationOccasion;
  /** An occasion the person added themselves ("Diwali"); `occasion` is then justBecause. */
  occasionName?: string;
  details: string;
  from: string;
  language: Language;
}

/** The shayari: a title, lines spoken before the song and lines spoken after it. */
export interface Tribute {
  headline: string;
  opening: string[];
  closing: string[];
}

export interface RecitedPart {
  url: string;
  durationMs: number;
  lines: { text: string; startMs: number; endMs: number }[];
}

export interface Recitation {
  voice: ReciteVoice;
  opening: RecitedPart;
  closing: RecitedPart | null;
  /** tributeKey of the tribute that was spoken; a different key means the recitation is old. */
  tributeKey: string;
}

export interface Dedication {
  id: string;
  person: DedicationPerson;
  photoIds: string[];
  tribute: Tribute | null;
  songId: string | null;
  recitation: Recitation | null;
  videoId: string | null;
  credit: { show: boolean; creator: string };
  createdAt: string;
  updatedAt: string;
}

/** The language the tribute is written in: the chosen one for Hindi and Urdu, else from the letters the name and details are in. */
export function tributeLanguage(p: DedicationPerson): ShayariLanguage {
  if (p.language === 'hindi') return 'hindi';
  if (p.language === 'urdu') return 'urdu';
  return shayariLanguageFor(`${p.name}\n${p.details}`, p.language);
}

/** Stable text for the spoken lines (opening and closing, each trimmed). */
export function tributeKey(t: Tribute): string {
  return JSON.stringify([t.opening.map((s) => s.trim()), t.closing.map((s) => s.trim())]);
}

/** The credit card's lines; none when it is off. */
export function creditLines(c: Dedication['credit']): string[] {
  if (!c.show) return [];
  const creator = c.creator.trim();
  const last = 'Aashita.ai (Authentic Intelligence)';
  return creator ? [`Creativity - ${creator}`, last] : [last];
}

const GREETINGS: Record<DedicationOccasion, { en: string; hindi: string; hinglish: string; urdu: string }> = {
  birthday: { en: 'Happy Birthday, {name}!', hindi: 'जन्मदिन मुबारक हो {name}!', hinglish: 'Janamdin mubarak ho {name}!', urdu: 'سالگرہ مبارک {name}!' },
  newYear: { en: 'Happy New Year, {name}!', hindi: 'नया साल मुबारक हो {name}!', hinglish: 'Naya saal mubarak ho {name}!', urdu: 'نیا سال مبارک {name}!' },
  anniversary: { en: 'Happy Anniversary, {name}!', hindi: 'सालगिरह मुबारक हो {name}!', hinglish: 'Saalgirah mubarak ho {name}!', urdu: 'سالگرہ مبارک {name}!' },
  wedding: { en: 'Congratulations on your wedding, {name}!', hindi: 'शादी की बहुत बधाई {name}!', hinglish: 'Shaadi ki bahut badhai {name}!', urdu: 'شادی بہت مبارک {name}!' },
  farewell: { en: 'Farewell, {name}. We will miss you!', hindi: 'अलविदा {name}, आपकी बहुत याद आएगी!', hinglish: 'Alvida {name}, aapki bahut yaad aayegi!', urdu: 'الوداع {name}، آپ بہت یاد آئیں گے!' },
  thanks: { en: 'Thank you, {name}!', hindi: 'शुक्रिया {name}!', hinglish: 'Shukriya {name}!', urdu: 'شکریہ {name}!' },
  achievement: { en: 'Congratulations, {name}!', hindi: 'बहुत बधाई {name}!', hinglish: 'Bahut badhai {name}!', urdu: 'بہت مبارک {name}!' },
  justBecause: { en: 'This one is for you, {name}!', hindi: 'ये आपके लिए है {name}!', hinglish: 'Ye aapke liye hai {name}!', urdu: 'یہ آپ کے لیے ہے {name}!' },
};

/** A greeting for the occasion in the song's language (other languages: English). The name goes in as written. */
export function occasionGreeting(o: DedicationOccasion, name: string, language: Language): string {
  const g = GREETINGS[o];
  const text = language === 'hindi' ? g.hindi : language === 'hinglish' ? g.hinglish : language === 'urdu' ? g.urdu : g.en;
  return text.replace('{name}', () => name);
}

const MOOD: Record<DedicationOccasion, Mood> = {
  birthday: 'happy',
  newYear: 'happy',
  wedding: 'happy',
  achievement: 'happy',
  anniversary: 'romantic',
  farewell: 'nostalgic',
  thanks: 'hopeful',
  justBecause: 'hopeful',
};

const OCCASION_WORDS: Record<DedicationOccasion, string> = {
  birthday: 'their birthday',
  newYear: 'the New Year',
  anniversary: 'their anniversary',
  wedding: 'their wedding',
  farewell: 'their farewell',
  thanks: 'saying thank you to them',
  achievement: 'their achievement',
  justBecause: 'no special occasion, just because',
};

const THOUGHTS_MAX = 2000;

/** The song for this person: everything the lyric writer needs, with the name and the greeting always kept. */
export function dedicationSongInput(p: DedicationPerson, t: Tribute, photoIds: string[]): CreateSongInput {
  const name = p.name.trim();
  const relation = p.relation.trim();
  const from = p.from.trim();
  const greeting = occasionGreeting(p.occasion, name, p.language);
  const head = `A song for ${name}${relation ? ` (${relation})` : ''}${from ? `, from ${from}` : ''}, for ${p.occasionName?.trim() || OCCASION_WORDS[p.occasion]}.`;
  // The video is 2 to 2½ minutes long by its photos (videoLengthMs), so the song is kept to a count of lines.
  const lines = dedicationSongLines(photoIds.length);
  const last = lines > 10 ? 4 : 2;
  const chorus = `Keep the song short, ${lines} lines in all: a 4-line chorus, then ${lines - 4 - last} lines of verse, then a ${last}-line chorus. The first line sings the name, like "${name}… o ${name}…", and the next praises them. The last chorus is a greeting for ${name}: "${greeting}". Not every detail has to fit: take the ones that matter most.`;
  // The video shows one of their photos for each two lines (apps/api/src/photos/story.ts).
  const pictures = photoIds.length
    ? 'Write in pairs of lines. Each pair of a verse takes its picture from one of their photos, going through them in order: the smile, the place, what they are doing. Sing it to them as heartfelt praise; never list their clothes or describe a photo.'
    : '';
  const spoken = `A shayari is spoken before the song; do not repeat its lines: ${t.opening.map((s) => s.trim()).join(' / ')}`;
  const join = (details: string) => [head, details, chorus, pictures, spoken].filter(Boolean).join('\n');
  let details = p.details.trim();
  let thoughts = join(details);
  if (thoughts.length > THOUGHTS_MAX) {
    details = details.slice(0, Math.max(0, details.length - (thoughts.length - THOUGHTS_MAX))).trimEnd();
    thoughts = join(details);
  }
  // Still too long (very long shayari lines): the spoken lines give way, never the name or greeting.
  if (thoughts.length > THOUGHTS_MAX) thoughts = [head, chorus].join('\n').slice(0, THOUGHTS_MAX);
  return {
    thoughts,
    mood: MOOD[p.occasion],
    genre: p.language === 'english' || p.language === 'spanish' || p.language === 'french' ? 'pop' : 'bollywood',
    language: p.language,
    isDuet: false,
    tempo: 'medium',
    // The song is written from all of them, as its video shows them all.
    photoIds: photoIds.slice(0, PHOTO_LIMITS.videoMax),
  };
}
