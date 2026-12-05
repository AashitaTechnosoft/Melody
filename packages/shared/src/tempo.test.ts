import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLines, GENRES, newSong, relayoutSong } from './mock.ts';
import { clampGenreBpm, GENRE_TEMPO, genreBpm, lineBars, songBpm } from './tempo.ts';
import type { CreateSongInput } from './types.ts';

test('every genre has a tempo range inside what the API accepts', () => {
  assert.deepEqual(Object.keys(GENRE_TEMPO).sort(), [...GENRES].sort());
  for (const [genre, t] of Object.entries(GENRE_TEMPO)) {
    assert.ok(t.min >= 40 && t.max <= 220 && t.min < t.max, genre);
    assert.ok(['low', 'mid', 'high'].includes(t.energy), genre);
  }
});

test('slow / medium / fast is a place inside the genre range', () => {
  for (const genre of GENRES) {
    const [slow, medium, fast] = (['slow', 'medium', 'fast'] as const).map((tempo) => genreBpm(genre, tempo));
    const { min, max } = GENRE_TEMPO[genre];
    assert.ok(min <= slow && slow < medium && medium < fast && fast <= max, `${genre}: ${slow} ${medium} ${fast}`);
  }
  // Slow rock is still faster than the old "fast" (118); ballads and ghazals stay slow even when fast.
  assert.equal(genreBpm('rock', 'slow'), 122);
  assert.equal(genreBpm('rock', 'medium'), 136);
  assert.ok(genreBpm('bhangra', 'slow') >= 150);
  assert.ok(genreBpm('bollywoodRomantic', 'fast') <= 92);
  assert.ok(genreBpm('ghazal', 'fast') <= 80);
  assert.ok(genreBpm('house', 'slow') >= 120 && genreBpm('house', 'fast') <= 126);
});

test('clamping keeps a song in its genre range; catalog songs keep their measured tempo', () => {
  assert.equal(clampGenreBpm('rock', 76), 116);
  assert.equal(clampGenreBpm('ghazal', 140), 80);
  assert.equal(clampGenreBpm('pop', 110.4), 110);
  assert.equal(clampGenreBpm('pop', Number.NaN), 110);
  assert.equal(songBpm({ genre: 'rock', bpm: 76, source: 'ai' }), 116);
  assert.equal(songBpm({ genre: 'rock', bpm: 76, source: 'catalog' }), 76);
});

test('a new song gets its tempo from the genre and the tempo choice', () => {
  const input: CreateSongInput = { thoughts: 'x', mood: 'romantic', genre: 'rock', language: 'punjabi', isDuet: false, tempo: 'slow' };
  assert.equal(newSong(input).bpm, 122);
  assert.equal(newSong({ ...input, genre: 'bollywoodRomantic' }).bpm, 72);
});

test('fast double-time songs phrase each line over four bars', () => {
  assert.equal(lineBars(120), 2);
  assert.equal(lineBars(150), 2);
  assert.equal(lineBars(171), 4);
  const raw = [{ section: 'verse' as const, part: 'both' as const, text: 'one two three four' }, { section: 'verse' as const, part: 'both' as const, text: 'five six seven eight' }];
  const at120 = buildLines('s', raw, 120);
  assert.equal(at120[0].endMs - at120[0].startMs, 4000);
  const at171 = buildLines('s', raw, 171);
  assert.equal(at171[0].endMs - at171[0].startMs, Math.round((60000 / 171) * 16));
  // The intro and outro are a line long too.
  assert.equal(at171[0].startMs, at171[0].endMs - at171[0].startMs);
  const song = relayoutSong({ ...newSong({ thoughts: 'x', mood: 'happy', genre: 'bhangra', language: 'punjabi', isDuet: false, tempo: 'fast' }), lines: at171 });
  const phrase = (60000 / 171) * 16;
  assert.ok(Math.abs(song.durationMs - phrase * 4) <= 2, `${song.durationMs}`);
});
