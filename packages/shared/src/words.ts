import type { LineWord, LyricLine } from './types.ts';

/**
 * When each word of a line is sung. Songs timed since word timing store it per word (`line.words`,
 * measured from the vocal); for the others it is an estimate: the line's sung time (its notes) is
 * shared out by syllables, and a word starts on a note when one starts close to the estimate.
 */
export interface WordTiming {
  text: string;
  startMs: number;
  endMs: number;
  /** Pitch to show the word at: the note being sung as the word starts (null: the line has no notes). */
  midi: number | null;
  /**
   * The word's sung syllables, in order, their texts making up the word: each starts on a note when it
   * can, so a held note keeps its syllable (and the word) until the next one is sung.
   */
  parts: WordPart[];
}

export interface WordPart {
  text: string;
  startMs: number;
  endMs: number;
}

/** A note start this close to the estimate is taken as the word's start. */
const SNAP_MS = 260;
const MIN_WORD_MS = 80;

/** Rough number of sung syllables: vowel groups in Latin script, letters that carry a vowel in Indic scripts. */
export function syllableCount(word: string): number {
  let n = 0;
  for (const g of word.toLowerCase().normalize('NFD').match(/[aeiouỹ]+/g) ?? []) n += g.length > 3 ? 2 : 1;
  // Consonants and independent vowels; a consonant joined to the next one (virama) has no vowel of its own.
  const indic = word.normalize('NFC').match(/[\u0904-\u0939\u0958-\u0961\u0A05-\u0A39\u0A59-\u0A5E](?![\u093C\u0A3C]?[\u094D\u0A4D])/g) ?? [];
  // A word's last bare consonant is silent ("प्यार" is one long syllable and a light one).
  n += indic.length > 1 && /[\u0915-\u0939\u0958-\u095F\u0A15-\u0A39]$/.test(word.replace(/[^\p{L}\p{M}]/gu, '')) ? indic.length - 1 : indic.length;
  return Math.max(1, n);
}

/** The words of a line with their times, in order: as measured when the line has them, else estimated from its first note to its end. */
export function wordTimings(line: Pick<LyricLine, 'text' | 'startMs' | 'endMs' | 'notes' | 'words'>): WordTiming[] {
  const words = line.text.split(/\s+/).filter(Boolean);
  if (!words.length || line.endMs <= line.startMs) return [];
  const notes: Span[] = line.notes
    .map((n) => ({ midi: n.midi, a: Math.max(line.startMs, n.startMs), b: Math.min(line.endMs, n.startMs + n.durMs) }))
    .filter((n) => n.b > n.a)
    .sort((x, y) => x.a - y.a);
  const pitchAt = (ms: number) => {
    const under = notes.find((n) => n.b > ms) ?? notes[notes.length - 1];
    return under ? under.midi : null;
  };
  if (line.words?.length === words.length) return measured(words, line.words, line, pitchAt, notes);
  const spans = notes.length ? notes : [{ midi: 0, a: line.startMs, b: Math.max(line.startMs + 1, line.endMs - 200) }];

  // The last syllable of a line is usually held, so it gets more than its share of the time.
  const weights = words.map(syllableCount);
  const HOLD = 0.6;
  weights[weights.length - 1] += HOLD;
  const total = weights.reduce((x, y) => x + y, 0);
  const sung = spans.reduce((s, n) => s + (n.b - n.a), 0);
  const at = (frac: number): number => {
    let left = frac * sung;
    for (const n of spans) {
      if (left < n.b - n.a) return n.a + left;
      left -= n.b - n.a;
    }
    return spans[spans.length - 1].b;
  };

  const starts: number[] = [];
  let acc = 0;
  for (let i = 0; i < words.length; i++) {
    const est = at(acc / total);
    acc += weights[i];
    const prev = starts[i - 1];
    let start = i === 0 ? spans[0].a : est;
    if (i > 0) {
      const near = spans.filter((n) => Math.abs(n.a - est) <= SNAP_MS && n.a > prev + MIN_WORD_MS);
      if (near.length) start = near.reduce((x, y) => (Math.abs(y.a - est) < Math.abs(x.a - est) ? y : x)).a;
      start = Math.max(start, prev + MIN_WORD_MS);
    }
    starts.push(Math.round(start));
  }
  const end = Math.max(starts[starts.length - 1] + MIN_WORD_MS, Math.round(spans[spans.length - 1].b));
  return words.map((text, i) => {
    const startMs = starts[i];
    const endMs = i + 1 < words.length ? starts[i + 1] : end;
    return { text, startMs, endMs, midi: pitchAt(startMs), parts: wordParts(text, startMs, endMs, notes) };
  });
}

