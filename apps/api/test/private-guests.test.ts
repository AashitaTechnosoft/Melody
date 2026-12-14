import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createServerlessApp } from '../src/serverless.ts';
import { migrate } from '../src/db/migrate.ts';
import { JobRunner } from '../src/jobs.ts';
import { MockMusicProvider, mockAudioUrls } from '../src/music/mock.ts';
import { PgStorage } from '../src/storage/pg.ts';
import { MemoryRepo, GUEST_USER_ID } from '../src/repo.ts';
import { mockSongs } from '../src/shared.ts';
import { loadConfig } from '../src/config.ts';
import { BASE, draftInput, makeApp, sleep } from './helpers.ts';

const privateGuests = { demoSongs: mockSongs, audioFor: (s: (typeof mockSongs)[number]) => mockAudioUrls(BASE, s) };
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const typedLyrics = { title: 'Typed', lines: [{ section: 'verse', part: 'both', text: 'Words I typed myself' }] } as const;

test('private guests: each visitor has their own account and songs', async () => {
  const { call } = makeApp({ privateGuests });
  const a = await call('POST', '/api/auth/guest');
  const b = await call('POST', '/api/auth/guest');
  assert.equal(a.status, 201);
  assert.equal(a.json.user.isGuest, true);
  assert.notEqual(a.json.user.id, b.json.user.id);
  assert.notEqual(a.json.user.id, GUEST_USER_ID);

  const songs = (await call('GET', '/api/songs', undefined, bearer(a.json.token))).json;
  assert.equal(songs.length, mockSongs.length);
  const id = songs[0].id;
  assert.equal((await call('GET', `/api/songs/${id}`, undefined, bearer(a.json.token))).status, 200);
  assert.equal((await call('GET', `/api/songs/${id}`, undefined, bearer(b.json.token))).status, 404);
  const url: string = songs[0].audio.instrumental;
  assert.ok(url.includes(id));
  assert.equal((await call('GET', new URL(url).pathname)).status, 200, 'audio plays without a token');
});

test('private guests: no token is refused, except signing in', async () => {
  const { call } = makeApp({ privateGuests });
  for (const path of ['/api/me', '/api/songs', '/api/takes', '/api/auth/guestx', '/api//auth/guest/../../songs']) {
    const r = await call('GET', path);
    assert.ok(r.status === 401 || r.status === 404, `${path} ${r.status}`);
    assert.equal(r.json?.user, undefined);
  }
  assert.equal((await call('GET', '/api/songs')).json.error.code, 'sign_in_required');
  assert.equal((await call('POST', '/api/songs/draft', draftInput)).status, 401);
  assert.equal((await call('POST', '/api/auth/signup', { email: 'a@example.test', password: 'long-enough-1', displayName: 'A' })).status, 201);
});

test('without a real music backend nothing is generated, and the draft is kept', async () => {
  const { call } = makeApp({ privateGuests, musicReady: false });
  const token = (await call('POST', '/api/auth/guest')).json.token;
  const song = (await call('POST', '/api/songs/draft', draftInput, bearer(token))).json;
  const r = await call('POST', `/api/songs/${song.id}/generate`, undefined, bearer(token));
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'music_not_configured');
  const kept = (await call('GET', `/api/songs/${song.id}`, undefined, bearer(token))).json;
  assert.equal(kept.status, 'draft');
  assert.equal(kept.audio, undefined);
  assert.equal(kept.lines.length, song.lines.length);
});

test('shared guest servers: device guests are still made, no token still works', async () => {
  const { call } = makeApp();
  // Merged design: per-device guests exist on every server, not only with privateGuests.
  const g = await call('POST', '/api/auth/guest');
  assert.equal(g.status, 201);
  assert.notEqual(g.json.user.id, GUEST_USER_ID);
  assert.equal((await call('GET', '/api/me')).json.user.id, GUEST_USER_ID);
});

