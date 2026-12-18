/**
 * ElevenLabs Music provider: SKELETON, NOT WIRED. It never sends a request.
 *
 * Verified against the ElevenLabs API reference on 2026-12-01:
 *  - Auth header: `xi-api-key`.
 *  - Compose:  POST https://api.elevenlabs.io/v1/music            → audio bytes (song id in a response header)
 *              POST https://api.elevenlabs.io/v1/music/detailed   → multipart/mixed: JSON metadata + audio
 *    Query: `output_format` (default `auto`, e.g. `mp3_44100_128`).
 *    JSON body: either `prompt` (+ `music_length_ms` 3000..600000, `force_instrumental`) OR `composition_plan`;
 *    `model_id` (`music_v1` default | `music_v2` | `music_v2_5`), `seed` (plan only), `respect_sections_durations`
 *    (v1 plan only, default true), `store_for_inpainting`, `with_timestamps` (detailed endpoint), `sign_with_c2pa`.
 *    music_v1 plan (`MusicPrompt`): { positive_global_styles, negative_global_styles, sections: [{ section_name (1..100
 *    chars), positive_local_styles, negative_local_styles, duration_ms (3000..120000), lines (≤30, ≤200 chars each) }] }.
 *  - Stems:    POST https://api.elevenlabs.io/v1/music/stem-separation  (multipart/form-data)
 *    Fields: `file` (required), `stem_variation_id` (optional), `sign_with_c2pa`. Query: `output_format`.
 *    Response: a ZIP archive with one audio file per stem.
 *
 * NOT verified (left as TODOs rather than guessed):
 *  - TODO(elevenlabs): name of the response field holding word timestamps when `with_timestamps` is true
 *    (needed to align our line timings to the rendered song before gating).
 *  - TODO(elevenlabs): exact layout of the multipart/mixed response from /v1/music/detailed.
 *  - TODO(elevenlabs): allowed `stem_variation_id` values and the file names inside the stems ZIP
 *    (we need "vocals" + everything-else/"instrumental").
 *  - TODO(elevenlabs): the response header that carries the song id.
 *  - TODO(elevenlabs): how to tell the model which voice (male/female) sings a section. Below we put
 *    "male lead vocal"/"female lead vocal"/"male and female duet vocals" into positive_local_styles,
 *    which uses only documented fields but is untested.
 *  - TODO(storage): upload the instrumental + gated male/female tracks to Supabase Storage and return URLs.
 *  - TODO(licence): confirm the plan's licence allows commercial use of generated songs (PLAN.md §5).
 */
import { cleanBlendGenres, cleanStyleText, emphasisedLines, respell, songBpm, songDirections } from '../shared.ts';
import type { Song } from '../shared.ts';
import type { GeneratedSong, GenerationProgress, MusicProvider } from './provider.ts';

export const ELEVENLABS_BASE_URL = 'https://api.elevenlabs.io';

export interface ElevenLabsSection {
  section_name: string;
  positive_local_styles: string[];
  negative_local_styles: string[];
  duration_ms: number;
  lines: string[];
}

export interface ElevenLabsMusicPrompt {
  positive_global_styles: string[];
  negative_global_styles: string[];
  sections: ElevenLabsSection[];
}

const VOICE_STYLE = {
  male: 'male lead vocal',
  female: 'female lead vocal',
  both: 'male and female duet vocals in unison',
} as const;

const clampSection = (ms: number) => Math.max(3000, Math.min(120000, Math.round(ms)));

/**
 * Builds a music_v1 composition plan from our song. Each run of consecutive lines
 * with the same section kind AND the same part becomes one ElevenLabs section, so
 * the voice style can be set per section and section durations match our line
 * timings (which the duet gating relies on). The person's own instructions (Song.instructions) add their
 * voice and arrangement notes to the global styles, mark the section with a line to sing with feeling, and
 * write names as they should sound in the lines sent (never in the song's own lines).
 */
