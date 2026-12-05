import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AceStepClient, AceStepMusicProvider } from '../src/music/acestep.ts';
import { GENRE_FAMILY, LORA_RETRY_MS, styleLora, StyleLoraSwitch, type StyleLoras } from '../src/music/style-lora.ts';
import { StemSplitClient } from '../src/music/split.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import { loadConfig } from '../src/config.ts';
import { GENRES, mockSongs } from '../src/shared.ts';
import type { Genre, Song } from '../src/shared.ts';

const BASE = 'http://gpu.test:8001';
const SPLIT = 'http://gpu.test:8002';
const noSleep = async () => {};
const wrap = (data: unknown) => Response.json({ data, code: 200, error: null, timestamp: 1, extra: null });

const LORAS: StyleLoras = {
  rock: styleLora('rock', '/loras/rock/final', 1),
  punjabi: styleLora('punjabi', '/loras/punjabi/final', 0.7),
};

/**
 * A fake ACE-Step server with the real LoRA semantics: one global LoRA state that /v1/lora/* change at
 * once, and a job rendered with whatever is loaded. Jobs finish when `finish(id)` is called (or at
 * once with `autoFinish`). Every call is logged as "METHOD /path" (+ the LoRA a job was released with).
 */
function fakeServer(opts: { failLoad?: boolean; autoFinish?: boolean; initial?: { name: string; scale: number } } = {}) {
  const log: string[] = [];
  const state: { loaded: { name: string; path: string; scale: number } | null } = {
    loaded: opts.initial ? { ...opts.initial, path: '?' } : null,
  };
  /** The LoRA each job was released with, and whether it is done. */
  const jobs = new Map<string, { lora: string; done: boolean; failed?: boolean }>();
  let n = 0;
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const method = init?.method ?? 'GET';
    if (url.origin === SPLIT) {
      if (url.pathname === '/split') return Response.json({ id: 'abc', sampleRate: 44100, durationMs: 60000, tracks: { full: '/stems/abc/full.mp3', instrumental: '/stems/abc/instrumental.mp3', vocals: '/stems/abc/vocals.mp3' } });
      return new Response(new Uint8Array([1]), { headers: { 'content-type': 'audio/mpeg' } });
    }
    log.push(`${method} ${url.pathname}`);
    switch (url.pathname) {
      case '/v1/lora/status':
        return wrap({ lora_loaded: !!state.loaded, use_lora: !!state.loaded, scales: state.loaded ? { [state.loaded.name]: state.loaded.scale } : {}, active_adapter: state.loaded?.name ?? null });
      case '/v1/lora/load':
        if (opts.failLoad) return Response.json({ detail: '❌ LoRA path not found: ' + body.lora_path }, { status: 400 });
        if (state.loaded) return Response.json({ detail: 'test: load while loaded adds a second adapter' }, { status: 400 });
        state.loaded = { name: body.adapter_name, path: body.lora_path, scale: 1 };
        log.push(`  load ${body.lora_path} as ${body.adapter_name}`);
        return wrap({ message: '✅ loaded' });
      case '/v1/lora/scale':
        state.loaded!.scale = body.scale;
        log.push(`  scale ${body.scale}`);
        return wrap({ message: '✅', scale: body.scale });
      case '/v1/lora/unload': {
        const was = state.loaded;
        state.loaded = null;
        return wrap({ message: was ? '✅ LoRA unloaded' : '⚠️ No LoRA adapter loaded.' });
      }
      case '/release_task': {
        const id = `t${++n}`;
        const lora = state.loaded?.path ?? 'none';
        jobs.set(id, { lora, done: !!opts.autoFinish });
        log.push(`  ${id} with ${lora}`);
        return wrap({ task_id: id });
      }
      case '/query_result': {
        const id = body.task_id_list[0] as string;
        const job = jobs.get(id)!;
        // A switch under a running job is what must never happen.
        const now = state.loaded?.path ?? 'none';
        if (now !== job.lora) throw new Error(`LoRA switched under ${id}: released with ${job.lora}, now ${now}`);
        if (job.failed) return wrap([{ task_id: id, status: 2, result: JSON.stringify([{ error: 'boom' }]) }]);
        return wrap([{ task_id: id, status: job.done ? 1 : 0, result: job.done ? JSON.stringify([{ file: `/v1/audio?path=${id}.wav`, metas: { duration: 60 } }]) : '[]' }]);
      }
    }
    return new Response('no', { status: 404 });
  }) as typeof fetch;
  const finish = (id: string) => void (jobs.get(id)!.done = true);
  return { f, log, state, jobs, finish, lora: () => log.filter((l) => l.includes('/v1/lora/')) };
}