/** A note starting this soon after a word's measured end is still that word, held on: the pitch track drops out for a breath or a wobble (310 and 450 ms gaps in held notes seen), a longer gap is a break. */
const HOLD_JOIN_MS = 500;

/** Measured word times, kept inside the line and in order, each at least MIN_WORD_MS long. */
function measured(words: string[], times: LineWord[], line: Pick<LyricLine, 'startMs' | 'endMs'>, pitchAt: (ms: number) => number | null, notes: Span[]): WordTiming[] {
  const n = words.length;
  const starts: number[] = [];
  for (let i = 0; i < n; i++) {
    const lo = i ? starts[i - 1] + MIN_WORD_MS : line.startMs;
    const hi = Math.max(lo, line.endMs - (n - i) * MIN_WORD_MS);
    starts.push(Math.round(Math.min(hi, Math.max(lo, times[i].startMs))));
  }
  return words.map((text, i) => {
    const startMs = starts[i];
    const next = i + 1 < n ? starts[i + 1] : line.endMs;
    // A word ends when it is sung out, or when the next begins. The vocal's notes say when it is sung out:
    // the measured end of a held vowel often comes early, so a note sung on past it keeps the word.
    let end = Math.min(next, times[i].endMs);
    for (const n of notes) if (n.a <= end + HOLD_JOIN_MS && n.b > end && n.a < next) end = Math.min(next, n.b);
    const endMs = Math.round(Math.max(startMs + Math.min(MIN_WORD_MS, next - startMs), end));
    return { text, startMs, endMs, midi: pitchAt(startMs), parts: wordParts(text, startMs, endMs, notes) };
  });
}

/** How far through its words a line is, as [words finished, 0..1 through the current one]. */
export function wordProgress(words: WordTiming[], ms: number): { index: number; frac: number } {
  if (!words.length || ms < words[0].startMs) return { index: -1, frac: 0 };
  let i = words.length - 1;
  while (i > 0 && ms < words[i].startMs) i--;
  const w = words[i];
  return { index: i, frac: Math.max(0, Math.min(1, (ms - w.startMs) / Math.max(1, w.endMs - w.startMs))) };
}

// ---------- syllables ----------

/** A stretch of a note inside a line. */
interface Span {
  midi: number;
  a: number;
  b: number;
}

/** Indic scripts: consonants, independent vowels, and the marks that join a consonant to the next. */
const CONSONANT = /[\u0915-\u0939\u0958-\u095F\u0978-\u097F\u0A15-\u0A39\u0A59-\u0A5E]/;
const VOWEL_LETTER = /[\u0904-\u0914\u0960\u0961\u0972-\u0977\u0A05-\u0A14]/;
const VIRAMA = /[\u094D\u0A4D]/;
const NUKTA = /[\u093C\u0A3C]/;
/** Vowel signs (Devanagari and Gurmukhi). */
const VOWEL_SIGN = /[\u{93E}-\u{94C}\u{94E}\u{94F}\u{962}\u{963}\u{A3E}-\u{A4C}]/u;
/** A consonant joined by virama to the next, starting an akshara (a conjunct: the "bb" of mohabbat). */
const JOINED_START = /^[\u0915-\u0939\u0958-\u095F\u0978-\u097F\u0A15-\u0A39\u0A59-\u0A5E][\u093C\u0A3C]?[\u094D\u0A4D]/;
/** A word-final conjunct into r, y or v keeps its "a" (mitr: mi-tra, saty: sat-ya, fikr: fi-kar). */
const SOUNDED_END = /[\u094D\u0A4D][\u0930\u092F\u0935\u0A30\u0A2F\u0A35][^\p{L}\p{M}]*$/u;
/** Consonants and vowel letters that are sounded (not joined on to the next by virama). */
const SOUNDED = /[\u0904-\u0939\u0958-\u0961\u0972-\u097F\u0A05-\u0A39\u0A59-\u0A5E](?![\u093C\u0A3C]?[\u094D\u0A4D])/g;
/** Long vowels, as signs or letters. */
const LONG_SIGN = /[\u093E\u0940\u0942\u0947\u0948\u094B\u094C\u0949\u094A\u094F\u0A3E\u0A40\u0A42\u0A47\u0A48\u0A4B\u0A4C\u0906\u0908\u090A\u090F\u0910\u0913\u0914\u0A06\u0A08\u0A0A\u0A0F\u0A10\u0A13\u0A14]/;
/** Nasal and end-of-syllable signs: anusvara, candrabindu, visarga, tippi, bindi, addak. */
const NASAL = /[\u0900-\u0903\u0A01-\u0A03\u0A70\u0A71]/;
const INDIC = /[\u0900-\u097F\u0A00-\u0A7F]/;
const LATIN_VOWEL = /[aeiouàáâäèéêëìíîïòóôöùúûü]/i;
/**
 * Two Latin letters written for one consonant: the syllable after takes both ("li-khe", "ta-jhe").
 * Not "ng": between vowels it is two ("ran-geen", "an-ga-daa-i").
 */
