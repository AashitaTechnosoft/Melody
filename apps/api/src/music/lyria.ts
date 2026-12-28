/**
 * Google Lyria music provider (Gemini API): makes songs while the GPU box is off, in about a minute
 * and a half for a 2.5-minute song (Lyria ~35 s, the split on the API server's CPU ~60 s).
 *
 * Protocol (verified against the Gemini API docs and a live call on 2026-12-12):
 *  - POST https://generativelanguage.googleapis.com/v1beta/interactions, headers `x-goog-api-key`
 *    and `Api-Revision: 2026-05-20`, body { model: "lyria-3.5", input: "<prompt with lyrics>" }.
 *  - The answer: { status: "completed", steps: [{ type: "model_output", content: [...] }] }, with a
 *    `text` block (the lyrics as sung, each line as "[15.7:] words", sections as "[[B1]]") and an
 *    `audio` block { mime_type: "audio/mpeg", data: <base64 MP3, 44.1 kHz stereo> }.
 *  - $0.08 a song, no free tier. Prompts naming an artist or quoting someone's lyrics are refused.
 *
 * No style LoRAs (those run on our GPU) and no own voice (Seed-VC needs the GPU): see routed.ts.
 *
 * Line times, best first: OpenAI's whisper-1 listening to Lyria's MP3 (~10-25 s, while the split runs;
 * word times too), then Lyria's own line times (sometimes missing: "[:]"), then the planned times.
 * Whisper on our own CPU would take minutes.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { relayoutSong, songBpm, syllableCount } from '../shared.ts';
import type { Language, LyricLine, Song } from '../shared.ts';
import type { AudioStorage } from '../storage/storage.ts';
import { computePartGates, type PartGates } from '../duet.ts';
import { ACESTEP_LANGUAGE, caption, keyScale, lyricsText, singableLines, songAudioPrefix } from './acestep.ts';
import { linesLeftOut, matchWords, type HeardWord, type WordMatch } from './heard-words.ts';
import { ffmpegRunner, type FfmpegRunner } from './own-voice.ts';
import type { GeneratedAudio, GeneratedSong, GenerationProgress, MusicProvider } from './provider.ts';
import type { SplitTrack, StemSplitClient } from './split.ts';
import { heardWords, placeWords, type HearWordsIn } from './timing.ts';
import type { StemVariants } from './variants.ts';

type Fetch = typeof fetch;

export const LYRIA_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const LYRIA_API_REVISION = '2026-05-20';
export const LYRIA_MODEL = 'lyria-3.5';
/** Lyria took 35 s for a 2.5-minute song; past this something is wrong and the user should hear so. */
const LYRIA_TIMEOUT_MS = 120_000;
/** A take that left a line out is sung once more. No more than that: each take costs money (and about a minute). */
export const LYRIA_MAX_TAKES = 2;

export interface LyriaClientOptions {
  apiKey: string;
  model?: string;
  fetch?: Fetch;
  timeoutMs?: number;
}

export interface LyriaSong {
  /** The song as MP3 (or what `mimeType` says). */
  audio: Uint8Array;
  mimeType: string;
  /** Lyria's text: the lyrics as sung, with line times. */
  text: string;
}

/** A refused Gemini API request, with its HTTP status. */
export class GeminiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'GeminiError';
  }
}

/** True when Gemini refused because the project's prepaid credits are used up (HTTP 402). */
export function isOutOfCredits(err: unknown): boolean {
  if (err instanceof GeminiError && err.status === 402) return true;
  return err instanceof Error && /prepayment credits are depleted/i.test(err.message);
}

const PROBE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface CreditsProbeOptions {
  apiKey: string;
  /** A cheap text model: the probe asks for one token. */
  model?: string;
  fetch?: Fetch;
  timeoutMs?: number;
}

/**
 * Whether the Gemini project still has credits, by a one-token request to a lite text model (it
 * costs next to nothing; with the credits used up every model answers 402, as Lyria does).
 * True: it has credits. False: they are used up. Undefined: no answer either way (network, outage).
 */
