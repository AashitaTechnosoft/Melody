// Jobs whose server stopped mid-run (an API restart): their songs must not stay `generating`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { GUEST_USER_ID, MemoryRepo } from '../src/repo.ts';
import { INTERRUPTED, JobRunner } from '../src/jobs.ts';
import type { Job } from '../src/jobs.ts';
import { MockMusicProvider } from '../src/music/mock.ts';
import type { MusicProvider } from '../src/music/provider.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import { mockSongs } from '../src/shared.ts';
import type { Song } from '../src/shared.ts';
import { MockAi } from './mock-ai.ts';
import { BASE, sleep } from './helpers.ts';

const AUDIO = { instrumental: `${BASE}/a.mp3`, full: `${BASE}/f.mp3` } as Song['audio'];
const song = (over: Partial<Song>): Song => ({ ...structuredClone(mockSongs[0]!), ...over });

function setup(provider: MusicProvider = new MockMusicProvider(BASE, 1), opts: ConstructorParameters<typeof JobRunner>[5] = {}) {
  const repo = new MemoryRepo({ songs: [] });
  const jobs = new JobRunner(repo, provider, undefined, undefined, undefined, opts);
  const app = createApp({ repo, ai: new MockAi(), jobs, config: { aiMode: 'off', musicProvider: 'mock' }, storage: new MemoryStorage(`${BASE}/api/media`) });
  const call = async (method: string, path: string) => {
    const res = await app.request(path, { method });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : undefined };
  };
  return { repo, call };
}

/** A job row as a server that has since stopped left it. */
const deadJob = (songId: string, over: Partial<Job> = {}): Job => {
  const long = new Date(Date.now() - 5 * 60_000).toISOString();
  return { id: `job-dead-${songId}`, kind: 'generate_song', userId: GUEST_USER_ID, songId, status: 'running', progress: 40, step: 'composing', createdAt: long, updatedAt: long, ...over };
};

test('a regenerating song whose job died is ready again; the job fails as interrupted', async () => {
  const { repo, call } = setup();
  await repo.saveSong(GUEST_USER_ID, song({ id: 'song-r', status: 'generating', audio: AUDIO }));
  await repo.saveJob(deadJob('song-r'));

  const list = (await call('GET', '/api/songs')).json as Song[];
  assert.equal(list.find((s) => s.id === 'song-r')?.status, 'ready');
  assert.deepEqual((await repo.getSong(GUEST_USER_ID, 'song-r'))?.audio, AUDIO);
  const job = (await call('GET', '/api/jobs/job-dead-song-r')).json;
  assert.equal(job.status, 'failed');
  assert.equal(job.error, INTERRUPTED);
});

test('an import whose job died is a draft without audio; reading the job alone puts it back too', async () => {
  const { repo, call } = setup();
  await repo.saveSong(GUEST_USER_ID, song({ id: 'song-c', status: 'generating', source: 'catalog', audio: AUDIO }));
  await repo.saveJob(deadJob('song-c', { kind: 'import_catalog', status: 'queued', step: 'downloading' }));

  assert.equal((await call('GET', '/api/jobs/job-dead-song-c')).json.error, INTERRUPTED);
  const s = await repo.getSong(GUEST_USER_ID, 'song-c');
  assert.equal(s?.status, 'draft');
  assert.equal(s?.audio, undefined);
});

test('a song left generating with no job at all is put back when read', async () => {
  const { repo, call } = setup();
  await repo.saveSong(GUEST_USER_ID, song({ id: 'song-n', status: 'generating' }));
  const s = (await call('GET', '/api/songs/song-n')).json as Song;
  assert.equal(s.status, 'draft');
  assert.equal((await repo.getSong(GUEST_USER_ID, 'song-n'))?.status, 'draft');
});

test('generating again after a dead job starts a new one', async () => {
  const { repo, call } = setup();
  await repo.saveSong(GUEST_USER_ID, song({ id: 'song-g', status: 'generating' }));
  await repo.saveJob(deadJob('song-g'));
  const res = await call('POST', '/api/songs/song-g/generate');
  assert.equal(res.status, 202);
  assert.equal(res.json.existing, false);
  assert.notEqual(res.json.jobId, 'job-dead-song-g');
});

test('a job running here is never taken for dead, and its heartbeat keeps it fresh for other servers', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const mock = new MockMusicProvider(BASE, 1);
  const slow: MusicProvider = { name: 'slow', generate: async (s, onProgress) => (await gate, mock.generate(s, onProgress)) };
  const { repo, call } = setup(slow, { staleMs: 0, beatMs: 5 });
  await repo.saveSong(GUEST_USER_ID, song({ id: 'song-l', status: 'draft' }));
  const { jobId } = (await call('POST', '/api/songs/song-l/generate')).json;

  const first = (await repo.getJob(jobId))!.updatedAt;
  await sleep(30);
  assert.ok((await repo.getJob(jobId))!.updatedAt > first, 'heartbeat saved the job');
  assert.equal((await call('GET', `/api/jobs/${jobId}`)).json.status, 'running');
  assert.equal((await call('GET', '/api/songs/song-l')).json.status, 'generating');

  release();
  for (let i = 0; i < 100 && (await repo.getJob(jobId))!.status !== 'done'; i++) await sleep(5);
  assert.equal((await repo.getJob(jobId))!.status, 'done');
  assert.equal((await repo.getSong(GUEST_USER_ID, 'song-l'))?.status, 'ready');
});

test('a found song is never composed: generate follows its running import, else asks to get it again', async () => {
  const { repo, call } = setup();
  await repo.saveSong(GUEST_USER_ID, song({ id: 'song-f', status: 'draft', source: 'catalog' }));
  const none = await call('POST', '/api/songs/song-f/generate');
  assert.equal(none.status, 400);
  assert.equal(none.json.error.code, 'catalog_song');

  const now = new Date().toISOString();
  await repo.saveJob(deadJob('song-f', { kind: 'import_catalog', step: 'downloading', createdAt: now, updatedAt: now }));
  const running = await call('POST', '/api/songs/song-f/generate');
  assert.equal(running.status, 202);
  assert.equal(running.json.jobId, 'job-dead-song-f');
  assert.equal(running.json.existing, true);
});
