/**
 * Finds the lyric lines in the words Whisper wrote down. Only consonants are compared, as sounds, so
 * the same word matches in Devanagari, Gurmukhi and English letters, and however it is split.
 */

import { syllableCount } from '../shared.ts';

export interface HeardWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface WordMatch {
  /** 0..1, how much of the line was heard. */
  share: number;
  startMs: number;
  endMs: number;
  /**
   * Per word of the line (split on spaces): where it was heard; null when it has consonants but none
   * of them were heard (the singer left it out or sang something else); undefined when it has no
   * consonants to look for ("I", "a", "आओ").
   */
  words: ({ startMs: number; endMs: number } | null | undefined)[];
}

const SOUNDS: Record<string, string> = {};
for (const [sound, letters] of [
  ['k', 'कखਕਖ'], ['g', 'गघਗਘ'], ['c', 'चछਚਛ'], ['j', 'जझਜਝ'], ['t', 'टठतथਟਠਤਥ'], ['d', 'डढदधਡਢਦਧ'], ['n', 'नणङञਨਣਙਞ'],
  ['p', 'पफਪਫ'], ['b', 'बभਬਭ'], ['m', 'मਮ'], ['r', 'रਰੜ'], ['l', 'लळਲ'], ['v', 'वਵ'], ['s', 'सशषਸ'],
]) for (const letter of letters) SOUNDS[letter] = sound;

/** The consonant sounds of a word; h, y and nasal marks (also an n before a stop) come and go, so they are left out. */
export function consonants(word: string): string {
  const text = word
    .normalize('NFD')
    .toLowerCase()
    // An n sung into a stop is a nasal mark that Indian scripts leave out: "angadaai" is अंगडाई.
    .replace(/n(?=[kgcjtdpbqz]h?(?:[aeiou]|$))/g, '')
    // A nasal mark at the end is the n that romanised Hindi writes: "jahan" is जहां, "main" मैं.
    .replace(/[\u0901\u0902\u0A02\u0A70]$/, 'n')
    .replace(/[डढ]़/g, 'र')
    .replace(/tion/g, 'sn').replace(/ght/g, 't').replace(/ch+/g, 'C').replace(/sh/g, 's').replace(/ph/g, 'p').replace(/x/g, 'ks')
    .replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k').replace(/f/g, 'p').replace(/z/g, 'j').replace(/w/g, 'v').replace(/C/g, 'c');
  let out = '';
  for (const ch of text) {
    const sound = SOUNDS[ch] ?? (/[kgcjtdnpbmrlvs]/.test(ch) ? ch : '');
    if (sound && out.at(-1) !== sound) out += sound;
  }
  return out;
}

const CLOSE = new Set(['kg', 'td', 'pb', 'cj', 'bv', 'dr', 'cs', 'mn', 'js', 'tr', 'pv'].flatMap((p) => [p, p[1] + p[0]]));
const alike = (a: string, b: string) => (a === b ? 1 : CLOSE.has(a + b) ? 0.3 : -1);
const OPEN = -1.2;
/** Breaks ties only: far below any real difference in score. */
const EARLIER = 1e-7;
const EXTEND = -0.15;
/** Words of a line further apart than this are not one line, unless nothing at all was heard between them. */
const SPLIT_MS = 3000;
/** A singer who leaves words out may wait in silence this long inside a line. */
const SILENT_SPLIT_MS = 8000;
/** Whisper stretches a line's first word back over the silence before it; a syllable takes at most this. */
const FIRST_SYLLABLE_MS = 300;

/** A word with no consonants this close before a line's first heard word may be its first word. */
const LEAD_GAP_MS = 1000;

/**
 * A line heard to less than this share of its sounds was left out by the singer. On a real song with a
 * verse nobody sang (test/timing.test.ts), its lines came to 0.22 and under, and the lines sung to 0.7
 * and more.
 */
export const LEFT_OUT_SHARE = 0.4;
/** A line with fewer sounds than this ("ओ आओ") can't be told from noise: it is never counted as left out. */
const JUDGED_SOUNDS = 3;

/**
 * The lines (indexes) not heard sung. Lines in a script consonants() can't read (Urdu, Bengali, Tamil,
 * Telugu) are never counted. Undefined when no words were written down.
 */
export function linesLeftOut(texts: string[], words: HeardWord[]): number[] | undefined {
  if (!words.length) return undefined;
  const matches = matchWords(texts, words);
  const sounds = (text: string) => text.split(/\s+/).reduce((n, w) => n + consonants(w).length, 0);
  return texts.flatMap((text, i) => (sounds(text) >= JUDGED_SOUNDS && (matches[i]?.share ?? 0) < LEFT_OUT_SHARE ? [i] : []));
}

