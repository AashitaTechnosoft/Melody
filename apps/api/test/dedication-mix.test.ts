import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { MemoryRepo } from '../src/repo.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import { DedicationMixer, combinedSong, mixArgs, mixTimes } from '../src/dedications/mix.ts';
import { dedicationSongLines, tributeKey, videoLengthMs } from '../src/shared.ts';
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
  assert.equal(mixTimes({ openingMs: 30000, songMs: 150000, closingMs: 0 }).durationMs, 182500); // no closing: the quiet tail follows the song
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

async function setup(withBed: boolean, photos = 8) {
  const repo = new MemoryRepo();
  const storage = new MemoryStorage('http://test.local/media');
  const url = (k: string) => storage.put(k, new Uint8Array([1, 2, 3]), 'audio/mpeg');
  const recitation: Recitation = { voice: 'male', opening: part(await url('o.wav'), 3), closing: part(await url('c.wav'), 2), tributeKey: tributeKey(tribute) };
  const d: Dedication = {
    id: 'd1',
    person: { name: 'A', relation: '', occasion: 'birthday', details: '', from: '', language: 'hindi' },
    photoIds: Array.from({ length: photos }, (_, i) => `p${i + 1}`),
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
  // Nothing is spoken after the song, and eight photos hold the video to two and a half minutes.
  assert.equal(out.song.durationMs, 150_000);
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

test('a dedication video grows with its photos, from two minutes to two and a half, and so does its song', () => {
  assert.deepEqual([0, 1, 2, 3, 5, 8, 20].map(videoLengthMs), [120_000, 120_000, 120_000, 130_000, 150_000, 150_000, 150_000]);
  assert.deepEqual([0, 1, 2, 3, 5, 8, 20].map(dedicationSongLines), [10, 10, 10, 10, 11, 14, 14]);
});

test('mixTimes with a video length: a long song plays a little faster, a very long one also fades out', () => {
  assert.deepEqual(mixTimes({ openingMs: 30000, songMs: 100000, closingMs: 0, videoMs: 150000 }), { songStartMs: 28500, closingStartMs: 128500, durationMs: 132500 });
  const long = mixTimes({ openingMs: 30000, songMs: 119000, closingMs: 0, videoMs: 150000 });
  assert.equal(long.durationMs, 150000);
  assert.ok(long.songSpeed! > 1 && long.songSpeed! < 1.02);
  assert.equal(long.songStopMs, undefined);
  assert.deepEqual(mixTimes({ openingMs: 30000, songMs: 200000, closingMs: 0, videoMs: 150000 }), { songStartMs: 28500, closingStartMs: 146000, durationMs: 150000, songSpeed: 1.1, songStopMs: 117500 });
});

test('mixTimes with a video length: a short track runs on to two minutes, a long shayari is spoken faster', () => {
  assert.deepEqual(mixTimes({ openingMs: 30000, songMs: 66500, closingMs: 0, videoMs: 120000 }), { songStartMs: 28500, closingStartMs: 95000, durationMs: 120000 });
  const long = mixTimes({ openingMs: 39000, songMs: 90000, closingMs: 0, videoMs: 140000 });
  assert.equal(long.voiceSpeed, 1.2);
  assert.equal(long.songStartMs, 31000);
});

test('mixArgs speeds up and fades out a long song, and keeps the bed through the time left after a short one', () => {
  const long = mixTimes({ openingMs: 39000, songMs: 200000, closingMs: 0, videoMs: 150000 });
  const faster = mixArgs({ opening: 'o', song: 's', bed: 'b', times: long, out: 'x' }).join(' ');
  assert.ok(faster.includes('[0:a]atempo=1.2000,'));
  assert.ok(faster.includes('[1:a]atempo=1.1000,atrim=0:115,afade=t=out:st=113.5:d=1.5,afade=t=in'));
  const short = mixTimes({ openingMs: 30000, songMs: 66500, closingMs: 0, videoMs: 120000 });
  const padded = mixArgs({ opening: 'o', song: 's', bed: 'b', times: short, out: 'x' }).join(' ');
  assert.ok(padded.includes('amix=inputs=4'));
  assert.ok(padded.includes('atrim=0:25,afade=t=out:st=21:d=4'));
  assert.ok(padded.includes('adelay=95000|95000[bed2]'));
});

test('combinedSong follows a faster, faded-out song: lines move up and the ones it cuts are left out', () => {
  const r: Recitation = { voice: 'male', opening: part('u1', 2), closing: null, tributeKey: 'k' };
  const at = (id: string, startMs: number, endMs: number) => ({ id, section: 'verse' as const, text: 'a', part: 'female' as const, startMs, endMs, notes: [] });
  const s = song({ lines: [at('l1', 11000, 22000), at('l2', 99000, 121000), at('l3', 150000, 155000)] });
  const out = combinedSong(s, r, { songStartMs: 1000, closingStartMs: 101000, durationMs: 101000, songSpeed: 1.1, songStopMs: 100000 });
  assert.deepEqual(
    out.lines.slice(2).map((l) => [l.id, l.startMs, l.endMs]),
    [['l1', 11000, 21000], ['l2', 91000, 101000]],
  );
});

test('combined holds the track to the length its photos ask for', async () => {
  const { mixer, s, calls } = await setup(true, 5);
  // Five photos: two and a half minutes. The 150 s song plays a little faster to fit after the voice.
  const out = await mixer.combined('u1', 'd1', s);
  assert.equal(out.song.durationMs, 150_000);
  assert.ok(calls[0].join(' ').includes('atempo=1.0381'));
});

test('mixArgs forces 44.1 kHz stereo on every branch and the output', () => {
  const args = mixArgs({ opening: 'o', closing: 'c', song: 's', bed: 'b', times, out: 'out.m4a' });
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.equal(graph.split('aformat=sample_rates=44100:channel_layouts=stereo').length - 1, 5);
  assert.ok(args.join(' ').includes('-ar 44100 -ac 2'));
});
