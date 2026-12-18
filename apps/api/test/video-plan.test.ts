/** How a photo video is planned from a song (src/photos/plan.ts): the clip, the photos' turns, their zoom and the overlays. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ZOOM, MIN_PHOTO_MS, MUSIC_MIN_MS, PHOTO_MS, SONG_CLIP_MS, planVideo, songParts, type VideoPlan } from '../src/photos/plan.ts';
import { photoOrder, turnCount, VIDEO_RANGE_MIN_MS, type LyricLine, type SectionKind } from '../src/shared.ts';

let ids = 0;
const line = (section: SectionKind, startMs: number, endMs: number, more: Partial<LyricLine> = {}): LyricLine => ({
  id: `l${ids++}`,
  section,
  text: 'la la la',
  part: 'both',
  startMs,
  endMs,
  notes: [],
  ...more,
});

/** `count` lines of one section, 3 s each with a half-second breath between them. */
const run = (section: SectionKind, from: number, count: number) => Array.from({ length: count }, (_, i) => line(section, from + i * 3500, from + i * 3500 + 3000));

/**
 * 8 s of intro music, a verse, a chorus, 6.5 s of music, a verse, a chorus and 6.5 s of outro music.
 * Parts: music 0–8000, verse 8000–22000, chorus 22000–35500, music 35500–42000, verse 42000–56000,
 * chorus 56000–69500, music 69500–76000.
 */
const song = () => ({ durationMs: 76_000, lines: [...run('verse', 8000, 4), ...run('chorus', 22000, 4), ...run('verse', 42000, 4), ...run('chorus', 56000, 4)] });

/** The rules every plan keeps, whatever the song. */
function assertWellFormed(plan: VideoPlan, photos: number) {
  assert.equal(plan.segments.length, photos);
  let at = 0;
  for (const [i, s] of plan.segments.entries()) {
    assert.equal(s.photoIndex, i);
    assert.equal(s.startMs, at, 'segments are back to back');
    assert.ok(s.endMs - s.startMs >= MIN_PHOTO_MS, `photo ${i} shows ${s.endMs - s.startMs} ms`);
    at = s.endMs;
    const len = s.endMs - s.startMs;
    assert.ok(s.zoom.length >= 2 && s.zoom.length <= 12, `photo ${i} has ${s.zoom.length} zoom keys`);
    assert.equal(s.zoom[0].atMs, 0);
    assert.equal(s.zoom.at(-1)!.atMs, len);
    for (const [k, key] of s.zoom.entries()) {
      assert.ok(key.z >= 1 && key.z <= MAX_ZOOM, `zoom ${key.z} out of range`);
      if (k) assert.ok(key.atMs > s.zoom[k - 1].atMs, 'zoom keys go forward in time');
    }
  }
  if (photos) assert.equal(at, plan.durationMs, 'the segments cover the whole clip');
}

test('without a song each photo shows PHOTO_MS, zooming in and out in turn, with no overlays', () => {
  const plan = planVideo(3);
  assert.equal(plan.startMs, 0);
  assert.equal(plan.durationMs, 3 * PHOTO_MS);
  assert.deepEqual(
    plan.segments.map((s) => [s.startMs, s.endMs, s.label]),
    [
      [0, PHOTO_MS, ''],
      [PHOTO_MS, 2 * PHOTO_MS, ''],
      [2 * PHOTO_MS, 3 * PHOTO_MS, ''],
    ],
  );
  const [a, b, c] = plan.segments.map((s) => s.zoom);
  assert.ok(a[0].z === 1 && a.at(-1)!.z > 1, 'the first pushes in');
  assert.ok(b[0].z > 1 && b.at(-1)!.z === 1, 'the second pulls out');
  assert.deepEqual(c, a);
  assert.deepEqual([plan.lines, plan.chorus, plan.music], [[], [], []]);
  assertWellFormed(plan, 3);
});

test('a song splits into back-to-back parts: runs of one section, long gaps as music, breaths folded into the part before', () => {
  assert.deepEqual(songParts(song()), [
    { kind: 'music', startMs: 0, endMs: 8000 },
    { kind: 'verse', startMs: 8000, endMs: 22000 },
    { kind: 'chorus', startMs: 22000, endMs: 35500 },
    { kind: 'music', startMs: 35500, endMs: 42000 },
    { kind: 'verse', startMs: 42000, endMs: 56000 },
    { kind: 'chorus', startMs: 56000, endMs: 69500 },
    { kind: 'music', startMs: 69500, endMs: 76000 },
  ]);
});