/** For each line, where its words were heard (in order); undefined when none were. */
export function matchWords(texts: string[], words: HeardWord[]): (WordMatch | undefined)[] {
  const split = texts.map((text) => text.split(/\s+/).filter(Boolean));
  const a = split.flatMap((ws, line) => ws.flatMap((w, word) => [...consonants(w)].map((sound) => ({ sound, line, word }))));
  const b = words.flatMap((word) => [...consonants(word.text)].map((sound) => ({ sound, word })));
  const n = a.length;
  const m = b.length;
  // Global alignment with cheap long gaps. State 0: paired, 1: lyric not heard, 2: heard, not in the lyrics.
  const score = [0, 1, 2].map(() => Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(-Infinity)));
  const prev = [0, 1, 2].map(() => Array.from({ length: n + 1 }, () => new Int8Array(m + 1).fill(-1)));
  score[0][0][0] = 0;
  const step = (to: number, i: number, j: number, pi: number, pj: number, add: (from: number) => number) => {
    for (let from = 0; from < 3; from++) {
      const v = score[from][pi][pj] + add(from);
      if (v > score[to][i][j]) {
        score[to][i][j] = v;
        prev[to][i][j] = from;
      }
    }
  };
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++) {
      // Of two equal ways, the one that pairs with earlier heard words: a sung repeat comes after.
      if (i && j) step(0, i, j, i - 1, j - 1, () => alike(a[i - 1].sound, b[j - 1].sound) - j * EARLIER);
      if (i) step(1, i, j, i - 1, j, (from) => (from === 1 || (i === 1 && j === 0) ? EXTEND : OPEN));
      if (j) step(2, i, j, i, j - 1, (from) => (from === 2 || (i === 0 && j === 1) ? EXTEND : OPEN));
    }
  const hits: HeardWord[][] = texts.map(() => []);
  // The heard words each lyric word's sounds were paired with, in order.
  const heardAs: HeardWord[][][] = split.map((ws) => ws.map(() => []));
  let i = n;
  let j = m;
  let k = [0, 1, 2].reduce((x, y) => (score[y][n][m] > score[x][n][m] ? y : x));
  while (i > 0 || j > 0) {
    const from = prev[k][i][j];
    if (k === 0 && alike(a[i - 1].sound, b[j - 1].sound) > 0) {
      const { line, word } = a[i - 1];
      hits[line].unshift(b[j - 1].word);
      heardAs[line][word].unshift(b[j - 1].word);
    }
    if (k !== 2) i--;
    if (k !== 1) j--;
    k = from;
  }
  const order = new Map(words.map((w, i) => [w, i]));
  return texts.map((_, line) => {
    // The longest run of hits with no long break; a stray word far away doesn't count.
    const runs: HeardWord[][] = [];
    for (const w of hits[line]) {
      const run = runs.at(-1);
      const last = run?.at(-1);
      const gap = last ? w.startMs - last.endMs : Infinity;
      const silent = last !== undefined && order.get(w)! - order.get(last)! <= 1;
      if (run && (gap < SPLIT_MS || (silent && gap < SILENT_SPLIT_MS))) run.push(w);
      else runs.push([w]);
    }
    const run = runs.sort((x, y) => y.length - x.length)[0];
    if (!run) return undefined;
    // A line that opens with words of no consonants ("Ye", "O") starts at such words heard just before.
    const lead = split[line].findIndex((w) => consonants(w));
    let first = run[0];
    for (let k = 0, at = order.get(first)!; k < lead && at > 0; k++, at--) {
      const before = words[at - 1];
      if (consonants(before.text) || first.startMs - before.endMs > LEAD_GAP_MS) break;
      first = before;
    }
    const startMs = Math.max(first.startMs, first.endMs - syllableCount(first.text) * FIRST_SYLLABLE_MS);
    const inRun = new Set(run);
    const times = split[line].map((w, word) => {
      if (!consonants(w)) return undefined;
      const at = heardAs[line][word].filter((h) => inRun.has(h));
      if (!at.length) return null;
      // The line's first word was stretched back over the silence like the line's start.
      return { startMs: at[0] === run[0] ? startMs : at[0].startMs, endMs: at.at(-1)!.endMs };
    });
    return { share: run.length / a.filter((x) => x.line === line).length, startMs, endMs: run.at(-1)!.endMs, words: times };
  });
}
