/** Own voice: reference prep (real ffmpeg when installed), duet gating, and the ACE-Step provider flow (fakes). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { OwnVoiceConverter, OwnVoiceError, gateExpression, referenceArgs, wavSeconds, type FfmpegRunner } from '../src/music/own-voice.ts';
import { AceStepClient, AceStepMusicProvider, MAX_TAKES } from '../src/music/acestep.ts';
import { StemSplitClient } from '../src/music/split.ts';
import type { LineTimer } from '../src/music/timing.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import { ffmpegPath } from '../src/config.ts';
import { mockSongs } from '../src/shared.ts';
import type { Song } from '../src/shared.ts';

const MEDIA = 'http://api.test/api/media';
const FFMPEG = ffmpegPath();
const hasFfmpeg = (() => {
  try {
    execFileSync(FFMPEG, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const needsFfmpeg = { skip: hasFfmpeg ? false : 'ffmpeg not installed' };
const run = promisify(execFile);

/** Encodes an ffmpeg lavfi source expression to bytes in `format` (e.g. webm, ogg, ipod). */
async function synth(lavfi: string, args: string[], ext: string): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), 'ov-test-'));
  try {
    const out = join(dir, `x.${ext}`);
    await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', lavfi, ...args, out]);
    return new Uint8Array(await readFile(out));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Sine bursts separated by silence: 1 s silence, 3 s tone, 1.5 s silence, 2 s tone, 2 s silence (9.5 s). */
const BURSTS = "aevalsrc='if(between(t,1,4)+between(t,5.5,7.5),0.5*sin(2*PI*220*t),0)':s=48000:d=9.5,aformat=channel_layouts=stereo";

function wavInfo(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // fmt chunk right after the RIFF header (ffmpeg with -bitexact writes it first).
  assert.equal(new TextDecoder().decode(bytes.slice(12, 16)), 'fmt ');
  return { format: v.getUint16(20, true), channels: v.getUint16(22, true), sampleRate: v.getUint32(24, true), bits: v.getUint16(34, true), seconds: wavSeconds(bytes)! };
}

async function storedRecording(bytes: Uint8Array, ext: string) {
  const storage = new MemoryStorage(MEDIA);
  const url = await storage.put(`consent/u1-abc.${ext}`, bytes, 'audio/x');
  return { storage, url };
}

const noSplitter = { convert: async () => assert.fail('not called'), download: async () => assert.fail('not called') } as unknown as StemSplitClient;

for (const [ext, args] of [
  ['webm', ['-c:a', 'libopus']],
  ['ogg', ['-c:a', 'libopus']],
  ['m4a', ['-c:a', 'aac', '-f', 'ipod']],
  ['wav', ['-c:a', 'pcm_s16le']],
] as const) {
  test(`reference: ${ext} → 44.1 kHz mono 16-bit WAV with the silence stripped`, needsFfmpeg, async () => {
    const { storage, url } = await storedRecording(await synth(BURSTS, [...args], ext), ext);
    const wav = await new OwnVoiceConverter(noSplitter, storage).prepareReference(url);
    const info = wavInfo(wav);
    assert.deepEqual({ format: info.format, channels: info.channels, sampleRate: info.sampleRate, bits: info.bits }, { format: 1, channels: 1, sampleRate: 44100, bits: 16 });
    // 5 s of tone; the 4.5 s of silence shrinks to the short pads silenceremove keeps at each cut.
    assert.ok(info.seconds > 4.8 && info.seconds < 6.5, `${info.seconds} s`);
  });
}

test('reference: long recordings are cut to 30 s', needsFfmpeg, async () => {
  const { storage, url } = await storedRecording(await synth("aevalsrc='0.4*sin(2*PI*330*t)':s=44100:d=40", ['-c:a', 'libopus'], 'webm'), 'webm');
  const seconds = wavSeconds(await new OwnVoiceConverter(noSplitter, storage).prepareReference(url))!;
  assert.ok(seconds > 29.5 && seconds <= 30.01, `${seconds} s`);
});

test('reference: silence, garbage, foreign or missing recordings fail with a clear message', needsFfmpeg, async () => {
  const silent = await storedRecording(await synth('anullsrc=r=48000:cl=mono:d=5', ['-c:a', 'libopus'], 'webm'), 'webm');
  await assert.rejects(new OwnVoiceConverter(noSplitter, silent.storage).prepareReference(silent.url), /^OwnVoiceError: Couldn't sing it in your voice: your voice recording is too quiet or too short/);

  const junk = await storedRecording(new TextEncoder().encode('not audio at all'), 'webm');
  await assert.rejects(new OwnVoiceConverter(noSplitter, junk.storage).prepareReference(junk.url), /Couldn't sing it in your voice: your voice recording could not be read \(ffmpeg failed/);

  const storage = new MemoryStorage(MEDIA);
  const conv = new OwnVoiceConverter(noSplitter, storage);
  await assert.rejects(conv.prepareReference('http://evil.test/consent/u1.webm'), /not stored on this server/);
  await assert.rejects(conv.prepareReference(`${MEDIA}/consent/u1-gone.webm`), /recording is missing/);
  await assert.rejects(conv.prepareReference(`${MEDIA}/consent/u1-x.exe`), /unsupported format/);
});

test('reference: a missing ffmpeg binary is reported as such', async () => {
  const { storage, url } = await storedRecording(new Uint8Array([1, 2, 3]), 'wav');
  const { ffmpegRunner } = await import('../src/music/own-voice.ts');
  const conv = new OwnVoiceConverter(noSplitter, storage, ffmpegRunner('/nonexistent/ffmpeg-for-test'));
  await assert.rejects(conv.prepareReference(url), /^OwnVoiceError: Couldn't sing it in your voice: ffmpeg is not installed on the API server\.$/);
});

test('referenceArgs and gateExpression', () => {
  const args = referenceArgs('in.webm', 'out.wav');
  assert.deepEqual(args.slice(-1), ['out.wav']);
  for (const want of [['-ac', '1'], ['-ar', '44100'], ['-t', '30'], ['-c:a', 'pcm_s16le']]) assert.ok(args.join(' ').includes(want.join(' ')), want.join(' '));
  assert.match(args[args.indexOf('-af') + 1], /^silenceremove=start_periods=1:.*stop_periods=-1/);

  assert.equal(gateExpression([]), '0');
  assert.equal(
    gateExpression([{ startMs: 1000, endMs: 3000, fadeInMs: 20, fadeOutMs: 50, lineIds: [] }, { startMs: 5000, endMs: 5000, fadeInMs: 0, fadeOutMs: 0, lineIds: [] }]),
    'min(1,between(t,1,3)*min(1,min((t-1)/0.02,(3-t)/0.05)))',
  );
  assert.equal(gateExpression([{ startMs: 0, endMs: 500, fadeInMs: 0, fadeOutMs: 0, lineIds: [] }]), 'min(1,between(t,0,0.5)*min(1,min(1,1)))');
});

test('wavSeconds reads the data chunk, undefined for non-WAV', () => {
  const header = (dataBytes: number, byteRate: number) => {
    const b = new Uint8Array(44 + dataBytes);
    const v = new DataView(b.buffer);
    b.set(new TextEncoder().encode('RIFF'), 0);
    b.set(new TextEncoder().encode('WAVE'), 8);
    b.set(new TextEncoder().encode('fmt '), 12);
    v.setUint32(16, 16, true);
    v.setUint32(28, byteRate, true);
    b.set(new TextEncoder().encode('data'), 36);
    v.setUint32(40, dataBytes, true);
    return b;
  };
  assert.equal(wavSeconds(header(88200, 88200)), 1);
  assert.equal(wavSeconds(new TextEncoder().encode('ID3 mp3 bytes here')), undefined);
});

/** Mean absolute amplitude of decoded PCM between two times (s). */
async function level(mp3: Uint8Array, from: number, to: number): Promise<number> {
  const dir = await mkdtemp(join(tmpdir(), 'ov-test-'));
  try {
    await writeFile(join(dir, 'a.mp3'), mp3);
    const { stdout } = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(from), '-to', String(to), '-i', join(dir, 'a.mp3'), '-ac', '1', '-f', 's16le', '-'], { encoding: 'buffer', maxBuffer: 64 << 20 });
    const pcm = new Int16Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 2));
    let sum = 0;
    for (const s of pcm) sum += Math.abs(s);
    return sum / Math.max(1, pcm.length) / 32768;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('gateParts cuts converted vocals into the male and female parts', needsFfmpeg, async () => {
  const vocals = await synth("aevalsrc='0.5*sin(2*PI*220*t)':s=44100:d=4", ['-c:a', 'libmp3lame', '-b:a', '128k'], 'mp3');
  const conv = new OwnVoiceConverter(noSplitter, new MemoryStorage(MEDIA));
  const { male, female } = await conv.gateParts(vocals, {
    male: [{ startMs: 0, endMs: 1500, fadeInMs: 10, fadeOutMs: 30, lineIds: ['l1'] }],
    female: [{ startMs: 2000, endMs: 3500, fadeInMs: 10, fadeOutMs: 30, lineIds: ['l2'] }],
  });
  const loud = (v: number) => v > 0.2;
  const quiet = (v: number) => v < 0.005;
  assert.ok(loud(await level(male, 0.2, 1.3)), 'male part open');
  assert.ok(quiet(await level(male, 2.2, 3.3)), 'female lines muted in the male track');
  assert.ok(quiet(await level(female, 0.2, 1.3)), 'male lines muted in the female track');
  assert.ok(loud(await level(female, 2.2, 3.3)), 'female part open');
});

// ---------- provider flow (fake GPU, fake ffmpeg) ----------

const BASE = 'http://gpu.test:8001';
const SPLIT = 'http://gpu.test:8002';
const wrap = (data: unknown) => Response.json({ data, code: 200, error: null, timestamp: 1, extra: null });
const enc = (s: string) => new TextEncoder().encode(s);

/** Fake ACE-Step + stem-split (with /convert) servers. Track bytes are their names; a second take (g2) splits as "def". */
function fakeGpu(opts: { convert?: 'ok' | 'fail' | 'no-full' } = {}) {
  const converts: FormData[] = [];
  const order: string[] = [];
  let takes = 0;
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    order.push(url.pathname);
    if (url.origin === SPLIT) {
      if (url.pathname === '/split') {
        const body = JSON.parse(String(init?.body));
        const id = body.acestep_path === 'g2.wav' ? 'def' : 'abc';
        const names = ['full', 'instrumental', 'vocals', ...(body.gates ? ['male', 'female'] : [])];
        return Response.json({ id, sampleRate: 44100, durationMs: 60000, tracks: Object.fromEntries(names.map((n) => [n, `/stems/${id}/${n}.mp3`])) });
      }
      if (url.pathname === '/convert') {
        converts.push(init?.body as FormData);
        if (opts.convert === 'fail') return Response.json({ error: 'Seed-VC not loaded' }, { status: 503 });
        const vc = `${(init?.body as FormData).get('stemId')}-vc1`;
        return Response.json({ id: vc, tracks: { vocals: `/stems/${vc}/vocals.mp3`, ...(opts.convert === 'no-full' ? {} : { full: `/stems/${vc}/full.mp3` }) }, convertMs: 1234 });
      }
      const m = /^\/stems\/([\w-]+)\/(\w+)\.mp3$/.exec(url.pathname);
      return m ? new Response(enc(`${m[1]}/${m[2]}`)) : new Response('no', { status: 404 });
    }
    if (url.pathname === '/release_task') return wrap({ task_id: `g${++takes}` });
    if (url.pathname === '/query_result') {
      const id = JSON.parse(String(init?.body)).task_id_list[0];
      return wrap([{ task_id: id, status: 1, result: JSON.stringify([{ file: `/v1/audio?path=${id}.wav`, metas: { duration: 60 } }]) }]);
    }
    return new Response('no', { status: 404 });
  }) as typeof fetch;
  return { f, converts, order };
}

