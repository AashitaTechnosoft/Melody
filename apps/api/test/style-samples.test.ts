import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GENRE_GROUPS, GENRES, MOODS } from '../../../packages/shared/src/mock.ts';
import { bestWindow, listSamples, readManifest, sampleKey, SAMPLE_SECONDS, sampleSong, writeManifest } from '../src/music/style-samples.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import { BASE, makeApp } from './helpers.ts';

const QUIET = -80;
const SUNG = -10;

test('bestWindow: the stretch with the most singing, starting a second before it', () => {
  // Singing from second 8 to 19: 12 s, which fits in a 16 s clip.
  const db = Array.from({ length: 32 }, (_, i) => (i >= 8 && i < 20 ? SUNG : QUIET));
  assert.deepEqual(bestWindow(db), { startSec: 7, singingSec: 12 });
});

test('bestWindow: no singing, singing throughout, and audio shorter than a clip', () => {
  assert.deepEqual(bestWindow(Array.from({ length: 32 }, () => QUIET)), { startSec: 0, singingSec: 0 });
  assert.deepEqual(bestWindow(Array.from({ length: 32 }, () => SUNG)), { startSec: 0, singingSec: SAMPLE_SECONDS });
  assert.deepEqual(bestWindow([SUNG, SUNG, QUIET]), { startSec: 0, singingSec: 2 });
  assert.deepEqual(bestWindow([]), { startSec: 0, singingSec: 0 });
});

test('every style and mood has a song to make its sample from', () => {
  for (const genre of GENRES) {
    for (const mood of MOODS) {
      const song = sampleSong(genre, mood);
      assert.equal(song.durationMs, SAMPLE_SECONDS * 2000);
      assert.equal(song.lines.length, 4, `${genre}-${mood}`);
      assert.ok(song.lines.every((l) => l.text.trim()), `${genre}-${mood}`);
      assert.equal(song.isDuet, false);
    }
  }
});

test('only samples in the manifest are listed, with a hash that changes the URL', async () => {
  const storage = new MemoryStorage(`${BASE}/api/media`);
  assert.deepEqual(await listSamples(storage), {});
  await writeManifest(storage, { pop: { happy: 'abc' }, ghazal: {} });
  assert.deepEqual(await listSamples(storage), { pop: { happy: `/api/media/${sampleKey('pop', 'happy')}?v=abc` } });
});

test('a broken manifest counts as no samples', async () => {
  const storage = new MemoryStorage(`${BASE}/api/media`);
  await storage.put('style-samples/index.json', Buffer.from('{oops'), 'application/json');
  assert.deepEqual(await readManifest(storage), {});
  await storage.put('style-samples/index.json', Buffer.from('[1]'), 'application/json');
  assert.deepEqual(await readManifest(storage), {});
});

test('GET /api/style-samples lists the samples and their media plays', async () => {
  const { app, storage } = makeApp();
  const empty = await app.request('/api/style-samples');
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { samples: {} });
  await storage.put(sampleKey('jazz', 'calm'), Buffer.from('mp3 bytes'), 'audio/mpeg');
  await writeManifest(storage, { jazz: { calm: 'h1' } });
  const body = (await (await app.request('/api/style-samples')).json()) as { samples: { jazz: { calm: string } } };
  const clip = await app.request(body.samples.jazz.calm);
  assert.equal(clip.status, 200);
  assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
  assert.equal(await clip.text(), 'mp3 bytes');
});

test('the 36 styles agree: groups and database', async () => {
  assert.equal(GENRES.length, 36);
  assert.equal(new Set(GENRES).size, 36);
  assert.deepEqual([...GENRE_GROUPS.flatMap((g) => g.genres)].sort(), [...GENRES].sort());

  const sql = await readFile(new URL('../db/migrations/0006_music_styles.sql', import.meta.url), 'utf8');
  for (const g of GENRES) assert.ok(sql.includes(`'${g}'`), `migration 0006 has no ${g}`);
});