export function buildCompositionPlan(song: Song): ElevenLabsMusicPrompt {
  const sections: ElevenLabsSection[] = [];
  const asked = songDirections(song.instructions);
  const felt = new Set(emphasisedLines(song.lines, asked.emphasis));
  const first = song.lines[0];
  if (first && first.startMs >= 3000) {
    sections.push({ section_name: 'Intro', positive_local_styles: ['instrumental intro'], negative_local_styles: ['vocals'], duration_ms: clampSection(first.startMs), lines: [] });
  }
  const counts: Record<string, number> = {};
  let i = 0;
  while (i < song.lines.length) {
    const l = song.lines[i];
    let j = i;
    while (j + 1 < song.lines.length && song.lines[j + 1].section === l.section && song.lines[j + 1].part === l.part && !!song.lines[j + 1].spoken === !!l.spoken && j + 1 - i < 30) j++;
    const run = song.lines.slice(i, j + 1);
    counts[l.section] = (counts[l.section] ?? 0) + 1;
    const voice = song.isDuet ? VOICE_STYLE[l.part] : asked.voice ? VOICE_STYLE[asked.voice] : 'lead vocal';
    const peak = run.some((_, k) => felt.has(i + k)) ? ['special emotional emphasis, the emotional peak of the song'] : [];
    sections.push({
      section_name: `${l.spoken ? 'Spoken ' : ''}${l.section[0].toUpperCase()}${l.section.slice(1)} ${counts[l.section]}${song.isDuet ? ` (${l.part})` : ''}`.slice(0, 100),
      // A spoken part: the voice talks over soft music.
      positive_local_styles: l.spoken ? [voice, 'spoken word', 'talking, not singing', 'soft music underneath', ...peak] : [voice, ...peak],
      negative_local_styles: [...(song.isDuet && l.part !== 'both' ? [l.part === 'male' ? 'female vocals' : 'male vocals'] : []), ...(l.spoken ? ['singing', 'melody in the voice'] : [])],
      duration_ms: clampSection(run.at(-1)!.endMs - run[0].startMs),
      lines: run.map((r) => respell(r.text, asked.pronounce).slice(0, 200)),
    });
    i = j + 1;
  }
  const tail = song.durationMs - (song.lines.at(-1)?.endMs ?? 0);
  if (tail >= 3000) {
    sections.push({ section_name: 'Outro', positive_local_styles: ['instrumental outro'], negative_local_styles: ['vocals'], duration_ms: clampSection(tail), lines: [] });
  }
  return {
    positive_global_styles: [
      // filmiGhazal → "filmi ghazal"
      song.genre.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(),
      ...cleanBlendGenres(song.genre, song.blendGenres).map((g) => `blended with ${g.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}`),
      song.mood,
      `${songBpm(song)} bpm`,
      `key of ${song.key}`,
      song.language === 'english' ? 'English lyrics' : `${song.language} lyrics`,
      ...(song.rhythm && song.rhythm !== 'auto' ? [`${song.rhythm} rhythm`] : []),
      ...(song.light ? ['light, soft, sparse arrangement'] : []),
      ...(cleanStyleText(song.styleText) ? [cleanStyleText(song.styleText)] : []),
      ...(asked.music ? [asked.music] : []),
    ],
    negative_global_styles: [],
    sections,
  };
}

/** The compose request (not sent). */
export function composeRequest(song: Song, apiKey: string, baseUrl = ELEVENLABS_BASE_URL): Request {
  return new Request(`${baseUrl}/v1/music/detailed?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      model_id: 'music_v1',
      composition_plan: buildCompositionPlan(song),
      respect_sections_durations: true,
      with_timestamps: true,
    }),
  });
}

/** The stem-separation request for a rendered song (not sent). */
export function stemSeparationRequest(audio: Blob, apiKey: string, baseUrl = ELEVENLABS_BASE_URL): Request {
  const form = new FormData();
  form.append('file', audio, 'song.mp3');
  // TODO(elevenlabs): set `stem_variation_id` for a 2-stem (vocals / instrumental) split once the values are confirmed.
  return new Request(`${baseUrl}/v1/music/stem-separation?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey },
    body: form,
  });
}

export class ElevenLabsMusicProvider implements MusicProvider {
  readonly name = 'elevenlabs';
  constructor(private apiKey: string | undefined) {}

  async generate(song: Song, _onProgress: (p: GenerationProgress) => void | Promise<void>): Promise<GeneratedSong> {
    if (!this.apiKey) throw new Error('ELEVENLABS_API_KEY is not set.');
    // Build (but do not send) the requests so misconfigured songs fail early.
    composeRequest(song, this.apiKey);
    // Planned pipeline:
    //  1. onProgress composing → fetch(composeRequest(...)), read audio + word timestamps (TODO fields above).
    //  2. onProgress recording_voices → align song.lines to the timestamps.
    //  3. onProgress splitting_parts → fetch(stemSeparationRequest(audio)), unzip, take the vocal stem,
    //     computePartGates(alignedLines, vocalDurationMs) and render gated male/female tracks (ffmpeg or WebAudio offline).
    //  4. Upload to storage, return { instrumental, full, maleVocal, femaleVocal }.
    throw new Error('ElevenLabs music generation is not implemented yet (see TODOs in src/music/elevenlabs.ts). Use MUSIC_PROVIDER=mock.');
  }
}