/** Fake ffmpeg: "decodes" to `wav:<input>` for references, `<part>:<input>` for gated parts. */
function fakeFfmpeg() {
  const calls: string[][] = [];
  const runner: FfmpegRunner = async (args) => {
    calls.push(args);
    const input = args[args.indexOf('-i') + 1];
    const out = args.at(-1)!;
    const src = new TextDecoder().decode(await readFile(input));
    if (out.endsWith('.wav')) {
      // A real 2 s WAV header so the length check passes.
      const b = new Uint8Array(44 + 176400);
      const v = new DataView(b.buffer);
      b.set(enc('RIFF'), 0);
      b.set(enc('WAVE'), 8);
      b.set(enc('fmt '), 12);
      v.setUint32(16, 16, true);
      v.setUint32(28, 88200, true);
      b.set(enc('data'), 36);
      v.setUint32(40, 176400, true);
      b.set(enc(src), 44);
      await writeFile(out, b);
    } else {
      const part = out.endsWith('male.mp3') && !out.endsWith('female.mp3') ? 'male' : 'female';
      await writeFile(out, enc(`${part}:${src}:${args.find((a) => a.includes('volume=')) ?? ''}`));
    }
  };
  return { runner, calls };
}

async function setup(convert: 'ok' | 'fail' | 'no-full' = 'ok', timer?: LineTimer, maxTakes?: number) {
  const gpu = fakeGpu({ convert });
  const storage = new MemoryStorage(MEDIA);
  const ff = fakeFfmpeg();
  const splitter = new StemSplitClient({ baseUrl: SPLIT, fetch: gpu.f });
  const provider = new AceStepMusicProvider(
    new AceStepClient({ baseUrl: BASE, fetch: gpu.f, sleep: async () => {} }),
    splitter,
    storage,
    undefined,
    new OwnVoiceConverter(splitter, storage, ff.runner),
    timer,
    { maxTakes },
  );
  const ref = await storage.put('consent/u1-abc.webm', enc('my-voice'), 'audio/webm');
  const text = async (url: string | undefined) => new TextDecoder().decode((await storage.get(storage.keyForUrl(url!)!))!.bytes);
  return { gpu, storage, ff, provider, ref, text };
}

