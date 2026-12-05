/**
 * Extend, remix and replace a part, with ACE-Step on the GPU box:
 *  - replace: task "repaint" over the chosen stretch; the rest keeps its sound.
 *  - extend: "repaint" from near the end to past it.
 *  - remix: task "cover", the same song in another style.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { ACESTEP_LANGUAGE, caption, lyricsText, text2musicParams, type AceStepClient } from '../music/acestep.ts';
import { GENRES, LANGUAGES, newSong } from '../shared.ts';
import type { Genre, Language, Song, ToolRun } from '../shared.ts';
import { flacSeconds, MAX_TOOL_SECONDS, TOOL_RATE, toFlac } from './audio.ts';
import { chainLines, typedLines } from './lyrics.ts';
import type { Tool, ToolContext } from './runner.ts';

const common = {
  /** How it should sound, in the user's words. */
  prompt: z.string().trim().max(300).optional(),
  lyrics: z.string().trim().max(4000).optional(),
  /** For recordings we know nothing about; a song has its own. */
  genre: z.enum(GENRES).optional(),
  language: z.enum(LANGUAGES).optional(),
};

const ExtendSchema = z.object({
  ...common,
  seconds: z.number().min(10).max(120).default(30),
  /** Where the new music starts; unset: the end. Set by the server when the run starts. */
  fromMs: z.number().min(0).optional(),
});
const RemixSchema = z.object({
  ...common,
  /** 0..1, how close to the original it stays. */
  strength: z.number().min(0.1).max(1).default(0.6),
});
const ReplaceSchema = z
  .object({ ...common, startMs: z.number().min(0), endMs: z.number().min(0) })
  .refine((p) => p.endMs - p.startMs >= 3000, { message: 'Pick at least 3 seconds to replace.', path: ['endMs'] })
  .refine((p) => p.endMs - p.startMs <= 120_000, { message: 'Pick at most 2 minutes to replace.', path: ['endMs'] });

type Params = { prompt?: string; lyrics?: string; genre?: Genre; language?: Language };

/** The song as ACE-Step needs it described; a recording gets a plain stand-in. */
function described(song: Song | undefined, p: Params): Song {
  const base = song ?? newSong({ thoughts: '', mood: 'happy', genre: p.genre ?? 'pop', language: p.language ?? 'english', isDuet: false, tempo: 'medium' });
  // A new style brings its own instruments and rhythm.
  return p.genre && p.genre !== base.genre ? { ...base, genre: p.genre, instruments: [], rhythm: 'auto' } : base;
}

/** Progress while ACE-Step works: it gives none, so it is guessed from the time. */
function guess(ctx: ToolContext, seconds: number) {
  const expected = 10_000 + seconds * 300;
  return (elapsed: number) => ctx.progress('Making the music', 15 + 70 * (1 - Math.exp(-elapsed / expected)));
}

/** The style the edit is made in, for its style LoRA: the song's (or the one asked for); none for a plain recording. */
const styleOf = (ctx: ToolContext, p: Params): Genre | undefined => (ctx.song || p.genre ? described(ctx.song, p).genre : undefined);

async function edit(ace: AceStepClient, ctx: ToolContext, id: string, label: string, params: Record<string, unknown>, genre?: Genre) {
  ctx.progress('Sending the audio', 8);
  const wav = join(ctx.dir, 'src.wav');
  await ctx.ffmpeg(['-i', ctx.input, '-c:a', 'pcm_s16le', wav]);
  const res = await ace.run(
    { batch_size: 1, audio_format: 'wav', thinking: false, use_cot_caption: false, use_cot_language: false, ...params },
    { bytes: new Uint8Array(await readFile(wav)), filename: 'src.wav', contentType: 'audio/wav' },
    guess(ctx, Number(params.audio_duration)),
    genre,
  );
  ctx.progress('Saving', 92);
  const raw = join(ctx.dir, 'made.wav');
  const flac = join(ctx.dir, 'made.flac');
  await writeFile(raw, res.bytes);
  await toFlac(ctx.ffmpeg, raw, 'wav', flac);
  const seconds = flacSeconds(new Uint8Array(await readFile(flac)));
  if (!seconds) throw new Error('ACE-Step returned no audio');
  await ctx.put({ id, label, durationMs: Math.round(seconds * 1000) }, flac, 'flac');
}

