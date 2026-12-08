import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPitch } from './pitch.ts';
import { classifyVoice, hzToMidi, midiToHz, midiToName, bestTranspose, transposeKey } from './music.ts';
import { scoreTake, ownVocalSpans } from './scoring.ts';
import { mockSongs, newSong, buildLines, sungLineBars } from './mock.ts';
import type { LyricLine, Part, PitchSample } from './types.ts';

function sine(hz: number, sr = 44100, n = 2048): Float32Array {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / sr);
  return b;
}

test('note maths', () => {
  assert.equal(midiToName(60), 'C4');
  assert.equal(midiToName(69), 'A4');
  assert.equal(Math.round(hzToMidi(440)), 69);
  assert.equal(Math.round(midiToHz(57)), 220);
  assert.equal(transposeKey('G major', 2), 'A major');
  assert.equal(transposeKey('C major', -1), 'B major');
});

test('YIN detects sung-range sine waves', () => {
  for (const hz of [110, 196, 261.63, 440, 660]) {
    const r = detectPitch(sine(hz), 44100);
    assert.ok(r.hz != null, `no pitch for ${hz}`);
    assert.ok(Math.abs(r.hz! - hz) / hz < 0.01, `expected ${hz}, got ${r.hz}`);
  }
  assert.equal(detectPitch(new Float32Array(2048), 44100).hz, null);
});

test('voice classification', () => {
  assert.equal(classifyVoice(41, 63), 'bass');
  assert.equal(classifyVoice(48, 72), 'tenor');
  assert.equal(classifyVoice(60, 84), 'soprano');
});

test('transpose fits melody into range', () => {
  assert.equal(bestTranspose(60, 72, 48, 60), -12);
  assert.equal(bestTranspose(55, 65, 55, 65), 0);
});

test('perfect take scores high, silent take scores low', () => {
  const song = mockSongs[0];
  const perfect: PitchSample[] = [];
  for (const l of song.lines) for (const n of l.notes) for (let t = n.startMs; t < n.startMs + n.durMs; t += 20) perfect.push({ tMs: t, hz: midiToHz(n.midi) });
  const good = scoreTake(song.lines, perfect, 'male');
  assert.ok(good.overall >= 85, `overall ${good.overall}`);
  const silent = scoreTake(song.lines, perfect.map((s) => ({ ...s, hz: null })), 'male');
  assert.ok(silent.overall < 20, `overall ${silent.overall}`);
  assert.ok(silent.lines.every((l) => l.verdict === 'missed'));
});

test('a new song has no ready-made lyrics; the lines it is given get melody', () => {
  const s = newSong({ thoughts: 'Summer nights with friends', mood: 'happy', genre: 'pop', language: 'english', isDuet: true, tempo: 'medium' });
  assert.deepEqual(s.lines, []);
  assert.equal(s.thoughts, 'Summer nights with friends');
  const lines = buildLines(s.id, [{ section: 'verse', part: 'male', text: 'Warm streets and open skies' }], s.bpm);
  assert.ok(lines.every((l) => l.notes.length >= 3));
});

test('planned lines: a 4-bar intro, two bars a line or what its syllables need, a break between sections', () => {
  const bar = (60000 / 118) * 4;
  assert.equal(sungLineBars('Warm streets and open skies', 118), 2);
  assert.equal(sungLineBars('Warm streets and open skies', 171), 4, 'double-time: a phrase is four bars');
  // About 20 syllables at 300 ms need more than two bars at 118 bpm.
  const long = 'Teri yaadon ki baarish mein bheegta raha main saari raat akela';
  assert.equal(sungLineBars(long, 118), 3);
  assert.equal(sungLineBars(long, 60), 2, 'slow bars hold more');
  const lines = buildLines('s', [
    { section: 'verse', part: 'both', text: 'Warm streets and open skies' },
    { section: 'verse', part: 'both', text: long },
    { section: 'chorus', part: 'both', text: 'Sing it louder' },
  ], 118);
  const at = (ms: number) => Math.round(ms / bar);
  assert.deepEqual(lines.map((l) => [at(l.startMs), at(l.endMs)]), [[4, 6], [6, 9], [11, 13]]);
});

test('ownVocalSpans: the user\'s lines with room either side, never into a partner line', () => {
  const line = (part: Part, startMs: number, endMs: number): LyricLine =>
    ({ id: `${part}-${startMs}`, section: 'verse', text: 'la', part, startMs, endMs, notes: [] }) as LyricLine;
  const lines = [
    line('both', 5000, 6000),
    line('male', 2100, 3000),
    line('female', 1200, 2000),
    line('male', 0, 1000),
    line('male', 3200, 4000),
    line('male', 7000, 7000), // untimed, ignored
  ];
  // Unsorted input; cut short at the partner line; joined across a short gap; "both" lines are the user's too.
  assert.deepEqual(ownVocalSpans(lines, 'male'), [
    { startMs: 0, endMs: 1200 },
    { startMs: 2000, endMs: 4250 },
    { startMs: 4850, endMs: 6250 },
  ]);
  assert.deepEqual(ownVocalSpans(lines, 'female'), [
    { startMs: 1050, endMs: 2100 },
    { startMs: 4850, endMs: 6250 },
  ]);
  // Close lines with a partner line between them stay apart.
  const tight = [line('male', 0, 1000), line('female', 1050, 1150), line('male', 1200, 2000)];
  assert.deepEqual(ownVocalSpans(tight, 'male'), [
    { startMs: 0, endMs: 1050 },
    { startMs: 1150, endMs: 2250 },
  ]);
  // Singing the whole song: one span over everything.
  assert.deepEqual(ownVocalSpans(tight, 'solo'), [{ startMs: 0, endMs: 2250 }]);
  assert.deepEqual(ownVocalSpans([], 'male'), []);
});