const DIGRAPH = /^(?:kh|gh|ch|jh|th|dh|ph|bh|sh|zh)$/i;
/** Two vowels written together but sung apart: "ko-i", "hu-a", "du-a", "su-i". */
const HIATUS = /^(?:oi|ua|ia|ui|io|ue)$/i;

interface Akshara {
  text: string;
  /** Holds a consonant or vowel letter (not only punctuation). */
  letter: boolean;
  /** A consonant with its inherent "a" only, which Hindi often leaves unsung. */
  bare: boolean;
}

/** Indic text in aksharas: a consonant (with those joined to it) or a vowel letter, with the signs after it. */
function aksharas(word: string): Akshara[] {
  const out: Akshara[] = [];
  let joined = false;
  for (const ch of word) {
    const base = CONSONANT.test(ch) || VOWEL_LETTER.test(ch);
    let cur = out.at(-1);
    if (!cur || (base && cur.letter && !joined)) out.push((cur = { text: '', letter: false, bare: false }));
    cur.text += ch;
    if (base && !cur.letter) {
      cur.letter = true;
      cur.bare = CONSONANT.test(ch);
    } else if (!base && !NUKTA.test(ch) && !VIRAMA.test(ch) && /\p{M}/u.test(ch)) cur.bare = false;
    if (VIRAMA.test(ch)) joined = true;
    else if (base) joined = false;
  }
  return out;
}

/**
 * Where Hindi leaves the inherent "a" unsung (schwa deletion): at the end of a word, and between a
 * sung vowel and a consonant with a vowel (right to left: "धड़कन" is dhaḍ-kan, "समझा" sam-jhā).
 * It is kept before a conjunct ("मोहब्बत" mo-hab-bat), and at the end after one into r, y or v ("मित्र").
 */
function silentA(ak: Akshara[]): boolean[] {
  const silent = ak.map(() => false);
  const n = ak.length;
  if (n > 1 && ak[n - 1].bare && !SOUNDED_END.test(ak[n - 1].text)) silent[n - 1] = true;
  for (let i = n - 2; i >= 1; i--) {
    const next = ak[i + 1].text;
    if (ak[i].bare && !silent[i + 1] && !silent[i - 1] && CONSONANT.test(next) && !JOINED_START.test(next)) silent[i] = true;
  }
  return silent;
}

/** Latin text split into syllables: one vowel group each, a consonant between two going with the second. */
function latinSyllables(word: string): string[] {
  const chars = [...word];
  const groups: [number, number][] = [];
  chars.forEach((ch, i) => {
    if (!LATIN_VOWEL.test(ch)) return;
    const last = groups.at(-1);
    if (last && last[1] === i) {
      // A vowel group is one syllable unless two of its vowels are sung apart: "ko·i", "hu·a" ("qu" is one
      // consonant), or a vowel after a long one ("aa·i·na", "bi·taa·un").
      const prev = chars[i - 1].toLowerCase();
      const cur = ch.toLowerCase();
      const apart = (HIATUS.test(prev + cur) && !(prev === 'u' && /q/i.test(chars[i - 2] ?? ''))) || (i - 2 >= last[0] && chars[i - 2].toLowerCase() === prev && prev !== cur);
      if (!apart) {
        last[1] = i + 1;
        return;
      }
    }
    groups.push([i, i + 1]);
  });
  if (groups.length < 2) return [word];
  const cuts: number[] = [];
  for (let g = 1; g < groups.length; g++) {
    const from = groups[g - 1][1];
    const to = groups[g][0];
    const letters = chars.slice(from, to).join('');
    // Before the last consonant, or the last two when they spell one; at once for two vowels apart ("ka-hin").
    const take = letters.length >= 2 && DIGRAPH.test(letters.slice(-2)) ? 2 : Math.min(1, letters.length);
    cuts.push(to - take);
  }
  const out: string[] = [];
  let at = 0;
  for (const c of cuts) {
    out.push(chars.slice(at, c).join(''));
    at = c;
  }
  out.push(chars.slice(at).join(''));
  return out;
}

/**
 * A word's sung syllables, their texts making up the word (punctuation stays with its neighbour):
 * "हज़ारों" ह·ज़ा·रों, "धड़कन" धड़·कन, "hazaaron" ha·zaa·ron.
 */