test('a gap just short of MUSIC_MIN_MS is a breath, at the start, in the middle and at the end', () => {
  const gap = MUSIC_MIN_MS - 1;
  const parts = songParts({ durationMs: 3 * gap + 6000, lines: [line('verse', gap, gap + 3000), line('chorus', 2 * gap + 3000, 2 * gap + 6000)] });
  assert.deepEqual(parts, [
    { kind: 'verse', startMs: 0, endMs: 2 * gap + 3000 },
    { kind: 'chorus', startMs: 2 * gap + 3000, endMs: 3 * gap + 6000 },
  ]);
  // One more ms and each gap is music.
  const g = MUSIC_MIN_MS;
  assert.deepEqual(
    songParts({ durationMs: 3 * g + 6000, lines: [line('verse', g, g + 3000), line('chorus', 2 * g + 3000, 2 * g + 6000)] }).map((p) => p.kind),
    ['music', 'verse', 'music', 'chorus', 'music'],
  );
});

test('a song with no sung lines is one music part, and blank or untimed lines do not count', () => {
  const lines = [line('verse', 1000, 4000, { text: '   ' }), line('chorus', 5000, 5000)];
  assert.deepEqual(songParts({ durationMs: 20_000, lines }), [{ kind: 'music', startMs: 0, endMs: 20_000 }]);
  const plan = planVideo(2, { durationMs: 20_000, lines }, 'full');
  assert.deepEqual(
    plan.segments.map((s) => s.label),
    ['Music', 'Music'],
  );
  assert.deepEqual(plan.music, [{ startMs: 0, endMs: 20_000 }]);
  assert.deepEqual(plan.lines, []);
});

test("a 'clip' starts just before the first chorus and ends after a line near the SONG_CLIP_MS mark", () => {
  const plan = planVideo(3, song(), 'clip');
  assert.equal(plan.startMs, 21_500, 'half a second before the chorus at 22 s');
  assert.ok(plan.durationMs <= SONG_CLIP_MS);
  // The verse line 45.5–48.5 s rings on until the next one starts at 49 s.
  assert.equal(plan.startMs + plan.durationMs, 49_000);
  assert.deepEqual(plan.chorus, [{ startMs: 500, endMs: 14_000 }]);
  assert.deepEqual(plan.music, [{ startMs: 14_000, endMs: 20_500 }]);
  assertWellFormed(plan, 3);
});

test("a 'clip' with no line ending near the mark is SONG_CLIP_MS; one with less song left plays to the end", () => {
  const lone = planVideo(2, { durationMs: 100_000, lines: [line('chorus', 10_000, 13_000)] }, 'clip');
  assert.deepEqual([lone.startMs, lone.durationMs], [9500, SONG_CLIP_MS]);
  const short = planVideo(2, { durationMs: 10_000, lines: run('chorus', 1000, 2) }, 'clip');
  assert.deepEqual([short.startMs, short.durationMs], [500, 9500]);
});

test("a 'full' video covers the whole song, and its last photo eases back to the whole photo", () => {
  for (const photos of [1, 3, 5, 8]) {
    const plan = planVideo(photos, song(), 'full');
    assert.deepEqual([plan.startMs, plan.durationMs], [0, 76_000]);
    assert.equal(plan.segments.at(-1)!.zoom.at(-1)!.z, 1);
    assert.deepEqual(plan.chorus, [
      { startMs: 22_000, endMs: 35_500 },
      { startMs: 56_000, endMs: 69_500 },
    ]);
    assertWellFormed(plan, photos);
  }
});

test('photos change on a part start near the equal share, else on a line start, and are labelled by the part they open on (music, the intro or a break, by the longer sung part after it)', () => {
  const plan = planVideo(8, song(), 'full');
  assert.deepEqual(
    plan.segments.map((s) => [s.startMs, s.label]),
    [
      [0, 'Intro'],
      [8000, 'Verse 1'], // part start, 1.5 s from the share at 9.5 s
      [22_000, 'Chorus'], // part start, 3 s from 19 s
      [29_000, 'Chorus'], // no part start near 28.5 s: the nearest line start
      [35_500, 'Verse 2'], // 6.5 s of music, then 7 s of the verse
      [49_000, 'Verse 2'],
      [56_000, 'Chorus'],
      [69_500, 'Outro'],
    ],
  );
});

test('every plan keeps its segments back to back and its zoom within bounds, for any number of photos', () => {
  const long = { durationMs: 200_000, lines: Array.from({ length: 50 }, (_, i) => line(i % 8 < 4 ? 'verse' : 'chorus', 5000 + i * 3700, 8300 + i * 3700)) };
  for (const s of [song(), long, { durationMs: 10_000, lines: run('chorus', 1000, 2) }]) {
    for (const length of ['clip', 'full'] as const) {
      for (let photos = 0; photos <= 20; photos++) assertWellFormed(planVideo(photos, s, length), photos);
    }
    for (const range of [{ startMs: 3000, endMs: 9000 }, { startMs: 0, endMs: 1 }, { startMs: 500_000, endMs: 600_000 }]) {
      for (let photos = 0; photos <= 20; photos++) assertWellFormed(planVideo(photos, s, 'custom', range), photos);
    }
  }
});

