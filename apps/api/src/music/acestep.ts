/**
 * ACE-Step 1.5 music provider: a self-hosted ACE-Step API server (`acestep-api`, see
 * docs/en/API.md in the ACE-Step-1.5 repo) running on our own GPU. Free per song.
 *
 * Protocol (verified against ACE-Step-1.5 @ ca1e85f, 2026-12-01):
 *  - POST /release_task (JSON, or multipart with a `src_audio` file) → { data: { task_id } }
 *  - POST /query_result { task_id_list: [id] } → { data: [{ task_id, status: 0|1|2, result }] }
 *    status 0 = queued/running, 1 = succeeded, 2 = failed. `result` is a JSON *string* holding
 *    an array of { file: "/v1/audio?path=...", metas, ... }.
 *  - GET /v1/audio?path=... → the audio bytes.
 *  - Every response is wrapped as { data, code, error, timestamp, extra }.
 *  - Optional auth: `Authorization: Bearer <ACESTEP_API_KEY>`.
 *  - LoRAs are loaded for the whole server, not per task: see style-lora.ts.
 */
import { randomInt } from 'node:crypto';
import { cleanBlendGenres, cleanStyleText, isHighEnergy, relayoutSong, respell, songBpm, songDirections, syllableCount } from '../shared.ts';
import type { Genre, Instrument, Language, Mood, Rhythm, Song } from '../shared.ts';
import type { AudioStorage } from '../storage/storage.ts';
import type { GenerateOptions, GeneratedAudio, GeneratedSong, GenerationProgress, MusicProvider } from './provider.ts';
import { computePartGates, type PartGates } from '../duet.ts';
import { OwnVoiceConverter } from './own-voice.ts';
import type { SplitResult, StemSplitClient, SplitTrack } from './split.ts';
import { WELL_SUNG_SHARE, type LineTimer, type TimedTake } from './timing.ts';
import type { StemVariants } from './variants.ts';
import { StyleLoraSwitch, type StyleLoras } from './style-lora.ts';

type Fetch = typeof fetch;

export interface AceStepTaskResult {
  /** Server-relative download URL ("/v1/audio?path=..."). */
  file: string;
  metas?: Record<string, unknown>;
}

export interface AceStepClientOptions {
  baseUrl: string;
  apiKey?: string;
  fetch?: Fetch;
  /** Delay between /query_result polls. */
  pollMs?: number;
  /** Give up on a task after this long (first run downloads ~10 GB of models). */
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Style LoRA per genre family (ACESTEP_STYLE_LORAS, see style-lora.ts). Unset or empty: no LoRAs. */
  styleLoras?: StyleLoras;
}

/** A LoRA load or unload that takes longer than this has failed (it holds every render back). */
const LORA_CALL_MS = 3 * 60_000;

export interface SourceAudio {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Minimal client for the ACE-Step API server. */
export class AceStepClient {
  readonly baseUrl: string;
  private fetch: Fetch;
  private pollMs: number;
  private timeoutMs: number;
  private sleep: (ms: number) => Promise<void>;
  private styles?: StyleLoraSwitch;