const solo = mockSongs.find((s) => !s.isDuet)!;
const duet = mockSongs.find((s) => s.isDuet)!;
const songKeys = (storage: MemoryStorage, song: Song) => [...storage.objects.keys()].filter((k) => k.startsWith(`songs/${song.id}/`));

test('provider own voice (solo): converted mix + vocals stored, instrumental kept, progress through converting_voice', async () => {
  const { gpu, storage, ff, provider, ref, text } = await setup();
  const steps: { step: string; progress: number }[] = [];
  const { audio } = await provider.generate({ ...solo, ownVoice: true }, (p) => void steps.push(p), { voiceReferenceUrl: ref });

  assert.equal(await text(audio.instrumental), 'abc/instrumental');
  assert.equal(await text(audio.full), 'abc-vc1/full');
  assert.equal(await text(audio.maleVocal), 'abc-vc1/vocals');
  assert.equal(audio.femaleVocal, undefined);
  assert.match(storage.keyForUrl(audio.full!)!, new RegExp(`^songs/${solo.id}/[a-z0-9]+-voice-full\\.mp3$`));
  assert.match(storage.keyForUrl(audio.maleVocal!)!, /-voice-vocals\.mp3$/);
  assert.equal(songKeys(storage, solo).length, 3, 'no unconverted full/vocals stored');

  // The reference was prepared first (before any GPU call) and sent to /convert with the split id.
  assert.equal(gpu.order[0], '/release_task');
  assert.equal(ff.calls.length, 1);
  assert.deepEqual(ff.calls[0].slice(-1)[0].endsWith('reference.wav'), true);
  const form = gpu.converts[0];
  assert.equal(form.get('stemId'), 'abc');
  const sent = new Uint8Array(await (form.get('reference') as File).arrayBuffer());
  assert.equal(new TextDecoder().decode(sent.slice(44, 52)), 'my-voice');

  assert.deepEqual([...new Set(steps.map((s) => s.step))], ['composing', 'splitting_parts', 'converting_voice']);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].progress >= steps[i - 1].progress, 'progress never goes back');
  assert.ok(steps.at(-1)!.progress <= 99);
});

