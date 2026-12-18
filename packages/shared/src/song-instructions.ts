/**
 * What a person's own instructions for their song ask of the music (Song.instructions, as people paste them
 * under their lyrics: "Tempo: approximately 96 BPM", "Warm Indian female playback voice", "Pronounce it as
 * “Ray-aan”", "Give special emotional emphasis to: “…”"). Read by rules, never by the AI: what they can't
 * place is left out, and the lyrics are never changed.
 */
import { lyricWords } from './lyrics-paste.ts';
import type { LyricLine, Part } from './types.ts';

/** The most characters of music notes taken into the music prompts. */
export const MUSIC_NOTES_MAX = 300;

/** A word the music model should sing as `sound` ("रेयान" as "Ray-aan"). */
export interface Pronunciation {
  word: string;
  sound: string;
}

export interface SongDirections {
  /** The tempo asked for. */
  bpm?: number;
  /** Who sings, when the instructions say and it is one voice. */
  voice?: Exclude<Part, 'both'>;
  pronounce: Pronunciation[];
  /** Lines to sing with special feeling, as the instructions quote them. */
  emphasis: string[];
  /** What they ask of the arrangement and the voice, in their words, within MUSIC_NOTES_MAX. Empty: nothing. */
  music: string;
}

const QUOTED = /["“”«»]([^"“”«»\n]{1,200})["“”«»]/g;
const quotes = (s: string) => [...s.matchAll(QUOTED)].map((m) => m[1].trim()).filter(Boolean);

/** A heading inside the instructions ("VOICE:", "Music:"), and what it is about. */
type Topic = 'voice' | 'pronounce' | 'music' | 'other';
const TOPIC_HEADING = /^(?:voice|vocals?|singer|singing|music|composition|arrangement|instruments?|instrumentation|style|mood|sound|(?:name\s+)?pronunciation|emphasis|lyrics)$/i;
function topicOf(heading: string): Topic {
  if (/pronunc/i.test(heading)) return 'pronounce';
  if (/voice|vocal|sing/i.test(heading)) return 'voice';
  if (/music|compos|arrange|instrument|style|mood|sound/i.test(heading)) return 'music';
  return 'other';
}

interface Sentence {
  text: string;
  topic: Topic;
}

/** The instructions as sentences, each with the heading it sits under. Bullets ("*", "•", "-") start a new item. */
function sentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  let topic: Topic = 'other';
  const items = text
    .split('\n')
    .flatMap((l) => l.split(/(?:^|\s)[*•▪·]\s+|^\s*[-–]\s+|\s[-–]\s+(?=[A-Zऀ-ॿ])/))
    .map((s) => s.trim())
    .filter(Boolean);
  for (let item of items) {
    // "…birthday ballad. VOICE:": the heading of what comes next, at the end of an item.
    const trailing = /(?:^|\s)([A-Z][A-Z &/]{1,38}[A-Z]):\s*$/.exec(item);
    let next: Topic | undefined;
    if (trailing) {
      next = topicOf(trailing[1]);
      item = item.slice(0, trailing.index).trim();
    }
    // "Voice: warm and soft": a heading with its words.
    const leading = /^([A-Za-z][A-Za-z &/]{1,38}):\s*(.*)$/.exec(item);
    if (leading && (TOPIC_HEADING.test(leading[1].trim()) || leading[1] === leading[1].toUpperCase())) {
      topic = topicOf(leading[1]);
      item = leading[2].trim();
    }
    for (const s of item.split(/(?<=[.!?।])\s+(?=\S)/)) if (s.trim()) out.push({ text: s.trim(), topic });
    if (next) topic = next;
  }
  return out;
}

