import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { linePairs, photosForPairs, storySegments } from '../src/photos/story.ts';
import { storyCaptions } from '../src/photos/text.ts';
import type { LyricLine } from '../src/shared.ts';

const line = (id: string, startMs: number, endMs: number, section: LyricLine['section'] = 'verse', spoken?: boolean): LyricLine => ({
  id,
  section,
  text: id,
  part: 'both',
  startMs,
  endMs,
  notes: [],
  ...(spoken && { spoken }),
});

test('linePairs keeps two lines of one part together', () => {
  const pairs = linePairs([
    line('a', 0, 2000, 'intro', true),
    line('b', 2500, 4500, 'intro', true),
    line('c', 5500, 7000, 'intro', true),
    // The song starts: not paired with the spoken line before it.
    line('d', 7500, 9000, 'chorus'),
    line('e', 9200, 11000, 'chorus'),
    line('f', 11200, 13000, 'verse'),
    // A long silence keeps these apart.
    line('g', 20000, 22000, 'verse'),
  ]);
  assert.deepEqual(
    pairs.map((p) => p.lines.map((l) => l.id).join('')),
    ['ab', 'c', 'de', 'f', 'g'],
  );
  assert.deepEqual([pairs[0].startMs, pairs[0].endMs], [0, 4500]);
});

test('photosForPairs takes the picks, and the photos in order where there is none', () => {
  assert.deepEqual(photosForPairs(5, 3), [0, 1, 2, 0, 1]);
  assert.deepEqual(photosForPairs(4, 3, [2, 1, 9, -1]), [2, 1, 2, 0]);
});

test('photosForPairs gives every photo a turn and no photo three pairs running', () => {
  const all = photosForPairs(8, 4, [0, 0, 0, 0, 0, 1, 1, 1]);
  assert.equal(all.length, 8);
  assert.deepEqual([...new Set(all)].sort(), [0, 1, 2, 3]);
  for (let i = 2; i < all.length; i++) assert.ok(!(all[i] === all[i - 1] && all[i] === all[i - 2]), `three running at ${i}: ${all}`);
  // Fewer pairs than photos: the picks stand.
  assert.deepEqual(photosForPairs(2, 5, [4, 4]), [4, 4]);
});

const shape = (segments: ReturnType<typeof storySegments>) => segments.map((s) => [s.photoIndex, s.startMs, s.endMs]);

test('storySegments changes the photo as its pair starts, back to back over the whole video', () => {
  const pairs = linePairs([line('a', 600, 4000), line('b', 4500, 7000), line('c', 9000, 12000), line('d', 12500, 15000)]);
  assert.deepEqual(shape(storySegments(pairs, [0, 1], 2, 17000)), [
    [0, 0, 8650],
    [1, 8650, 17000],
  ]);
});

test('storySegments: with two photos the next one comes early rather than twice', () => {
  const pairs = linePairs([line('a', 600, 4000), line('b', 4500, 7000), line('c', 12000, 15000), line('d', 15500, 18000)]);
  assert.deepEqual(shape(storySegments(pairs, [0, 1], 2, 20000)), [
    [0, 0, 7800],
    [1, 7800, 20000],
  ]);
});

test('storySegments brings the other photos round in a long stretch, only after the words', () => {
  const pairs = linePairs([line('a', 500, 9000), line('b', 9200, 9800)]);
  const segments = storySegments(pairs, [0], 3, 40000);
  assert.equal(segments[0].startMs, 0);
  assert.ok(segments[0].endMs >= 9800, 'the words keep their photo');
  assert.ok(segments.length >= 4);
  assert.equal(segments.at(-1)!.endMs, 40000);
  segments.forEach((s, i) => {
    assert.ok(s.endMs - s.startMs >= 1500, `segment ${i} is ${s.endMs - s.startMs} ms`);
    assert.ok(s.endMs - s.startMs <= 11000 || i === 0, `segment ${i} is ${s.endMs - s.startMs} ms`);
    if (i > 0) {
      assert.equal(s.startMs, segments[i - 1].endMs);
      assert.notEqual(s.photoIndex, segments[i - 1].photoIndex);
    }
  });
});

test('storyCaptions fills the whole video: each pair fades in, and one right after another keeps it to its last word', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melody-story-'));
  try {
    const pairs = linePairs([line('one two', 600, 2000), line('three', 2100, 3000), line('four', 3050, 4000, 'chorus')]);
    const overlay = await storyCaptions(pairs, 10_000, dir);
    const list = readFileSync(overlay!.inputArgs.at(-1)!, 'utf8');
    const shots = [...list.matchAll(/file '(.+?)'\nduration ([\d.]+)/g)].map(([, file, s]) => ({ blank: file.endsWith('story-blank.png'), ms: Math.round(Number(s) * 1000) }));
    let at = 0;
    const blanks = shots.flatMap((s) => {
      const from = at;
      at += s.ms;
      return s.blank ? [[from, at]] : [];
    });
    assert.equal(at, 10_000);
    // Nothing only before the first pair comes and after the last has gone.
    assert.deepEqual(blanks, [[0, 100], [5500, 10_000]]);
    assert.deepEqual(shots.slice(1, 5).map((s) => s.ms), [60, 60, 60, 60], 'the fade in');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('storySegments with one photo, or no words, holds it', () => {
  assert.deepEqual(
    storySegments([], [], 1, 30000).map((s) => [s.photoIndex, s.startMs, s.endMs]),
    [[0, 0, 30000]],
  );
});