test('JobRunner hands its work to the background hook', async () => {
  const repo = new MemoryRepo({ songs: [mockSongs[0]] });
  const work: Promise<unknown>[] = [];
  const jobs = new JobRunner(repo, new MockMusicProvider(BASE, 60), (p) => work.push(p));
  const song = (await repo.listSongs(GUEST_USER_ID))[0];
  await jobs.startGeneration(GUEST_USER_ID, { ...song, status: 'draft' });
  assert.equal(work.length, 1);
  await work[0];
  assert.equal((await repo.getSongById(song.id))?.status, 'ready');
});

test('CATALOG_ENABLED=0 turns catalog songs off', () => {
  assert.equal(loadConfig({}).catalogEnabled, true);
  assert.equal(loadConfig({ CATALOG_ENABLED: '0' }).catalogEnabled, false);
});

test('PUBLIC_SERVER=1 turns on private guests and limits for the standalone server', () => {
  assert.equal(loadConfig({}).publicServer, false);
  assert.equal(loadConfig({ PUBLIC_SERVER: '1' }).publicServer, true);
  assert.equal(loadConfig({ PUBLIC_SERVER: 'true' }).publicServer, true);
});

/** Own database next to TEST_DATABASE_URL's, since pg-repo.test.ts drops the public schema there while running. Wiped. */
const base = process.env.TEST_DATABASE_URL;
const opts = { skip: base ? false : 'TEST_DATABASE_URL not set' };
let pool: pg.Pool;
let url: string;
before(async () => {
  if (!base) return;
  const u = new URL(base);
  const name = `${u.pathname.slice(1)}_serverless`;
  const admin = new pg.Pool({ connectionString: base });
  if (!(await admin.query('select 1 from pg_database where datname = $1', [name])).rowCount) await admin.query(`create database "${name}"`);
  await admin.end();
  u.pathname = `/${name}`;
  url = u.href;
  pool = new pg.Pool({ connectionString: url });
  await pool.query('drop schema public cascade; create schema public;');
  await migrate(pool, () => {});
});
after(() => pool?.end());

test('PgStorage round trip', opts, async () => {
  const s = new PgStorage(pool, `${BASE}/api/media`);
  const u = await s.put('takes/a-b.webm', new Uint8Array([1, 2, 3]).subarray(1), 'audio/webm');
  assert.equal(u, `${BASE}/api/media/takes/a-b.webm`);
  assert.equal(s.keyForUrl(u), 'takes/a-b.webm');
  assert.deepEqual(await s.get('takes/a-b.webm'), { bytes: new Uint8Array([2, 3]), contentType: 'audio/webm' });
  await s.put('takes/a-b.webm', new Uint8Array([9]), 'audio/mp4');
  assert.deepEqual(await s.get('takes/a-b.webm'), { bytes: new Uint8Array([9]), contentType: 'audio/mp4' });
  await s.delete('takes/a-b.webm');
  assert.equal(await s.get('takes/a-b.webm'), undefined);
});

test('serverless app: guest, draft, generate', opts, async () => {
  const work: Promise<unknown>[] = [];
  const app = createServerlessApp({ databaseUrl: url, publicBaseUrl: BASE, background: (p) => work.push(p) });
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await app.request(path, { method, headers: { 'Content-Type': 'application/json', ...(token ? bearer(token) : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as any };
  };
  const a = (await call('POST', '/api/auth/guest')).json;
  const b = (await call('POST', '/api/auth/guest')).json;
  assert.equal((await call('GET', '/api/songs', undefined, a.token)).json.length, mockSongs.length);
  // The serverless app has AI off by design, so the words are typed.
  const draft = await call('POST', '/api/songs/draft', { ...draftInput, lyrics: typedLyrics }, a.token);
  assert.equal(draft.status, 201, JSON.stringify(draft.json));
  const gen = await call('POST', `/api/songs/${draft.json.id}/generate`, undefined, a.token);
  assert.ok(gen.status < 300, JSON.stringify(gen.json));
  await sleep(10);
  await Promise.all(work);
  assert.equal((await call('GET', `/api/songs/${draft.json.id}`, undefined, a.token)).json.status, 'ready');
  assert.equal((await call('GET', `/api/songs/${draft.json.id}`, undefined, b.token)).status, 404);
  assert.equal((await call('GET', '/api/catalog/search?q=hello', undefined, a.token)).status, 503);
});
