/**
 * `npm run voices -w api [-- <voice> …]`: makes the AI voices for "change singer" on the GPU box
 * and saves them to the API's storage. Voices that exist are skipped; name one to make it again.
 */
import { randomInt } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../config.ts';
import { AceStepClient, aceStepAudioPath } from '../music/acestep.ts';
import { StemSplitClient } from '../music/split.ts';
import { createStorage } from '../storage/index.ts';
import { ffmpegTool, monoSamples } from './audio.ts';
import { AI_VOICES, voiceKey } from './voices.ts';

try {
  process.loadEnvFile('.env');
} catch {
  // no .env: use the process environment
}

const config = loadConfig();
if (!config.aceStepUrl || !config.stemSplitUrl) {
  console.error('Set ACESTEP_URL and STEM_SPLIT_URL.');
  process.exit(1);
}
const only = process.argv.slice(2);
const unknown = only.filter((o) => !AI_VOICES.some((v) => v.id === o));
if (unknown.length) {
  console.error(`Unknown voice: ${unknown.join(', ')}`);
  process.exit(1);
}

const storage = createStorage(config);
const ace = new AceStepClient({ baseUrl: config.aceStepUrl, apiKey: config.aceStepApiKey, styleLoras: config.aceStepStyleLoras, pollMs: 1000, timeoutMs: 5 * 60_000 });
const splitter = new StemSplitClient({ baseUrl: config.stemSplitUrl, apiKey: config.stemSplitApiKey });
const ffmpeg = ffmpegTool();
const dir = await mkdtemp(join(tmpdir(), 'songmate-voices-'));

/** Written for these recordings. Long open vowels, so the voice is heard well. */
const LYRICS = ['[Verse]', 'Slowly the morning opens the day', 'Carry me over the water and away', 'Holding a feeling I can not explain', 'Softly the river is calling my name', '', '[Chorus]', 'Oh, let it go, let the light come in', 'Oh, here we are, let the song begin'].join('\n');

const RATE = 16000;
const CLIP_SECONDS = 25;
/** A voice needs at least this much singing to be copied well. */
const GOOD_SECONDS = 15;

/** The stretch of the vocals with the most singing, and how much there is. */
function bestStretch(s: Float32Array): { start: number; sung: number } {
  const loud: number[] = [];
  for (let at = 0; at + RATE <= s.length; at += RATE) {
    let sum = 0;
    for (let i = 0; i < RATE; i++) sum += s[at + i] ** 2;
    loud.push(10 * Math.log10(sum / RATE + 1e-9));
  }
  let best = { start: 0, sung: -1 };
  for (let start = 0; start <= Math.max(0, loud.length - CLIP_SECONDS); start++) {
    const sung = loud.slice(start, start + CLIP_SECONDS).filter((d) => d > -35).length;
    if (sung > best.sung) best = { start, sung };
  }
  return best;
}

let failed = 0;
try {
  for (const voice of AI_VOICES) {
    if (only.length ? !only.includes(voice.id) : await storage.get(voiceKey(voice.id))) continue;
    try {
      let best: { start: number; sung: number } | undefined;
      const kept = join(dir, 'kept.mp3');
      for (let attempt = 1; attempt <= 4 && (best?.sung ?? 0) < GOOD_SECONDS; attempt++) {
        // No genre: with style LoRAs on, the voices are made on the plain model.
        const result = await ace.render(
          {
            task_type: 'text2music', prompt: voice.caption, lyrics: LYRICS, vocal_language: 'en', bpm: 84, audio_duration: 45, batch_size: 1,
            audio_format: 'wav', thinking: false, use_cot_caption: false, use_cot_language: false, use_random_seed: false, seed: randomInt(1, 2 ** 31),
          },
        );
        const split = await splitter.split(aceStepAudioPath(result.file));
        const file = join(dir, 'vocals.mp3');
        await writeFile(file, await splitter.download(split.tracks.vocals ?? ''));
        const found = bestStretch(await monoSamples(ffmpeg, file, join(dir, 'raw.f32'), RATE));
        if (best && found.sung <= best.sung) continue;
        best = found;
        await writeFile(kept, await readFile(file));
      }
      const out = join(dir, 'voice.mp3');
      await ffmpeg(['-ss', String(best!.start), '-i', kept, '-t', String(CLIP_SECONDS), '-af', 'loudnorm=I=-18:TP=-2', '-ac', '1', '-ar', '44100', '-b:a', '192k', out]);
      await storage.put(voiceKey(voice.id), new Uint8Array(await readFile(out)), 'audio/mpeg');
      console.log(`${voice.name}: ${best!.sung} s of singing${best!.sung < GOOD_SECONDS ? ' (LOW: make it again)' : ''}`);
    } catch (err) {
      failed++;
      console.error(`${voice.name} failed: ${err instanceof Error ? err.message : err}`);
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