test('provider own voice: a poorly sung first take is sung again and the better one converted', async () => {
  // The first take (split "abc") is hardly heard, the second ("def") well.
  const timer: LineTimer = {
    time: async () => undefined,
    timeTake: async (song, vocals) => ({ lines: song.lines, heard: new TextDecoder().decode(vocals).startsWith('def/') ? 0.9 : 0.1 }),
  };
  for (const song of [solo, duet]) {
    const { gpu, storage, provider, ref, text } = await setup('ok', timer, MAX_TAKES);
    const steps: { step: string; progress: number }[] = [];
    const { audio } = await provider.generate({ ...song, ownVoice: true, audio: undefined }, (p) => void steps.push(p), { voiceReferenceUrl: ref });
    assert.equal(gpu.order.filter((p) => p === '/release_task').length, 2);
    assert.deepEqual(gpu.converts.map((form) => form.get('stemId')), ['def']);
    assert.equal(await text(audio.instrumental), 'def/instrumental');
    assert.equal(await text(audio.full), 'def-vc1/full');
    if (song.isDuet) assert.match(await text(audio.maleVocal), /^male:def-vc1\/vocals:/);
    else assert.equal(await text(audio.maleVocal), 'def-vc1/vocals');
    assert.equal(songKeys(storage, song).length, song.isDuet ? 4 : 3, 'only the kept take is stored');
    for (let i = 1; i < steps.length; i++) assert.ok(steps[i].progress >= steps[i - 1].progress, 'progress never goes back');
    assert.ok(steps.at(-1)!.progress <= 99);
  }
});