test('a custom part plays the picked range, kept inside the song and at least VIDEO_RANGE_MIN_MS', () => {
  const picked = planVideo(3, song(), 'custom', { startMs: 12_000, endMs: 41_000 });
  assert.deepEqual([picked.startMs, picked.durationMs], [12_000, 29_000]);
  assert.equal(picked.segments.at(-1)!.endMs, 29_000);
  assert.ok(picked.lines.every((l) => l.startMs >= 0 && l.endMs <= 29_000));
  // Too short: stretched to the least; past the end: pulled back inside the song.
  const short = planVideo(1, song(), 'custom', { startMs: 20_000, endMs: 21_000 });
  assert.deepEqual([short.startMs, short.durationMs], [20_000, VIDEO_RANGE_MIN_MS]);
  const s = song();
  const late = planVideo(1, s, 'custom', { startMs: s.durationMs - 1000, endMs: s.durationMs + 50_000 });
  assert.deepEqual([late.startMs, late.durationMs], [s.durationMs - VIDEO_RANGE_MIN_MS, VIDEO_RANGE_MIN_MS]);
  // Without a range, as the clip.
  assert.deepEqual(planVideo(3, s, 'custom'), planVideo(3, s, 'clip'));
});

test('a chorus after a sung verse eases back to the whole photo before pushing in again', () => {
  const plan = planVideo(5, song(), 'full');
  const photo = plan.segments[1];
  assert.deepEqual([photo.startMs, photo.label], [15_000, 'Verse 1']);
  // The chorus starts 7 s into this photo.
  const at = photo.zoom.find((k) => k.atMs === 7000);
  assert.ok(at && at.z > 1, 'pushed in during the verse');
  assert.deepEqual(photo.zoom.find((k) => k.atMs > 7000), { atMs: 7800, z: 1 });
  assert.ok(photo.zoom.at(-1)!.z > 1, 'then the chorus pushes in');
});

test('lines are shifted to clip time and cut to the clip, words and notes too', () => {
  const before = line('verse', 2000, 5000);
  const across = line('verse', 18_700, 21_900, {
    words: [
      { startMs: 18_700, endMs: 20_000 },
      { startMs: 20_200, endMs: 21_900 },
    ],
    notes: [
      { midi: 60, startMs: 18_700, durMs: 1300 },
      { midi: 62, startMs: 20_200, durMs: 1700 },
    ],
  });
  const blank = line('chorus', 23_000, 24_000, { text: ' ' });
  const last = line('verse', 49_000, 53_000, {
    words: [
      { startMs: 49_000, endMs: 50_500 },
      { startMs: 51_000, endMs: 53_000 },
    ],
  });
  const plan = planVideo(2, { durationMs: 80_000, lines: [before, across, ...run('chorus', 22_000, 4), blank, last] }, 'clip');
  assert.deepEqual([plan.startMs, plan.durationMs], [21_500, SONG_CLIP_MS]);
  assert.equal(plan.lines.length, 6, 'the line before the clip and the blank line are left out');
  assert.deepEqual(plan.lines[0], {
    ...across,
    startMs: 0,
    endMs: 400,
    // Every word is kept, even one cut to nothing.
    words: [
      { startMs: 0, endMs: 0 },
      { startMs: 0, endMs: 400 },
    ],
    notes: [{ midi: 62, startMs: 0, durMs: 400 }],
  });
  assert.deepEqual([plan.lines[1].startMs, plan.lines[1].endMs], [500, 3500]);
  assert.deepEqual(plan.lines[5], {
    ...last,
    startMs: 27_500,
    endMs: SONG_CLIP_MS,
    words: [
      { startMs: 27_500, endMs: 29_000 },
      { startMs: 29_500, endMs: SONG_CLIP_MS },
    ],
  });
});

test('many photos on a short song still give each MIN_PHOTO_MS, the video running on past the song', () => {
  const short = { durationMs: 10_000, lines: run('chorus', 1000, 2) };
  for (const length of ['clip', 'full'] as const) {
    const plan = planVideo(12, short, length);
    assert.equal(plan.durationMs, 12 * MIN_PHOTO_MS);
    for (const s of plan.segments) assert.equal(s.endMs - s.startMs, MIN_PHOTO_MS);
    assertWellFormed(plan, 12);
  }
});

