import { HttpError } from '../errors.ts';
import { shayariLanguageFor } from '../shared.ts';
import type { Language, ReciteVoice } from '../shared.ts';

/** Mono 16-bit audio. */
export interface Pcm {
  samples: Int16Array;
  sampleRate: number;
}

export interface Reciter {
  readonly name: string;
  recite(line: string, o: { voice: ReciteVoice; language: Language }): Promise<Pcm>;
}

/** Silences around the lines, in ms. After line i: `coupletMs` when i is odd (the end of a sher), else `lineMs`. */
export interface ReciteGaps {
  leadMs: number;
  lineMs: number;
  coupletMs: number;
  tailMs: number;
}
export const RECITE_GAPS: Readonly<ReciteGaps> = { leadMs: 600, lineMs: 500, coupletMs: 1000, tailMs: 1200 };

/** Both providers answer 24 kHz mono. */
const TTS_RATE = 24000;
const MAX_AT_ONCE = 3;
const TIMEOUT_MS = 90_000;

/** The language as the voice should hear it. Hinglish is Hindi written in Roman letters. */
const LANGUAGE_NAMES: Record<Language, string> = {
  english: 'English',
  hindi: 'Hindi',
  hinglish: 'Hindi',
  punjabi: 'Punjabi',
  urdu: 'Urdu',
  bengali: 'Bengali',
  tamil: 'Tamil',
  telugu: 'Telugu',
  nepali: 'Nepali',
  spanish: 'Spanish',
  french: 'French',
};

/** How to say it. Sent apart from the line, so the voice never reads it out. */
export function styleLine(language: Language): string {
  return `Recite this line of ${LANGUAGE_NAMES[language]} shayari at a normal, natural speaking pace, not slow and not fast, warmly and clearly, with only a short pause at commas. Say only the line:`;
}

const GEMINI_VOICE: Record<ReciteVoice, string> = { male: 'Charon', female: 'Sulafat' };
const OPENAI_VOICE: Record<ReciteVoice, string> = { male: 'onyx', female: 'nova' };

interface ProviderOptions {
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
}

/** 16-bit little-endian bytes to samples (copied, so the byte offset does not matter). */
function samplesOf(bytes: Uint8Array): Int16Array {
  const n = bytes.length >> 1;
  const out = new Int16Array(n);
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true);
  return out;
}

/** Gemini answers a WAV on current models and raw 24 kHz PCM on older ones. */
function decodeGeminiAudio(bytes: Uint8Array): Pcm {
  const isWav = bytes.length >= 12 && String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!) === 'RIFF';
  if (!isWav) return { samples: samplesOf(bytes), sampleRate: TTS_RATE };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let rate = TTS_RATE;
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[pos]!, bytes[pos + 1]!, bytes[pos + 2]!, bytes[pos + 3]!);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ' && body + 8 <= bytes.length) rate = view.getUint32(body + 4, true);
    if (id === 'data') {
      // A streamed WAV can carry a size that is 0 or too big: take what is there.
      const end = size === 0 || body + size > bytes.length ? bytes.length : body + size;
      return { samples: samplesOf(bytes.subarray(body, end)), sampleRate: rate };
    }
    pos = body + size + (size & 1);
  }
  throw new Error('The speech WAV has no data chunk.');
}

async function post(f: typeof fetch, url: string, headers: Record<string, string>, body: unknown): Promise<Response> {
  const res = await f(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`speech request failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 300)}`);
  return res;
}

export class GeminiReciter implements Reciter {
  readonly name = 'gemini';
  private readonly f: typeof fetch;
  constructor(private readonly o: ProviderOptions) {
    this.f = o.fetch ?? fetch;
  }

  async recite(line: string, o: { voice: ReciteVoice; language: Language }): Promise<Pcm> {
    const res = await post(
      this.f,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.o.model)}:generateContent`,
      { 'x-goog-api-key': this.o.apiKey },
      {
        // The line goes in verbatim; how to say it goes in speech_metadata.style.
        contents: [{ parts: [{ text: line, speech_metadata: { style: styleLine(o.language) } }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { voice: GEMINI_VOICE[o.voice] } },
        },
      },
    );
    const json = (await res.json()) as { candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[] };
    const data = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
    if (!data) throw new Error('Gemini speech returned no audio.');
    return decodeGeminiAudio(Buffer.from(data, 'base64'));
  }
}

export class OpenAiReciter implements Reciter {
  readonly name = 'openai';
  private readonly f: typeof fetch;
  constructor(private readonly o: ProviderOptions) {
    this.f = o.fetch ?? fetch;
  }

  async recite(line: string, o: { voice: ReciteVoice; language: Language }): Promise<Pcm> {
    const res = await post(
      this.f,
      'https://api.openai.com/v1/audio/speech',
      { authorization: `Bearer ${this.o.apiKey}` },
      {
        model: this.o.model,
        voice: OPENAI_VOICE[o.voice],
        input: line,
        instructions: styleLine(o.language),
        response_format: 'pcm',
      },
    );
    return { samples: samplesOf(new Uint8Array(await res.arrayBuffer())), sampleRate: TTS_RATE };
  }
}

/** The language the lines are written in, as the voice should hear it (Roman Hindi/Urdu is Hinglish). */
export function spokenLanguage(lines: string[], chosen: Language): Language {
  const written = shayariLanguageFor(lines.join('\n'), chosen);
  return written === 'roman' ? 'hinglish' : written;
}

/** The first provider that succeeds (with some audio), per line. */
export class FallbackReciter implements Reciter {
  readonly name: string;
  constructor(private readonly list: Reciter[]) {
    this.name = list.map((r) => r.name).join('+');
  }

  async recite(line: string, o: { voice: ReciteVoice; language: Language }): Promise<Pcm> {
    let last: unknown = new Error('No speech provider is set up.');
    for (const r of this.list) {
      try {
        const pcm = await r.recite(line, o);
        // No audio from this provider: the next one gets the line.
        if (pcm.samples.length === 0) throw new Error('returned no audio');
        return pcm;
      } catch (e) {
        last = e;
        console.warn(`[recite] ${r.name} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    throw last;
  }
}