  constructor(private opts: AceStepClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.pollMs = opts.pollMs ?? 3000;
    this.timeoutMs = opts.timeoutMs ?? 30 * 60 * 1000;
    this.sleep = opts.sleep ?? defaultSleep;
    if (opts.styleLoras && Object.keys(opts.styleLoras).length) {
      this.styles = new StyleLoraSwitch(opts.styleLoras, <T,>(path: string, body?: unknown) =>
        this.call<T>(path, {
          ...(body === undefined ? { headers: this.headers(false) } : { method: 'POST', headers: this.headers(true), body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(LORA_CALL_MS),
        }),
      );
    }
  }

  private headers(json: boolean): Record<string, string> {
    const h: Record<string, string> = {};
    if (json) h['content-type'] = 'application/json';
    if (this.opts.apiKey) h.authorization = `Bearer ${this.opts.apiKey}`;
    return h;
  }

  private async call<T>(path: string, init: RequestInit): Promise<T> {
    const res = await this.fetch(`${this.baseUrl}${path}`, init);
    const text = await res.text();
    const body = parseJsonLenient(text) as { data?: T; code?: number; error?: string | null; detail?: unknown } | undefined;
    if (!res.ok || !body || (body.code !== undefined && body.code !== 200) || body.error) {
      const why = body?.error ?? (body?.detail !== undefined ? JSON.stringify(body.detail) : text.slice(0, 200));
      throw new Error(`ACE-Step ${path} failed (HTTP ${res.status}): ${why}`);
    }
    return body.data as T;
  }

  /** Submits a task and returns its id. With `src`, sends multipart so the server gets the file itself. */
  async release(params: Record<string, unknown>, src?: SourceAudio): Promise<string> {
    let init: RequestInit;
    if (src) {
      const form = new FormData();
      for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
      form.append('src_audio', new Blob([src.bytes as Uint8Array<ArrayBuffer>], { type: src.contentType }), src.filename);
      init = { method: 'POST', headers: this.headers(false), body: form };
    } else {
      init = { method: 'POST', headers: this.headers(true), body: JSON.stringify(params) };
    }
    const data = await this.call<{ task_id?: string }>('/release_task', init);
    if (!data?.task_id) throw new Error('ACE-Step /release_task returned no task_id.');
    return data.task_id;
  }

  /** Polls until the task succeeds (returns its first result) or fails/times out (throws). */
  async wait(taskId: string, onPoll?: (elapsedMs: number) => void | Promise<void>): Promise<AceStepTaskResult> {
    const started = Date.now();
    for (;;) {
      const data = await this.call<{ task_id: string; status: number; result?: string }[]>('/query_result', {
        method: 'POST',
        headers: this.headers(true),
        body: JSON.stringify({ task_id_list: [taskId] }),
      });
      const item = data?.find((d) => d.task_id === taskId) ?? data?.[0];
      if (item?.status === 1) {
        const results = parseResult(item.result);
        const first = results.find((r) => typeof r.file === 'string' && r.file);
        if (!first) throw new Error(`ACE-Step task ${taskId} succeeded without an audio file.`);
        return first;
      }
      if (item?.status === 2) {
        const why = parseResult(item.result).map((r) => (r as { error?: string }).error).find(Boolean);
        throw new Error(`ACE-Step task ${taskId} failed${why ? `: ${why}` : ''}.`);
      }
      const elapsed = Date.now() - started;
      if (elapsed > this.timeoutMs) throw new Error(`ACE-Step task ${taskId} timed out after ${Math.round(elapsed / 1000)} s.`);
      await onPoll?.(elapsed);
      await this.sleep(this.pollMs);
    }
  }

  /** Downloads a result file ("/v1/audio?path=..." or an absolute URL on the same server). */
  async download(file: string): Promise<{ bytes: Uint8Array; contentType: string }> {
    const url = new URL(file, `${this.baseUrl}/`);
    if (url.origin !== new URL(this.baseUrl).origin) throw new Error(`ACE-Step returned a file on another host: ${url.origin}`);
    const res = await this.fetch(url, { headers: this.headers(false) });
    if (!res.ok) throw new Error(`ACE-Step download failed (HTTP ${res.status}).`);
    return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get('content-type') ?? 'application/octet-stream' };
  }

  /**
   * release → wait, with the style LoRA of `genre` on the server when style LoRAs are set (none for a
   * genre without one); renders that need another LoRA wait their turn. Without style LoRAs, just release → wait.
   */
  async render(params: Record<string, unknown>, opts: { genre?: Genre; src?: SourceAudio; onPoll?: (elapsedMs: number) => void | Promise<void> } = {}): Promise<AceStepTaskResult> {
    const go = async () => this.wait(await this.release(params, opts.src), opts.onPoll);
    return this.styles ? this.styles.run(opts.genre, go) : go();
  }

  /** render → download. */
  async run(params: Record<string, unknown>, src?: SourceAudio, onPoll?: (elapsedMs: number) => void | Promise<void>, genre?: Genre) {
    const result = await this.render(params, { genre, src, onPoll });
    return { ...(await this.download(result.file)), result };
  }
}

/**
 * JSON.parse, retried once with invalid backslash escapes doubled: /query_result's `progress_text`
 * is a raw server log line and has been seen to break JSON (e.g. a Windows path). Undefined if unparseable.
 */
export function parseJsonLenient(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    try {
      return JSON.parse(text.replace(/\\(["\\/bfnrtu])|\\/g, (m, ok) => (ok ? m : '\\\\')));
    } catch {
      return undefined;
    }
  }
}

/** The `path` query value of an ACE-Step result URL ("/v1/audio?path=..."). */
export function aceStepAudioPath(file: string): string {
  const path = new URL(file, 'http://acestep.invalid/').searchParams.get('path');
  if (!path) throw new Error(`ACE-Step result URL has no path: ${file}`);
  return path;
}

function parseResult(result: unknown): AceStepTaskResult[] {
  let v = result;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (Array.isArray(v)) return v as AceStepTaskResult[];
  return v && typeof v === 'object' ? [v as AceStepTaskResult] : [];
}

// ---------- song → ACE-Step request ----------

/** ACE-Step `vocal_language` codes. Hinglish is romanised Hindi, which the `hi` setting handles. */
export const ACESTEP_LANGUAGE: Record<Language, string> = {
  english: 'en',
  hindi: 'hi',
  hinglish: 'hi',
  punjabi: 'pa',
  urdu: 'ur',
  bengali: 'bn',
  tamil: 'ta',
  telugu: 'te',
  nepali: 'ne',
  spanish: 'es',
  french: 'fr',
};

/**
 * Each genre's caption: style, default instruments, the groove and energy that make it that genre,
 * and how it is sung. The user's instruments, when chosen, replace only the defaults ("featuring
 * tabla, dholak and flute"); the groove and vocal words stay, so rock with a flute is still rock.
 */
const GENRE_CAPTION: Record<Song['genre'], { style: string; instruments?: string; groove?: string; vocal: string }> = {
  pop: { style: 'catchy modern pop, upbeat', instruments: 'bright synths, punchy drums, bass', groove: 'steady pop groove, polished production, big hook', vocal: 'clear confident pop vocal' },
  dancePop: { style: 'dance pop, bright and upbeat, high energy', instruments: 'synths, punchy drums', groove: 'driving four-on-the-floor beat, club energy', vocal: 'bright energetic vocal' },
  edm: { style: 'EDM, festival energy', instruments: 'synth leads, big supersaw chords', groove: 'pounding four-on-the-floor kick, build-ups and drops', vocal: 'powerful anthemic vocal' },
  house: { style: 'house music, dancefloor energy', instruments: 'deep bass, piano stabs', groove: 'four-on-the-floor beat, steady pulsing groove', vocal: 'soulful lead vocal singing throughout' },
  disco: { style: 'disco, funky groove, upbeat', instruments: 'rhythm guitar, strings, slap bass', groove: 'four-on-the-floor beat, open hi-hats, danceable', vocal: 'soulful upbeat vocal' },
  bollywood: { style: 'Bollywood film song', instruments: 'tabla, strings, acoustic guitar', groove: 'melodic film orchestration, flowing rhythm', vocal: 'melodious playback vocal' },
  bollywoodRomantic: { style: 'romantic Bollywood ballad, slow and tender', instruments: 'strings, piano, acoustic guitar, soft tabla', groove: 'gentle lush arrangement', vocal: 'soft breathy tender vocal, heartfelt' },
  bollywoodDance: { style: 'Bollywood dance number, festive, high energy', instruments: 'dhol, synths, brass, claps', groove: 'pounding dance beat, party anthem', vocal: 'loud energetic vocal with chant-along hooks' },
  bollywood90s: { style: '1990s Bollywood film song', instruments: 'violins, dholak, flute, keyboards', groove: 'bouncy dholak groove', vocal: 'melodious playback vocal' },
  retroBollywood: { style: 'retro 1960s Bollywood film song', instruments: 'vintage strings, accordion, bongos, tabla', groove: 'swinging vintage groove', vocal: 'classic playback vocal' },
  ghazal: { style: 'classical ghazal, slow and unhurried', instruments: 'harmonium, tabla, sarangi', groove: 'sparse intimate setting', vocal: 'unhurried vocal with graceful ornaments' },
  filmiGhazal: { style: 'Bollywood film ghazal, slow', instruments: 'lush strings, bansuri flute, santoor, tabla', groove: 'gentle sway', vocal: 'tender romantic vocal' },
  modernGhazal: { style: 'modern ghazal, mellow', instruments: 'piano, soft synth pads, acoustic guitar, light tabla', groove: 'gentle groove', vocal: 'smooth intimate vocal' },
  sufiGhazal: { style: 'sufi ghazal', instruments: 'harmonium, dholak, tabla, hand claps', groove: 'steady swaying groove', vocal: 'soulful devotional vocal' },
  qawwali: { style: 'qawwali, rousing', instruments: 'harmonium, dholak, tabla, group hand claps', groove: 'rhythmic hand claps, builds in intensity', vocal: 'powerful full-throated devotional lead vocal with chorus responses' },
  sufiRock: { style: 'sufi rock, high energy', instruments: 'distorted electric guitars, live drums, harmonium', groove: 'driving rock beat, hard-hitting drums', vocal: 'soaring powerful soulful vocal' },
  // Measured 5 Dec 2026 (apps/style-lora/eval): the plain wording sounds most like bhangra; dance-floor words pushed it to dance.
  bhangra: { style: 'Punjabi bhangra', instruments: 'dhol, tumbi, hand claps', vocal: 'high-energy folk vocal' },
  punjabiPop: { style: 'Punjabi pop, upbeat', instruments: 'tumbi hook, dhol, 808 bass, crisp drums', groove: 'bouncy danceable groove', vocal: 'confident catchy Punjabi vocal' },
  garba: { style: 'Gujarati garba folk dance, festive and lively', instruments: 'dhol, dholak, hand claps, shehnai', groove: 'energetic circular dance rhythm', vocal: 'festive group vocal' },
  rajasthaniFolk: { style: 'Rajasthani folk', instruments: 'sarangi, dholak, khartal, morchang', groove: 'lively folk rhythm', vocal: 'earthy full-throated folk vocal' },
  baul: { style: 'Bengali baul folk', instruments: 'ektara, dotara, khol, flute', groove: 'swaying rustic rhythm', vocal: 'free heartfelt folk vocal' },
  indieFolk: { style: 'indie folk', instruments: 'acoustic guitar, banjo, soft drums', groove: 'organic warm sound', vocal: 'warm intimate vocal' },
  hindustani: { style: 'Hindustani classical', instruments: 'tanpura, tabla, harmonium, sarangi', groove: 'raga-based', vocal: 'classical vocal with ornaments and taans' },
  thumri: { style: 'thumri, semi-classical, slow and lilting', instruments: 'harmonium, tabla, sarangi', vocal: 'expressive romantic vocal with graceful ornaments' },
  bhajan: { style: 'bhajan, Hindu devotional song', instruments: 'harmonium, tabla, manjira, flute', groove: 'peaceful steady rhythm', vocal: 'peaceful devotional vocal' },
  indianFusion: { style: 'Indian classical fusion', instruments: 'sitar, tabla, electric bass, synth pads', groove: 'groovy rhythm', vocal: 'expressive vocal with Indian ornaments' },
  softRock: { style: 'soft rock', instruments: 'clean electric guitar, piano, gentle drums', groove: 'steady mid-tempo groove', vocal: 'warm vocal' },
  rock: { style: 'rock, high energy', instruments: 'distorted electric guitars, bass guitar, live drums', groove: 'driving guitar riffs, hard-hitting drums, loud and powerful', vocal: 'powerful belted rock vocal' },
  acoustic: { style: 'acoustic', instruments: 'fingerpicked guitar, soft percussion', groove: 'warm natural sound', vocal: 'intimate vocal' },
  country: { style: 'country', instruments: 'acoustic guitar, steel guitar, fiddle', groove: 'steady country groove', vocal: 'storytelling country vocal' },
  blues: { style: 'blues', instruments: 'electric guitar, harmonica, organ', groove: 'shuffle groove', vocal: 'raw soulful vocal' },
  lofi: { style: 'lo-fi, mellow beat', instruments: 'warm keys', groove: 'dusty laid-back drums, vinyl texture', vocal: 'soft relaxed vocal' },
  rnb: { style: 'R&B, smooth groove', instruments: 'electric piano, deep bass', groove: 'laid-back groove', vocal: 'silky soulful vocal' },
  hipHop: { style: 'hip-hop', instruments: '808 bass, crisp drums', groove: 'hard-hitting head-nodding beat', vocal: 'rhythmic rap vocal, sung hook' },
  jazz: { style: 'jazz, smooth swing feel', instruments: 'piano, double bass, brushed drums, saxophone', vocal: 'smooth vocal' },
  reggae: { style: 'reggae', instruments: 'offbeat guitar skank, deep bass, organ', groove: 'one-drop rhythm', vocal: 'laid-back vocal' },
};

/** Caption words for instruments whose name alone is ambiguous to the model. */
const INSTRUMENT_WORDS: Partial<Record<Instrument, string>> = { bass: 'bass guitar' };

/** "tabla, dholak and flute". */
function listWords(items: readonly string[]): string {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Genres no longer offered (old rows): their name and a plain vocal. */
const genreWords = (genre: Song['genre']) => GENRE_CAPTION[genre] ?? { style: genre, vocal: 'expressive lead vocal' };

/** The genre part of the caption, with the user's instruments in place of the genre's defaults. */
function genreCaption(song: Pick<Song, 'genre' | 'instruments'>): string {
  const g = genreWords(song.genre);
  const chosen = [...new Set(song.instruments ?? [])].map((i) => INSTRUMENT_WORDS[i] ?? i);
  const instruments = chosen.length ? `featuring ${listWords(chosen)}` : g.instruments;
  return [g.style, instruments, g.groove].filter(Boolean).join(', ');
}

/**
 * Each rhythm's words for the caption and its ACE-Step time signature. ACE-Step only takes 2, 3, 4
 * or 6 (6/8), so rupak's 7-beat cycle is left to the caption.
 */
const RHYTHM_STYLE: Record<Exclude<Rhythm, 'auto'>, { caption: string; timeSignature?: string }> = {
  keherwa: { caption: 'keherwa taal, 8-beat tabla groove', timeSignature: '4' },
  dadra: { caption: 'dadra taal, lilting 6/8 tabla groove', timeSignature: '6' },
  rupak: { caption: 'rupak taal, 7-beat tabla cycle' },
  teentaal: { caption: 'teentaal, 16-beat tabla cycle', timeSignature: '4' },
  straight: { caption: 'steady straight 4/4 beat', timeSignature: '4' },
  swing: { caption: 'swing feel, shuffled groove', timeSignature: '4' },
  waltz: { caption: '3/4 waltz feel', timeSignature: '3' },
};

/** What `auto` means per genre; genres not listed keep a plain 4/4 with no rhythm words. */
const AUTO_RHYTHM: Partial<Record<Genre, Exclude<Rhythm, 'auto'>>> = {
  ghazal: 'dadra',
  filmiGhazal: 'dadra',
  modernGhazal: 'keherwa',
  sufiGhazal: 'keherwa',
  qawwali: 'keherwa',
  thumri: 'dadra',
  hindustani: 'teentaal',
  bhajan: 'keherwa',
  jazz: 'swing',
};

const LIGHT_CAPTION = 'light and soft arrangement, gentle intimate vocal, sparse instrumentation, minimal percussion';
/** Light on a high-energy genre: fewer layers, but the beat and tempo stay (a lighter rock song, not a soft acoustic one). */
const LIGHT_DRIVING_CAPTION = 'lighter stripped-back arrangement, fewer layers, the beat keeps driving';

/**
 * Mood words on a high-energy genre: the feeling without the slowness ("sad mood" on rock asks for
 * a ballad; "bittersweet mood" keeps the band playing).
 */
const DRIVING_MOOD: Record<Mood, string> = {
  happy: 'joyful',
  sad: 'bittersweet',
  romantic: 'passionate',
  energetic: 'energetic',
  calm: 'confident',
  nostalgic: 'nostalgic',
  hopeful: 'uplifting',
};

/** The song's rhythm with `auto` resolved for its genre (undefined: plain 4/4). */
export function songRhythm(song: Pick<Song, 'rhythm' | 'genre'>): Exclude<Rhythm, 'auto'> | undefined {
  const r = song.rhythm ?? 'auto';
  return r === 'auto' ? AUTO_RHYTHM[song.genre] : r;
}

const SECTION_TAG: Record<Song['lines'][number]['section'], string> = {
  intro: 'Intro',
  verse: 'Verse',
  prechorus: 'Pre-Chorus',
  chorus: 'Chorus',
  bridge: 'Bridge',
  outro: 'Outro',
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** "G major" → "G Major", "a minor" → "A Minor"; anything else is passed through. */
export function keyScale(key: string): string {
  const m = /^\s*([a-g])([#b]?)\s*(major|minor)\s*$/i.exec(key);
  if (!m) return key.trim();
  return `${m[1].toUpperCase()}${m[2]} ${m[3][0].toUpperCase()}${m[3].slice(1).toLowerCase()}`;
}

/**
 * Style caption: genre (style, chosen instruments, groove), rhythm, light feel, the genre's way of
 * singing, mood, duet voices, then the style in the person's own words. The genre comes first and its
 * energy wins: on a high-energy genre the mood and the light option are worded so they colour the song
 * without slowing it down. The light wording stays even with many instruments, so they are played
 * softly rather than dropped.
 */
export function caption(song: Song): string {
  const driving = isHighEnergy(song.genre);
  const lang = song.language === 'english' ? '' : `, ${song.language === 'hinglish' ? 'Hindi and English' : song.language[0].toUpperCase() + song.language.slice(1)} lyrics`;
  const rhythm = songRhythm(song);
  const blend = cleanBlendGenres(song.genre, song.blendGenres);
  const parts = [
    genreCaption(song),
    // Only each style's name ("sufi rock", not its energy words): the main genre's energy wins.
    blend.length && `blended with ${listWords(blend.map((g) => genreWords(g).style.split(',')[0]))}`,
    rhythm && RHYTHM_STYLE[rhythm].caption,
    song.light && (driving ? LIGHT_DRIVING_CAPTION : LIGHT_CAPTION),
    genreWords(song.genre).vocal,
    `${driving ? (DRIVING_MOOD[song.mood] ?? song.mood) : song.mood} mood`,
    song.isDuet && 'male and female duet vocals, alternating lines',
    spokenCaption(song),
    cleanStyleText(song.styleText),
    ...instructionsCaption(song),
  ];
  return `${parts.filter(Boolean).join(', ')}${lang}`;
}

/**
 * What the person's own instructions ask (Song.instructions, songDirections): the voice when it is one, the
 * lines to sing with feeling, and their notes on the arrangement in their words, last so the genre leads.
 */
export function instructionsCaption(song: Pick<Song, 'instructions' | 'isDuet'>): string[] {
  if (!song.instructions) return [];
  const d = songDirections(song.instructions);
  return [
    !song.isDuet && d.voice && `${d.voice} lead vocal`,
    ...d.emphasis.slice(0, 2).map((e) => `special emotional emphasis on the line "${e.replace(/["<>]/g, '')}"`),
    d.music,
  ].filter((p): p is string => !!p);
}

/** "spoken word intro over soft music" when some of the lyrics are said, not sung. */
function spokenCaption(song: Song): string {
  const kinds = [...new Set(song.lines.filter((l) => l.spoken).map((l) => (l.section === 'intro' || l.section === 'outro' ? l.section : 'passage')))];
  return kinds.length ? `spoken word ${listWords(kinds)} over soft music, talking not singing` : '';
}

/** ACE-Step time signature for the song, or undefined to let the model choose (rupak). */
export function timeSignature(song: Song): string | undefined {
  const rhythm = songRhythm(song);
  return rhythm ? RHYTHM_STYLE[rhythm].timeSignature : '4';
}

/** The most lyrics ACE-Step takes, tags included. */
export const ACESTEP_LYRICS_MAX = 4096;

/**
 * Lyrics in ACE-Step's structure-tag format: one `[Section]` tag per run of lines, with the
 * singer in the tag for duets (e.g. `[Verse 1 - male]`) and spoken lines marked (`[Intro - spoken word]`). A long duet whose voices change every
 * line or two would pass ACE-Step's 4,096 characters, so it gets section tags only.
 */
export function lyricsText(song: Song): string {
  const full = taggedLyrics(song, song.isDuet);
  return full.length <= ACESTEP_LYRICS_MAX || !song.isDuet ? full : taggedLyrics(song, false);
}

function taggedLyrics(song: Song, withSingers: boolean): string {
  // Names written as they should sound (Song.instructions): only in the text the model is given.
  const { pronounce } = songDirections(song.instructions);
  const out: string[] = [];
  const counts: Record<string, number> = {};
  let prevKey = '';
  for (const [i, l] of song.lines.entries()) {
    const key = `${l.section}|${withSingers ? l.part : ''}|${l.spoken ? 'spoken' : ''}`;
    if (key !== prevKey) {
      if (l.section !== song.lines[i - 1]?.section) counts[l.section] = (counts[l.section] ?? 0) + 1;
      const n = l.section === 'verse' ? ` ${counts[l.section]}` : '';
      const marks = [l.spoken && 'spoken word', withSingers && (l.part === 'both' ? 'male and female' : l.part)].filter(Boolean);
      if (out.length) out.push('');
      out.push(`[${SECTION_TAG[l.section]}${n}${marks.length ? ` - ${marks.join(', ')}` : ''}]`);
      prevKey = key;
    }
    out.push(...singableLines(respell(l.text, pronounce)));
  }
  return out.join('\n');
}

/**
 * The most syllables ACE-Step is given on one line. Its guide asks for 6–10 a line; a longer line is
 * sung in a rush and words get dropped. Pasted lyrics can have lines of 20 or more.
 */
export const ACESTEP_LINE_SYLLABLES = 14;

/**
 * A lyric line as ACE-Step is given it: one line, or a long one in halves, split at the comma nearest
 * the middle when there is one near it, else between the words at the middle. Every word stays, in
 * order; only the song's text sent to ACE-Step changes, its lines (and their times) do not.
 */
export function singableLines(text: string): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const counts = words.map(syllableCount);
  const total = counts.reduce((a, b) => a + b, 0);
  if (words.length < 2 || total <= ACESTEP_LINE_SYLLABLES) return [text];
  // Syllables before each break (after word i), and how far that is from the middle.
  let before = 0;
  const breaks = words.slice(0, -1).map((w, i) => {
    before += counts[i];
    return { at: i + 1, off: Math.abs(before - total / 2), comma: /[,;:\u0964|]$/.test(w) };
  });
  const middle = breaks.reduce((a, b) => (b.off < a.off ? b : a));
  const comma = breaks.filter((b) => b.comma && b.off <= total / 4).sort((a, b) => a.off - b.off)[0];
  const at = (comma ?? middle).at;
  return [...singableLines(words.slice(0, at).join(' ')), ...singableLines(words.slice(at).join(' '))];
}

/** Shared text2music parameters for a song. */
export function text2musicParams(song: Song): Record<string, unknown> {
  return {
    task_type: 'text2music',
    prompt: caption(song),
    lyrics: lyricsText(song),
    vocal_language: ACESTEP_LANGUAGE[song.language],
    // Always inside the genre's tempo range (tempo.ts), whatever the song was saved with.
    bpm: Math.round(clamp(songBpm(song), 30, 300)),
    key_scale: keyScale(song.key),
    ...(timeSignature(song) ? { time_signature: timeSignature(song) } : {}),
    audio_duration: Math.round(clamp(song.durationMs / 1000, 10, 600)),
    batch_size: 1,
    // WAV needs no ffmpeg on the GPU box (mp3, the server default, does). The stem splitter makes the MP3s.
    audio_format: 'wav',
    // No 5Hz LM: keeps a song to one fast DiT pass and our own metadata wins.
    thinking: false,
    use_cot_caption: false,
    use_cot_language: false,
  };
}

// ---------- provider ----------

/** Storage key prefix for a song's generated audio. */
export const songAudioPrefix = (songId: string) => `songs/${songId.replace(/[^A-Za-z0-9_-]/g, '-')}/`;

/** Where a take moves the progress bar: render, split, timing. */
interface TakeBand {
  render: [number, number];
  split: number;
  timing: [number, number];
}
const FIRST_TAKE: TakeBand = { render: [5, 60], split: 65, timing: [68, 88] };
/** Takes after the first come after it was timed, so they get the little room left before storing. */
const MORE_TAKES: TakeBand[] = [
  { render: [88, 90], split: 90, timing: [90, 92] },
  { render: [92, 93.5], split: 93.5, timing: [93.5, 95] },
];
/** Never more takes than this: each one more costs the user about a minute. */
export const MAX_TAKES = 1 + MORE_TAKES.length;
/**
 * Takes a song gets unless told otherwise, when every line was sung: one, so a song is made in under 2
 * minutes. A take that left a line out is sung again, up to MAX_TAKES: every line matters more than the
 * minute it costs.
 */
export const DEFAULT_TAKES = 1;

export interface AceStepProviderOptions {
  /** 1..MAX_TAKES: the most takes, whatever was left out. Unset: DEFAULT_TAKES, or MAX_TAKES when a line was left out. */
  maxTakes?: number;
}

/**
 * Share of the words a take must be heard to sing (wordsHeardShare) to be kept without another. Measured
 * on 12 takes of 3 songs (two seeds, two lengths): English takes sung through were heard to 100%, takes
 * that left out a chorus 69–77%. Whisper hears Hindi, Hinglish and Punjabi less well: the takes sung
 * through came to 75–81%, those that left out lines 54–73%.
 */
export const WORDS_SUNG_SHARE: Partial<Record<Language, number>> = { english: 0.9 };
const WORDS_SUNG_DEFAULT = 0.75;

/** How well a take was sung, 0..1: by its words when Whisper wrote them down, else by its lines. */
const takeScore = (t: Take) => t.words ?? t.heard;

/**
 * How much more of the words a take of locked lyrics (Song.lyricsLocked, the person's exact words) must be
 * heard to sing: English 95%, Hindi, Hinglish and Punjabi 80%, the top of what takes sung through came to.
 */
export const LOCKED_RAISE = 0.05;
/** Locked lyrics get at least this many takes, so a take that left words out is sung again. */
export const LOCKED_MIN_TAKES = 2;

/** Whether take `a` was sung better than `b`: fewer lines left out, then more of the words. One nobody could judge is never better. */
function sungBetter(a: Take, b: Take): boolean {
  if (a.leftOut && b.leftOut && a.leftOut.length !== b.leftOut.length) return a.leftOut.length < b.leftOut.length;
  // A take that left lines out is not replaced by one whose lines nobody could check.
  if (!a.leftOut && b.leftOut?.length) return false;
  const [x, y] = [takeScore(a), takeScore(b)];
  return x !== undefined && (y === undefined || x > y);
}

/** Whether a take was sung well enough to keep without another: no line left out. A take nobody could judge is. */
export function wellSung(t: Pick<Take, 'heard' | 'words' | 'leftOut'>, language: Language, locked = false): boolean {
  if (t.leftOut?.length) return false;
  // In whole percents, so 0.9 + 0.05 is 0.95.
  const bar = (share: number) => Math.min(97, Math.round((share + (locked ? LOCKED_RAISE : 0)) * 100)) / 100;
  if (t.words !== undefined) return t.words >= bar(WORDS_SUNG_SHARE[language] ?? WORDS_SUNG_DEFAULT);
  return t.heard === undefined || t.heard >= bar(WELL_SUNG_SHARE);
}

const describeTake = (t: Take) => {
  const share = t.words !== undefined ? `${Math.round(t.words * 100)}% of the words heard` : t.heard !== undefined ? `${Math.round(t.heard * 100)}% of the lines heard` : 'could not be heard';
  return t.leftOut?.length ? `${share}, ${t.leftOut.length} line(s) left out (${t.leftOut.map((i) => i + 1).join(', ')})` : share;
};

interface Take {
  split: SplitResult;
  audioMs: number;
  /** Duets: the parts as cut at the planned times. */
  gates?: PartGates;
  /** The lines timed from this take's vocal, when that worked. */
  timed?: Song['lines'];
  /** Share of the lines heard sung, when the timer can tell. */
  heard?: number;
  /** Share of the words heard sung, when the timer wrote them down. */
  words?: number;
  /** The lines not heard sung, when the timer wrote the words down. */
  leftOut?: number[];
}

/**
 * Self-hosted pipeline: ACE-Step text2music (full song with vocals, WAV) → stem-split service
 * (Demucs: backing + vocals, vocal gated per part for duets, MP3s) → AudioStorage.
 *
 * ACE-Step does not follow our planned line times, so with a `timer` the lines are timed from the
 * finished vocal (timing.ts) before anything depends on them; without one, or when the singing can't
 * be matched, the planned times stay.
 *
 * ACE-Step sometimes leaves out lines or words, more with some seeds than others. When the timer hears
 * a line left out, the song is rendered again with another seed, up to MAX_TAKES, and the take with the
 * fewest lines left out is kept. Locked lyrics are also sung again when too few of the words are heard
 * (WORDS_SUNG_SHARE; by the lines, WELL_SUNG_SHARE, when Whisper wrote no words down). Without a timer,
 * only one take.
 *
 * Duets: maleVocal/femaleVocal are the vocal stem gated by those line times.
 * Solo songs: the whole vocal is in maleVocal and femaleVocal is left unset.
 *
 * Own voice (`opts.voiceReferenceUrl`): after the split, the vocals are converted to the user's
 * voice (see own-voice.ts); `full` becomes the converted mix and the vocal track(s) the converted
 * vocals (gated per part for duets). The instrumental is the same as without own voice.
 */
export class AceStepMusicProvider implements MusicProvider {
  readonly name = 'acestep';
  private ownVoice: OwnVoiceConverter;

  constructor(
    private aceStep: AceStepClient,
    private splitter: StemSplitClient,
    private storage: AudioStorage,
    /** Key / tempo variants of the previous generation get deleted with it. */
    private variants?: Pick<StemVariants, 'deleteAll'>,
    ownVoice?: OwnVoiceConverter,
    /** Times the lines from the finished vocal; unset keeps the planned times. */
    private timer?: LineTimer,
    private opts: AceStepProviderOptions = {},
  ) {
    this.ownVoice = ownVoice ?? new OwnVoiceConverter(splitter, storage);
  }

  async generate(song: Song, onProgress: (p: GenerationProgress) => void | Promise<void>, opts: GenerateOptions = {}): Promise<GeneratedSong> {
    // A second take must not move the bar back past what the user already saw.
    let shown = 0;
    const report = (p: GenerationProgress) => {
      shown = Math.max(shown, p.progress);
      return onProgress({ ...p, progress: shown });
    };
    const started = Date.now();
    await report({ step: 'composing', progress: 3 });
    // Read and clean the voice recording first, so a bad one fails before any GPU work.
    const reference = opts.voiceReferenceUrl ? await this.ownVoice.prepareReference(opts.voiceReferenceUrl) : undefined;
    const params = text2musicParams(song);
    // The times a song already has belong to its previous audio.
    const planned = song.audio ? relayoutSong(song).lines : song.lines;

    let take = await this.take(song, planned, params, FIRST_TAKE, report);
    let lastBand = FIRST_TAKE;
    const usual = this.opts.maxTakes ?? (take.leftOut?.length ? MAX_TAKES : DEFAULT_TAKES);
    const maxTakes = Math.min(MAX_TAKES, Math.max(song.lyricsLocked ? LOCKED_MIN_TAKES : 1, usual));
    for (const band of MORE_TAKES.slice(0, maxTakes - 1)) {
      if (wellSung(take, song.language, song.lyricsLocked)) break;
      // Poorly sung: another take with another seed, and the best sung is kept.
      console.warn(`[acestep] only ${describeTake(take)}; singing it once more.`);
      lastBand = band;
      try {
        const again = await this.take(song, planned, { ...params, use_random_seed: false, seed: randomInt(1, 2 ** 31) }, band, report);
        console.warn(`[acestep] take ${MORE_TAKES.indexOf(band) + 2}: ${describeTake(again)}.`);
        // Nothing of a take not kept is stored here; the GPU box drops its files after an hour.
        if (sungBetter(again, take)) take = again;
      } catch (err) {
        console.warn('[acestep] keeping the best take so far; another failed:', err instanceof Error ? err.message : err);
        break;
      }
    }
    if (take.words !== undefined || take.heard !== undefined) console.log(`[acestep] kept a take with ${describeTake(take)}.`);
    const { split, timed, audioMs } = take;
    let gates = take.gates;
    if (timed && gates) {
      try {
        // These times are the audio's own, so nothing is scaled.
        const exact = computePartGates(timed, audioMs);
        Object.assign(split.tracks, (await this.splitter.gate(split.id, exact)).tracks);
        gates = exact;
      } catch (err) {
        console.warn('[acestep] duet parts stay cut at the planned times:', err instanceof Error ? err.message : err);
      }
    }

    // With own voice only the instrumental is kept from the split; the rest comes from the conversion.
    const wanted: [keyof GeneratedAudio, SplitTrack][] = reference
      ? [['instrumental', 'instrumental']]
      : [
          ['full', 'full'],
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
    const storeFrom = lastBand.timing[1];
    const splitSpan = Math.max(0, (reference ? 92 : 99) - storeFrom);
    try {
      for (const [i, [field, track]] of wanted.entries()) {
        const url = split.tracks[track];
        if (!url) throw new Error(`Stem split returned no ${track} track.`);
        audio[field] = await put(track, await this.splitter.download(url));
        await report({ step: 'splitting_parts', progress: storeFrom + (splitSpan * (i + 1)) / wanted.length });
      }

      if (reference) {
        await report({ step: 'converting_voice', progress: 93 });
        const voice = await this.ownVoice.convert(split.id, reference);
        await report({ step: 'converting_voice', progress: 97 });
        audio.full = await put('voice-full', voice.full);
        if (song.isDuet) {
          const parts = await this.ownVoice.gateParts(voice.vocals, gates ?? { male: [], female: [] });
          audio.maleVocal = await put('voice-male', parts.male);
          audio.femaleVocal = await put('voice-female', parts.female);
        } else {
          audio.maleVocal = await put('voice-vocals', voice.vocals);
        }
        await report({ step: 'converting_voice', progress: 99 });
      }
    } catch (err) {
      // Don't leave half a generation behind; the song keeps its previous audio.
      for (const key of newKeys) await this.storage.delete(key).catch(() => {});
      throw err;
    }

    // The previous music stays: the song keeps it as another tune (tunes.ts), which also deletes it one day.
    console.log(`[acestep] ${song.id}: made in ${Math.round((Date.now() - started) / 1000)} s.`);
    const lines = timed ?? (song.audio ? planned : undefined);
    return lines ? { audio, lines } : { audio };
  }

  /**
   * One take: ACE-Step renders the song, the stem splitter splits it and the lines are timed from its
   * vocal. Progress runs through `band`.
   */
  private async take(song: Song, planned: Song['lines'], params: Record<string, unknown>, band: TakeBand, report: (p: GenerationProgress) => void | Promise<void>): Promise<Take> {
    const seconds = params.audio_duration as number;
    // Rough guess at render time (≈6 s for 30 s on an RTX 5060 Ti, plus queueing) to drive the bar.
    const expectedMs = 10_000 + seconds * 300;
    const [from, to] = band.render;
    const result = await this.aceStep.render(params, {
      genre: song.genre,
      onPoll: async (elapsed) => {
        const progress = from + (to - from) * (1 - Math.exp(-elapsed / expectedMs));
        await report({ step: progress < 35 ? 'composing' : 'recording_voices', progress });
      },
    });

    await report({ step: 'splitting_parts', progress: band.split });
    const metaSeconds = Number(result.metas?.duration);
    const audioMs = Number.isFinite(metaSeconds) && metaSeconds > 0 ? metaSeconds * 1000 : seconds * 1000;
    const gates = song.isDuet ? computePartGates(planned, audioMs, { timelineDurationMs: song.durationMs }) : undefined;
    const split = await this.splitter.split(aceStepAudioPath(result.file), gates);
    const { lines: timed, heard, words, leftOut } = await this.timeLines({ ...song, lines: planned }, split, band.timing, report);
    return { split, audioMs, gates, timed, heard, words, leftOut };
  }

  /**
   * Progress through `band`. No lines without a timer or when there is too little singing; `heard`
   * only from a timer that can judge a take.
   */
  private async timeLines(song: Song, split: SplitResult, band: [number, number], report: (p: GenerationProgress) => void | Promise<void>): Promise<TimedTake> {
    const timer = this.timer;
    if (!timer || !split.tracks.vocals) return {};
    const started = Date.now();
    const [from, to] = band;
    const ticker = setInterval(() => {
      const progress = from + (to - from) * (1 - Math.exp(-(Date.now() - started) / (song.durationMs * 0.6)));
      void Promise.resolve(report({ step: 'splitting_parts', progress })).catch(() => {});
    }, 3000);
    try {
      const vocals = await this.splitter.download(split.tracks.vocals);
      const language = ACESTEP_LANGUAGE[song.language];
      if (timer.timeTake) return await timer.timeTake(song, vocals, language);
      return { lines: await timer.time(song, vocals, language) };
    } catch (err) {
      console.warn('[acestep] keeping the planned line times:', err instanceof Error ? err.message : err);
      return {};
    } finally {
      clearInterval(ticker);
    }
  }
}