test('provider own voice (duet): converted vocals gated locally into male / female', async () => {
  const { storage, ff, provider, ref, text } = await setup();
  const { audio } = await provider.generate({ ...duet, ownVoice: true }, () => {}, { voiceReferenceUrl: ref });
  assert.equal(await text(audio.instrumental), 'abc/instrumental');
  assert.equal(await text(audio.full), 'abc-vc1/full');
  const male = await text(audio.maleVocal);
  const female = await text(audio.femaleVocal);
  assert.match(male, /^male:abc-vc1\/vocals:.*volume=eval=frame:volume='min\(1,between/);
  assert.match(female, /^female:abc-vc1\/vocals:.*between/);
  assert.notEqual(male.split(':').slice(2).join(':'), female.split(':').slice(2).join(':'), 'different gates per part');
  assert.equal(ff.calls.length, 3, 'reference + two parts');
  assert.deepEqual(
    songKeys(storage, duet).map((k) => k.replace(/^.*\/[a-z0-9]+-/, '')).sort(),
    ['instrumental.mp3', 'voice-female.mp3', 'voice-full.mp3', 'voice-male.mp3'],
  );
});

test('provider own voice: a failed conversion fails the job clearly and leaves no new files', async () => {
  for (const mode of ['fail', 'no-full'] as const) {
    const { storage, provider, ref } = await setup(mode);
    const steps: string[] = [];
    await assert.rejects(
      provider.generate({ ...solo, ownVoice: true }, (p) => void steps.push(p.step), { voiceReferenceUrl: ref }),
      (err: Error) => err instanceof OwnVoiceError && err.message.startsWith("Couldn't sing it in your voice: the voice service failed") && (mode === 'fail' ? /Seed-VC not loaded/ : /no mixed track/).test(err.message),
    );
    assert.ok(steps.includes('converting_voice'));
    assert.deepEqual(songKeys(storage, solo), [], mode);
  }
});

test('provider own voice: a bad reference fails before any GPU work; without a reference nothing changes', async () => {
  const { gpu, provider, storage, text } = await setup();
  await assert.rejects(provider.generate(solo, () => {}, { voiceReferenceUrl: 'http://elsewhere.test/me.webm' }), /^OwnVoiceError: Couldn't sing it in your voice: .*not stored on this server/);
  assert.deepEqual(gpu.order, []);

  const { audio } = await provider.generate(solo, () => {});
  assert.equal(await text(audio.full), 'abc/full');
  assert.equal(await text(audio.maleVocal), 'abc/vocals');
  assert.equal(gpu.converts.length, 0);
  assert.equal(songKeys(storage, solo).length, 3);
});