export function geminiCreditsProbe(opts: CreditsProbeOptions): () => Promise<boolean | undefined> {
  const doFetch = opts.fetch ?? globalThis.fetch;
  const model = opts.model ?? 'gemini-flash-lite-latest';
  return async () => {
    try {
      const res = await doFetch(`${PROBE_URL}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'ok' }] }], generationConfig: { maxOutputTokens: 1 } }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
      });
      const text = await res.text();
      if (res.ok) return true;
      if (isOutOfCredits(new GeminiError(text, res.status))) return false;
      return undefined;
    } catch {
      return undefined;
    }
  };
}

/** Minimal client for Lyria on the Gemini API's Interactions endpoint. */
export class LyriaClient {
  readonly model: string;
  private fetch: Fetch;

  constructor(private opts: LyriaClientOptions) {
    this.model = opts.model ?? LYRIA_MODEL;
    this.fetch = opts.fetch ?? globalThis.fetch;
  }

  async compose(prompt: string): Promise<LyriaSong> {
    const res = await this.fetch(LYRIA_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-revision': LYRIA_API_REVISION, 'x-goog-api-key': this.opts.apiKey },
      body: JSON.stringify({ model: this.model, input: prompt }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? LYRIA_TIMEOUT_MS),
    });
    const text = await res.text();
    let body: LyriaAnswer | undefined;
    try {
      body = JSON.parse(text);
    } catch {
      // reported below
    }
    if (!res.ok || !body) throw new GeminiError(`Lyria failed (HTTP ${res.status}): ${body?.error?.message ?? text.slice(0, 300)}`, res.status);
    if (body.status && body.status !== 'completed') throw new Error(`Lyria did not finish the song (status ${body.status}).`);
    const blocks = (body.steps ?? []).flatMap((s) => s.content ?? []);
    const audio = blocks.find((b) => b.type === 'audio' && typeof b.data === 'string' && b.data);
    if (!audio?.data) throw new Error('Lyria answered without audio.');
    return {
      audio: new Uint8Array(Buffer.from(audio.data, 'base64')),
      mimeType: audio.mime_type ?? 'audio/mpeg',
      text: blocks
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n'),
    };
  }
}

interface LyriaAnswer {
  status?: string;
  steps?: { type?: string; content?: { type?: string; text?: string; data?: string; mime_type?: string }[] }[];
  error?: { message?: string };
}

// ---------- song → prompt ----------

const minutes = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * The prompt: the same style words ACE-Step gets (caption), tempo, key and length, then the lyrics in
 * the same tagged form. Lyria repeats a chorus on its own when let, which leaves sung lines the song
 * does not have, so it is told to sing each section once.
 */
export function lyriaPrompt(song: Song): string {
  return [
    `${caption(song)}.`,
    `Tempo about ${Math.round(songBpm(song))} BPM, in ${keyScale(song.key)}. Length about ${minutes(song.durationMs)}.`,
    'Sing exactly these lyrics, every section once and in this order: do not repeat a chorus, add lines or leave any out. The words in square brackets are section names, not lyrics.',
    '',
    lyricsText(song),
  ].join('\n');
}

// ---------- Lyria's line times → the song's lines ----------

/** A line as Lyria sang it. */
export interface SungLine {
  /** Missing when Lyria gave no times ("[:] words"). */
  startMs?: number;
  /** Only when Lyria gave one ("[15.7:18.2]"). */
  endMs?: number;
  text: string;
  /** A section marker ([[C2]]) comes next: an instrumental part may follow. */
  breakAfter?: boolean;
}

/** A sung line with its time. */
export type LyriaLine = SungLine & { startMs: number };

const LINE_RE = /^\[(\d+(?:\.\d+)?)?:(\d+(?:\.\d+)?)?\]\s*(.*)$/;
const MARKER_RE = /^\[\[[^\]]*\]\]$/;

/** Lyria's sung lines in order; section markers become `breakAfter` on the line before them. */
export function parseLyriaLines(text: string): SungLine[] {
  const out: SungLine[] = [];
  for (const raw of text.split('\n')) {
    const row = raw.trim();
    if (MARKER_RE.test(row)) {
      if (out.length) out[out.length - 1].breakAfter = true;
      continue;
    }
    const m = LINE_RE.exec(row);
    if (!m || !m[3].trim()) continue;
    if (m[1] === undefined) {
      out.push({ text: m[3].trim() });
      continue;
    }
    const startMs = Math.round(Number(m[1]) * 1000);
    const endMs = m[2] !== undefined ? Math.round(Number(m[2]) * 1000) : undefined;
    out.push({ startMs, ...(endMs !== undefined && endMs > startMs ? { endMs } : {}), text: m[3].trim() });
  }
  return out;
}

/** Only the lines that have times, the section breaks kept: Lyria's own times, when it gave them. */
export function timedOnly(sung: SungLine[]): LyriaLine[] {
  return keepSections(sung, (l) => (l.startMs === undefined ? undefined : (l as LyriaLine)));
}

/**
 * The lines kept by `keep`, in order; a section break after a line left out goes on the kept line
 * before it, so the next kept line still starts a section.
 */
function keepSections(sung: SungLine[], keep: (line: SungLine, i: number) => LyriaLine | undefined): LyriaLine[] {
  const out: LyriaLine[] = [];
  sung.forEach((line, i) => {
    const kept = keep(line, i);
    if (kept) out.push({ startMs: kept.startMs, ...(kept.endMs !== undefined ? { endMs: kept.endMs } : {}), text: kept.text });
    if (line.breakAfter && out.length) out[out.length - 1].breakAfter = true;
  });
  return out;
}

/** Lowercase words without punctuation (Devanagari's vowel signs are kept: they are part of the word). */
export function lyricWords(text: string): string[] {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean);
}

/** How alike two lines' words are, 0..1 (F1 of the shared words). */
export function wordOverlap(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const left = new Map<string, number>();
  for (const w of b) left.set(w, (left.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of a) {
    const n = left.get(w) ?? 0;
    if (n > 0) {
      shared++;
      left.set(w, n - 1);
    }
  }
  return (2 * shared) / (a.length + b.length);
}

/** A Lyria line counts as one of ours from this overlap. */
export const MATCH_SHARE = 0.5;
/** How far ahead of the last match a line is looked for (Lyria may sing a few lines of its own). */
const LOOKAHEAD = 8;
/** Below this share of lines found, Lyria's times are not trusted and the planned ones stay. */
export const FOUND_SHARE = 0.7;
const DEFAULT_MS_PER_SYLLABLE = 300;

const lineSyllables = (text: string) => Math.max(1, text.split(/\s+/).filter(Boolean).reduce((n, w) => n + syllableCount(w), 0));

/** Median ms per syllable of lines followed straight by the next (no section break between). */
function syllablePaceOf(sung: LyriaLine[]): number {
  const paces = sung
    .slice(0, -1)
    .map((l, i) => (l.breakAfter ? undefined : (sung[i + 1].startMs - l.startMs) / lineSyllables(l.text)))
    .filter((p): p is number => p !== undefined && p > 80 && p < 1500)
    .sort((a, b) => a - b);
  return paces.length ? paces[Math.floor(paces.length / 2)] : DEFAULT_MS_PER_SYLLABLE;
}

/** When each Lyria line stops: its own end, else the next line's start, but no longer than it takes to sing. */
function lyriaEnds(sung: LyriaLine[], audioMs: number): number[] {
  const pace = syllablePaceOf(sung);
  return sung.map((l, i) => {
    if (l.endMs !== undefined) return l.endMs;
    const next = sung[i + 1]?.startMs ?? audioMs;
    const sing = l.startMs + lineSyllables(l.text) * pace * 1.3 + 400;
    return Math.max(l.startMs + 300, Math.min(next - 50, sing));
  });
}

/** A note's time mapped from the line's old span onto its new one. */
function moveNotes(line: LyricLine, startMs: number, endMs: number): LyricLine['notes'] {
  const oldSpan = line.endMs - line.startMs;
  const scale = oldSpan > 0 ? (endMs - startMs) / oldSpan : 1;
  return line.notes.map((n) => ({ ...n, startMs: Math.round(startMs + (n.startMs - line.startMs) * scale), durMs: Math.max(1, Math.round(n.durMs * scale)) }));
}

/**
 * The song's lines at the times Lyria sang them. Each line (in halves when it was sent in halves,
 * see singableLines) is matched in order to the next Lyria line with the same words. Lines Lyria
 * left out go evenly into the gap around them. Undefined when too few lines were found to trust.
 */
export function timeFromLyria(lines: LyricLine[], sung: LyriaLine[], audioMs: number): LyricLine[] | undefined {
  if (!lines.length || !sung.length) return undefined;
  const sungWords = sung.map((l) => lyricWords(l.text));
  const ends = lyriaEnds(sung, audioMs);
  // A section of ours starts best where Lyria starts one: an outro that repeats the chorus's first
  // line goes after Lyria's section marker, not on a chorus line Lyria sang once more.
  const startsSection = (j: number) => j === 0 || Boolean(sung[j - 1].breakAfter);
  let cursor = 0;
  const found: ({ startMs: number; endMs: number } | undefined)[] = lines.map((line, i) => {
    const newSection = i === 0 || lines[i - 1].section !== line.section;
    let span: { startMs: number; endMs: number } | undefined;
    for (const half of singableLines(line.text)) {
      const words = lyricWords(half);
      let best = -1;
      let bestScore = MATCH_SHARE;
      // A half Lyria sang as part of the line before (it joined the halves) matches that line again.
      const from = span ? Math.max(0, cursor - 1) : cursor;
      for (let j = from; j < Math.min(sung.length, cursor + LOOKAHEAD); j++) {
        const score =
          j < cursor ? (words.every((w) => sungWords[j].includes(w)) ? 1 : 0) : wordOverlap(words, sungWords[j]) + (!span && newSection && startsSection(j) ? 0.1 : 0);
        // The earliest of equally good lines.
        if (score > bestScore) {
          best = j;
          bestScore = score;
        }
      }
      if (best < 0) continue;
      span = span ? { startMs: span.startMs, endMs: Math.max(span.endMs, ends[best]) } : { startMs: sung[best].startMs, endMs: ends[best] };
      cursor = Math.max(cursor, best + 1);
    }
    return span;
  });
  if (found.filter(Boolean).length < lines.length * FOUND_SHARE) return undefined;

  // Lines Lyria left out share the gap between the lines found around them.
  const out: LyricLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const at = found[i];
    if (at) {
      out.push({ ...lines[i], startMs: at.startMs, endMs: at.endMs, notes: moveNotes(lines[i], at.startMs, at.endMs) });
      continue;
    }
    let k = i;
    while (k < lines.length && !found[k]) k++;
    const from = out.at(-1)?.endMs ?? 0;
    const until = found[k]?.startMs ?? audioMs;
    const step = Math.max(0, until - from) / (k - i);
    for (let n = i; n < k; n++) {
      const startMs = Math.round(from + step * (n - i));
      const endMs = Math.round(from + step * (n - i + 1));
      out.push({ ...lines[n], startMs, endMs, notes: moveNotes(lines[n], startMs, endMs) });
    }
    i = k - 1;
  }
  // Never backwards: a line starts no earlier than the one before it.
  for (let i = 1; i < out.length; i++) {
    if (out[i].startMs < out[i - 1].startMs) out[i] = { ...out[i], startMs: out[i - 1].startMs, endMs: Math.max(out[i].endMs, out[i - 1].startMs) };
  }
  return out;
}

// ---------- whisper-1's words → the song's lines ----------

/** The words sung in a song, with times (Whisper's word timestamps). */
export type HearWords = (audio: Uint8Array, mimeType: string, language: Language) => Promise<HeardWord[]>;

export interface OpenAiWordsOptions {
  apiKey: string;
  /** whisper-1: the only OpenAI speech model that gives word times. */
  model?: string;
  baseUrl?: string;
  fetch?: Fetch;
  timeoutMs?: number;
}

/** whisper-1 took 9-23 s for a 2-minute song; it runs alongside the ~70 s split, so this adds nothing. */
const WHISPER_TIMEOUT_MS = 60_000;

/** OpenAI's whisper-1 on a whole song: its words with times (verbose_json, word timestamps). */
export function openAiWords(opts: OpenAiWordsOptions): HearWords {
  const hear = openAiWordsIn(opts);
  // Hinglish too is heard as Hindi (in Devanagari); matchWords compares sounds, not letters.
  return (audio, mimeType, language) => hear(audio, mimeType, ACESTEP_LANGUAGE[language] || 'en');
}

/** openAiWords for a Whisper language code ("hi"), as SongTimer gives it. */
export function openAiWordsIn(opts: OpenAiWordsOptions): HearWordsIn {
  const doFetch = opts.fetch ?? globalThis.fetch;
  const baseUrl = (opts.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  return async (audio, mimeType, language) => {
    const form = new FormData();
    // OpenAI tells the format from the file name.
    const ext = mimeType.includes('wav') ? 'wav' : mimeType.includes('flac') ? 'flac' : 'mp3';
    form.set('file', new Blob([new Uint8Array(audio)], { type: mimeType }), `song.${ext}`);
    form.set('model', opts.model ?? 'whisper-1');
    form.set('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.set('language', language || 'en');
    const res = await doFetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${opts.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(opts.timeoutMs ?? WHISPER_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`whisper failed (HTTP ${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
    const body = (await res.json()) as { words?: { word?: unknown; start?: unknown; end?: unknown }[] };
    return (body.words ?? []).flatMap((w) =>
      typeof w.word === 'string' && typeof w.start === 'number' && typeof w.end === 'number'
        ? [{ text: w.word, startMs: Math.round(w.start * 1000), endMs: Math.round(Math.max(w.start, w.end) * 1000) }]
        : [],
    );
  };
}

/** A sung line counts as heard when this share of its sounds was. */
export const HEARD_SHARE = 0.5;

/**
 * Lyria's sung lines at the times Whisper heard them; lines not heard are left out. Matching all the
 * lines Lyria sang (its extra chorus too), not only ours, keeps a line from landing on a repeat of
 * it: timeFromLyria then picks among them, a section's first line after Lyria's section marker.
 */
export function hearSung(sung: SungLine[], words: HeardWord[]): LyriaLine[] {
  if (!sung.length || !words.length) return [];
  const heard = matchWords(
    sung.map((l) => l.text),
    words,
  );
  let lastEnd = 0;
  return keepSections(sung, (line, i) => {
    const m = heard[i];
    if (!m || m.share < HEARD_SHARE) return undefined;
    const startMs = misheardStart(line.text, m, words, lastEnd);
    lastEnd = m.endMs;
    return { startMs, endMs: m.endMs, text: line.text };
  });
}

/** A misheard word this close before a line's first heard word is the line's own. */
const MISHEARD_GAP_MS = 300;
/** Whisper stretches a line's first word back over the silence before it; a syllable takes at most this. */
const LEAD_SYLLABLE_MS = 300;

/**
 * Where a line starts whose first words Whisper wrote down as something else ("Tu" as "मुझे"): at the
 * word heard straight before its first matched one, when no line before it ends there.
 */
function misheardStart(text: string, m: WordMatch, words: HeardWord[], lastEnd: number): number {
  const lead = m.words.findIndex(Boolean);
  if (lead <= 0 || m.words.slice(0, lead).every((w) => w === undefined)) return m.startMs;
  const at = words.findIndex((w) => w.startMs <= m.startMs && m.startMs < w.endMs);
  const before = at > 0 ? words[at - 1] : undefined;
  if (!before || before.startMs < lastEnd || words[at].startMs - before.endMs > MISHEARD_GAP_MS) return m.startMs;
  const leadSyllables = lineSyllables(text.split(/\s+/).filter(Boolean).slice(0, lead).join(' '));
  return Math.min(m.startMs, Math.max(before.startMs, before.endMs - leadSyllables * LEAD_SYLLABLE_MS));
}

/** Our planned lines as if sung (when Lyria gave no text): a section break where the section changes. */
export function plannedAsSung(lines: LyricLine[]): SungLine[] {
  return lines.map((l, i) => ({ text: l.text, ...(lines[i + 1] && lines[i + 1].section !== l.section ? { breakAfter: true } : {}) }));
}

/** How far outside its line a word of it is looked for. */
const WORD_REACH_MS = 500;

/** Each line's words at the times Whisper heard them, the rest by syllables (placeWords); lines it did not hear keep none. */
export function withWordTimes(lines: LyricLine[], words: HeardWord[]): LyricLine[] {
  const paces = lines
    .map((l) => (l.endMs - l.startMs) / lineSyllables(l.text))
    .filter((p) => p > 0)
    .sort((a, b) => a - b);
  const pace = Math.min(600, Math.max(120, paces.length ? paces[Math.floor(paces.length / 2)] : DEFAULT_MS_PER_SYLLABLE));
  return lines.map(({ words: _old, ...line }) => {
    const near = words.filter((w) => w.endMs > line.startMs - WORD_REACH_MS && w.startMs < line.endMs + WORD_REACH_MS);
    const m = matchWords([line.text], near)[0];
    if (!m || m.share < HEARD_SHARE) return line;
    const aligned = heardWords(m.words, undefined);
    const placed = aligned && placeWords(line.text, line, [], aligned, pace);
    return placed ? { ...line, words: placed } : line;
  });
}

/** Where the lines' times came from. */
export type LyriaTiming = 'whisper' | 'lyria' | 'planned';

/**
 * The song's lines timed, best first: by Whisper's words (with word times), by Lyria's own line
 * times, else undefined (the planned times stay).
 */
export function timeLyriaSong(lines: LyricLine[], text: string, words: HeardWord[] | undefined, audioMs: number): { lines?: LyricLine[]; by: LyriaTiming } {
  const sung = parseLyriaLines(text);
  if (words?.length) {
    const byEar = timeFromLyria(lines, hearSung(sung.length ? sung : plannedAsSung(lines), words), audioMs);
    if (byEar) return { lines: withWordTimes(byEar, words), by: 'whisper' };
  }
  const byLyria = timeFromLyria(lines, timedOnly(sung), audioMs);
  return byLyria ? { lines: byLyria, by: 'lyria' } : { by: 'planned' };
}

// ---------- provider ----------

/** Lyria's render time, to move the bar: ~35 s for 2.5 minutes. */
const expectedComposeMs = (durationMs: number) => 15_000 + durationMs * 0.15;
/** The CPU split: ~60 s for 2.5 minutes on 8 cores. */
const expectedSplitMs = (durationMs: number) => 10_000 + durationMs * 0.4;

/** Moves the bar from `from` towards `to` while `work` runs, slowing as it nears `to`. */
async function ticking<T>(work: Promise<T>, from: number, to: number, expectedMs: number, report: (progress: number) => void | Promise<void>): Promise<T> {
  const started = Date.now();
  const ticker = setInterval(() => {
    const progress = from + (to - from) * (1 - Math.exp(-(Date.now() - started) / expectedMs));
    void Promise.resolve(report(progress)).catch(() => {});
  }, 2000);
  try {
    return await work;
  } finally {
    clearInterval(ticker);
  }
}

/**
 * Lyria (full song with vocals, MP3) → stem splitter on the API server's CPU (`splitter`: backing +
 * vocals, the vocal gated per part for duets) → AudioStorage. While the split runs, `hear` (whisper-1)
 * listens to Lyria's MP3 for the line and word times (timeLyriaSong). When it hears a line left out,
 * the song is sung again (LYRIA_MAX_TAKES) and the take that left out fewer is kept. Own voice is not
 * done here (routed.ts waits for the GPU box for it).
 */
export class LyriaMusicProvider implements MusicProvider {
  readonly name = 'lyria';

  constructor(
    private lyria: Pick<LyriaClient, 'compose'>,
    private splitter: Pick<StemSplitClient, 'splitAudio' | 'gate' | 'download'>,
    private storage: AudioStorage,
    private variants?: Pick<StemVariants, 'deleteAll'>,
    private ffmpeg: FfmpegRunner = ffmpegRunner(),
    private hear?: HearWords,
  ) {}

  async generate(song: Song, onProgress: (p: GenerationProgress) => void | Promise<void>): Promise<GeneratedSong> {
    let shown = 0;
    const report = (p: GenerationProgress) => {
      shown = Math.max(shown, p.progress);
      return onProgress({ ...p, progress: shown });
    };
    await report({ step: 'composing', progress: 3 });
    const planned = song.audio ? relayoutSong(song).lines : song.lines;
    const prompt = lyriaPrompt({ ...song, lines: planned });
    const texts = planned.map((l) => l.text);

    let made = await ticking(this.lyria.compose(prompt), 5, 55, expectedComposeMs(song.durationMs), (progress) =>
      report({ step: progress < 30 ? 'composing' : 'recording_voices', progress }),
    );

    // Whisper listens while the song is split.
    const listening = this.listen(made, texts, song.language);
    await report({ step: 'splitting_parts', progress: 58 });
    let splitting = this.split(made, song.durationMs, report);
    splitting.catch(() => {}); // awaited below, unless another take replaces this one

    let ears = await listening;
    const first = made;
    for (let take = 2; take <= LYRIA_MAX_TAKES && ears.leftOut?.length; take++) {
      console.warn(`[lyria] ${song.id}: ${ears.leftOut.length} line(s) left out (${ears.leftOut.map((i) => i + 1).join(', ')}); singing it once more.`);
      try {
        const again = await this.lyria.compose(prompt);
        const heardAgain = await this.listen(again, texts, song.language);
        if (heardAgain.leftOut && heardAgain.leftOut.length < ears.leftOut.length) [made, ears] = [again, heardAgain];
      } catch (err) {
        console.warn('[lyria] keeping the first take; another failed:', err instanceof Error ? err.message : err);
        break;
      }
    }
    if (made !== first) {
      // Let the first take's split end before starting another: never two at once for one song.
      await splitting.catch(() => {});
      splitting = this.split(made, song.durationMs, report);
    }

    const split = await splitting;
    const audioMs = split.durationMs;
    const { lines: timed, by } = timeLyriaSong(planned, made.text, ears.words, audioMs);
    if (by === 'planned') console.warn('[lyria] could not match the sung lines to the song; keeping the planned times');
    else console.log(`[lyria] ${song.id}: lines timed by ${by === 'whisper' ? 'Whisper' : 'Lyria’s own times'}`);

    let gates: PartGates | undefined;
    if (song.isDuet) {
      gates = timed ? computePartGates(timed, audioMs) : computePartGates(planned, audioMs, { timelineDurationMs: song.durationMs });
      Object.assign(split.tracks, (await this.splitter.gate(split.id, gates)).tracks);
    }

    const wanted: [keyof GeneratedAudio, SplitTrack][] = [
      ['instrumental', 'instrumental'],
      ...(song.isDuet
        ? ([
            ['maleVocal', 'male'],
            ['femaleVocal', 'female'],
          ] as [keyof GeneratedAudio, SplitTrack][])
        : ([['maleVocal', 'vocals']] as [keyof GeneratedAudio, SplitTrack][])),
    ];
    const prefix = songAudioPrefix(song.id);
    const stamp = Date.now().toString(36);
    const audio: GeneratedAudio = {};
    const newKeys = new Set<string>();
    const put = async (name: string, bytes: Uint8Array) => {
      const key = `${prefix}${stamp}-${name}.mp3`;
      const url = await this.storage.put(key, bytes, 'audio/mpeg');
      newKeys.add(key);
      return url;
    };
    try {
      // Lyria's own MP3 is the full mix: the splitter's would be the same song encoded once more.
      audio.full = made.mimeType === 'audio/mpeg' ? await put('full', made.audio) : await put('full', await this.splitter.download(this.track(split.tracks, 'full')));
      for (const [i, [field, track]] of wanted.entries()) {
        audio[field] = await put(track, await this.splitter.download(this.track(split.tracks, track)));
        await report({ step: 'splitting_parts', progress: 90 + (9 * (i + 1)) / wanted.length });
      }
    } catch (err) {
      for (const key of newKeys) await this.storage.delete(key).catch(() => {});
      throw err;
    }

    // The previous music stays: the song keeps it as another tune (tunes.ts), which also deletes it one day.
    const lines = timed ?? (song.audio ? planned : undefined);
    return lines ? { audio, lines } : { audio };
  }

  /** A take's words as Whisper heard them and the lines they miss; neither when nobody could listen. */
  private async listen(made: LyriaSong, texts: string[], language: Language): Promise<{ words?: HeardWord[]; leftOut?: number[] }> {
    if (!this.hear) return {};
    try {
      const words = await this.hear(made.audio, made.mimeType, language);
      return { words, leftOut: linesLeftOut(texts, words) };
    } catch (err) {
      // Only leaves Lyria's own line times.
      console.warn('[lyria] whisper could not time the lines:', err instanceof Error ? err.message : err);
      return {};
    }
  }

  /** A take in parts: backing and vocals. */
  private async split(made: LyriaSong, durationMs: number, report: (p: GenerationProgress) => void | Promise<void>) {
    const flac = await this.toFlac(made.audio, made.mimeType);
    return ticking(this.splitter.splitAudio(flac, 'audio/flac'), 60, 88, expectedSplitMs(durationMs), (progress) => report({ step: 'splitting_parts', progress }));
  }

  private track(tracks: Partial<Record<SplitTrack, string>>, name: SplitTrack): string {
    const url = tracks[name];
    if (!url) throw new Error(`Stem split returned no ${name} track.`);
    return url;
  }

  /** The stem splitter takes WAV or FLAC only (it has no MP3 decoder of its own). */
  private async toFlac(bytes: Uint8Array, mimeType: string): Promise<Uint8Array> {
    const dir = await mkdtemp(join(tmpdir(), 'songmate-lyria-'));
    try {
      const input = join(dir, mimeType.includes('wav') ? 'in.wav' : 'in.mp3');
      const output = join(dir, 'out.flac');
      await writeFile(input, bytes);
      await this.ffmpeg(['-loglevel', 'error', '-y', '-i', input, '-c:a', 'flac', output]);
      return new Uint8Array(await readFile(output));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