const PRONOUNCE = /pronounc|\bwritten as\b|\bspel(?:led|t)\b|\bname is\b|उच्चारण/i;
const EMPHASIS = /emphas|\bstress\b|highlight|special (?:\w+ )?(?:focus|attention|feeling)/i;
const NEGATIVE = /\b(?:never|not|don[’']?t|no)\b|n[’']t\b/i;
/** Rules about the words rather than the music ("Preserve all lyrics", "Do not add any names"). */
const WORD_RULE = /^(?:never|don[’']?t|do not|avoid|no\b|only\b)|\b(?:preserve|lyrics|words|names?)\b.*\b(?:all|exact|add|change|keep|extra)\b|\b(?:add|change|keep|extra)\b.*\b(?:lyrics|words|names?)\b/i;
const TEMPO = /\bbpm\b|\btempo\b/i;

/** The tempo in "96 BPM", "Tempo: 96", "BPM 96"; undefined when there is none or it is not a tempo (40–220). */
function bpmOf(text: string): number | undefined {
  const m = /(\d{2,3})\s*bpm\b|\bbpm\s*[:\-=]?\s*(?:of\s+)?(?:about\s+|around\s+|approximately\s+|~\s*)?(\d{2,3})\b|\btempo\b[^.\n\d]{0,30}?(\d{2,3})\b/i.exec(text);
  const n = m ? Number(m[1] ?? m[2] ?? m[3]) : NaN;
  return n >= 40 && n <= 220 ? n : undefined;
}

const FEMALE = /\b(?:female|woman|women|girl|lady|mother|mom|mum)(?:[’']s)?\b|महिला|स्त्री/i;
const MALE = /\b(?:male|man|men|boy|father|dad)(?:[’']s)?\b|पुरुष/i;
/** "female playback voice", "a mother's voice", "Voice: male": a gender within four words of the voice. */
const VOICE_GENDER = /\b(female|male|woman|man|girl|boy|lady|mother|mom|mum|father|dad)(?:[’']s)?\s+(?:[\w-]+\s+){0,3}(?:voice|vocals?|singer|lead)\b|\b(?:voice|vocals?|singer)\s*[:\-–]\s*(?:a\s+)?(?:[\w-]+\s+){0,2}(female|male|woman|man)\b/gi;

function voiceOf(all: Sentence[]): SongDirections['voice'] {
  const found = new Set<'female' | 'male'>();
  for (const s of all) {
    if (NEGATIVE.test(s.text) || /\bduet\b/i.test(s.text)) continue;
    for (const m of s.text.matchAll(VOICE_GENDER)) found.add(FEMALE.test(m[1] ?? m[2]) ? 'female' : 'male');
    if (s.topic === 'voice' && !found.size) {
      if (FEMALE.test(s.text) && !MALE.test(s.text)) found.add('female');
      else if (MALE.test(s.text) && !FEMALE.test(s.text)) found.add('male');
    }
  }
  return found.size === 1 ? [...found][0] : undefined;
}

/** Pronunciations: "Pronounce “X” as “Y”", "“X” is pronounced “Y”", or "written as “X”" then "Pronounce it as “Y”". */
function pronunciationsOf(all: Sentence[]): Pronunciation[] {
  const out: Pronunciation[] = [];
  let subject = '';
  for (const s of all) {
    if (!PRONOUNCE.test(s.text) && s.topic !== 'pronounce') continue;
    const q = quotes(s.text);
    if (/\b(?:written as|name is|spel(?:led|t))\b/i.test(s.text) && q.length) subject = q[0];
    if (NEGATIVE.test(s.text)) continue;
    const pair =
      /pronounc\w*\s+["“]([^"”]+)["”]\s+(?:[\w-]+\s+){0,3}?as\s+["“]([^"”]+)["”]/i.exec(s.text) ??
      /["“]([^"”]+)["”]\s+(?:is\s+|should\s+be\s+|must\s+be\s+)?(?:pronounced|said|sung)\s+(?:[\w-]+\s+){0,2}?(?:as|like)\s+["“]([^"”]+)["”]/i.exec(s.text) ??
      /^["“]?([^\s"“”]{1,40})["”]?\s*(?:→|->|=)\s*["“]?([^"“”]{1,40}?)["”]?[.\s]*$/.exec(s.text);
    if (pair) out.push({ word: pair[1].trim(), sound: pair[2].trim() });
    else if (subject && /pronounc\w*\s+(?:it|the name|this name|his name|her name|the word)\b/i.test(s.text)) {
      const as = /\bas\s+["“]([^"”]+)["”]/i.exec(s.text);
      if (as) out.push({ word: subject, sound: as[1].trim() });
    }
  }
  const seen = new Set<string>();
  return out.filter((p) => p.word && p.sound && p.word !== p.sound && p.word.length <= 40 && p.sound.length <= 40 && !seen.has(p.word) && !!seen.add(p.word));
}

/**
 * What the person's instructions ask of the song: tempo, voice, how to say names, lines to sing with
 * feeling, and their notes on the arrangement. The notes keep their own words: first what is under a music
 * heading, then the rest, then the voice, as many whole sentences as fit MUSIC_NOTES_MAX, in their order.
 */
export function songDirections(instructions: string | undefined): SongDirections {
  const all = sentences((instructions ?? '').normalize('NFC'));
  const emphasis = all.filter((s) => EMPHASIS.test(s.text)).flatMap((s) => quotes(s.text));
  const notes = all.filter((s) => {
    if (s.topic === 'pronounce' || PRONOUNCE.test(s.text) || EMPHASIS.test(s.text) || WORD_RULE.test(s.text)) return false;
    // "Tempo: approximately 96 BPM, 4/4." is the tempo and nothing else.
    if (TEMPO.test(s.text) && s.text.replace(/tempo|bpm|approximately|about|around|\d+(?:\/\d+)?|[^\p{L}]/giu, '').length < 8) return false;
    return true;
  });
  const rank = (s: Sentence) => (s.topic === 'music' ? 0 : s.topic === 'voice' ? 2 : 1);
  const kept = new Set<Sentence>();
  let size = 0;
  for (const s of [...notes].sort((a, b) => rank(a) - rank(b))) {
    const add = s.text.length + (kept.size ? 1 : 0);
    if (size + add > MUSIC_NOTES_MAX) continue;
    kept.add(s);
    size += add;
  }
  const bpm = bpmOf(instructions ?? '');
  const voice = voiceOf(all);
  return {
    ...(bpm && { bpm }),
    ...(voice && { voice }),
    pronounce: pronunciationsOf(all),
    emphasis: [...new Set(emphasis)],
    music: notes
      .filter((s) => kept.has(s))
      .map((s) => s.text)
      .join(' ')
      .replace(/[<>]/g, ''),
  };
}

/**
 * A lyric line as the music model is given it: each word with a pronunciation is written as it should
 * sound ("मेरे रेयान" → "मेरे Ray-aan"). Only for the text sent to the model, never the song's own lines.
 */
export function respell(text: string, pronounce: readonly Pronunciation[]): string {
  let out = text.normalize('NFC');
  for (const { word, sound } of pronounce) {
    const w = word.normalize('NFC').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Whole words only: not inside a longer word, Devanagari signs included.
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${w}(?![\\p{L}\\p{M}\\p{N}])`, 'gu'), sound);
  }
  return out;
}

/** Indexes of the song's lines that sing an emphasised quote: the same words, or a line inside a quote of several lines. */
export function emphasisedLines(lines: readonly Pick<LyricLine, 'text'>[], emphasis: readonly string[]): number[] {
  const quoted = emphasis.map((e) => lyricWords(e).join(' ')).filter(Boolean);
  if (!quoted.length) return [];
  const out: number[] = [];
  lines.forEach((l, i) => {
    const words = lyricWords(l.text).join(' ');
    if (words && quoted.some((q) => q === words || (words.split(' ').length >= 3 && ` ${q} `.includes(` ${words} `)) || (q.split(' ').length >= 3 && ` ${words} `.includes(` ${q} `)))) out.push(i);
  });
  return out;
}