/** The parameters every edit shares. The whole song's words go along, so the new part fits in. */
function base(ctx: ToolContext, p: Params, lyrics: string, seconds: number): Record<string, unknown> {
  const song = described(ctx.song, p);
  const known = ctx.song ? text2musicParams(song) : {};
  return {
    prompt: [caption(song), p.prompt].filter(Boolean).join(', '),
    lyrics: lyrics || '[Instrumental]',
    vocal_language: ACESTEP_LANGUAGE[song.language],
    ...(known.bpm ? { bpm: known.bpm, key_scale: known.key_scale } : {}),
    ...(known.time_signature ? { time_signature: known.time_signature } : {}),
    audio_duration: Math.round(seconds),
  };
}

/** The words of the source as it now is. */
function sourceLyrics(ctx: ToolContext, chain: Pick<ToolRun, 'tool' | 'params'>[]): string {
  return ctx.song ? lyricsText({ ...ctx.song, lines: chainLines(ctx.song, chain) }) : '';
}

const aceUnavailable = (ace: AceStepClient | undefined) => () => (ace ? undefined : 'The music computer is not set up on this server.');

export function extendTool(ace: AceStepClient | undefined): Tool {
  return {
    id: 'extend',
    gpu: true,
    unavailable: aceUnavailable(ace),
    parse: (raw) => ExtendSchema.parse(raw),
    async run(ctx) {
      const p = ctx.run.params as z.infer<typeof ExtendSchema>;
      const from = Math.min(ctx.seconds, (p.fromMs ?? ctx.seconds * 1000) / 1000);
      const end = from + p.seconds;
      if (end > MAX_TOOL_SECONDS) throw new HttpError(422, 'too_long', `That would be longer than ${MAX_TOOL_SECONDS / 60} minutes.`);
      // Kept with the run, so the words of the result can be worked out later.
      ctx.run.params = { ...p, fromMs: Math.round(from * 1000) };
      let before = sourceLyrics(ctx, ctx.chain);
      if (from < ctx.seconds && ctx.song) before = lyricsText({ ...ctx.song, lines: chainLines(ctx.song, ctx.chain).filter((l) => l.startMs < from * 1000) });
      const added = p.lyrics ? `[Verse]\n${typedLines(p.lyrics).join('\n')}` : '[Outro]';
      await edit(ace!, ctx, 'extended', 'Longer version', {
        ...base(ctx, p, [before, added].filter(Boolean).join('\n\n'), end),
        task_type: 'repaint',
        // Starts a little early, so the new music grows out of the old instead of a fade or a silence.
        repainting_start: Math.max(0, Math.round((from - 1) * 10) / 10),
        repainting_end: end,
      }, styleOf(ctx, p));
    },
  };
}

export function remixTool(ace: AceStepClient | undefined): Tool {
  return {
    id: 'remix',
    gpu: true,
    unavailable: aceUnavailable(ace),
    parse: (raw) => RemixSchema.parse(raw),
    async run(ctx) {
      const p = ctx.run.params as z.infer<typeof RemixSchema>;
      await edit(ace!, ctx, 'remix', 'Remix', {
        ...base(ctx, p, p.lyrics ? typedLines(p.lyrics).join('\n') : sourceLyrics(ctx, ctx.chain), ctx.seconds),
        task_type: 'cover',
        audio_cover_strength: p.strength,
      }, styleOf(ctx, p));
    },
  };
}

export function replaceTool(ace: AceStepClient | undefined): Tool {
  return {
    id: 'replace',
    gpu: true,
    unavailable: aceUnavailable(ace),
    parse: (raw) => ReplaceSchema.parse(raw),
    async run(ctx) {
      const p = ctx.run.params as z.infer<typeof ReplaceSchema>;
      if (p.startMs >= ctx.seconds * 1000 - 1000) throw new HttpError(422, 'out_of_range', 'The part to replace starts after the end.');
      const end = Math.min(ctx.seconds, p.endMs / 1000);
      const lyrics = ctx.song ? sourceLyrics(ctx, [...ctx.chain, ctx.run]) : p.lyrics ? typedLines(p.lyrics).join('\n') : '';
      await edit(ace!, ctx, 'replaced', 'New version', {
        ...base(ctx, p, lyrics, ctx.seconds),
        task_type: 'repaint',
        repainting_start: p.startMs / 1000,
        repainting_end: end,
      }, styleOf(ctx, p));
    },
  };
}