/** Polls every tick, so a test can step the jobs along. */
const tick = () => new Promise<void>((r) => setImmediate(r));
const settle = async () => {
  for (let i = 0; i < 60; i++) await tick();
};
const client = (f: typeof fetch, styleLoras?: StyleLoras) => new AceStepClient({ baseUrl: BASE, fetch: f, sleep: tick, styleLoras, timeoutMs: 3000 });

test('style LoRA: every genre is in the families asked for, the rest have none', () => {
  const families = {
    rock: ['rock', 'sufiRock'],
    punjabi: ['bhangra', 'punjabiPop'],
    romantic: ['bollywoodRomantic', 'filmiGhazal', 'modernGhazal', 'acoustic', 'softRock', 'bollywood90s'],
    dance: ['pop', 'dancePop', 'edm', 'house', 'disco', 'bollywoodDance', 'hipHop'],
    classical: ['ghazal', 'sufiGhazal', 'qawwali', 'hindustani', 'thumri', 'bhajan', 'indianFusion'],
  };
  for (const [family, genres] of Object.entries(families)) for (const g of genres) assert.equal(GENRE_FAMILY[g as Genre], family, g);
  const mapped = new Set(Object.values(families).flat());
  for (const g of GENRES) if (!mapped.has(g)) assert.equal(GENRE_FAMILY[g], undefined, g);
  for (const g of Object.keys(GENRE_FAMILY)) assert.ok((GENRES as readonly string[]).includes(g), `${g} is a genre`);
});

test('style LoRA: without config nothing touches /v1/lora, also for a mapped genre', async () => {
  const s = fakeServer({ autoFinish: true });
  const out = await client(s.f).render({ prompt: 'x' }, { genre: 'rock' });
  assert.equal(out.file, '/v1/audio?path=t1.wav');
  assert.deepEqual(s.lora(), []);
  assert.deepEqual(loadConfig({}).aceStepStyleLoras, {});
  await client(s.f, {}).render({ prompt: 'x' }, { genre: 'rock' });
  assert.deepEqual(s.lora(), [], 'an empty map is off too');
});

test('style LoRA: a mapped genre loads its family LoRA (at its scale) before the job; the job params are unchanged', async () => {
  const s = fakeServer({ autoFinish: true });
  const c = client(s.f, LORAS);
  await c.render({ prompt: 'bhangra song' }, { genre: 'bhangra' });
  assert.deepEqual(s.log, [
    'GET /v1/lora/status',
    'POST /v1/lora/load',
    `  load /loras/punjabi/final as ${LORAS.punjabi!.adapter}`,
    'POST /v1/lora/scale',
    '  scale 0.7',
    'POST /release_task',
    '  t1 with /loras/punjabi/final',
    'POST /query_result',
  ]);
  // The same LoRA again: only a status check.
  s.log.length = 0;
  await c.render({ prompt: 'punjabi pop' }, { genre: 'punjabiPop' });
  assert.deepEqual(s.lora(), ['GET /v1/lora/status']);
  // Another family: unload, then load.
  s.log.length = 0;
  await c.render({ prompt: 'rock' }, { genre: 'sufiRock' });
  assert.deepEqual(s.log.slice(0, 5), ['GET /v1/lora/status', 'POST /v1/lora/unload', 'POST /v1/lora/load', `  load /loras/rock/final as ${LORAS.rock!.adapter}`, 'POST /release_task']);
});

