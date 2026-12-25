import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mockSongs } from '../src/shared.ts';
import type { Song, SongTune } from '../src/shared.ts';
import type { MusicProvider } from '../src/music/provider.ts';
import type { AudioStorage } from '../src/storage/storage.ts';
import { GUEST_USER_ID } from '../src/repo.ts';
import { TUNES_MAX } from '../src/tunes.ts';
import { makeApp } from './helpers.ts';

/** Music in its own files each time, as the real providers make it. `hold` keeps the next ones waiting. */
class NewMusic implements MusicProvider {
  readonly name = 'new';
  storage!: AudioStorage;
  made = 0;
  hold?: Promise<void>;
  fail = false;
  async generate(song: Song) {
    const n = ++this.made;
    if (n > 1) await this.hold;
    if (this.fail && n > 1) throw new Error('no music');
    return { audio: { full: await this.storage.put(`songs/${song.id}/${n}-full.mp3`, new Uint8Array([n]), 'audio/mpeg') } };
  }
}

const base = mockSongs.find((s) => s.source !== 'catalog')!;
const { audio: _a, ...rest } = base;
const draft: Song = { ...rest, id: 'tune-song', status: 'draft' };

function setup(song: Song = draft) {
  const provider = new NewMusic();
  const it = makeApp({ provider, songs: [song] });
  provider.storage = it.storage;
  const id = song.id;
  const until = async <T>(get: () => Promise<T | undefined | false>): Promise<T> => {
    for (let i = 0; i < 300; i++) {
      const v = await get();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('timed out');
  };
  const tunes = async (): Promise<SongTune[]> => (await it.call('GET', `/api/songs/${id}/tunes`)).json.tunes;
  const generate = async (body?: unknown) => {
    const r = await it.call('POST', `/api/songs/${id}/generate`, body);
    assert.equal(r.status, 202);
    await until(async () => (await it.call('GET', `/api/jobs/${r.json.jobId}`)).json.status === 'done');
  };
  const song$ = async (): Promise<Song> => (await it.call('GET', `/api/songs/${id}`)).json;
  const has = (n: number) => it.storage.objects.has(`songs/${id}/${n}-full.mp3`);
  return { ...it, provider, id, until, tunes, generate, song$, has };
}

test('without asking, only one tune is made', async () => {
  const s = setup();
  await s.generate();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(s.provider.made, 1);
  assert.deepEqual(await s.tunes(), []);
});

test('an alternative is made after the song is ready, and can be switched to and back', async () => {
  const s = setup();
  let go!: () => void;
  s.provider.hold = new Promise((r) => (go = r));
  await s.generate({ alternative: true });
  const first = await s.song$();
  assert.equal(first.status, 'ready', 'the song does not wait for it');
  await s.until(async () => (await s.tunes())[0]?.status === 'making');
  go();
  const tune = await s.until(async () => (await s.tunes()).find((t) => t.status === 'ready'));
  assert.notEqual(tune.audio!.full, first.audio!.full);
  assert.equal(tune.otherLyrics, undefined);

  const used = await s.call('POST', `/api/songs/${s.id}/tunes/${tune.id}/use`);
  assert.equal(used.status, 200);
  assert.equal((await s.song$()).audio!.full, tune.audio!.full);
  const [old, ...more] = await s.tunes();
  assert.equal(more.length, 0);
  assert.equal(old!.audio!.full, first.audio!.full, 'what it played is kept');
  await s.call('POST', `/api/songs/${s.id}/tunes/${old!.id}/use`);
  assert.equal((await s.song$()).audio!.full, first.audio!.full);
  assert.ok(s.has(1) && s.has(2));
  assert.equal((await s.call('POST', `/api/songs/${s.id}/tunes/nope/use`)).status, 404);
});

test('a failed alternative leaves the song as it is and shows nothing', async () => {
  const s = setup();
  s.provider.fail = true;
  await s.generate({ alternative: true });
  await s.until(async () => s.provider.made === 2 && (await s.tunes()).length === 0);
  assert.equal((await s.song$()).status, 'ready');
});

test('changed lyrics: the old music is kept with its own words; a draft cannot switch', async () => {
  const s = setup();
  await s.generate();
  const first = await s.song$();
  const lines = first.lines.map(({ section, text, part }, i) => ({ section, part, text: i ? text : 'A new first line' }));
  const put = await s.call('PUT', `/api/songs/${s.id}`, { lines });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.equal(put.json.status, 'draft');
  const [kept] = await s.tunes();
  assert.equal(kept!.audio!.full, first.audio!.full);
  assert.equal(kept!.otherLyrics, true);
  assert.equal((await s.call('POST', `/api/songs/${s.id}/tunes/${kept!.id}/use`)).status, 409);
  await s.generate({ alternative: true });
  assert.ok(s.has(1) && s.has(2));
  await s.call('POST', `/api/songs/${s.id}/tunes/${kept!.id}/use`);
  const back = await s.song$();
  assert.equal(back.lines[0]!.text, first.lines[0]!.text);
  assert.equal(back.audio!.full, first.audio!.full);
});

test('only the newest tunes are kept; the files of older ones are deleted', async () => {
  const s = setup();
  for (let i = 0; i < TUNES_MAX + 3; i++) {
    await s.generate();
    await new Promise((r) => setTimeout(r, 3)); // a time of its own
  }
  await s.until(async () => !s.has(2));
  assert.equal((await s.tunes()).length, TUNES_MAX);
  assert.deepEqual([1, 2, 3].map(s.has), [false, false, true]);
  assert.ok(s.has(TUNES_MAX + 3));
});

test('deleting the song deletes its tunes, also one still being made', async () => {
  const s = setup();
  let go!: () => void;
  s.provider.hold = new Promise((r) => (go = r));
  await s.generate({ alternative: true });
  await s.until(async () => s.provider.made === 2);
  assert.equal((await s.call('DELETE', `/api/songs/${s.id}`)).status, 204);
  assert.equal(s.has(1), false);
  go();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(s.has(2), false, 'nobody could ever reach it');
  assert.equal((await s.call('GET', `/api/songs/${s.id}/tunes`)).status, 404);
});

test('a tune left by a server that stopped is not shown', async () => {
  const s = setup();
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  await s.repo.addTune(GUEST_USER_ID, { id: crypto.randomUUID(), songId: s.id, status: 'making', data: null, createdAt: old, updatedAt: old });
  assert.deepEqual(await s.tunes(), []);
});