/**
 * The providers that are set up, in the order that suits the language: Gemini speech does not cover Urdu,
 * so there OpenAI goes first; for every other language Gemini does. With neither set, every line fails.
 */
export function languageReciter(p: { gemini?: Reciter; openai?: Reciter }): Reciter {
  const order = (language: Language) => (language === 'urdu' ? [p.openai, p.gemini] : [p.gemini, p.openai]).filter((r): r is Reciter => !!r);
  return {
    name: [p.gemini?.name, p.openai?.name].filter(Boolean).join('/') || 'none',
    recite: (line, o) => new FallbackReciter(order(o.language)).recite(line, o),
  };
}

/**
 * Every line, in order, at most 3 at once. One line failing on every provider, or coming back with no
 * audio, rejects the whole call: nothing partial is returned, so a recitation never has a silent gap.
 */
export async function reciteAll(r: Reciter, lines: string[], o: { voice: ReciteVoice; language: Language }): Promise<Pcm[]> {
  const out: Pcm[] = new Array(lines.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed) {
      const i = next++;
      if (i >= lines.length) return;
      try {
        const pcm = await r.recite(lines[i]!, o);
        if (pcm.samples.length === 0) throw new HttpError(502, 'recitation_empty', `The voice returned no audio for line ${i + 1}.`);
        out[i] = pcm;
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_AT_ONCE, lines.length) }, worker));
  return out;
}

function resample(p: Pcm, rate: number): Int16Array {
  if (p.sampleRate === rate) return p.samples;
  const n = Math.round((p.samples.length * rate) / p.sampleRate);
  const out = new Int16Array(n);
  const step = p.sampleRate / rate;
  for (let i = 0; i < n; i++) {
    const x = i * step;
    const j = Math.floor(x);
    const a = p.samples[Math.min(j, p.samples.length - 1)]!;
    const b = p.samples[Math.min(j + 1, p.samples.length - 1)]!;
    out[i] = Math.round(a + (b - a) * (x - j));
  }
  return out;
}

/** The pause after line `i` of `n`. */
const gapAfter = (i: number, n: number, gaps: Readonly<ReciteGaps>) => (i === n - 1 ? gaps.tailMs : i % 2 === 1 ? gaps.coupletMs : gaps.lineMs);

/**
 * The usual pauses, made shorter (down to half) when the lines, spoken, would run past `targetMs`. They are
 * never made longer: stretched pauses make the reading drag.
 */
export function gapsToFit(clips: Pcm[], targetMs: number): ReciteGaps {
  const spoken = clips.reduce((ms, c) => ms + (c.samples.length * 1000) / c.sampleRate, 0);
  const silent = clips.reduce((ms, _, i) => ms + gapAfter(i, clips.length, RECITE_GAPS), RECITE_GAPS.leadMs);
  const k = Math.min(1, Math.max(0.5, (targetMs - spoken) / silent));
  const { leadMs, lineMs, coupletMs, tailMs } = RECITE_GAPS;
  return { leadMs: leadMs * k, lineMs: lineMs * k, coupletMs: coupletMs * k, tailMs: tailMs * k };
}

/** Lays the clips out with the pauses and writes one 16-bit mono WAV, with each line's start and end. */
export function joinRecitation(
  clips: Pcm[],
  texts: string[],
  gaps: Readonly<ReciteGaps> = RECITE_GAPS,
): { wav: Uint8Array; durationMs: number; lines: { text: string; startMs: number; endMs: number }[] } {
  const rate = clips[0]?.sampleRate ?? TTS_RATE;
  const ms = (n: number) => Math.round((n * 1000) / rate);
  const at = (msv: number) => Math.round((msv * rate) / 1000);
  const parts = clips.map((c) => resample(c, rate));

  const lines: { text: string; startMs: number; endMs: number }[] = [];
  let cursor = at(gaps.leadMs); // in samples
  const starts: number[] = [];
  parts.forEach((p, i) => {
    starts.push(cursor);
    lines.push({ text: texts[i] ?? '', startMs: ms(cursor), endMs: ms(cursor + p.length) });
    cursor += p.length;
    cursor += at(gapAfter(i, parts.length, gaps));
  });

  const total = cursor;
  const pcm = new Int16Array(total);
  parts.forEach((p, i) => pcm.set(p, starts[i]!));

  const wav = new Uint8Array(44 + total * 2);
  const v = new DataView(wav.buffer);
  const tag = (o: number, s: string) => [...s].forEach((c, k) => v.setUint8(o + k, c.charCodeAt(0)));
  tag(0, 'RIFF');
  v.setUint32(4, 36 + total * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, 'data');
  v.setUint32(40, total * 2, true);
  for (let i = 0; i < total; i++) v.setInt16(44 + i * 2, pcm[i]!, true);
  return { wav, durationMs: ms(total), lines };
}