test('style LoRA: a family without a trained LoRA and an unmapped genre unload it; with none loaded nothing changes', async () => {
  const s = fakeServer({ autoFinish: true, initial: { name: LORAS.rock!.adapter, scale: 1 } });
  const c = client(s.f, LORAS);
  await c.render({ prompt: 'ghazal' }, { genre: 'ghazal' }); // classical: no LoRA trained
  assert.deepEqual(s.log.slice(0, 4), ['GET /v1/lora/status', 'POST /v1/lora/unload', 'POST /release_task', '  t1 with none']);
  s.log.length = 0;
  await c.render({ prompt: 'jazz' }, { genre: 'jazz' }); // no family
  await c.render({ prompt: 'voice' }); // no genre at all
  assert.deepEqual(s.lora(), ['GET /v1/lora/status', 'GET /v1/lora/status']);
});

test('style LoRA: a LoRA that fails to load leaves the plain model, the song is still made, and it is not retried for a while', async () => {
  const s = fakeServer({ failLoad: true, autoFinish: true });
  s.state.loaded = { name: 'old', path: '/loras/old', scale: 1 };
  const warn = console.warn;
  console.warn = () => {};
  try {
    let now = 1_000_000;
    const sw = new AceStepClient({ baseUrl: BASE, fetch: s.f, sleep: tick, styleLoras: LORAS });
    // Through the whole provider: a rock song is made.
    const provider = new AceStepMusicProvider(sw, new StemSplitClient({ baseUrl: SPLIT, fetch: s.f }), new MemoryStorage('http://api.test/api/media'));
    const song: Song = { ...mockSongs.find((x) => !x.isDuet)!, genre: 'rock' };
    const { audio } = await provider.generate(song, () => {});
    assert.ok(audio.full && audio.instrumental && audio.maleVocal);
    assert.deepEqual(s.log.filter((l) => !l.includes('query_result')), ['GET /v1/lora/status', 'POST /v1/lora/unload', 'POST /v1/lora/load', 'POST /v1/lora/unload', 'POST /release_task', '  t1 with none']);

    // The cooldown, with a clock of our own.
    const switcher = new StyleLoraSwitch(LORAS, async (path, body) => {
      const res = await s.f(`${BASE}${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
      const j = await res.json();
      if (!res.ok) throw new Error(JSON.stringify(j.detail));
      return j.data;
    }, () => now);
    s.log.length = 0;
    await switcher.run('rock', async () => {});
    await switcher.run('rock', async () => {});
    assert.equal(s.log.filter((l) => l === 'POST /v1/lora/load').length, 1, 'not tried again at once');
    now += LORA_RETRY_MS + 1;
    await switcher.run('rock', async () => {});
    assert.equal(s.log.filter((l) => l === 'POST /v1/lora/load').length, 2, 'tried again later');
  } finally {
    console.warn = warn;
  }
});

test('style LoRA: no status endpoint (an older server) still makes the song', async () => {
  const warn = console.warn;
  console.warn = () => {};
  const log: string[] = [];
  const f = (async (input: string | URL) => {
    const path = new URL(String(input)).pathname;
    log.push(path);
    if (path === '/release_task') return wrap({ task_id: 'x' });
    if (path === '/query_result') return wrap([{ task_id: 'x', status: 1, result: JSON.stringify([{ file: '/v1/audio?path=x' }]) }]);
    return Response.json({ detail: 'Not Found' }, { status: 404 });
  }) as typeof fetch;
  const out = await client(f, LORAS).render({}, { genre: 'rock' });
  console.warn = warn;
  assert.equal(out.file, '/v1/audio?path=x');
  assert.deepEqual(log, ['/v1/lora/status', '/release_task', '/query_result']);
});

test('style LoRA: a switch waits for every job in flight; jobs wanting the same LoRA go together, first come first served', async () => {
  const s = fakeServer();
  const c = client(s.f, LORAS);
  const order: string[] = [];
  const go = (name: string, genre: Genre) => c.render({ prompt: name }, { genre }).then(() => void order.push(name));
  const a = go('rock A', 'rock');
  const b = go('rock B', 'sufiRock');
  await settle();
  const p = go('punjabi C', 'bhangra');
  const d = go('rock D', 'rock'); // arrives after C waits: goes after it
  await settle();
  assert.deepEqual([...s.jobs.keys()], ['t1', 't2'], 'both rock jobs were sent at once; punjabi waits');
  assert.ok(s.log.filter((l) => l === 'POST /v1/lora/load').length === 1);

  s.finish('t1');
  await settle();
  assert.deepEqual([...s.jobs.keys()], ['t1', 't2'], 'still one rock job running: no switch');
  s.finish('t2');
  await settle();
  assert.deepEqual([...s.jobs.keys()], ['t1', 't2', 't3']);
  assert.equal(s.jobs.get('t3')!.lora, '/loras/punjabi/final');
  s.finish('t3');
  await settle();
  assert.equal(s.jobs.get('t4')!.lora, '/loras/rock/final');
  s.finish('t4');
  await Promise.all([a, b, p, d]);
  assert.deepEqual(order, ['rock A', 'rock B', 'punjabi C', 'rock D']);
  // The fake throws on any switch under a running job, so getting here means there was none.
});

test('style LoRA: a failed job lets the next one switch', async () => {
  const s = fakeServer();
  const c = client(s.f, LORAS);
  const failing = c.render({}, { genre: 'rock' });
  await settle();
  s.jobs.get('t1')!.failed = true;
  await assert.rejects(failing, /boom/);
  const next = c.render({}, { genre: 'bhangra' });
  await settle();
  assert.equal(s.jobs.get('t2')!.lora, '/loras/punjabi/final');
  s.finish('t2');
  await next;
});

test('config: ACESTEP_STYLE_LORAS with paths, a folder, own scales and a default scale', () => {
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (m: string) => void warned.push(m);
  const c = loadConfig({
    ACESTEP_STYLE_LORAS: 'rock=/data/loras/rock/final, punjabi=punjabi_v2@0.8 ,dance=D:\\loras\\dance, jazz=/x, romantic=/r@2',
    ACESTEP_STYLE_LORA_DIR: '/data/loras/',
    ACESTEP_STYLE_LORA_SCALE: '0.9',
  }).aceStepStyleLoras;
  console.warn = warn;
  assert.deepEqual(Object.keys(c).sort(), ['dance', 'punjabi', 'rock', 'romantic']);
  assert.equal(c.rock!.path, '/data/loras/rock/final');
  assert.equal(c.rock!.scale, 0.9);
  assert.equal(c.punjabi!.path, '/data/loras/punjabi_v2');
  assert.equal(c.punjabi!.scale, 0.8);
  assert.equal(c.dance!.path, 'D:\\loras\\dance');
  assert.equal(c.romantic!.scale, 0.9, 'a scale out of 0..1 falls back');
  assert.match(c.rock!.adapter, /^rock-[0-9a-f]{8}$/);
  assert.notEqual(styleLora('rock', '/other', 1).adapter, c.rock!.adapter, 'a new path is a new adapter');
  assert.equal(warned.length, 2, 'jazz and the bad scale are reported');
});

test('config: Windows paths with forward slashes work; one that lost its backslashes to systemd is reported', () => {
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (m: string) => void warned.push(m);
  const ok = loadConfig({
    ACESTEP_STYLE_LORAS: 'rock=rock,punjabi=punjabi@0.8,dance=D:/other/dance',
    ACESTEP_STYLE_LORA_DIR: 'D:/songmate-style/loras/v1/',
  }).aceStepStyleLoras;
  assert.equal(ok.rock!.path, 'D:/songmate-style/loras/v1/rock');
  assert.equal(ok.punjabi!.path, 'D:/songmate-style/loras/v1/punjabi');
  assert.equal(ok.punjabi!.scale, 0.8);
  assert.equal(ok.dance!.path, 'D:/other/dance');
  assert.deepEqual(warned, []);
  // What systemd's EnvironmentFile makes of an unquoted rock=D:\songmate-style\loras\rock: the path is
  // still used (the load then fails on the GPU box and songs are made plain), but it is reported.
  const lost = loadConfig({ ACESTEP_STYLE_LORAS: 'rock=D:songmate-stylelorasrock' }).aceStepStyleLoras;
  console.warn = warn;
  assert.equal(lost.rock!.path, 'D:songmate-stylelorasrock');
  assert.equal(warned.length, 1);
  assert.match(warned[0], /lost its backslashes.*forward slashes/);
});