export function syllables(word: string): string[] {
  const nfc = word.normalize('NFC');
  // A hyphen joins two words, each split on its own ("शाम-सवेरे" शाम-·स·वे·रे, "baaton-baaton").
  const pieces = nfc.split(/(?<=[-\u{2010}-\u{2015}])(?=\p{L})/u);
  if (pieces.length > 1) return pieces.flatMap(syllables);
  if (INDIC.test(nfc)) {
    const ak = aksharas(nfc);
    const silent = silentA(ak);
    const out: string[] = [];
    ak.forEach((a, i) => {
      if (silent[i] && out.length) out[out.length - 1] += a.text;
      else out.push(a.text);
    });
    return out.length ? out : [nfc];
  }
  return latinSyllables(nfc);
}

/**
 * How long a syllable is, as a share of the time it gets when no note says: a long vowel twice a short
 * one, and a short vowel with a sign, or closed by a consonant or nasal ("लि", "धड़", "मं", "ish"), in between.
 */
function vowelWeight(text: string): number {
  if (LONG_SIGN.test(text)) return 2;
  if (INDIC.test(text)) return VOWEL_SIGN.test(text) || NASAL.test(text) || (text.match(SOUNDED)?.length ?? 0) > 1 ? 1.5 : 1;
  const m = text.match(/([aeiouàáâäèéêëìíîïòóôöùúûü]+)(.*)/i);
  if (!m) return 1;
  return m[1].length >= 2 ? 2 : /\p{L}/u.test(m[2]) ? 1.5 : 1;
}

/** A syllable is at least this long; a note this close to the word's edge starts no syllable of it. */
const MIN_PART_MS = 60;

/**
 * The word's syllables timed from the notes sung in it. A syllable starts where a note does: when there
 * are more note starts than syllables, at those after the longest breaks (a consonant stops the voice;
 * a note sung on into the next is mostly the same vowel moving). Syllables without a note of their own
 * share the time of the note they fall in by the length of their vowels.
 */
function wordParts(text: string, startMs: number, endMs: number, notes: Span[]): WordPart[] {
  const texts = syllables(text);
  const k = texts.length;
  if (k === 1 || endMs - startMs < k * MIN_PART_MS) return [{ text: texts.join(''), startMs, endMs }];
  const inWord = notes.filter((n) => n.b > startMs && n.a < endMs);
  // A word that starts before any voice (its start was heard early, or it opens on a consonant): the
  // first note sung in it is its first syllable, not the next one.
  const voice = inWord.length && inWord[0].a > startMs ? inWord[0].a : startMs;
  const onsets = inWord
    .map((n, i) => {
      const prev = inWord[i - 1];
      return { ms: n.a, gap: prev ? Math.max(0, n.a - prev.b) : 0, jump: prev ? Math.abs(n.midi - prev.midi) : 0 };
    })
    .filter((o) => o.ms > voice && o.ms >= startMs + MIN_PART_MS && o.ms <= endMs - MIN_PART_MS);
  const picked = [...onsets]
    .sort((x, y) => y.gap - x.gap || y.jump - x.jump || x.ms - y.ms)
    .slice(0, k - 1)
    .map((o) => o.ms)
    .sort((x, y) => x - y);
  // Stretches between the chosen note starts, and how many syllables each holds: one each, the rest
  // going where most time is left per syllable. The first stretch's sung time starts with the voice.
  const edges = [startMs, ...picked, endMs];
  const from = (s: number) => (s === 0 ? voice : edges[s]);
  const count = edges.slice(1).map(() => 1);
  for (let extra = k - count.length; extra > 0; extra--) {
    let best = 0;
    for (let s = 1; s < count.length; s++) if ((edges[s + 1] - from(s)) / count[s] > (edges[best + 1] - from(best)) / count[best]) best = s;
    count[best]++;
  }
  const starts: number[] = [];
  let t = 0;
  count.forEach((c, s) => {
    const group = texts.slice(t, t + c);
    const weights = group.map(vowelWeight);
    const total = weights.reduce((x, y) => x + y, 0);
    let at = from(s);
    group.forEach((_, j) => {
      starts.push(Math.round(j ? at : edges[s]));
      at += ((edges[s + 1] - from(s)) * weights[j]) / total;
    });
    t += c;
  });
  return texts.map((p, i) => ({ text: p, startMs: starts[i], endMs: i + 1 < k ? starts[i + 1] : endMs }));
}

/** How far through a word its fill is (0..1 of its syllables): the syllable being sung, and how far through it. */
export function partProgress(word: WordTiming, ms: number): { index: number; frac: number } {
  const parts = word.parts;
  if (!parts.length || ms < parts[0].startMs) return { index: -1, frac: 0 };
  let i = parts.length - 1;
  while (i > 0 && ms < parts[i].startMs) i--;
  const p = parts[i];
  return { index: i, frac: Math.max(0, Math.min(1, (ms - p.startMs) / Math.max(1, p.endMs - p.startMs))) };
}