test('a photo that is mostly a music break is labelled Music', () => {
  // 10 s of music between a verse and a chorus: the second photo shows all of it, then 7 s of the chorus.
  const s = { durationMs: 40_000, lines: [...run('verse', 0, 3), ...run('chorus', 20_000, 6)] };
  const plan = planVideo(3, s, 'full');
  assert.deepEqual(
    plan.segments.map((x) => [x.startMs, x.endMs, x.label]),
    [
      [0, 10_000, 'Verse 1'],
      [10_000, 27_000, 'Music'],
      [27_000, 40_000, 'Chorus'],
    ],
  );
});

test('photo groups: the opening photos fill the intro, the closing ones the outro, the story the singing between', () => {
  // A song with a spoken intro (0–8000, as music here) and outro music (69500–76000), played in full.
  const order = photoOrder(['m1', 'm2', 'c1', 'c2', 'c3', 'c4'], { opening: ['m1', 'm2'], closing: ['c4'] });
  assert.deepEqual(order, { opening: [0, 1], story: [2, 3, 4], closing: [5], returns: 0 });
  const plan = planVideo(6, song(), 'full', undefined, order);
  assert.deepEqual(
    plan.segments.map((s) => [s.photoIndex, s.group]),
    [[0, 'opening'], [1, 'opening'], [2, 'story'], [3, 'story'], [4, 'story'], [5, 'closing']],
  );
  // The opening ends where the singing starts, the closing starts where it ends.
  assert.equal(plan.segments[1].endMs, 8000);
  assert.equal(plan.segments[5].startMs, 69_500);
  assertBackToBack(plan);
});

test('an opening photo comes back in the story once or twice, evenly spread and never first or last', () => {
  const ids = ['m', 's1', 's2', 's3', 's4', 's5', 's6'];
  const once = planVideo(7, song(), 'full', undefined, photoOrder(ids, { opening: ['m'], returns: 1 }));
  assert.deepEqual(once.segments.map((s) => s.photoIndex), [0, 1, 2, 3, 0, 4, 5, 6]);
  assert.equal(once.segments[4].again, true);
  assert.equal(once.segments[4].group, 'opening');
  const twice = planVideo(7, song(), 'full', undefined, photoOrder(ids, { opening: ['m'], returns: 2 }));
  assert.deepEqual(twice.segments.map((s) => s.photoIndex), [0, 1, 2, 0, 3, 4, 0, 5, 6]);
  assert.equal(turnCount(photoOrder(ids, { opening: ['m'], returns: 2 })), 9);
  // No opening photo, nothing comes back; a photo in both groups opens and closes.
  assert.equal(planVideo(7, song(), 'full', undefined, photoOrder(ids, { returns: 2 })).segments.length, 7);
  const both = planVideo(3, song(), 'full', undefined, photoOrder(['m', 'a', 'b'], { opening: ['m'], closing: ['m'] }));
  assert.deepEqual(both.segments.map((s) => [s.photoIndex, s.group]), [[0, 'opening'], [1, 'story'], [2, 'story'], [0, 'closing']]);
  for (const p of [once, twice, both]) assertBackToBack(p);
});

test('groups without room at the intro or outro take an equal share; any groups on any song stay well formed', () => {
  // A clip from just before the first chorus has no intro: the opening photo takes its share.
  const plan = planVideo(4, song(), 'clip', undefined, photoOrder(['m', 'a', 'b', 'c'], { opening: ['m'], closing: ['c'], returns: 1 }));
  assert.equal(plan.segments.length, 5);
  assertBackToBack(plan);
  for (const s of [undefined, song(), { durationMs: 10_000, lines: run('chorus', 1000, 2) }]) {
    for (let photos = 1; photos <= 8; photos++) {
      const ids = Array.from({ length: photos }, (_, i) => `p${i}`);
      for (const groups of [{ opening: ids.slice(0, 2), returns: 2 }, { closing: ids.slice(-1) }, { opening: ids, closing: ids }, { opening: ids.slice(0, 1), closing: ids.slice(-2), returns: 1 }]) {
        const order = photoOrder(ids, groups);
        const p = planVideo(photos, s, 'full', undefined, order);
        assert.equal(p.segments.length, turnCount(order));
        assertBackToBack(p);
      }
    }
  }
});

/** Segments back to back over the whole clip, each at least MIN_PHOTO_MS. */
function assertBackToBack(plan: VideoPlan) {
  let at = 0;
  for (const s of plan.segments) {
    assert.equal(s.startMs, at, 'segments are back to back');
    assert.ok(s.endMs - s.startMs >= MIN_PHOTO_MS, `a turn shows ${s.endMs - s.startMs} ms`);
    at = s.endMs;
  }
  assert.equal(at, plan.durationMs);
}
