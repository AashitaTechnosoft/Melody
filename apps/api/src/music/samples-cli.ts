/**
 * `npm run samples -w api [-- <style|style-mood> …]`: makes the style samples on the ACE-Step server
 * (ACESTEP_URL and STEM_SPLIT_URL, or GPU_HOST) and saves them to the API's storage. Clips that exist are skipped;
 * name a style or `style-mood` to make it again. Needs ffmpeg for the MP3s.
 */
import { execFile } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { loadConfig } from '../config.ts';
import { GENRES, MOODS } from '../shared.ts';
import { createStorage } from '../storage/index.ts';
import { AceStepClient, aceStepAudioPath, text2musicParams } from './acestep.ts';
import { StemSplitClient } from './split.ts';
import { bestWindow, readManifest, sampleKey, SAMPLE_SECONDS, sampleSong, writeManifest } from './style-samples.ts';

const run = promisify(execFile);

try {
  process.loadEnvFile('.env');
} catch {
  // no .env: use the process environment
}

const config = loadConfig();
const baseUrl = process.env.GPU_HOST ? `http://${process.env.GPU_HOST}:8001` : config.aceStepUrl;
const splitUrl = process.env.GPU_HOST ? `http://${process.env.GPU_HOST}:8002` : config.stemSplitUrl;
if (!baseUrl || !splitUrl) {
  console.error('Set ACESTEP_URL and STEM_SPLIT_URL, or GPU_HOST, to the music and stem servers.');
  process.exit(1);
}
const only = process.argv.slice(2);
for (const o of only) {
  if (!GENRES.some((g) => o === g || MOODS.some((m) => o === `${g}-${m}`))) {
    console.error(`Unknown style or style-mood: ${o}`);
    process.exit(1);
  }
}

const storage = createStorage(config);
const ace = new AceStepClient({ baseUrl, apiKey: config.aceStepApiKey, styleLoras: config.aceStepStyleLoras, pollMs: 1000, timeoutMs: 5 * 60_000 });
const splitter = new StemSplitClient({ baseUrl: splitUrl, apiKey: config.stemSplitApiKey });
const manifest = await readManifest(storage);
const dir = await mkdtemp(join(tmpdir(), 'songmate-samples-'));

/** 2 tries more, because one dropped connection should not end a long run. */
async function retry<T>(what: string, fn: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i === 3) throw err;
      console.warn(`${what}: ${(err as Error).message}; trying again`);
      await new Promise((r) => setTimeout(r, i * 5000));
    }
  }
}

/** A clip with less singing than this is made again, up to 6 times; the best is kept. */
const MIN_SINGING_SEC = 8;

/** Loudness (dB) of each second of an audio file. */
async function loudness(file: string): Promise<number[]> {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { encoding: 'buffer', maxBuffer: 1 << 24 });
  const pcm = stdout as Buffer;
  const out: number[] = [];
  for (let at = 0; at + 16_000 <= pcm.length; at += 16_000) {
    let sum = 0;
    for (let i = 0; i < 16_000; i += 2) sum += (pcm.readInt16LE(at + i) / 32768) ** 2;
    out.push(10 * Math.log10(sum / 8000 + 1e-9));
  }
  return out;
}

let made = 0;
const failed: string[] = [];
try {
  for (const genre of GENRES) {
    for (const mood of MOODS) {
      const id = `${genre}-${mood}`;
      if (only.length ? !only.includes(genre) && !only.includes(id) : manifest[genre]?.[mood]) continue;
      const started = Date.now();
      try {
        const full = join(dir, 'in.mp3');
        const vocals = join(dir, 'vocals.mp3');
        const mp3 = join(dir, 'out.mp3');
        let best: { startSec: number; singingSec: number } | undefined;
        for (let attempt = 1; attempt <= 6 && (best?.singingSec ?? 0) < MIN_SINGING_SEC; attempt++) {
          const params = { ...text2musicParams(sampleSong(genre, mood)), use_random_seed: false, seed: randomInt(1, 2 ** 31) };
          // With style LoRAs (ACESTEP_STYLE_LORAS) each style is made with its family's LoRA, like its songs.
          const result = await retry(id, () => ace.render(params, { genre }));
          const split = await retry(id, () => splitter.split(aceStepAudioPath(result.file)));
          // The splitter's MP3s, not ACE-Step's 12 MB file: the link to the GPU box is slow.
          await writeFile(vocals, await retry(id, () => splitter.download(split.tracks.vocals ?? '')));
          const found = bestWindow(await loudness(vocals));
          if (best && found.singingSec <= best.singingSec) continue;
          await writeFile(full, await retry(id, () => splitter.download(split.tracks.full ?? '')));
          best = found;
        }
        if (!best) throw new Error('no audio');
        await run('ffmpeg', ['-y', '-v', 'error', '-ss', `${best.startSec}`, '-i', full, '-t', `${SAMPLE_SECONDS}`, '-af', `loudnorm=I=-16:TP=-1.5,afade=t=in:d=0.3,afade=t=out:st=${SAMPLE_SECONDS - 1.5}:d=1.5`, '-ar', '44100', '-b:a', '96k', mp3]);
        const out = await readFile(mp3);
        await storage.put(sampleKey(genre, mood), out, 'audio/mpeg');
        // After every clip, so a stopped run keeps what it made.
        (manifest[genre] ??= {})[mood] = createHash('sha256').update(out).digest('hex').slice(0, 10);
        await writeManifest(storage, manifest);
        made++;
        console.log(id, `${((Date.now() - started) / 1000).toFixed(0)}s`, `${(out.byteLength / 1024).toFixed(0)} KB`, `${best.singingSec}s singing${best.singingSec < MIN_SINGING_SEC ? ' LOW' : ''}`);
      } catch (err) {
        failed.push(id);
        console.error(`${id} failed: ${(err as Error).message}`);
        if (failed.length >= 5 && made === 0) throw new Error('Every clip is failing; stopping.');
      }
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
console.log(`Made ${made}. ${failed.length ? `Failed: ${failed.join(', ')}. Run again to retry.` : 'No failures.'}`);
if (failed.length) process.exitCode = 1;
