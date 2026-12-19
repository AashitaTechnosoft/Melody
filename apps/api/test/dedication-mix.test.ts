import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { MemoryRepo } from '../src/repo.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import { DedicationMixer, combinedSong, mixArgs, mixTimes } from '../src/dedications/mix.ts';
import { tributeKey } from '../src/shared.ts';
import type { Dedication, Recitation, Song } from '../src/shared.ts';

const times = mixTimes({ openingMs: 30000, songMs: 150000, closingMs: 12000 });

const part = (url: string, n: number) => ({
  url,
  durationMs: n * 1000,
  lines: Array.from({ length: n }, (_, i) => ({ text: `line ${i}`, startMs: i * 1000, endMs: i * 1000 + 800 })),
});

function song(extra: Partial<Song> = {}): Song {
  return {
    id: 's1',
    title: 'For Archana',
    durationMs: 150000,
    lines: [{ id: 'l1', section: 'verse', text: 'a b', part: 'female', startMs: 1000, endMs: 3000, notes: [], words: [{ startMs: 1000, endMs: 2000 }, { startMs: 2000, endMs: 3000 }] }],
    audio: { full: 'http://test.local/song.mp3', instrumental: 'http://test.local/inst.mp3' },
    ...extra,
  } as Song;
}

test('mixTimes: the song fades in under the voice tail, the closing follows the song', () => {
  assert.deepEqual(times, { songStartMs: 28500, closingStartMs: 178500, durationMs: 194500 });
  assert.equal(mixTimes({ openingMs: 30000, songMs: 150000, closingMs: 0 }).durationMs, 178500); // no closing, no tail
});

test('mixArgs delays the song and the closing', () => {
  const joined = mixArgs({ opening: 'o', closing: 'c', song: 's', bed: 'b', times, out: 'out.m4a' }).join(' ');
  assert.ok(joined.includes('adelay=28500|28500'));
  assert.ok(joined.includes('adelay=178500|178500'));
  assert.ok(joined.includes('volume=0.12'));
  assert.ok(joined.includes('amix=inputs=5:normalize=0'));
  assert.ok(joined.includes('alimiter'));
  assert.ok(joined.endsWith('out.m4a'));
  // 4 s of quiet after the closing (12 s long): the track is padded to 194.5 s and the bed fades out over the tail.
  assert.ok(joined.includes('alimiter=limit=0.95,apad[out]'));
  assert.ok(joined.includes('-t 194.5'));
  assert.ok(joined.includes('afade=t=out:st=12:d=4'));
});

test('mixArgs without a bed has no volume=0.12 input and still mixes', () => {
  const joined = mixArgs({ opening: 'o', closing: 'c', song: 's', times, out: 'out.m4a' }).join(' ');
  assert.ok(!joined.includes('volume=0.12'));
  assert.ok(joined.includes('amix=inputs=3:normalize=0'));
  const noClosing = mixArgs({ opening: 'o', song: 's', times: mixTimes({ openingMs: 30000, songMs: 150000, closingMs: 0 }), out: 'x.m4a' }).join(' ');
  assert.ok(noClosing.includes('amix=inputs=2'));
});

test("combinedSong shifts the song's lines and words, and adds spoken intro and outro lines", () => {
  const r: Recitation = { voice: 'male', opening: part('u1', 3), closing: part('u2', 2), tributeKey: 'k' };
  const out = combinedSong(song(), r, times);
  assert.equal(out.title, '');
  assert.equal(out.durationMs, 194500);
  assert.equal(out.lines[0].id, 'ded-o-0');
  assert.equal(out.lines[0].spoken, true);
  assert.equal(out.lines[0].section, 'intro');
  const sung = out.lines.find((l) => l.id === 'l1')!;
  assert.equal(sung.startMs, 29500);
  assert.equal(sung.words![0].startMs, 29500);
  const closing = out.lines.filter((l) => l.id.startsWith('ded-c-'));
  assert.equal(closing.length, 2);
  assert.equal(closing[0].startMs, 178500);
  assert.equal(closing[0].section, 'outro');
  assert.equal(out.lines.length, 3 + 1 + 2);
});

const tribute = { headline: 'H', opening: ['a', 'b', 'c', 'd'], closing: ['e', 'f'] };

async function setup(withBed: boolean) {
  const repo = new MemoryRepo();
  const storage = new MemoryStorage('http://test.local/media');
  const url = (k: string) => storage.put(k, new Uint8Array([1, 2, 3]), 'audio/mpeg');
  const recitation: Recitation = { voice: 'male', opening: part(await url('o.wav'), 3), closing: part(await url('c.wav'), 2), tributeKey: tributeKey(tribute) };
  const d: Dedication = {
    id: 'd1',
    person: { name: 'A', relation: '', occasion: 'birthday', details: '', from: '', language: 'hindi' },
    photoIds: [],
    tribute,
    songId: 's1',
    recitation,
    videoId: null,
    credit: { show: true, creator: '' },
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
  } as Dedication;
  await repo.saveDedication('u1', d);
  const s = song({ audio: { full: await url('song.mp3'), ...(withBed ? { instrumental: await url('inst.mp3') } : {}) } });
  const calls: string[][] = [];
  const dirs: string[] = [];
  const ffmpeg = async (args: string[]) => {
    calls.push(args);
    const out = args[args.length - 1];
    dirs.push(dirname(out));
    await writeFile(out, new Uint8Array([9, 9, 9, 9]));
    return '';
  };
  return { repo, mixer: new DedicationMixer({ repo, storage, ffmpeg }), d, s, calls, dirs };
}

test('combined mixes, returns the bytes and the combined song, and cleans up', async () => {
  const { mixer, s, calls, dirs } = await setup(true);
  const out = await mixer.combined('u1', 'd1', s);
  assert.deepEqual([...out.audio.bytes], [9, 9, 9, 9]);
  assert.equal(out.audio.contentType, 'audio/mp4');
  assert.equal(out.song.durationMs, mixTimes({ openingMs: 3000, songMs: 150000, closingMs: 2000 }).durationMs);
  assert.ok(calls[0].join(' ').includes('volume=0.12'));
  assert.equal(existsSync(dirs[0]), false);
});

test('combined with no instrumental stem mixes with no bed', async () => {
  const { mixer, s, calls } = await setup(false);
  await mixer.combined('u1', 'd1', s);
  assert.ok(!calls[0].join(' ').includes('volume=0.12'));
});

test('combined refuses a recitation of old words', async () => {
  const { mixer, repo, d, s, calls } = await setup(true);
  await repo.saveDedication('u1', { ...d, tribute: { ...tribute, opening: ['a', 'b', 'c', 'changed'] } });
  await assert.rejects(mixer.combined('u1', 'd1', s), (e: any) => e.status === 409 && e.code === 'recitation_missing');
  await repo.saveDedication('u1', { ...d, recitation: null });
  await assert.rejects(mixer.combined('u1', 'd1', s), (e: any) => e.code === 'recitation_missing');
  await assert.rejects(mixer.combined('u1', 'nope', s), (e: any) => e.code === 'recitation_missing');
  assert.equal(calls.length, 0);
});

test('mixArgs forces 44.1 kHz stereo on every branch and the output', () => {
  const args = mixArgs({ opening: 'o', closing: 'c', song: 's', bed: 'b', times, out: 'out.m4a' });
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.equal(graph.split('aformat=sample_rates=44100:channel_layouts=stereo').length - 1, 5);
  assert.ok(args.join(' ').includes('-ar 44100 -ac 2'));
});
